import * as DataStore from "@api/DataStore";
import { HeaderBarButton } from "@api/HeaderBar";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import ErrorBoundary from "@components/ErrorBoundary";
import { RelationshipType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import { formatDurationMs } from "@utils/text";
import definePlugin, { OptionType } from "@utils/types";
import { lodash, NavigationRouter, RelationshipStore, showToast, UserStore, zustandCreate } from "@webpack/common";
import type { SVGProps } from "react";

const StatusSetting = getUserSettingLazy<string>("status", "status")!;

const settings = definePluginSettings({
    duration: {
        type: OptionType.SELECT,
        description: "Odak modu ne kadar sürsün?",
        options: [
            { label: "Ben kapatana kadar", value: 0, default: true },
            { label: "25 dakika", value: 25 },
            { label: "50 dakika", value: 50 },
            { label: "90 dakika", value: 90 }
        ]
    },
    dms: {
        type: OptionType.BOOLEAN,
        description: "Odak modundayken gelen DM'ler için bildirim göster.",
        default: true
    }
});

interface Session {
    start: number;
    end?: number;
    savedStatus: string;
    mentions: number;
    dms: number;
    dmUsers: string[];
    requests: number;
}

interface FocusState {
    session?: Session;
}

interface FocusHook {
    <T>(selector: (state: FocusState) => T): T;
    getState(): FocusState;
    setState(partial: FocusState): void;
}

interface RawMessage {
    id: string;
    channel_id: string;
    guild_id?: string;
    content: string;
    author: { id: string; username: string; global_name?: string | null; };
    mentions?: { id: string; }[];
}

const SESSION_KEY = "EFocus_session";

const useFocus: FocusHook = proxyLazy(() => zustandCreate(() => ({})));
const persist = proxyLazy(() => lodash.debounce(() => DataStore.set(SESSION_KEY, useFocus.getState().session), 5000));

let endTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleEnd(session: Session) {
    clearTimeout(endTimer);
    if (session.end) endTimer = setTimeout(endFocus, Math.max(session.end - Date.now(), 0));
}

async function startFocus() {
    const now = Date.now();
    const minutes = settings.store.duration;
    const session: Session = {
        start: now,
        end: minutes ? now + minutes * 60_000 : undefined,
        savedStatus: StatusSetting.getSetting(),
        mentions: 0,
        dms: 0,
        dmUsers: [],
        requests: 0
    };

    useFocus.setState({ session });
    await DataStore.set(SESSION_KEY, session);
    if (session.savedStatus !== "dnd") await StatusSetting.updateSetting("dnd");
    scheduleEnd(session);
    showToast({ text: minutes ? `Odak modu ${minutes} dakika boyunca açık.` : "Odak modu açıldı.", variant: "success" });
}

async function endFocus() {
    const { session } = useFocus.getState();
    if (!session) return;

    clearTimeout(endTimer);
    persist.cancel();
    useFocus.setState({ session: undefined });
    await DataStore.del(SESSION_KEY);
    if (StatusSetting.getSetting() === "dnd" && session.savedStatus !== "dnd") await StatusSetting.updateSetting(session.savedStatus);

    const { mentions, dms, dmUsers, requests } = session;
    const missed = mentions || dms || requests
        ? `Sen odaktayken **${mentions}** etiket, **${dmUsers.length}** kişiden **${dms}** DM ve **${requests}** arkadaşlık isteği geldi.`
        : "Sen odaktayken bir şey kaçırmadın.";
    await addReport({ text: `**${formatDurationMs(Date.now() - session.start)}** süren odak oturumu bitti. ${missed}`, category: "focus" });
}

function FocusIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg {...props} viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8Zm0-14a6 6 0 1 0 6 6 6 6 0 0 0-6-6Zm0 10a4 4 0 1 1 4-4 4 4 0 0 1-4 4Zm0-6a2 2 0 1 0 2 2 2 2 0 0 0-2-2Z" />
        </svg>
    );
}

const FocusButton = ErrorBoundary.wrap(() => {
    const active = useFocus(s => s.session !== undefined);

    return (
        <HeaderBarButton
            icon={FocusIcon}
            tooltip={active ? "Odak modunu kapat" : "Odak modunu aç"}
            selected={active}
            onClick={() => active ? endFocus() : startFocus()}
        />
    );
}, { noop: true });

export default definePlugin({
    name: "EFocus",
    description: "Üst çubuğa odak modu düğmesi ekler. Odaktayken durumun Rahatsız Etmeyin olur, DM'ler yine bildirilir ve oturum bitince kaçırdıklarının özeti EInbox'a düşer.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    headerBarButton: {
        icon: FocusIcon,
        render: () => <FocusButton />
    },

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            const { session } = useFocus.getState();
            const me = UserStore.getCurrentUser().id;
            if (!session || optimistic || message.author.id === me || RelationshipStore.isBlocked(message.author.id)) return;

            if (message.guild_id) {
                if (!message.mentions?.some(u => u.id === me)) return;
                session.mentions++;
            } else {
                session.dms++;
                if (!session.dmUsers.includes(message.author.id)) session.dmUsers.push(message.author.id);
                if (settings.store.dms) {
                    const user = UserStore.getUser(message.author.id);
                    showNotification({
                        title: `${message.author.global_name ?? message.author.username} · Odak modunda DM`,
                        body: snippet(message.content),
                        icon: user?.getAvatarURL(undefined, 64, false),
                        onClick: () => NavigationRouter.transitionTo(`/channels/@me/${message.channel_id}/${message.id}`)
                    });
                }
            }
            persist();
        },

        RELATIONSHIP_ADD({ relationship }: { relationship: { type: number; }; }) {
            const { session } = useFocus.getState();
            if (!session || relationship.type !== RelationshipType.INCOMING_REQUEST) return;
            session.requests++;
            persist();
        }
    },

    async start() {
        const session = await DataStore.get<Session>(SESSION_KEY);
        if (!session) return;
        useFocus.setState({ session });
        if (session.end && session.end <= Date.now()) await endFocus();
        else scheduleEnd(session);
    },

    stop() {
        clearTimeout(endTimer);
        persist.flush();
    }
});
