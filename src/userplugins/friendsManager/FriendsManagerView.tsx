import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenTarget, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import {
    getUserNotifyOverride,
    jumpTo,
    settings as reportsSettings,
    setUserNotifyOverride,
    useInbox,
    type UserNotifyOverride
} from "@userplugins/reportsHub/store";
import { toggleWatchedUser, useWatchedUserIds } from "@userplugins/watchlistAlerts";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openPrivateChannel, openUserProfile } from "@utils/discord";
import {
    ChannelStore,
    Clickable,
    GuildMemberStore,
    GuildStore,
    IconUtils,
    moment,
    PresenceStore,
    React,
    RelationshipStore,
    showToast,
    TextInput,
    Tooltip,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

const cl = classNameFactory("vc-efriends-");
const USER_OVERRIDES_KEY: ["userOverrides"] = ["userOverrides"];
const PAGE_SIZE = 60;

const RELATIONSHIP_TYPE = {
    PENDING_INCOMING: 3,
    PENDING_OUTGOING: 4
} as const;

type ModeTab = "friends" | "pending" | "blocked";
type FriendFilter = "all" | "online" | "voice" | "noMutual" | "watchlist" | "vip" | "muted";
type FriendSort = "oldest" | "newest" | "online" | "mostMutual" | "leastMutual" | "name";

interface MutualGuildInfo {
    id: string;
    name: string;
    iconUrl: string | null;
}

interface RelationRecord {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    status: string;
    statusRank: number;
    activityLabel: string | null;
    voiceChannelId: string | null;
    voiceChannelName: string | null;
    voiceGuildId: string | null;
    voiceGuildName: string | null;
    streaming: boolean;
    friendSince: string | null;
    friendSinceMs: number | null;
    dmChannelId: string | null;
    mutualGuilds: MutualGuildInfo[];
    watched: boolean;
    notifyMode: UserNotifyOverride | "default";
    reportCount: number;
    searchBlob: string;
}

export interface FriendsManagerViewProps {
    onInspect?: (userId: string) => void;
}

function getLiveStores() {
    return [
        RelationshipStore,
        UserStore,
        PresenceStore,
        VoiceStateStore,
        GuildStore,
        GuildMemberStore,
        ChannelStore
    ].filter(Boolean);
}

function mixHash(hash: number, value: string): number {
    let h = hash;
    for (let i = 0; i < value.length; i++) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function statusRankOf(status: string): number {
    switch (status) {
        case "online": return 3;
        case "idle": return 2;
        case "dnd": return 1;
        default: return 0;
    }
}

function statusMeta(status: string, lang: EwogLanguage): { label: string; color: string; } {
    switch (status) {
        case "online": return { label: t("Online", "Çevrimiçi", lang), color: "#23a55a" };
        case "idle": return { label: t("Idle", "Boşta", lang), color: "#f0b232" };
        case "dnd": return { label: t("Do Not Disturb", "Rahatsız Etmeyin", lang), color: "#f23f43" };
        default: return { label: t("Offline", "Çevrimdışı", lang), color: "#80848e" };
    }
}

function formatFriendshipDuration(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const days = Math.floor(safe / 86_400_000);
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const remDays = days % 30;
    const parts: string[] = [];
    if (years > 0) parts.push(t(`${years}y`, `${years} yıl`, lang));
    if (months > 0) parts.push(t(`${months}mo`, `${months} ay`, lang));
    if (remDays > 0 || parts.length === 0) parts.push(t(`${remDays}d`, `${remDays} gün`, lang));
    return parts.slice(0, 2).join(" ");
}

function collectRelationshipIds(): {
    friendIds: string[];
    incomingIds: string[];
    outgoingIds: string[];
    blockedIds: string[];
} {
    const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
    const blockedIds = RelationshipStore?.getBlockedIDs?.() ?? [];
    const incomingIds: string[] = [];
    const outgoingIds: string[] = [];
    const mutable = RelationshipStore?.getMutableRelationships?.();
    if (mutable instanceof Map) {
        for (const [id, relType] of mutable) {
            if (relType === RELATIONSHIP_TYPE.PENDING_INCOMING) incomingIds.push(id);
            else if (relType === RELATIONSHIP_TYPE.PENDING_OUTGOING) outgoingIds.push(id);
        }
    }
    return { friendIds, incomingIds, outgoingIds, blockedIds };
}

function computeStoresFingerprint(): string {
    try {
        const { friendIds, incomingIds, outgoingIds, blockedIds } = collectRelationshipIds();
        const relVersion = RelationshipStore?.getVersion?.() ?? 0;
        const guildCount = GuildStore?.getGuildCount?.() ?? 0;
        const memberVersion = GuildMemberStore?.getMemberVersion?.() ?? 0;

        let h1 = 2166136261;
        let h2 = 5381;

        const feedUser = (id: string, includeSince: boolean) => {
            const user = UserStore?.getUser?.(id);
            const status = PresenceStore?.getStatus?.(id) ?? "offline";
            const acts = PresenceStore?.getActivities?.(id);
            const act = acts?.find(a => a.type === 0 || a.type === 1 || a.type === 2 || a.type === 3) ?? acts?.[0];
            const voice = VoiceStateStore?.getVoiceStateForUser?.(id);
            const dm = ChannelStore?.getDMFromUserId?.(id) ?? "";
            const since = includeSince ? (RelationshipStore?.getSince?.(id) ?? "") : "";
            const token = `${id}|${user?.globalName ?? ""}|${user?.username ?? ""}|${user?.avatar ?? ""}|${status}|${act?.name ?? ""}|${act?.details ?? ""}|${voice?.channelId ?? ""}|${voice?.selfStream ? "1" : "0"}|${dm}|${since}`;
            h1 = mixHash(h1, token);
            h2 = ((h2 << 5) + h2 + h1) >>> 0;
        };

        for (const id of friendIds) feedUser(id, true);
        for (const id of incomingIds) feedUser(id, false);
        for (const id of outgoingIds) feedUser(id, false);
        for (const id of blockedIds) feedUser(id, false);

        return `${relVersion}:${guildCount}:${memberVersion}:${friendIds.length}:${incomingIds.length}:${outgoingIds.length}:${blockedIds.length}:${h1.toString(36)}:${h2.toString(36)}`;
    } catch {
        return "err";
    }
}

function buildRelationRecord(
    id: string,
    includeSince: boolean,
    guilds: { id: string; name: string; iconUrl: string | null; }[],
    watchedSet: Set<string>,
    reportCounts: Map<string, number>
): RelationRecord {
    const user = UserStore?.getUser?.(id);
    const displayName = user?.globalName ?? user?.username ?? `User ${id}`;
    const username = user?.username ? `@${user.username}` : id;
    const avatarUrl = user ? IconUtils.getUserAvatarURL(user, false, 64) : "";
    const status = PresenceStore?.getStatus?.(id) ?? "offline";
    const activities = PresenceStore?.getActivities?.(id) ?? [];
    const primaryActivity = activities.find(a => a.type === 0 || a.type === 1 || a.type === 2 || a.type === 3) ?? activities[0];
    const activityLabel = primaryActivity?.name
        ? (primaryActivity.details ? `${primaryActivity.name} — ${primaryActivity.details}` : primaryActivity.name)
        : null;

    const voice = VoiceStateStore?.getVoiceStateForUser?.(id);
    const voiceChannel = voice?.channelId ? ChannelStore?.getChannel?.(voice.channelId) : undefined;
    const voiceGuild = voiceChannel?.guild_id ? GuildStore?.getGuild?.(voiceChannel.guild_id) : undefined;

    const sinceRaw = includeSince ? (RelationshipStore?.getSince?.(id) ?? "") : "";
    const friendSince = sinceRaw.length > 0 ? sinceRaw : null;
    const parsedSince = friendSince ? Date.parse(friendSince) : NaN;
    const friendSinceMs = Number.isFinite(parsedSince) ? parsedSince : null;
    const dmChannelId = ChannelStore?.getDMFromUserId?.(id) ?? null;

    const mutualGuilds: MutualGuildInfo[] = [];
    for (const guild of guilds) {
        if (GuildMemberStore?.isMember?.(guild.id, id)) {
            mutualGuilds.push(guild);
        }
    }

    const searchParts = [
        displayName,
        username,
        id,
        voiceChannel?.name ?? "",
        voiceGuild?.name ?? "",
        activityLabel ?? "",
        ...mutualGuilds.map(g => g.name)
    ];

    return {
        id,
        displayName,
        username,
        avatarUrl,
        status,
        statusRank: statusRankOf(status),
        activityLabel,
        voiceChannelId: voice?.channelId ?? null,
        voiceChannelName: voiceChannel?.name ?? null,
        voiceGuildId: voiceChannel?.guild_id ?? null,
        voiceGuildName: voiceGuild?.name ?? null,
        streaming: Boolean(voice?.selfStream),
        friendSince,
        friendSinceMs,
        dmChannelId,
        mutualGuilds,
        watched: watchedSet.has(id),
        notifyMode: getUserNotifyOverride(id),
        reportCount: reportCounts.get(id) ?? 0,
        searchBlob: searchParts.join(" ").toLowerCase()
    };
}

function inspectUser(userId: string, onInspect?: (id: string) => void): void {
    if (onInspect) onInspect(userId);
    else openUserProfile(userId);
}

function openDmForRecord(record: RelationRecord): void {
    if (record.dmChannelId) jumpTo(`/channels/@me/${record.dmChannelId}`);
    else void openPrivateChannel(record.id);
}

interface UserCardRowProps {
    record: RelationRecord;
    lang: EwogLanguage;
    showFriendshipSince: boolean;
    showNotifyControl: boolean;
    showDmButton: boolean;
    pendingBadge?: "incoming" | "outgoing";
    onInspect?: (userId: string) => void;
    onCycleNotify: (userId: string, current: UserNotifyOverride | "default") => void;
    onToggleWatch: (userId: string, currentlyWatched: boolean) => void;
}

function UserCardRow({
    record,
    lang,
    showFriendshipSince,
    showNotifyControl,
    showDmButton,
    pendingBadge,
    onInspect,
    onCycleNotify,
    onToggleWatch
}: UserCardRowProps) {
    const status = statusMeta(record.status, lang);
    const now = Date.now();
    const friendshipDuration = record.friendSinceMs !== null
        ? formatFriendshipDuration(now - record.friendSinceMs, lang)
        : null;
    const friendshipExactDate = record.friendSinceMs !== null
        ? moment(record.friendSinceMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")
        : null;

    const mutualTooltip = record.mutualGuilds.length > 0
        ? record.mutualGuilds.slice(0, 10).map(g => g.name).join(", ") +
            (record.mutualGuilds.length > 10
                ? ` (+${record.mutualGuilds.length - 10})`
                : "")
        : t("You do not share any servers with this user.", "Bu kullanıcı ile ortak sunucunuz yok.", lang);

    return (
        <div className={cl("row")}>
            <Clickable
                className={cl("avatar-wrap")}
                onClick={() => openUserProfile(record.id)}
            >
                {record.avatarUrl
                    ? <img className={cl("avatar")} src={record.avatarUrl} alt="" loading="lazy" />
                    : <div className={cl("avatar", "avatar-fallback")}>{record.displayName.slice(0, 1).toUpperCase()}</div>}
                <Tooltip text={status.label}>
                    {tooltipProps => (
                        <span
                            {...tooltipProps}
                            className={cl("status-dot")}
                            style={{ backgroundColor: status.color }}
                        />
                    )}
                </Tooltip>
            </Clickable>

            <div className={cl("main")}>
                <div className={cl("ident-row")}>
                    <Clickable className={cl("name")} onClick={() => openUserProfile(record.id)}>
                        {record.displayName}
                    </Clickable>
                    <span className={cl("handle")}>{record.username}</span>
                    <Clickable
                        className={cl("id-chip")}
                        onClick={() => void copyWithToast(record.id, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}
                    >
                        {record.id}
                    </Clickable>
                    {pendingBadge === "incoming" ? (
                        <span className={cl("pill", "pill-incoming")}>
                            {t("Incoming", "Gelen", lang)}
                        </span>
                    ) : pendingBadge === "outgoing" ? (
                        <span className={cl("pill", "pill-outgoing")}>
                            {t("Outgoing", "Giden", lang)}
                        </span>
                    ) : null}
                </div>

                <div className={cl("badges")}>
                    {showFriendshipSince && friendshipDuration && friendshipExactDate ? (
                        <Tooltip text={t(`Friends since ${friendshipExactDate}`, `Arkadaşlık başlangıcı: ${friendshipExactDate}`, lang)}>
                            {tooltipProps => (
                                <span {...tooltipProps} className={cl("pill", "pill-since")}>
                                    🤝 {friendshipDuration}
                                </span>
                            )}
                        </Tooltip>
                    ) : null}

                    <Tooltip text={mutualTooltip}>
                        {tooltipProps => (
                            <span
                                {...tooltipProps}
                                className={cl("pill", { "pill-warn": record.mutualGuilds.length === 0 })}
                            >
                                {record.mutualGuilds.length > 0
                                    ? t(
                                        `🌐 ${record.mutualGuilds.length} ${record.mutualGuilds.length === 1 ? "server" : "servers"}`,
                                        `🌐 ${record.mutualGuilds.length} sunucu`,
                                        lang
                                    )
                                    : t("🌐 No mutual servers", "🌐 Ortak sunucu yok", lang)}
                            </span>
                        )}
                    </Tooltip>

                    {record.voiceChannelId && record.voiceChannelName ? (
                        <Tooltip
                            text={record.voiceGuildName
                                ? t(`Click to jump: ${record.voiceGuildName} › #${record.voiceChannelName}`, `Gitmek için tıkla: ${record.voiceGuildName} › #${record.voiceChannelName}`, lang)
                                : t(`Click to jump to #${record.voiceChannelName}`, `#${record.voiceChannelName} kanalına gitmek için tıkla`, lang)}
                        >
                            {tooltipProps => (
                                <Clickable
                                    {...tooltipProps}
                                    className={cl("pill", "pill-voice")}
                                    onClick={() => {
                                        if (record.voiceChannelId) {
                                            jumpTo(record.voiceGuildId
                                                ? `/channels/${record.voiceGuildId}/${record.voiceChannelId}`
                                                : `/channels/@me/${record.voiceChannelId}`);
                                        }
                                    }}
                                >
                                    🔊 #{record.voiceChannelName}{record.streaming ? " · LIVE" : ""}
                                </Clickable>
                            )}
                        </Tooltip>
                    ) : null}

                    {record.activityLabel ? (
                        <span className={cl("pill", "pill-activity")} title={record.activityLabel}>
                            🎮 {record.activityLabel}
                        </span>
                    ) : null}

                    {record.reportCount > 0 ? (
                        <Tooltip
                            text={t(
                                `${record.reportCount} logged ReportsHub ${record.reportCount === 1 ? "report" : "reports"}`,
                                `${record.reportCount} kayıtlı ReportsHub raporu`,
                                lang
                            )}
                        >
                            {tooltipProps => (
                                <span {...tooltipProps} className={cl("pill", "pill-reports")}>
                                    📋 {record.reportCount}
                                </span>
                            )}
                        </Tooltip>
                    ) : null}
                </div>
            </div>

            <div className={cl("actions")}>
                <Button size="small" variant="secondary" onClick={() => inspectUser(record.id, onInspect)}>
                    {t("Inspect", "İncele", lang)}
                </Button>

                {showDmButton ? (
                    <Button size="small" variant="secondary" onClick={() => openDmForRecord(record)}>
                        DM
                    </Button>
                ) : null}

                <Tooltip
                    text={record.watched
                        ? t("Remove from Watchlist", "İzleme Listesinden Çıkar", lang)
                        : t("Add to Watchlist", "İzleme Listesine Ekle", lang)}
                >
                    {tooltipProps => (
                        <Button
                            {...tooltipProps}
                            size="small"
                            variant={record.watched ? "primary" : "secondary"}
                            onClick={() => onToggleWatch(record.id, record.watched)}
                            aria-label={t("Toggle Watchlist", "İzleme Listesini Değiştir", lang)}
                        >
                            👁️
                        </Button>
                    )}
                </Tooltip>

                {showNotifyControl ? (
                    <Tooltip
                        text={record.notifyMode === "always"
                            ? t("VIP Notify (Always notify) — click to mute", "VIP Bildirim (Her zaman bildir) — sessize almak için tıkla", lang)
                            : record.notifyMode === "muted"
                                ? t("Muted Notify — click to reset to default", "Sessiz Bildirim — varsayılana dönmek için tıkla", lang)
                                : t("Default Notify — click to set VIP", "Varsayılan Bildirim — VIP yapmak için tıkla", lang)}
                    >
                        {tooltipProps => (
                            <Button
                                {...tooltipProps}
                                size="small"
                                variant={record.notifyMode === "always"
                                    ? "primary"
                                    : record.notifyMode === "muted"
                                        ? "dangerSecondary"
                                        : "secondary"}
                                onClick={() => onCycleNotify(record.id, record.notifyMode)}
                            >
                                {record.notifyMode === "always"
                                    ? "⭐ VIP"
                                    : record.notifyMode === "muted"
                                        ? "🔕"
                                        : "🔔"}
                            </Button>
                        )}
                    </Tooltip>
                ) : null}
            </div>
        </div>
    );
}

function FriendsManagerInner({ onInspect }: FriendsManagerViewProps) {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const watchedIds = useWatchedUserIds();
    const allReports = useInbox(s => s.reports);
    const { userOverrides } = reportsSettings.use(USER_OVERRIDES_KEY);

    const [mode, setMode] = useState<ModeTab>("friends");
    const [filter, setFilter] = useState<FriendFilter>("all");
    const [sort, setSort] = useState<FriendSort>("oldest");
    const [query, setQuery] = useState("");
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

    useEffect(() => {
        setVisibleCount(PAGE_SIZE);
    }, [mode, filter, sort, query]);

    const stores = useMemo(getLiveStores, []);
    const fingerprint = useStateFromStores(stores, computeStoresFingerprint, []);

    const watchedSet = useMemo(() => new Set(watchedIds), [watchedIds]);

    const reportCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const r of allReports) {
            if (isHiddenTarget(r)) continue;
            const seen = new Set<string>();
            if (r.userId && !isHiddenUser(r.userId)) seen.add(r.userId);
            if (r.members) {
                for (const m of r.members) {
                    if (!isHiddenUser(m.id)) seen.add(m.id);
                }
            }
            for (const uid of seen) {
                counts.set(uid, (counts.get(uid) ?? 0) + 1);
            }
        }
        return counts;
    }, [allReports, concealKey]);

    const dataset = useMemo(() => {
        const { friendIds, incomingIds, outgoingIds, blockedIds } = collectRelationshipIds();
        const guilds = (GuildStore?.getGuildsArray?.() ?? []).map(g => ({
            id: g.id,
            name: g.name,
            iconUrl: g.icon ? (IconUtils.getGuildIconURL({ id: g.id, icon: g.icon, size: 64, canAnimate: false }) ?? null) : null
        }));

        const friends: RelationRecord[] = [];
        for (const id of friendIds) {
            if (isHiddenUser(id)) continue;
            friends.push(buildRelationRecord(id, true, guilds, watchedSet, reportCounts));
        }

        const incoming: RelationRecord[] = [];
        for (const id of incomingIds) {
            if (isHiddenUser(id)) continue;
            incoming.push(buildRelationRecord(id, false, guilds, watchedSet, reportCounts));
        }

        const outgoing: RelationRecord[] = [];
        for (const id of outgoingIds) {
            if (isHiddenUser(id)) continue;
            outgoing.push(buildRelationRecord(id, false, guilds, watchedSet, reportCounts));
        }

        const blocked: RelationRecord[] = [];
        for (const id of blockedIds) {
            if (isHiddenUser(id)) continue;
            blocked.push(buildRelationRecord(id, false, guilds, watchedSet, reportCounts));
        }

        let onlineCount = 0;
        let inVoiceCount = 0;
        let noMutualCount = 0;
        let watchlistCount = 0;
        let vipCount = 0;
        let mutedCount = 0;

        for (const f of friends) {
            if (f.status !== "offline") onlineCount++;
            if (f.voiceChannelId) inVoiceCount++;
            if (f.mutualGuilds.length === 0) noMutualCount++;
            if (f.watched) watchlistCount++;
            if (f.notifyMode === "always") vipCount++;
            else if (f.notifyMode === "muted") mutedCount++;
        }

        return {
            friends,
            incoming,
            outgoing,
            blocked,
            stats: {
                total: friends.length,
                online: onlineCount,
                voice: inVoiceCount,
                noMutual: noMutualCount,
                watchlist: watchlistCount,
                vip: vipCount,
                muted: mutedCount,
                incoming: incoming.length,
                outgoing: outgoing.length,
                blocked: blocked.length
            }
        };
    }, [fingerprint, concealKey, watchedSet, userOverrides, reportCounts]);

    const normalizedQuery = query.trim().toLowerCase();

    const filteredFriends = useMemo(() => {
        const filtered = dataset.friends.filter(f => {
            if (filter === "online" && f.status === "offline") return false;
            if (filter === "voice" && !f.voiceChannelId) return false;
            if (filter === "noMutual" && f.mutualGuilds.length > 0) return false;
            if (filter === "watchlist" && !f.watched) return false;
            if (filter === "vip" && f.notifyMode !== "always") return false;
            if (filter === "muted" && f.notifyMode !== "muted") return false;
            if (normalizedQuery && !f.searchBlob.includes(normalizedQuery)) return false;
            return true;
        });

        const locale = lang === "tr" ? "tr" : "en";
        filtered.sort((a, b) => {
            switch (sort) {
                case "oldest": {
                    const aMs = a.friendSinceMs ?? Number.POSITIVE_INFINITY;
                    const bMs = b.friendSinceMs ?? Number.POSITIVE_INFINITY;
                    return aMs - bMs || a.displayName.localeCompare(b.displayName, locale);
                }
                case "newest": {
                    const aMs = a.friendSinceMs ?? Number.NEGATIVE_INFINITY;
                    const bMs = b.friendSinceMs ?? Number.NEGATIVE_INFINITY;
                    return bMs - aMs || a.displayName.localeCompare(b.displayName, locale);
                }
                case "online": {
                    const aVoice = a.voiceChannelId ? 1 : 0;
                    const bVoice = b.voiceChannelId ? 1 : 0;
                    if (bVoice !== aVoice) return bVoice - aVoice;
                    if (b.statusRank !== a.statusRank) return b.statusRank - a.statusRank;
                    return a.displayName.localeCompare(b.displayName, locale);
                }
                case "mostMutual":
                    return b.mutualGuilds.length - a.mutualGuilds.length || a.displayName.localeCompare(b.displayName, locale);
                case "leastMutual":
                    return a.mutualGuilds.length - b.mutualGuilds.length || a.displayName.localeCompare(b.displayName, locale);
                case "name":
                    return a.displayName.localeCompare(b.displayName, locale);
            }
        });

        return filtered;
    }, [dataset.friends, filter, sort, normalizedQuery, lang]);

    const filteredIncoming = useMemo(() => {
        const list = normalizedQuery
            ? dataset.incoming.filter(r => r.searchBlob.includes(normalizedQuery))
            : dataset.incoming;
        return list.slice().sort((a, b) => a.displayName.localeCompare(b.displayName, lang === "tr" ? "tr" : "en"));
    }, [dataset.incoming, normalizedQuery, lang]);

    const filteredOutgoing = useMemo(() => {
        const list = normalizedQuery
            ? dataset.outgoing.filter(r => r.searchBlob.includes(normalizedQuery))
            : dataset.outgoing;
        return list.slice().sort((a, b) => a.displayName.localeCompare(b.displayName, lang === "tr" ? "tr" : "en"));
    }, [dataset.outgoing, normalizedQuery, lang]);

    const filteredBlocked = useMemo(() => {
        const list = normalizedQuery
            ? dataset.blocked.filter(r => r.searchBlob.includes(normalizedQuery))
            : dataset.blocked;
        return list.slice().sort((a, b) => a.displayName.localeCompare(b.displayName, lang === "tr" ? "tr" : "en"));
    }, [dataset.blocked, normalizedQuery, lang]);

    function handleToggleWatch(userId: string, currentlyWatched: boolean) {
        toggleWatchedUser(userId);
        showToast({
            text: currentlyWatched
                ? t("Removed from watchlist.", "İzleme listesinden çıkarıldı.", lang)
                : t("Added to watchlist.", "İzleme listesine eklendi.", lang),
            variant: "success"
        });
    }

    function handleCycleNotify(userId: string, current: UserNotifyOverride | "default") {
        const next: UserNotifyOverride | "default" = current === "default" ? "always" : current === "always" ? "muted" : "default";
        setUserNotifyOverride(userId, next);
        showToast({
            text: next === "always"
                ? t("Notifications set to VIP (Always Notify).", "Bildirimler VIP (Her Zaman Bildir) yapıldı.", lang)
                : next === "muted"
                    ? t("Notifications muted for this friend.", "Bu arkadaş için bildirimler sessize alındı.", lang)
                    : t("Notifications reset to Default.", "Bildirimler varsayılana döndürüldü.", lang),
            variant: next === "always" ? "success" : "default"
        });
    }

    const { stats } = dataset;
    const pendingTotal = stats.incoming + stats.outgoing;
    const visibleFriends = filteredFriends.slice(0, visibleCount);
    const visibleBlocked = filteredBlocked.slice(0, visibleCount);

    const filterChips: { key: FriendFilter; label: string; count: number; }[] = [
        { key: "all", label: t("All", "Tümü", lang), count: stats.total },
        { key: "online", label: t("Online", "Çevrimiçi", lang), count: stats.online },
        { key: "voice", label: t("In Voice", "Seste", lang), count: stats.voice },
        { key: "noMutual", label: t("No Mutual Servers", "Ortak Sunucusu Yok", lang), count: stats.noMutual },
        { key: "watchlist", label: t("Watchlist", "İzleme Listesi", lang), count: stats.watchlist },
        { key: "vip", label: t("VIP Notify", "VIP Bildirim", lang), count: stats.vip },
        { key: "muted", label: t("Muted Notify", "Sessiz Bildirim", lang), count: stats.muted }
    ];

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="🤝"
                color="#06b6d4"
                title={t("Friends Manager", "Arkadaş Yöneticisi", lang)}
                subtitle={t(
                    `${stats.total} friends · ${stats.online} online · ${stats.voice} in voice`,
                    `${stats.total} arkadaş · ${stats.online} çevrimiçi · ${stats.voice} seste`,
                    lang
                )}
            />

            <div className={cl("scroll")}>
                <section className={cl("stats-strip")}>
                    <Clickable
                        className={cl("stat-card", { active: mode === "friends" && filter === "all" })}
                        onClick={() => {
                            setMode("friends");
                            setFilter("all");
                        }}
                    >
                        <span className={cl("stat-label")}>{t("Total Friends", "Toplam Arkadaş", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.total}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-online", { active: mode === "friends" && filter === "online" })}
                        onClick={() => {
                            setMode("friends");
                            setFilter("online");
                        }}
                    >
                        <span className={cl("stat-label")}>{t("Online Now", "Şu An Çevrimiçi", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.online}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-voice", { active: mode === "friends" && filter === "voice" })}
                        onClick={() => {
                            setMode("friends");
                            setFilter("voice");
                        }}
                    >
                        <span className={cl("stat-label")}>{t("In Voice Now", "Şu An Seste", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.voice}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-warn", { active: mode === "friends" && filter === "noMutual" })}
                        onClick={() => {
                            setMode("friends");
                            setFilter("noMutual");
                        }}
                    >
                        <span className={cl("stat-label")}>{t("No Mutual Servers", "Ortak Sunucusu Yok", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.noMutual}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-pending", { active: mode === "pending" })}
                        onClick={() => setMode("pending")}
                    >
                        <span className={cl("stat-label")}>{t("Pending (In / Out)", "Bekleyen (Gelen / Giden)", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.incoming} / {stats.outgoing}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-blocked", { active: mode === "blocked" })}
                        onClick={() => setMode("blocked")}
                    >
                        <span className={cl("stat-label")}>{t("Blocked Users", "Engellenenler", lang)}</span>
                        <strong className={cl("stat-val")}>{stats.blocked}</strong>
                    </Clickable>
                </section>

                <section className={cl("controls")}>
                    <div className={cl("top-controls")}>
                        <div className={cl("mode-tabs")}>
                            <Clickable
                                className={cl("mode-tab", { selected: mode === "friends" })}
                                onClick={() => setMode("friends")}
                            >
                                <span>{t("Friends", "Arkadaşlar", lang)}</span>
                                <span className={cl("count-badge")}>{stats.total}</span>
                            </Clickable>
                            <Clickable
                                className={cl("mode-tab", { selected: mode === "pending" })}
                                onClick={() => setMode("pending")}
                            >
                                <span>{t("Pending", "Bekleyen İstekler", lang)}</span>
                                <span className={cl("count-badge")}>{pendingTotal}</span>
                            </Clickable>
                            <Clickable
                                className={cl("mode-tab", { selected: mode === "blocked" })}
                                onClick={() => setMode("blocked")}
                            >
                                <span>{t("Blocked", "Engellenenler", lang)}</span>
                                <span className={cl("count-badge")}>{stats.blocked}</span>
                            </Clickable>
                        </div>

                        <div className={cl("search-sort")}>
                            <div className={cl("search-box")}>
                                <TextInput
                                    value={query}
                                    onChange={setQuery}
                                    placeholder={mode === "friends"
                                        ? t("Search name, @handle, ID, voice, game, or server...", "Ad, @kullanıcı, ID, ses, oyun veya sunucu ara...", lang)
                                        : t("Search name, @handle, ID, or mutual server...", "Ad, @kullanıcı, ID veya ortak sunucu ara...", lang)}
                                />
                            </div>

                            {mode === "friends" ? (
                                <select
                                    className={cl("sort-select")}
                                    value={sort}
                                    aria-label={t("Sort friends", "Arkadaşları sırala", lang)}
                                    onChange={e => setSort(e.target.value as FriendSort)}
                                >
                                    <option value="oldest">{t("Oldest Friends First", "En Eski Arkadaşlar", lang)}</option>
                                    <option value="newest">{t("Newest Friends First", "En Yeni Arkadaşlar", lang)}</option>
                                    <option value="online">{t("Online & In Voice First", "Çevrimiçi / Seste Önce", lang)}</option>
                                    <option value="mostMutual">{t("Most Mutual Servers", "En Çok Ortak Sunucu", lang)}</option>
                                    <option value="leastMutual">{t("Fewest Mutual Servers", "En Az Ortak Sunucu", lang)}</option>
                                    <option value="name">{t("Name A–Z", "Ada Göre A–Z", lang)}</option>
                                </select>
                            ) : null}
                        </div>
                    </div>

                    {mode === "friends" ? (
                        <div className={cl("chips")}>
                            {filterChips.map(chip => (
                                <Clickable
                                    key={chip.key}
                                    className={cl("chip", { selected: filter === chip.key })}
                                    onClick={() => setFilter(chip.key)}
                                >
                                    <span>{chip.label}</span>
                                    <span className={cl("chip-count")}>{chip.count}</span>
                                </Clickable>
                            ))}
                        </div>
                    ) : null}
                </section>

                {mode === "friends" ? (
                    <section className={cl("list-section")}>
                        {filteredFriends.length === 0 ? (
                            <div className={cl("empty")}>
                                {stats.total === 0
                                    ? t("No friends found on this account.", "Bu hesapta henüz arkadaş bulunamadı.", lang)
                                    : t("No friends match the active filter and search.", "Etkin filtre ve aramaya uyan arkadaş bulunamadı.", lang)}
                            </div>
                        ) : (
                            <>
                                <div className={cl("list")}>
                                    {visibleFriends.map(record => (
                                        <UserCardRow
                                            key={record.id}
                                            record={record}
                                            lang={lang}
                                            showFriendshipSince
                                            showNotifyControl
                                            showDmButton
                                            onInspect={onInspect}
                                            onCycleNotify={handleCycleNotify}
                                            onToggleWatch={handleToggleWatch}
                                        />
                                    ))}
                                </div>

                                {filteredFriends.length > visibleCount ? (
                                    <div className={cl("pager")}>
                                        <span className={cl("pager-info")}>
                                            {t(
                                                `Showing ${visibleFriends.length} of ${filteredFriends.length}`,
                                                `${filteredFriends.length} kişiden ${visibleFriends.length} tanesi gösteriliyor`,
                                                lang
                                            )}
                                        </span>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                        >
                                            {t(
                                                `Show more (+${Math.min(PAGE_SIZE, filteredFriends.length - visibleCount)})`,
                                                `Daha fazla göster (+${Math.min(PAGE_SIZE, filteredFriends.length - visibleCount)})`,
                                                lang
                                            )}
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </section>
                ) : mode === "pending" ? (
                    <section className={cl("pending-sections")}>
                        <div className={cl("group")}>
                            <div className={cl("group-header")}>
                                <span>{t("Incoming Requests", "Gelen İstekler", lang)}</span>
                                <span className={cl("count-badge")}>{filteredIncoming.length}</span>
                            </div>
                            {filteredIncoming.length === 0 ? (
                                <div className={cl("empty-compact")}>
                                    {t("No incoming friend requests.", "Gelen arkadaşlık isteği yok.", lang)}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {filteredIncoming.slice(0, visibleCount).map(record => (
                                        <UserCardRow
                                            key={record.id}
                                            record={record}
                                            lang={lang}
                                            showFriendshipSince={false}
                                            showNotifyControl={false}
                                            showDmButton
                                            pendingBadge="incoming"
                                            onInspect={onInspect}
                                            onCycleNotify={handleCycleNotify}
                                            onToggleWatch={handleToggleWatch}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className={cl("group")}>
                            <div className={cl("group-header")}>
                                <span>{t("Outgoing Requests", "Giden İstekler", lang)}</span>
                                <span className={cl("count-badge")}>{filteredOutgoing.length}</span>
                            </div>
                            {filteredOutgoing.length === 0 ? (
                                <div className={cl("empty-compact")}>
                                    {t("No outgoing friend requests.", "Gönderilmiş bekleyen istek yok.", lang)}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {filteredOutgoing.slice(0, visibleCount).map(record => (
                                        <UserCardRow
                                            key={record.id}
                                            record={record}
                                            lang={lang}
                                            showFriendshipSince={false}
                                            showNotifyControl={false}
                                            showDmButton
                                            pendingBadge="outgoing"
                                            onInspect={onInspect}
                                            onCycleNotify={handleCycleNotify}
                                            onToggleWatch={handleToggleWatch}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>

                        {Math.max(filteredIncoming.length, filteredOutgoing.length) > visibleCount ? (
                            <div className={cl("pager")}>
                                <Button
                                    size="small"
                                    variant="secondary"
                                    onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                >
                                    {t("Show more", "Daha fazla göster", lang)}
                                </Button>
                            </div>
                        ) : null}
                    </section>
                ) : (
                    <section className={cl("list-section")}>
                        {filteredBlocked.length === 0 ? (
                            <div className={cl("empty")}>
                                {stats.blocked === 0
                                    ? t("You have no blocked users.", "Engellenmiş kullanıcı bulunmuyor.", lang)
                                    : t("No blocked users match your search.", "Aramana uyan engellenmiş kullanıcı bulunamadı.", lang)}
                            </div>
                        ) : (
                            <>
                                <div className={cl("list")}>
                                    {visibleBlocked.map(record => (
                                        <UserCardRow
                                            key={record.id}
                                            record={record}
                                            lang={lang}
                                            showFriendshipSince={false}
                                            showNotifyControl={false}
                                            showDmButton={false}
                                            onInspect={onInspect}
                                            onCycleNotify={handleCycleNotify}
                                            onToggleWatch={handleToggleWatch}
                                        />
                                    ))}
                                </div>

                                {filteredBlocked.length > visibleCount ? (
                                    <div className={cl("pager")}>
                                        <span className={cl("pager-info")}>
                                            {t(
                                                `Showing ${visibleBlocked.length} of ${filteredBlocked.length}`,
                                                `${filteredBlocked.length} kişiden ${visibleBlocked.length} tanesi gösteriliyor`,
                                                lang
                                            )}
                                        </span>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                                        >
                                            {t(
                                                `Show more (+${Math.min(PAGE_SIZE, filteredBlocked.length - visibleCount)})`,
                                                `Daha fazla göster (+${Math.min(PAGE_SIZE, filteredBlocked.length - visibleCount)})`,
                                                lang
                                            )}
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </section>
                )}
            </div>
        </div>
    );
}

export const FriendsManagerView = ErrorBoundary.wrap(FriendsManagerInner);
