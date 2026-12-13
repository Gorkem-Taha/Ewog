import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Activity, Guild, User } from "@ewog/discord-types";
import { ActivityType } from "@ewog/discord-types/enums";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { consumePendingInboxTarget } from "@userplugins/reportsHub/viewMeta";
import { classNameFactory } from "@utils/css";
import { getGuildAcronym, openUserProfile } from "@utils/discord";
import {
    ChannelStore,
    Clickable,
    GuildMemberCountStore,
    GuildMemberStore,
    GuildStore,
    IconUtils,
    NavigationRouter,
    PresenceStore,
    React,
    RelationshipStore,
    Select,
    SelectedGuildStore,
    TextInput,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

const cl = classNameFactory("vc-spulse-");

type PulseMode = "pulse" | "lobby";
type LobbyFilter = "all" | "games" | "friends";

interface GuildSelectOption {
    label: string;
    value: string;
}

interface StatusCounts {
    online: number;
    idle: number;
    dnd: number;
    offline: number;
    total: number;
    cachedCount: number;
}

interface PlatformCounts {
    desktop: number;
    mobile: number;
    web: number;
    activeUsers: number;
}

interface ActivePlayer {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    status: string;
    isFriend: boolean;
    activityName: string;
    activityType: number;
    details: string | null;
    startedAtMs: number | null;
    serverNames: string[];
    voiceChannelId: string | null;
    voiceChannelName: string | null;
    voiceGuildId: string | null;
    voiceGuildName: string | null;
    streaming: boolean;
}

interface GameGroup {
    key: string;
    name: string;
    activityType: number;
    players: ActivePlayer[];
    friendCount: number;
    voiceCount: number;
}

interface VoiceMemberItem {
    userId: string;
    displayName: string;
    avatarUrl: string;
    streaming: boolean;
    video: boolean;
    muted: boolean;
}

interface ActiveVoiceChannel {
    channelId: string;
    guildId: string;
    name: string;
    members: VoiceMemberItem[];
    streamingCount: number;
}

function mixHash(hash: number, value: string): number {
    let h = hash;
    for (let i = 0; i < value.length; i++) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function isTrackableActivity(activity: Activity): boolean {
    if (!activity.name || !activity.name.trim()) return false;
    return activity.type !== ActivityType.CUSTOM_STATUS && activity.type !== ActivityType.HANG_STATUS;
}

function isGameActivity(activityType: number): boolean {
    return activityType === ActivityType.PLAYING
        || activityType === ActivityType.STREAMING
        || activityType === ActivityType.COMPETING;
}

function activityTypeLabel(activityType: number, lang: EwogLanguage): string {
    switch (activityType) {
        case ActivityType.PLAYING:
            return t("Playing", "Oynuyor", lang);
        case ActivityType.STREAMING:
            return t("Streaming", "Yayında", lang);
        case ActivityType.LISTENING:
            return t("Listening", "Dinliyor", lang);
        case ActivityType.WATCHING:
            return t("Watching", "İzliyor", lang);
        case ActivityType.COMPETING:
            return t("Competing", "Yarışıyor", lang);
        default:
            return t("Active", "Aktif", lang);
    }
}

function statusColor(status: string): string {
    switch (status) {
        case "online": return "#23a55a";
        case "idle": return "#f0b232";
        case "dnd": return "#f23f43";
        case "streaming": return "#593695";
        default: return "#80848e";
    }
}

function formatElapsed(startedAtMs: number | null, nowMs: number, lang: EwogLanguage): string | null {
    if (startedAtMs === null || !Number.isFinite(startedAtMs) || startedAtMs <= 0) return null;
    const diffSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
    const hours = Math.floor(diffSec / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    if (hours > 0) {
        return lang === "tr" ? `${hours}s ${mins}dk` : `${hours}h ${mins}m`;
    }
    if (mins > 0) {
        return lang === "tr" ? `${mins}dk` : `${mins}m`;
    }
    return lang === "tr" ? "<1dk" : "<1m";
}

function formatPercent(part: number, total: number): string {
    if (total <= 0) return "0%";
    const pct = (part / total) * 100;
    if (pct > 0 && pct < 1) return "<1%";
    return `${Math.round(pct)}%`;
}

function resolveUserMeta(userId: string): { displayName: string; username: string; avatarUrl: string; bot: boolean; } {
    const user = UserStore.getUser(userId) as User | undefined;
    if (!user) {
        return {
            displayName: userId,
            username: userId,
            avatarUrl: IconUtils.getDefaultAvatarURL(userId),
            bot: false
        };
    }
    return {
        displayName: user.globalName || user.username,
        username: user.username,
        avatarUrl: IconUtils.getUserAvatarURL(user, true, 64),
        bot: Boolean(user.bot)
    };
}

function resolveUserVoice(userId: string, lang: EwogLanguage): {
    voiceChannelId: string | null;
    voiceChannelName: string | null;
    voiceGuildId: string | null;
    voiceGuildName: string | null;
    streaming: boolean;
} {
    const vs = VoiceStateStore.getVoiceStateForUser(userId);
    const channelId = vs?.channelId ?? null;
    if (!vs || !channelId || isHiddenChannel(channelId)) {
        return {
            voiceChannelId: null,
            voiceChannelName: null,
            voiceGuildId: null,
            voiceGuildName: null,
            streaming: false
        };
    }
    const channel = ChannelStore.getBasicChannel(channelId);
    const guildId = channel?.guild_id ?? vs.guildId ?? null;
    if (isHiddenGuild(guildId)) {
        return {
            voiceChannelId: null,
            voiceChannelName: null,
            voiceGuildId: null,
            voiceGuildName: null,
            streaming: false
        };
    }
    const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
    return {
        voiceChannelId: channelId,
        voiceChannelName: channel?.name || t("Voice Channel", "Ses Kanalı", lang),
        voiceGuildId: guildId,
        voiceGuildName: guild?.name ?? null,
        streaming: Boolean(vs.selfStream || vs.stream)
    };
}

function pickInitialGuildId(): string {
    const pending = consumePendingInboxTarget();
    if (pending && !isHiddenGuild(pending) && GuildStore.getGuild(pending)) return pending;

    const current = SelectedGuildStore.getGuildId();
    if (current && !isHiddenGuild(current) && GuildStore.getGuild(current)) return current;

    const last = SelectedGuildStore.getLastSelectedGuildId();
    if (last && !isHiddenGuild(last) && GuildStore.getGuild(last)) return last;

    const guilds = GuildStore.getGuildsArray().filter(g => !isHiddenGuild(g.id));
    return guilds[0]?.id ?? "";
}

function buildServerPulseData(guildId: string, friendSet: Set<string>, lang: EwogLanguage): {
    guild: Guild | null;
    statuses: StatusCounts;
    platforms: PlatformCounts;
    topGames: GameGroup[];
    voiceChannels: ActiveVoiceChannel[];
} {
    const guild = guildId && !isHiddenGuild(guildId) ? (GuildStore.getGuild(guildId) ?? null) : null;
    if (!guild) {
        return {
            guild: null,
            statuses: { online: 0, idle: 0, dnd: 0, offline: 0, total: 0, cachedCount: 0 },
            platforms: { desktop: 0, mobile: 0, web: 0, activeUsers: 0 },
            topGames: [],
            voiceChannels: []
        };
    }

    const members = GuildMemberStore.getMembers(guildId);
    const presenceState = PresenceStore.getState();
    const { clientStatuses } = presenceState;
    const storeTotal = GuildMemberCountStore.getMemberCount(guildId) || 0;
    const storeOnline = GuildMemberCountStore.getOnlineCount(guildId) || 0;

    let online = 0;
    let idle = 0;
    let dnd = 0;
    let cachedOffline = 0;

    let desktop = 0;
    let mobile = 0;
    let web = 0;
    let activePlatformUsers = 0;

    const gameMap = new Map<string, GameGroup>();
    const seenMemberIds = new Set<string>();

    for (const member of members) {
        const { userId } = member;
        if (seenMemberIds.has(userId)) continue;
        seenMemberIds.add(userId);

        const status = PresenceStore.getStatus(userId, guildId);
        if (status === "online" || status === "streaming") online++;
        else if (status === "idle") idle++;
        else if (status === "dnd") dnd++;
        else cachedOffline++;

        const cStatus = clientStatuses[userId] ?? PresenceStore.getClientStatus(userId);
        if (cStatus) {
            const hasDesktop = Boolean(cStatus.desktop);
            const hasMobile = Boolean(cStatus.mobile);
            const hasWeb = Boolean(cStatus.web);
            if (hasDesktop) desktop++;
            if (hasMobile) mobile++;
            if (hasWeb) web++;
            if (hasDesktop || hasMobile || hasWeb) activePlatformUsers++;
        }

        const userMeta = resolveUserMeta(userId);
        if (userMeta.bot || isHiddenUser(userId)) continue;

        const activities = PresenceStore.getActivities(userId, guildId);
        const seenGamesForUser = new Set<string>();
        for (const activity of activities) {
            if (!isTrackableActivity(activity)) continue;
            const cleanName = activity.name.trim();
            const key = cleanName.toLowerCase();
            if (seenGamesForUser.has(key)) continue;
            seenGamesForUser.add(key);

            const voice = resolveUserVoice(userId, lang);
            const isFriend = friendSet.has(userId);
            const detailParts = [activity.details, activity.state].filter(
                (v): v is string => typeof v === "string" && v.trim().length > 0
            );

            const player: ActivePlayer = {
                userId,
                displayName: member.nick || userMeta.displayName,
                username: userMeta.username,
                avatarUrl: userMeta.avatarUrl,
                status,
                isFriend,
                activityName: cleanName,
                activityType: activity.type,
                details: detailParts.length > 0 ? detailParts.join(" · ") : null,
                startedAtMs: activity.timestamps?.start ?? activity.created_at ?? null,
                serverNames: [guild.name],
                voiceChannelId: voice.voiceChannelId,
                voiceChannelName: voice.voiceChannelName,
                voiceGuildId: voice.voiceGuildId,
                voiceGuildName: voice.voiceGuildName,
                streaming: voice.streaming
            };

            let group = gameMap.get(key);
            if (!group) {
                group = {
                    key,
                    name: cleanName,
                    activityType: activity.type,
                    players: [],
                    friendCount: 0,
                    voiceCount: 0
                };
                gameMap.set(key, group);
            }
            group.players.push(player);
            if (isFriend) group.friendCount++;
            if (voice.voiceChannelId) group.voiceCount++;
        }
    }

    const activeCached = online + idle + dnd;
    if (storeOnline > activeCached) {
        online += storeOnline - activeCached;
    }
    const effectiveTotal = Math.max(storeTotal, seenMemberIds.size, online + idle + dnd);
    const offline = Math.max(0, effectiveTotal - online - idle - dnd, seenMemberIds.size >= effectiveTotal ? cachedOffline : 0);

    const topGames = Array.from(gameMap.values()).sort((a, b) =>
        b.players.length - a.players.length
        || b.friendCount - a.friendCount
        || a.name.localeCompare(b.name)
    );

    const voiceStates = VoiceStateStore.getVoiceStates(guildId);
    const voiceByChannel = new Map<string, VoiceMemberItem[]>();
    for (const vs of Object.values(voiceStates)) {
        if (!vs.channelId || isHiddenChannel(vs.channelId) || isHiddenUser(vs.userId)) continue;
        const userMeta = resolveUserMeta(vs.userId);
        const nick = GuildMemberStore.getNick(guildId, vs.userId);
        const list = voiceByChannel.get(vs.channelId) ?? [];
        list.push({
            userId: vs.userId,
            displayName: nick || userMeta.displayName,
            avatarUrl: userMeta.avatarUrl,
            streaming: Boolean(vs.selfStream || vs.stream),
            video: Boolean(vs.selfVideo),
            muted: Boolean(vs.selfMute || vs.mute)
        });
        voiceByChannel.set(vs.channelId, list);
    }

    const voiceChannels: ActiveVoiceChannel[] = [];
    for (const [channelId, chMembers] of voiceByChannel.entries()) {
        const channel = ChannelStore.getBasicChannel(channelId);
        chMembers.sort((a, b) => a.displayName.localeCompare(b.displayName));
        voiceChannels.push({
            channelId,
            guildId,
            name: channel?.name || t("Voice Channel", "Ses Kanalı", lang),
            members: chMembers,
            streamingCount: chMembers.filter(m => m.streaming).length
        });
    }
    voiceChannels.sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name));

    return {
        guild,
        statuses: {
            online,
            idle,
            dnd,
            offline,
            total: effectiveTotal,
            cachedCount: seenMemberIds.size
        },
        platforms: {
            desktop,
            mobile,
            web,
            activeUsers: activePlatformUsers
        },
        topGames,
        voiceChannels
    };
}

function buildGlobalLobbyData(friendSet: Set<string>, lang: EwogLanguage): {
    games: GameGroup[];
    totalActivePlayers: number;
    friendsPlaying: number;
} {
    const userServers = new Map<string, string[]>();
    const guilds = GuildStore.getGuildsArray();
    for (const guild of guilds) {
        if (isHiddenGuild(guild.id)) continue;
        const members = GuildMemberStore.getMembers(guild.id);
        for (const member of members) {
            let list = userServers.get(member.userId);
            if (!list) {
                list = [];
                userServers.set(member.userId, list);
            }
            if (list.length < 8) {
                list.push(guild.name);
            }
        }
    }

    const candidateUserIds = new Set<string>();
    for (const fid of friendSet) candidateUserIds.add(fid);
    for (const uid of userServers.keys()) candidateUserIds.add(uid);

    const gameMap = new Map<string, GameGroup>();
    const uniquePlayers = new Set<string>();
    const uniqueFriends = new Set<string>();

    for (const userId of candidateUserIds) {
        if (isHiddenUser(userId)) continue;
        const activities = PresenceStore.getActivities(userId);
        if (!activities.length) continue;

        const userMeta = resolveUserMeta(userId);
        if (userMeta.bot) continue;

        const isFriend = friendSet.has(userId);
        const status = PresenceStore.getStatus(userId);
        const voice = resolveUserVoice(userId, lang);
        const servers = userServers.get(userId) ?? [];

        const seenGamesForUser = new Set<string>();
        for (const activity of activities) {
            if (!isTrackableActivity(activity)) continue;
            const cleanName = activity.name.trim();
            const key = cleanName.toLowerCase();
            if (seenGamesForUser.has(key)) continue;
            seenGamesForUser.add(key);

            uniquePlayers.add(userId);
            if (isFriend) uniqueFriends.add(userId);

            const detailParts = [activity.details, activity.state].filter(
                (v): v is string => typeof v === "string" && v.trim().length > 0
            );

            const player: ActivePlayer = {
                userId,
                displayName: userMeta.displayName,
                username: userMeta.username,
                avatarUrl: userMeta.avatarUrl,
                status,
                isFriend,
                activityName: cleanName,
                activityType: activity.type,
                details: detailParts.length > 0 ? detailParts.join(" · ") : null,
                startedAtMs: activity.timestamps?.start ?? activity.created_at ?? null,
                serverNames: servers,
                voiceChannelId: voice.voiceChannelId,
                voiceChannelName: voice.voiceChannelName,
                voiceGuildId: voice.voiceGuildId,
                voiceGuildName: voice.voiceGuildName,
                streaming: voice.streaming
            };

            let group = gameMap.get(key);
            if (!group) {
                group = {
                    key,
                    name: cleanName,
                    activityType: activity.type,
                    players: [],
                    friendCount: 0,
                    voiceCount: 0
                };
                gameMap.set(key, group);
            }
            group.players.push(player);
            if (isFriend) group.friendCount++;
            if (voice.voiceChannelId) group.voiceCount++;
        }
    }

    const games = Array.from(gameMap.values());
    for (const group of games) {
        group.players.sort((a, b) =>
            Number(b.isFriend) - Number(a.isFriend)
            || Number(Boolean(b.voiceChannelId)) - Number(Boolean(a.voiceChannelId))
            || a.displayName.localeCompare(b.displayName)
        );
    }
    games.sort((a, b) =>
        b.players.length - a.players.length
        || b.friendCount - a.friendCount
        || a.name.localeCompare(b.name)
    );

    return {
        games,
        totalActivePlayers: uniquePlayers.size,
        friendsPlaying: uniqueFriends.size
    };
}

function ServerPulseInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const [mode, setMode] = useState<PulseMode>("pulse");
    const [selectedGuildId, setSelectedGuildId] = useState<string>(() => pickInitialGuildId());
    const [lobbyFilter, setLobbyFilter] = useState<LobbyFilter>("all");
    const [lobbyQuery, setLobbyQuery] = useState("");
    const [selectedGameKey, setSelectedGameKey] = useState<string | null>(null);
    const [nowMs, setNowMs] = useState<number>(() => Date.now());

    useEffect(() => {
        const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        void concealKey;
        if (selectedGuildId && isHiddenGuild(selectedGuildId)) {
            setSelectedGuildId("");
        }
    }, [concealKey, selectedGuildId]);

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; target?: unknown; }>;
            if (detail?.view === "serverPulse" && typeof detail.target === "string" && detail.target.length > 0) {
                if (isHiddenGuild(detail.target)) return;
                setMode("pulse");
                setSelectedGuildId(detail.target);
            }
        };
        window.addEventListener("ewog:einbox-select", onSelect);
        return () => window.removeEventListener("ewog:einbox-select", onSelect);
    }, []);

    const liveStores = useMemo(
        () => [
            GuildStore,
            GuildMemberStore,
            GuildMemberCountStore,
            PresenceStore,
            VoiceStateStore,
            ChannelStore,
            UserStore,
            RelationshipStore,
            SelectedGuildStore
        ].filter(Boolean),
        []
    );

    const storeFingerprint = useStateFromStores(
        liveStores,
        () => {
            const guildCount = GuildStore.getGuildCount();
            const memberVersion = GuildMemberStore.getMemberVersion();
            const voiceVersion = VoiceStateStore.getVoiceStateVersion();
            const userVersion = UserStore.getUserStoreVersion();
            const friendIds = RelationshipStore.getFriendIDs();
            const onlineCount = selectedGuildId ? (GuildMemberCountStore.getOnlineCount(selectedGuildId) || 0) : 0;
            const memberCount = selectedGuildId ? (GuildMemberCountStore.getMemberCount(selectedGuildId) || 0) : 0;

            const pState = PresenceStore.getState();
            let presenceHash = 2166136261;
            const statusEntries = Object.entries(pState.statuses);
            for (const [uid, st] of statusEntries) {
                presenceHash = mixHash(presenceHash, uid);
                presenceHash = mixHash(presenceHash, st);
            }
            const activityEntries = Object.entries(pState.activities);
            for (const [uid, acts] of activityEntries) {
                if (!acts.length) continue;
                presenceHash = mixHash(presenceHash, uid);
                for (const act of acts) {
                    if (act.name) presenceHash = mixHash(presenceHash, act.name);
                }
            }
            const clientKeysCount = Object.keys(pState.clientStatuses).length;

            return `${selectedGuildId}|${guildCount}|${memberVersion}|${voiceVersion}|${userVersion}|${friendIds.length}|${onlineCount}|${memberCount}|${presenceHash}|${clientKeysCount}`;
        },
        [selectedGuildId]
    );

    const guildOptions = useMemo<GuildSelectOption[]>(() => {
        void storeFingerprint;
        void concealKey;
        return GuildStore.getGuildsArray()
            .filter(g => !isHiddenGuild(g.id))
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(g => {
                const count = GuildMemberCountStore.getMemberCount(g.id) || GuildMemberStore.getMembers(g.id).length;
                return {
                    value: g.id,
                    label: count > 0 ? `${g.name} (${count.toLocaleString()})` : g.name
                };
            });
    }, [storeFingerprint, concealKey]);

    const effectiveGuildId = useMemo(() => {
        void concealKey;
        if (selectedGuildId && !isHiddenGuild(selectedGuildId) && GuildStore.getGuild(selectedGuildId)) return selectedGuildId;
        return guildOptions[0]?.value ?? "";
    }, [selectedGuildId, guildOptions, concealKey]);

    const friendSet = useMemo(() => {
        void storeFingerprint;
        void concealKey;
        return new Set<string>(RelationshipStore.getFriendIDs().filter(id => !isHiddenUser(id)));
    }, [storeFingerprint, concealKey]);

    const pulseData = useMemo(() => {
        void storeFingerprint;
        void concealKey;
        return buildServerPulseData(effectiveGuildId, friendSet, lang);
    }, [effectiveGuildId, friendSet, lang, storeFingerprint, concealKey]);

    const lobbyData = useMemo(() => {
        void storeFingerprint;
        void concealKey;
        return buildGlobalLobbyData(friendSet, lang);
    }, [friendSet, lang, storeFingerprint, concealKey]);

    const filteredLobbyGames = useMemo(() => {
        const needle = lobbyQuery.trim().toLowerCase();
        const result: GameGroup[] = [];

        for (const group of lobbyData.games) {
            if (lobbyFilter === "games" && !isGameActivity(group.activityType)) continue;
            const players = lobbyFilter === "friends"
                ? group.players.filter(p => p.isFriend)
                : group.players;
            if (players.length === 0) continue;

            if (needle) {
                const gameMatches = group.name.toLowerCase().includes(needle);
                const matchingPlayers = gameMatches
                    ? players
                    : players.filter(p =>
                        p.displayName.toLowerCase().includes(needle)
                        || p.username.toLowerCase().includes(needle)
                        || p.serverNames.some(s => s.toLowerCase().includes(needle))
                    );
                if (matchingPlayers.length === 0) continue;
                result.push({
                    ...group,
                    players: matchingPlayers,
                    friendCount: matchingPlayers.filter(p => p.isFriend).length,
                    voiceCount: matchingPlayers.filter(p => Boolean(p.voiceChannelId)).length
                });
            } else {
                result.push({
                    ...group,
                    players,
                    friendCount: players.filter(p => p.isFriend).length,
                    voiceCount: players.filter(p => Boolean(p.voiceChannelId)).length
                });
            }
        }
        return result;
    }, [lobbyData.games, lobbyFilter, lobbyQuery]);

    const activeLobbyGame = useMemo(() => {
        if (filteredLobbyGames.length === 0) return null;
        if (selectedGameKey) {
            const match = filteredLobbyGames.find(g => g.key === selectedGameKey);
            if (match) return match;
        }
        return filteredLobbyGames[0];
    }, [filteredLobbyGames, selectedGameKey]);

    const jumpToChannel = (guildId: string | null, channelId: string) => {
        NavigationRouter.transitionTo(`/channels/${guildId ?? "@me"}/${channelId}`);
    };

    const openGameInLobby = (gameKey: string) => {
        setSelectedGameKey(gameKey);
        setLobbyFilter("all");
        setLobbyQuery("");
        setMode("lobby");
    };

    const boostTier = pulseData.guild?.premiumTier ?? 0;
    const boostCount = pulseData.guild?.premiumSubscriberCount ?? 0;
    const guildIconUrl = pulseData.guild?.icon
        ? IconUtils.getGuildIconURL({ id: pulseData.guild.id, icon: pulseData.guild.icon, size: 128, canAnimate: true })
        : undefined;

    const totalInVoice = pulseData.voiceChannels.reduce((acc, ch) => acc + ch.members.length, 0);
    const totalPlayingInGuild = pulseData.topGames.reduce((acc, g) => acc + g.players.length, 0);

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="💓"
                color="#10b981"
                title={t("Server Pulse & Game Lobby", "Sunucu Nabzı ve Oyun Lobisi", lang)}
                subtitle={t(
                    "Live server health, client platforms, voice activity, and who is playing what right now",
                    "Canlı sunucu sağlığı, cihaz dağılımı, ses etkinliği ve şu an kimin ne oynadığı",
                    lang
                )}
            />

            <div className={cl("scroll")}>
                <div className={cl("toolbar")}>
                    <div className={cl("mode-tabs")}>
                        <Clickable
                            className={cl("mode-tab", { selected: mode === "pulse" })}
                            onClick={() => setMode("pulse")}
                        >
                            <span>💓 {t("Server Pulse", "Sunucu Nabzı", lang)}</span>
                            <span className={cl("count-pill")}>{guildOptions.length}</span>
                        </Clickable>
                        <Clickable
                            className={cl("mode-tab", { selected: mode === "lobby" })}
                            onClick={() => setMode("lobby")}
                        >
                            <span>🎮 {t("Game Lobby Finder", "Kim Ne Oynuyor?", lang)}</span>
                            <span className={cl("count-pill")}>{lobbyData.totalActivePlayers}</span>
                        </Clickable>
                    </div>

                    {mode === "pulse" && guildOptions.length > 0 ? (
                        <div className={cl("picker-wrap")}>
                            <Select
                                options={guildOptions}
                                isSelected={(val: unknown) => val === effectiveGuildId}
                                select={(val: unknown) => {
                                    if (typeof val === "string") setSelectedGuildId(val);
                                }}
                                serialize={(val: unknown) => String(val)}
                            />
                        </div>
                    ) : null}
                </div>

                {mode === "pulse" ? (
                    pulseData.guild ? (
                        <>
                            <div className={cl("guild-banner")}>
                                <div className={cl("guild-identity")}>
                                    {guildIconUrl ? (
                                        <img
                                            className={cl("guild-icon")}
                                            src={guildIconUrl}
                                            alt={pulseData.guild.name}
                                        />
                                    ) : (
                                        <div className={cl("guild-acronym")}>
                                            {getGuildAcronym(pulseData.guild)}
                                        </div>
                                    )}
                                    <div className={cl("guild-meta")}>
                                        <div className={cl("guild-name")}>{pulseData.guild.name}</div>
                                        <div className={cl("guild-badges")}>
                                            <span className={cl("badge", "badge-boost")}>
                                                ✦ {t(`Boost Tier ${boostTier}`, `Takviye Seviye ${boostTier}`, lang)} · {boostCount} {t("boosts", "takviye", lang)}
                                            </span>
                                            <span className={cl("badge")}>
                                                {t(
                                                    `${pulseData.statuses.cachedCount.toLocaleString()} cached members`,
                                                    `${pulseData.statuses.cachedCount.toLocaleString()} önbellekteki üye`,
                                                    lang
                                                )}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    variant="secondary"
                                    onClick={() => NavigationRouter.transitionToGuild(pulseData.guild ? pulseData.guild.id : "")}
                                >
                                    {t("Open Server", "Sunucuya Git", lang)}
                                </Button>
                            </div>

                            <div className={cl("stats-grid")}>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Total Members", "Toplam Üye", lang)}</span>
                                    <span className={cl("stat-value")}>{pulseData.statuses.total.toLocaleString()}</span>
                                    <span className={cl("stat-sub")}>
                                        {t("Server directory count", "Sunucu üye sayısı", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Active Now", "Şu An Aktif", lang)}</span>
                                    <span className={cl("stat-value", "val-green")}>
                                        {(pulseData.statuses.online + pulseData.statuses.idle + pulseData.statuses.dnd).toLocaleString()}
                                    </span>
                                    <span className={cl("stat-sub")}>
                                        {formatPercent(
                                            pulseData.statuses.online + pulseData.statuses.idle + pulseData.statuses.dnd,
                                            pulseData.statuses.total
                                        )} {t("of server", "sunucu oranı", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("In Voice", "Seste", lang)}</span>
                                    <span className={cl("stat-value", "val-cyan")}>{totalInVoice}</span>
                                    <span className={cl("stat-sub")}>
                                        {pulseData.voiceChannels.length} {t("active channels", "aktif kanal", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Playing / Apps", "Oyun / Uygulama", lang)}</span>
                                    <span className={cl("stat-value", "val-amber")}>{totalPlayingInGuild}</span>
                                    <span className={cl("stat-sub")}>
                                        {pulseData.topGames.length} {t("distinct titles", "farklı etkinlik", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Boost Level", "Takviye Seviyesi", lang)}</span>
                                    <span className={cl("stat-value", "val-pink")}>
                                        {t(`Tier ${boostTier}`, `Seviye ${boostTier}`, lang)}
                                    </span>
                                    <span className={cl("stat-sub")}>
                                        {boostCount} {t("boosters", "takviyeci", lang)}
                                    </span>
                                </div>
                            </div>

                            <div className={cl("two-col")}>
                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            {t("Presence Breakdown", "Çevrimiçi Durum Dağılımı", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {pulseData.statuses.total.toLocaleString()} {t("members", "üye", lang)}
                                        </span>
                                    </div>
                                    <div className={cl("bar-track")}>
                                        {pulseData.statuses.online > 0 ? (
                                            <div
                                                className={cl("bar-seg", "seg-online")}
                                                style={{ width: `${(pulseData.statuses.online / Math.max(1, pulseData.statuses.total)) * 100}%` }}
                                            />
                                        ) : null}
                                        {pulseData.statuses.idle > 0 ? (
                                            <div
                                                className={cl("bar-seg", "seg-idle")}
                                                style={{ width: `${(pulseData.statuses.idle / Math.max(1, pulseData.statuses.total)) * 100}%` }}
                                            />
                                        ) : null}
                                        {pulseData.statuses.dnd > 0 ? (
                                            <div
                                                className={cl("bar-seg", "seg-dnd")}
                                                style={{ width: `${(pulseData.statuses.dnd / Math.max(1, pulseData.statuses.total)) * 100}%` }}
                                            />
                                        ) : null}
                                        {pulseData.statuses.offline > 0 ? (
                                            <div
                                                className={cl("bar-seg", "seg-offline")}
                                                style={{ width: `${(pulseData.statuses.offline / Math.max(1, pulseData.statuses.total)) * 100}%` }}
                                            />
                                        ) : null}
                                    </div>
                                    <div className={cl("legend-grid")}>
                                        <div className={cl("legend-item")}>
                                            <span className={cl("legend-left")}>
                                                <span className={cl("dot")} style={{ backgroundColor: "#23a55a" }} />
                                                <span>{t("Online", "Çevrimiçi", lang)}</span>
                                            </span>
                                            <span className={cl("legend-val")}>
                                                {pulseData.statuses.online.toLocaleString()} ({formatPercent(pulseData.statuses.online, pulseData.statuses.total)})
                                            </span>
                                        </div>
                                        <div className={cl("legend-item")}>
                                            <span className={cl("legend-left")}>
                                                <span className={cl("dot")} style={{ backgroundColor: "#f0b232" }} />
                                                <span>{t("Idle", "Boşta", lang)}</span>
                                            </span>
                                            <span className={cl("legend-val")}>
                                                {pulseData.statuses.idle.toLocaleString()} ({formatPercent(pulseData.statuses.idle, pulseData.statuses.total)})
                                            </span>
                                        </div>
                                        <div className={cl("legend-item")}>
                                            <span className={cl("legend-left")}>
                                                <span className={cl("dot")} style={{ backgroundColor: "#f23f43" }} />
                                                <span>{t("Do Not Disturb", "Rahatsız Etmeyin", lang)}</span>
                                            </span>
                                            <span className={cl("legend-val")}>
                                                {pulseData.statuses.dnd.toLocaleString()} ({formatPercent(pulseData.statuses.dnd, pulseData.statuses.total)})
                                            </span>
                                        </div>
                                        <div className={cl("legend-item")}>
                                            <span className={cl("legend-left")}>
                                                <span className={cl("dot")} style={{ backgroundColor: "#64748b" }} />
                                                <span>{t("Offline", "Çevrimdışı", lang)}</span>
                                            </span>
                                            <span className={cl("legend-val")}>
                                                {pulseData.statuses.offline.toLocaleString()} ({formatPercent(pulseData.statuses.offline, pulseData.statuses.total)})
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            {t("Client Platform Breakdown", "Cihaz Platform Dağılımı", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {pulseData.platforms.activeUsers.toLocaleString()} {t("detected", "tespit", lang)}
                                        </span>
                                    </div>
                                    <div className={cl("platform-list")}>
                                        {[
                                            {
                                                key: "desktop",
                                                label: t("Desktop", "Masaüstü", lang),
                                                icon: "🖥️",
                                                count: pulseData.platforms.desktop,
                                                fill: "fill-desktop"
                                            },
                                            {
                                                key: "mobile",
                                                label: t("Mobile", "Mobil", lang),
                                                icon: "📱",
                                                count: pulseData.platforms.mobile,
                                                fill: "fill-mobile"
                                            },
                                            {
                                                key: "web",
                                                label: t("Web Browser", "Web Tarayıcı", lang),
                                                icon: "🌐",
                                                count: pulseData.platforms.web,
                                                fill: "fill-web"
                                            }
                                        ].map(item => {
                                            const denom = Math.max(1, pulseData.platforms.activeUsers);
                                            const pct = Math.min(100, Math.round((item.count / denom) * 100));
                                            return (
                                                <div key={item.key} className={cl("platform-row")}>
                                                    <div className={cl("platform-top")}>
                                                        <span>{item.icon} {item.label}</span>
                                                        <span className={cl("legend-val")}>
                                                            {item.count.toLocaleString()} ({formatPercent(item.count, pulseData.platforms.activeUsers)})
                                                        </span>
                                                    </div>
                                                    <div className={cl("platform-bar")}>
                                                        <div
                                                            className={cl("platform-fill", item.fill)}
                                                            style={{ width: `${pct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className={cl("note")}>
                                        {t(
                                            "Members online on multiple devices simultaneously are counted in each active platform.",
                                            "Aynı anda birden fazla cihazda çevrimiçi olan üyeler her aktif platformda sayılır.",
                                            lang
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        🎮 {t("Top Games & Apps Currently Played", "Sunucuda Şu An En Çok Oynanan Oyunlar ve Uygulamalar", lang)}
                                    </span>
                                    <span className={cl("card-sub")}>
                                        {t("Click any card to view players in Lobby Finder", "Oyuncuları görmek için karta tıkla", lang)}
                                    </span>
                                </div>
                                {pulseData.topGames.length === 0 ? (
                                    <div className={cl("empty")}>
                                        {t(
                                            "No visible games or applications detected in this server right now.",
                                            "Bu sunucuda şu an görünür bir oyun veya uygulama etkinliği yok.",
                                            lang
                                        )}
                                    </div>
                                ) : (
                                    <div className={cl("game-grid")}>
                                        {pulseData.topGames.slice(0, 16).map((game, idx) => (
                                            <Clickable
                                                key={game.key}
                                                className={cl("game-card")}
                                                onClick={() => openGameInLobby(game.key)}
                                            >
                                                <div className={cl("game-top")}>
                                                    <div className={cl("game-name")}>
                                                        <span className={cl("game-rank")}>#{idx + 1}</span>
                                                        {game.name}
                                                    </div>
                                                    <span className={cl("game-type")}>
                                                        {activityTypeLabel(game.activityType, lang)}
                                                    </span>
                                                </div>
                                                <div className={cl("game-footer")}>
                                                    <div className={cl("avatar-stack")}>
                                                        {game.players.slice(0, 5).map(p => (
                                                            <img
                                                                key={p.userId}
                                                                className={cl("stack-img")}
                                                                src={p.avatarUrl}
                                                                alt={p.displayName}
                                                                title={p.displayName}
                                                            />
                                                        ))}
                                                        {game.players.length > 5 ? (
                                                            <span className={cl("stack-more")}>
                                                                +{game.players.length - 5}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    <span className={cl("count-pill")}>
                                                        {game.players.length} {t(game.players.length === 1 ? "player" : "players", "kişi", lang)}
                                                    </span>
                                                </div>
                                            </Clickable>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        🔊 {t("Active Voice Channels", "Aktif Ses Kanalları", lang)}
                                    </span>
                                    <span className={cl("card-sub")}>
                                        {pulseData.voiceChannels.length} {t("channels", "kanal", lang)} · {totalInVoice} {t("participants", "katılımcı", lang)}
                                    </span>
                                </div>
                                {pulseData.voiceChannels.length === 0 ? (
                                    <div className={cl("empty")}>
                                        {t(
                                            "Nobody is in a voice channel on this server right now.",
                                            "Bu sunucuda şu an ses kanallarında kimse yok.",
                                            lang
                                        )}
                                    </div>
                                ) : (
                                    <div className={cl("voice-list")}>
                                        {pulseData.voiceChannels.map(vc => (
                                            <div key={vc.channelId} className={cl("voice-card")}>
                                                <div className={cl("voice-head")}>
                                                    <div className={cl("voice-name")}>
                                                        <span>🔊 {vc.name}</span>
                                                        <span className={cl("count-pill")}>{vc.members.length}</span>
                                                        {vc.streamingCount > 0 ? (
                                                            <span className={cl("badge", "badge-stream")}>
                                                                📺 {vc.streamingCount} {t("LIVE", "YAYIN", lang)}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    <Button
                                                        size="small"
                                                        variant="secondary"
                                                        onClick={() => jumpToChannel(vc.guildId, vc.channelId)}
                                                    >
                                                        {t("Jump to Voice", "Sese Git", lang)}
                                                    </Button>
                                                </div>
                                                <div className={cl("voice-members")}>
                                                    {vc.members.map(m => (
                                                        <Clickable
                                                            key={m.userId}
                                                            className={cl("voice-chip")}
                                                            onClick={() => openUserProfile(m.userId)}
                                                        >
                                                            <img
                                                                className={cl("chip-avatar")}
                                                                src={m.avatarUrl}
                                                                alt={m.displayName}
                                                            />
                                                            <span>{m.displayName}</span>
                                                            {m.streaming ? <span>📺</span> : null}
                                                            {m.video ? <span>📷</span> : null}
                                                            {m.muted ? <span>🔇</span> : null}
                                                        </Clickable>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className={cl("empty")}>
                            {t("No servers available to inspect.", "İncelenecek sunucu bulunamadı.", lang)}
                        </div>
                    )
                ) : (
                    <>
                        <div className={cl("stats-grid")}>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>{t("Active Titles", "Aktif Oyun / Uygulama", lang)}</span>
                                <span className={cl("stat-value", "val-amber")}>{lobbyData.games.length}</span>
                                <span className={cl("stat-sub")}>
                                    {t("Across friends & servers", "Arkadaşlar ve sunucular genelinde", lang)}
                                </span>
                            </div>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>{t("Total Playing", "Toplam Aktif Kişi", lang)}</span>
                                <span className={cl("stat-value", "val-green")}>{lobbyData.totalActivePlayers}</span>
                                <span className={cl("stat-sub")}>
                                    {t("Unique people online", "Tekil aktif kullanıcı", lang)}
                                </span>
                            </div>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>{t("Friends Playing", "Oynayan Arkadaşlar", lang)}</span>
                                <span className={cl("stat-value", "val-cyan")}>{lobbyData.friendsPlaying}</span>
                                <span className={cl("stat-sub")}>
                                    {t("Ready to squad up", "Lobiye hazır", lang)}
                                </span>
                            </div>
                        </div>

                        <div className={cl("card")}>
                            <div className={cl("filter-row")}>
                                <div className={cl("chip-group")}>
                                    <Clickable
                                        className={cl("filter-chip", { "chip-active": lobbyFilter === "all" })}
                                        onClick={() => setLobbyFilter("all")}
                                    >
                                        {t("All Games & Apps", "Tüm Oyunlar ve Uygulamalar", lang)}
                                    </Clickable>
                                    <Clickable
                                        className={cl("filter-chip", { "chip-active": lobbyFilter === "games" })}
                                        onClick={() => setLobbyFilter("games")}
                                    >
                                        {t("Games Only", "Sadece Oyunlar", lang)}
                                    </Clickable>
                                    <Clickable
                                        className={cl("filter-chip", { "chip-active": lobbyFilter === "friends" })}
                                        onClick={() => setLobbyFilter("friends")}
                                    >
                                        {t("Friends Only", "Sadece Arkadaşlar", lang)}
                                    </Clickable>
                                </div>
                                <div className={cl("search-wrap")}>
                                    <TextInput
                                        value={lobbyQuery}
                                        onChange={setLobbyQuery}
                                        placeholder={t(
                                            "Search game, friend, or server...",
                                            "Oyun, arkadaş veya sunucu ara...",
                                            lang
                                        )}
                                    />
                                </div>
                            </div>

                            {filteredLobbyGames.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t(
                                        "No matching games or players found right now.",
                                        "Şu an eşleşen bir oyun veya oyuncu bulunamadı.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("game-grid")}>
                                    {filteredLobbyGames.slice(0, 32).map((game, idx) => {
                                        const isSelected = activeLobbyGame?.key === game.key;
                                        return (
                                            <Clickable
                                                key={game.key}
                                                className={cl("game-card", { "game-active": isSelected })}
                                                onClick={() => setSelectedGameKey(game.key)}
                                            >
                                                <div className={cl("game-top")}>
                                                    <div className={cl("game-name")}>
                                                        <span className={cl("game-rank")}>#{idx + 1}</span>
                                                        {game.name}
                                                    </div>
                                                    <span className={cl("game-type")}>
                                                        {activityTypeLabel(game.activityType, lang)}
                                                    </span>
                                                </div>
                                                <div className={cl("game-footer")}>
                                                    <div className={cl("guild-badges")}>
                                                        <span className={cl("count-pill")}>
                                                            {game.players.length} {t("playing", "kişi", lang)}
                                                        </span>
                                                        {game.friendCount > 0 ? (
                                                            <span className={cl("badge", "badge-friend")}>
                                                                ★ {game.friendCount} {t(game.friendCount === 1 ? "friend" : "friends", "arkadaş", lang)}
                                                            </span>
                                                        ) : null}
                                                        {game.voiceCount > 0 ? (
                                                            <span className={cl("badge", "badge-voice")}>
                                                                🔊 {game.voiceCount}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            </Clickable>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {activeLobbyGame ? (
                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        🕹️ {activeLobbyGame.name} · {activeLobbyGame.players.length} {t("online right now", "kişi şu an oynuyor", lang)}
                                    </span>
                                    <span className={cl("card-sub")}>
                                        {activityTypeLabel(activeLobbyGame.activityType, lang)}
                                    </span>
                                </div>
                                <div className={cl("player-list")}>
                                    {activeLobbyGame.players.map(player => {
                                        const elapsed = formatElapsed(player.startedAtMs, nowMs, lang);
                                        const firstServer = player.serverNames[0] ?? null;
                                        const extraServers = Math.max(0, player.serverNames.length - 1);
                                        return (
                                            <div key={player.userId} className={cl("player-row")}>
                                                <div className={cl("player-main")}>
                                                    <div className={cl("avatar-box")}>
                                                        <img
                                                            className={cl("player-avatar")}
                                                            src={player.avatarUrl}
                                                            alt={player.displayName}
                                                        />
                                                        <span
                                                            className={cl("status-dot")}
                                                            style={{ backgroundColor: statusColor(player.status) }}
                                                        />
                                                    </div>
                                                    <div className={cl("player-info")}>
                                                        <div className={cl("player-name-row")}>
                                                            <span className={cl("player-name")}>{player.displayName}</span>
                                                            <span className={cl("player-handle")}>@{player.username}</span>
                                                            {player.isFriend ? (
                                                                <span className={cl("badge", "badge-friend")}>
                                                                    {t("Friend", "Arkadaş", lang)}
                                                                </span>
                                                            ) : null}
                                                            {firstServer ? (
                                                                <span
                                                                    className={cl("badge")}
                                                                    title={player.serverNames.join(", ")}
                                                                >
                                                                    {firstServer}{extraServers > 0 ? ` +${extraServers}` : ""}
                                                                </span>
                                                            ) : null}
                                                            {elapsed ? (
                                                                <span className={cl("badge")}>
                                                                    ⏱ {elapsed}
                                                                </span>
                                                            ) : null}
                                                            {player.voiceChannelId ? (
                                                                <span className={cl("badge", "badge-voice")}>
                                                                    🔊 {player.voiceChannelName}
                                                                    {player.voiceGuildName ? ` · ${player.voiceGuildName}` : ""}
                                                                </span>
                                                            ) : null}
                                                            {player.streaming ? (
                                                                <span className={cl("badge", "badge-stream")}>
                                                                    📺 {t("LIVE", "YAYIN", lang)}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                        {player.details ? (
                                                            <div className={cl("player-detail")}>{player.details}</div>
                                                        ) : null}
                                                    </div>
                                                </div>

                                                <div className={cl("player-actions")}>
                                                    <Button
                                                        size="small"
                                                        variant="secondary"
                                                        onClick={() => openUserProfile(player.userId)}
                                                    >
                                                        {t("Profile", "Profil", lang)}
                                                    </Button>
                                                    {player.voiceChannelId ? (
                                                        <Button
                                                            size="small"
                                                            variant="primary"
                                                            onClick={() => jumpToChannel(player.voiceGuildId, player.voiceChannelId ?? "")}
                                                        >
                                                            {t("Jump to Voice", "Sese Git", lang)}
                                                        </Button>
                                                    ) : null}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </div>
    );
}

export const ServerPulseView = ErrorBoundary.wrap(ServerPulseInner);
