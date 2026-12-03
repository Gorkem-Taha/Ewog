import * as DataStore from "@api/DataStore";
import { HeaderBarButton } from "@api/HeaderBar";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import ErrorBoundary from "@components/ErrorBoundary";
import { RelationshipType } from "@ewog/discord-types/enums";
import { allowNotification } from "@userplugins/eBildirimKurallari/rules";
import { addReport } from "@userplugins/eInbox";
import { isLocked, isProtectedTarget, settings as lockSettings } from "@userplugins/eLock/state";
import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import { formatDurationMs } from "@utils/text";
import definePlugin, { OptionType } from "@utils/types";
import { lodash, moment, NavigationRouter, RelationshipStore, showToast, UserStore, zustandCreate } from "@webpack/common";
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
    },
    quietHours: {
        type: OptionType.BOOLEAN,
        description: "Sessiz saatlerde odak modunu kendiliğinden aç ve kapat.",
        default: false
    },
    quietStart: {
        type: OptionType.STRING,
        description: "Sessiz saatlerin başlangıcı (SS:DD).",
        default: "00:00",
        isValid: (value: string) => parseClock(value) !== null || "Saati 23:30 biçiminde yaz."
    },
    quietEnd: {
        type: OptionType.STRING,
        description: "Sessiz saatlerin bitişi (SS:DD).",
        default: "08:00",
        isValid: (value: string) => parseClock(value) !== null || "Saati 08:00 biçiminde yaz."
    },
    quietWeekdays: {
        type: OptionType.BOOLEAN,
        description: "Sessiz saatleri sadece hafta içi başlayan gecelerde uygula.",
        default: false
    }
});

interface Session {
    start: number;
    end?: number;
    auto?: boolean;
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
const SKIP_KEY = "EFocus_skipUntil";

const useFocus: FocusHook = proxyLazy(() => zustandCreate(() => ({})));
const persist = proxyLazy(() => lodash.debounce(() => DataStore.set(SESSION_KEY, useFocus.getState().session), 5000));

let endTimer: ReturnType<typeof setTimeout> | undefined;
let quietTimer: ReturnType<typeof setInterval> | undefined;

function parseClock(value: string) {
    const match = /^(\d{1,2})[:.](\d{2})$/.exec(value.trim());
    if (!match) return null;
    const [hour, minute] = [Number(match[1]), Number(match[2])];
    return hour < 24 && minute < 60 ? hour * 60 + minute : null;
}

function quietWindowEnd() {
    const { quietHours, quietStart, quietEnd, quietWeekdays } = settings.store;
    const start = parseClock(quietStart);
    const end = parseClock(quietEnd);
    if (!quietHours || start === null || end === null || start === end) return;

    const now = moment();
    for (const daysBack of [0, 1]) {
        const from = now.clone().subtract(daysBack, "days").startOf("day").add(start, "minutes");
        const to = from.clone().startOf("day").add(end, "minutes");
        if (end < start) to.add(1, "day");
        if (quietWeekdays && (from.day() === 0 || from.day() === 6)) continue;
        if (now.isSameOrAfter(from) && now.isBefore(to)) return to.valueOf();
    }
}

async function checkQuiet() {
    const end = quietWindowEnd();
    if (!end || useFocus.getState().session || Date.now() < (await DataStore.get<number>(SKIP_KEY) ?? 0)) return;
    await startFocus(end);
}

function scheduleEnd(session: Session) {
    clearTimeout(endTimer);
    if (session.end) endTimer = setTimeout(endFocus, Math.max(session.end - Date.now(), 0));
}

async function startFocus(quietEnd?: number) {
    const now = Date.now();
    const minutes = settings.store.duration;
    const session: Session = {
        start: now,
        end: quietEnd ?? (minutes ? now + minutes * 60_000 : undefined),
        auto: quietEnd !== undefined,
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
    const text = quietEnd
        ? `Sessiz saatler başladı. Odak modu ${moment(quietEnd).format("HH:mm")} saatine kadar açık.`
        : minutes ? `Odak modu ${minutes} dakika boyunca açık.` : "Odak modu açıldı.";
    showToast({ text, variant: "success" });
}

async function endFocus() {
    const { session } = useFocus.getState();
    if (!session) return;

    clearTimeout(endTimer);
    persist.cancel();
    useFocus.setState({ session: undefined });
    await DataStore.del(SESSION_KEY);
    if (session.auto && session.end && Date.now() < session.end) await DataStore.set(SKIP_KEY, session.end);
    if (StatusSetting.getSetting() === "dnd" && session.savedStatus !== "dnd") await StatusSetting.updateSetting(session.savedStatus);

    const { mentions, dms, dmUsers, requests } = session;
    const dmCount = dmUsers.some(userId => isProtectedTarget({ userId })) ? 0 : dms;
    const dmLine = dmCount ? `💬 ${dmCount} DM (${dmUsers.length} kişiden)` : "💬 0 DM";
    const lines = mentions || dmCount || requests
        ? [`@ ${mentions} etiket`, dmLine, `👥 ${requests} arkadaşlık isteği`]
        : ["Sen odaktayken bir şey kaçırmadın."];
    await addReport({ title: "Odak oturumu bitti", tone: "success", text: `**${formatDurationMs(Date.now() - session.start)}** sürdü.`, lines, category: "focus" });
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
    description: "Üst çubuğa odak modu düğmesi ekler ve istersen sessiz saatlerde kendiliğinden açılır. Odaktayken durumun Rahatsız Etmeyin olur, DM'ler yine bildirilir ve oturum bitince kaçırdıklarının özeti EInbox'a düşer.",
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
            if (!session || optimistic) return;
            const me = UserStore.getCurrentUser()?.id;
            if (!me || message.author.id === me || RelationshipStore.isBlocked(message.author.id) ||
                isProtectedTarget({ channelId: message.channel_id, guildId: message.guild_id })) return;

            if (message.guild_id) {
                if (!message.mentions?.some(u => u.id === me)) return;
                session.mentions++;
            } else {
                session.dms++;
                if (!session.dmUsers.includes(message.author.id)) session.dmUsers.push(message.author.id);
                if (settings.store.dms && allowNotification({ channelId: message.channel_id, userId: message.author.id, messageId: message.id })) {
                    if (isLocked() && lockSettings.store.sanitizeNotifications) {
                        persist();
                        return showNotification({ title: "Ewog", body: "Yeni bir özel mesaj geldi." });
                    }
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
        quietTimer = setInterval(checkQuiet, 60_000);
        const session = await DataStore.get<Session>(SESSION_KEY);
        if (session) {
            useFocus.setState({ session });
            if (session.end && session.end <= Date.now()) await endFocus();
            else scheduleEnd(session);
        }
        await checkQuiet();
    },

    stop() {
        clearInterval(quietTimer);
        quietTimer = undefined;
        clearTimeout(endTimer);
        persist.flush();
    }
});
