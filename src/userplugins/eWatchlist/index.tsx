import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import type { User } from "@ewog/discord-types";
import { addReport, type ReportMember, type Tone } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, GuildStore, Menu, PresenceStore, UserStore, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-ewatchlist-");

const settings = definePluginSettings({
    voice: { type: OptionType.BOOLEAN, description: "Sesli kanala girince seste kimlerin olduğu ve odanın ne zamandır açık olduğuyla birlikte raporla.", default: true },
    voiceLeave: { type: OptionType.BOOLEAN, description: "Sesli kanaldan çıkınca orada ne kadar kaldığını raporla.", default: true },
    stream: { type: OptionType.BOOLEAN, description: "Yayın açınca raporla.", default: true },
    games: { type: OptionType.BOOLEAN, description: "Bir oyuna başlayınca raporla.", default: true },
    online: { type: OptionType.BOOLEAN, description: "Çevrimiçi olunca raporla.", default: false },
    users: { type: OptionType.CUSTOM, description: "İzlenen kullanıcılar.", default: [] as string[] }
});

const USERS_KEY: ["users"] = ["users"];
const STATUS_NAMES: Record<string, string> = { online: "çevrimiçi", idle: "boşta", dnd: "rahatsız etmeyin modunda" };
const REPEAT_AFTER = 10 * 60_000;
const PLAYING = 0;

interface VoiceInfo {
    channelId?: string | null;
    stream: boolean;
    since?: number;
}

interface Activity {
    type: number;
    name: string;
}

const voiceOf = new Map<string, VoiceInfo>();
const gamesOf = new Map<string, string[]>();
const statusOf = new Map<string, string>();
const lastReport = new Map<string, number>();

const isWatched = (id: string) => watchedSet().has(id);
let watchedRef: string[] | undefined;
let watchedCache = new Set<string>();
function watchedSet() {
    const { users } = settings.store;
    if (users !== watchedRef) {
        watchedRef = users;
        watchedCache = new Set(users);
    }
    return watchedCache;
}
const gameNames = (activities: Activity[] | undefined) => activities?.filter(a => a.type === PLAYING).map(a => a.name) ?? [];

function joinTime(userId: string) {
    const at = VoiceStateStore.getVoiceStateForUser(userId)?.connectedAt;
    return at ? at * 1000 : Date.now();
}

function formatSpan(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "1 dakikadan az";
    const hours = Math.floor(minutes / 60);
    if (!hours) return `${minutes} dk`;
    return minutes % 60 ? `${hours} sa ${minutes % 60} dk` : `${hours} sa`;
}

function roomMembers(channelId: string, userId: string): ReportMember[] {
    const now = Date.now();
    return Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId))
        .filter(state => state.userId !== userId)
        .sort((a, b) => (a.connectedAt ?? 0) - (b.connectedAt ?? 0))
        .map(state => {
            const user = UserStore.getUser(state.userId);
            return {
                id: state.userId,
                name: user ? user.globalName ?? user.username : "Bilinmeyen kullanıcı",
                avatarUrl: user?.getAvatarURL(undefined, 32, false),
                detail: state.connectedAt ? `seste ${formatSpan(now - state.connectedAt * 1000)}` : undefined
            };
        });
}

function roomAge(channelId: string) {
    const starts = Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId)).map(s => s.connectedAt).filter((at): at is number => Boolean(at));
    const openFor = starts.length ? Date.now() - Math.min(...starts) * 1000 : 0;
    return openFor > 60_000 ? `Oda en az ${formatSpan(openFor)} süredir açık.` : "Oda yeni açıldı.";
}

function baseline(id: string) {
    const state = VoiceStateStore.getVoiceStateForUser(id);
    voiceOf.set(id, { channelId: state?.channelId, stream: Boolean(state?.selfStream), since: state?.channelId ? joinTime(id) : undefined });
    gamesOf.set(id, gameNames(PresenceStore.getActivities(id)));
    statusOf.set(id, PresenceStore.getStatus(id));
}

interface ReportDetails {
    title: string;
    tone: Tone;
    text: string;
    lines?: string[];
    members?: ReportMember[];
    jump?: string;
}

async function report(id: string, key: string, build: (name: string) => ReportDetails, repeatAfter = REPEAT_AFTER) {
    const now = Date.now();
    if (now - (lastReport.get(`${id}:${key}`) ?? 0) < repeatAfter) return;
    lastReport.set(`${id}:${key}`, now);

    const user = UserStore.getUser(id);
    const details = build(user.globalName ?? user.username);
    await addReport({
        ...details,
        category: "watch",
        userId: id,
        avatarUrl: user.getAvatarURL(undefined, 64, false)
    });
}

function place(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    const guild = channel?.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined;
    return `**${guild ?? "bir sunucu"}** › **🔊 ${channel?.name ?? "kanal"}**`;
}

function toggleUser(id: string) {
    const { users } = settings.store;
    settings.store.users = users.includes(id) ? users.filter(u => u !== id) : [...users, id];
    if (isWatched(id)) baseline(id);
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id === UserStore.getCurrentUser().id) return;
    children.push(
        <Menu.MenuCheckboxItem
            id="vc-ewatchlist-toggle"
            label="İzleme listesi"
            checked={isWatched(user.id)}
            action={() => toggleUser(user.id)}
        />
    );
};

function WatchedList() {
    const { users } = settings.use(USERS_KEY);

    if (!users.length) return <div className={cl("hint")}>İzleme listen boş. Bir kullanıcıya sağ tıklayıp "İzleme listesi" seçeneğini işaretle.</div>;

    return (
        <div className={cl("list")}>
            {users.map(id => {
                const user = UserStore.getUser(id);
                return (
                    <div key={id} className={cl("item")}>
                        <img className={cl("avatar")} src={user?.getAvatarURL(undefined, 32, false)} alt="" />
                        <span className={cl("name")}>{user ? user.globalName ?? user.username : id}</span>
                        <Button variant="dangerSecondary" size="small" onClick={() => toggleUser(id)}>Çıkar</Button>
                    </div>
                );
            })}
        </div>
    );
}

interface RawVoiceState {
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    selfStream?: boolean;
}

interface PresenceUpdate {
    user: { id: string; };
    status: string;
    activities?: Activity[];
}

export default definePlugin({
    name: "EWatchlist",
    description: "Seçtiğin kişiler sese girince (seste kimler var, oda ne zamandır açık), sesten çıkınca (ne kadar kaldı), yayın açınca, oyuna başlayınca ya da çevrimiçi olunca EInbox'a raporlar.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,
    settingsAboutComponent: WatchedList,

    contextMenus: {
        "user-context": userMenu
    },

    flux: {
        async VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[]; }) {
            const watched = watchedSet();
            if (!watched.size) return;
            for (const { userId, guildId, channelId, selfStream } of voiceStates) {
                if (!watched.has(userId)) continue;
                const prev = voiceOf.get(userId) ?? { stream: false };
                const stream = Boolean(selfStream);
                const moved = channelId !== prev.channelId;
                voiceOf.set(userId, { channelId, stream, since: moved ? channelId ? joinTime(userId) : undefined : prev.since });

                const prevGuild = prev.channelId ? ChannelStore.getChannel(prev.channelId)?.guild_id : undefined;
                if (moved && prev.channelId && prevGuild && settings.store.voiceLeave) {
                    const from = prev.channelId;
                    const stayed = prev.since ? `${formatSpan(Date.now() - prev.since)} seste kaldı.` : undefined;
                    await report(userId, `leave:${from}`, name => ({
                        title: channelId ? `${name} kanal değiştirdi` : `${name} sesten çıktı`,
                        tone: "neutral",
                        text: place(from),
                        lines: stayed ? [stayed] : undefined,
                        jump: `/channels/${prevGuild}/${from}`
                    }), 60_000);
                }
                if (!guildId || !channelId) continue;

                const jump = `/channels/${guildId}/${channelId}`;
                if (settings.store.voice && moved) {
                    await report(userId, `voice:${channelId}`, name => ({
                        title: `${name} sese girdi`,
                        tone: "success",
                        text: place(channelId),
                        lines: [roomAge(channelId)],
                        members: roomMembers(channelId, userId),
                        jump
                    }));
                }
                if (settings.store.stream && stream && !prev.stream) {
                    await report(userId, "stream", name => ({
                        title: `${name} yayın açtı`,
                        tone: "danger",
                        text: place(channelId),
                        members: roomMembers(channelId, userId),
                        jump
                    }));
                }
            }
        },

        async PRESENCE_UPDATES({ updates }: { updates: PresenceUpdate[]; }) {
            const watched = watchedSet();
            if (!watched.size) return;
            for (const { user: { id }, status, activities } of updates) {
                if (!watched.has(id)) continue;
                const games = gameNames(activities);
                const prevGames = gamesOf.get(id) ?? [];
                const prevStatus = statusOf.get(id);
                gamesOf.set(id, games);
                statusOf.set(id, status);

                if (settings.store.games) {
                    for (const game of games.filter(g => !prevGames.includes(g))) {
                        await report(id, `game:${game}`, name => ({ title: `${name} oyuna başladı`, tone: "info", text: `**${game}** oynuyor.` }));
                    }
                }
                if (settings.store.online && prevStatus === "offline" && status !== "offline") {
                    await report(id, "online", name => ({ title: `${name} çevrimiçi oldu`, tone: "success", text: `@${UserStore.getUser(id).username} şu an ${STATUS_NAMES[status] ?? "çevrimiçi"}.` }));
                }
            }
        },

        CONNECTION_OPEN() {
            settings.store.users.forEach(baseline);
        }
    },

    start() {
        if (UserStore.getCurrentUser()) settings.store.users.forEach(baseline);
    },

    stop() {
        voiceOf.clear();
        gamesOf.clear();
        statusOf.clear();
        lastReport.clear();
    }
});
