import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import type { User } from "@ewog/discord-types";
import { addReport, jumpTo, type ReportMember, ROUTE, type Tone } from "@userplugins/reportsHub";
import { requestInboxView } from "@userplugins/reportsHub/viewMeta";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, GuildStore, Menu, PresenceStore, UserStore, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-ewatchlist-");

const settings = definePluginSettings({
    voice: { type: OptionType.BOOLEAN, description: "Report when a watched user joins voice, including current room members and room age.", default: true },
    voiceLeave: { type: OptionType.BOOLEAN, description: "Report when a watched user leaves a voice channel along with how long they stayed.", default: true },
    stream: { type: OptionType.BOOLEAN, description: "Report when a watched user starts streaming.", default: true },
    games: { type: OptionType.BOOLEAN, description: "Report when a watched user starts playing a game.", default: true },
    online: { type: OptionType.BOOLEAN, description: "Report when a watched user comes online.", default: false },
    users: { type: OptionType.CUSTOM, description: "Watched users.", default: [] as string[] }
});

const USERS_KEY: ["users"] = ["users"];
const REPEAT_AFTER = 10 * 60_000;
const PLAYING = 0;

function statusName(status: string): string {
    switch (status) {
        case "idle": return t("idle", "boşta");
        case "dnd": return t("in Do Not Disturb mode", "rahatsız etmeyin modunda");
        default: return t("online", "çevrimiçi");
    }
}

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
    if (minutes < 1) return t("less than 1 minute", "1 dakikadan az");
    const hours = Math.floor(minutes / 60);
    if (!hours) return t(`${minutes}m`, `${minutes} dk`);
    return minutes % 60 ? t(`${hours}h ${minutes % 60}m`, `${hours} sa ${minutes % 60} dk`) : t(`${hours}h`, `${hours} sa`);
}

function roomMembers(channelId: string, userId: string): ReportMember[] {
    const now = Date.now();
    return Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId))
        .filter(state => state.userId !== userId)
        .sort((a, b) => (a.connectedAt ?? 0) - (b.connectedAt ?? 0))
        .map(state => {
            const user = UserStore.getUser(state.userId);
            const span = state.connectedAt ? formatSpan(now - state.connectedAt * 1000) : undefined;
            return {
                id: state.userId,
                name: user ? user.globalName ?? user.username : t("Unknown user", "Bilinmeyen kullanıcı"),
                avatarUrl: user?.getAvatarURL(undefined, 32, false),
                detail: span ? t(`in voice for ${span}`, `seste ${span}`) : undefined
            };
        });
}

function roomAge(channelId: string) {
    const starts = Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId)).map(s => s.connectedAt).filter((at): at is number => Boolean(at));
    const openFor = starts.length ? Date.now() - Math.min(...starts) * 1000 : 0;
    if (openFor > 60_000) {
        const span = formatSpan(openFor);
        return t(`Room has been open for at least ${span}.`, `Oda en az ${span} süredir açık.`);
    }
    return t("Room just opened.", "Oda yeni açıldı.");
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
    return `**${guild ?? t("a server", "bir sunucu")}** › **🔊 ${channel?.name ?? t("channel", "kanal")}**`;
}

export function getWatchedUserIds(): string[] {
    return settings.store.users;
}

export function useWatchedUserIds(): string[] {
    return settings.use(USERS_KEY).users;
}

export function isWatchedUser(id: string): boolean {
    return isWatched(id);
}

export function toggleWatchedUser(id: string) {
    toggleUser(id);
}

function toggleUser(id: string) {
    const { users } = settings.store;
    settings.store.users = users.includes(id) ? users.filter(u => u !== id) : [...users, id];
    if (isWatched(id)) baseline(id);
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id === UserStore.getCurrentUser().id) return;
    const watched = isWatched(user.id);
    children.push(
        <Menu.MenuCheckboxItem
            id="vc-ewatchlist-toggle"
            label={t("Watchlist", "İzleme listesi")}
            checked={watched}
            action={() => toggleUser(user.id)}
        />
    );
    if (watched) {
        children.push(
            <Menu.MenuItem
                id="vc-ewatchlist-open-page"
                label={t("Open Watchlist Page", "İzleme Sayfasını Aç")}
                action={() => {
                    requestInboxView("watchlistHub", user.id);
                    jumpTo(ROUTE);
                }}
            />
        );
    }
};

function WatchedList() {
    const lang = useEwogLanguage();
    const { users } = settings.use(USERS_KEY);

    if (!users.length) {
        return (
            <div className={cl("hint")}>
                {t(
                    'Your watchlist is empty. Right-click a user and check "Watchlist".',
                    'İzleme listen boş. Bir kullanıcıya sağ tıklayıp "İzleme listesi" seçeneğini işaretle.',
                    lang
                )}
            </div>
        );
    }

    return (
        <div className={cl("list")}>
            {users.map(id => {
                const user = UserStore.getUser(id);
                return (
                    <div key={id} className={cl("item")}>
                        <img className={cl("avatar")} src={user?.getAvatarURL(undefined, 32, false)} alt="" />
                        <span className={cl("name")}>{user ? user.globalName ?? user.username : id}</span>
                        <Button variant="dangerSecondary" size="small" onClick={() => toggleUser(id)}>{t("Remove", "Çıkar", lang)}</Button>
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

const STARTUP_HYDRATION_GRACE_MS = 12_000;
let hydrationGraceUntil = Date.now() + STARTUP_HYDRATION_GRACE_MS;

function resetHydrationGrace() {
    hydrationGraceUntil = Date.now() + STARTUP_HYDRATION_GRACE_MS;
}

export default definePlugin({
    name: "WatchlistAlerts",
    description: "Sends ReportsHub alerts when watched users join or leave voice channels, start streaming, launch a game, or come online.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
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

                // During initial post-login guild hydration, silently seed baseline state without firing alerts
                if (Date.now() < hydrationGraceUntil) continue;

                const prevGuild = prev.channelId ? ChannelStore.getChannel(prev.channelId)?.guild_id : undefined;
                if (moved && prev.channelId && prevGuild && settings.store.voiceLeave) {
                    const from = prev.channelId;
                    const stayedSpan = prev.since ? formatSpan(Date.now() - prev.since) : undefined;
                    const stayed = stayedSpan ? t(`Stayed in voice for ${stayedSpan}.`, `${stayedSpan} seste kaldı.`) : undefined;
                    await report(userId, `leave:${from}`, name => ({
                        title: channelId
                            ? t(`${name} switched voice channels`, `${name} kanal değiştirdi`)
                            : t(`${name} left voice`, `${name} sesten çıktı`),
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
                        title: t(`${name} joined voice`, `${name} sese girdi`),
                        tone: "success",
                        text: place(channelId),
                        lines: [roomAge(channelId)],
                        members: roomMembers(channelId, userId),
                        jump
                    }));
                }
                if (settings.store.stream && stream && !prev.stream) {
                    await report(userId, "stream", name => ({
                        title: t(`${name} started streaming`, `${name} yayın açtı`),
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

                // During initial post-login guild presence hydration, silently seed baseline without firing false online/game alerts
                if (Date.now() < hydrationGraceUntil) continue;

                if (settings.store.games) {
                    for (const game of games.filter(g => !prevGames.includes(g))) {
                        await report(id, `game:${game}`, name => ({
                            title: t(`${name} started playing`, `${name} oyuna başladı`),
                            tone: "info",
                            text: t(`Playing **${game}**.`, `**${game}** oynuyor.`)
                        }));
                    }
                }
                if (settings.store.online && prevStatus === "offline" && status !== "offline") {
                    const { username } = UserStore.getUser(id);
                    const label = statusName(status);
                    await report(id, "online", name => ({
                        title: t(`${name} came online`, `${name} çevrimiçi oldu`),
                        tone: "success",
                        text: t(`@${username} is now ${label}.`, `@${username} şu an ${label}.`)
                    }));
                }
            }
        },

        CONNECTION_OPEN() {
            resetHydrationGrace();
            settings.store.users.forEach(baseline);
        }
    },

    start() {
        resetHydrationGrace();
        if (UserStore.getCurrentUser()) settings.store.users.forEach(baseline);
    },

    stop() {
        voiceOf.clear();
        gamesOf.clear();
        statusOf.clear();
        lastReport.clear();
    }
});
