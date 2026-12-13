import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast, getGuildAcronym, openPrivateChannel, openUserProfile } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";
import {
    ChannelAffinitiesStore,
    ChannelStore,
    Clickable,
    GuildMemberStore,
    GuildStore,
    IconUtils,
    moment,
    NavigationRouter,
    React,
    RelationshipStore,
    RestAPI,
    showToast,
    TextInput,
    Tooltip,
    useEffect,
    useMemo,
    UserAffinitiesStore,
    useRef,
    UserProfileStore,
    UserStore,
    UserUtils,
    useState,
    useStateFromStores
} from "@webpack/common";

const cl = classNameFactory("vc-eaffinity-");
const logger = new Logger("AffinityRadar");

const TOP_USERS_LIMIT = 25;
const ZERO_AFFINITY_THRESHOLD = 0.005;
const ZERO_FRIENDS_PAGE_SIZE = 60;
const FETCH_BATCH_SIZE = 3;
const FETCH_USER_CAP = 25;

type RadarTab = "topUsers" | "serversChannels" | "nonFriends" | "zeroFriends";
type UserSortKey = "overall" | "dm" | "voice" | "server";

interface RawUserAffinity {
    userId: string;
    overall: number;
    dm: number;
    voice: number;
    server: number;
    communicationRank: number | null;
    dmRank: number | null;
    vcRank: number | null;
    serverMessageRank: number | null;
    isLegacyV1: boolean;
    apiIsFriend: boolean | null;
}

interface RawGuildAffinity {
    guildId: string;
    affinity: number;
}

interface ApiSnapshot {
    users: RawUserAffinity[];
    guilds: RawGuildAffinity[];
    fetchedAt: number;
}

interface RankedUserRow {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    isFriend: boolean;
    overall: number;
    dm: number;
    voice: number;
    server: number;
    communicationRank: number | null;
    dmRank: number | null;
    vcRank: number | null;
    serverMessageRank: number | null;
    isLegacyV1: boolean;
    dmChannelId: string | null;
    searchBlob: string;
}

interface RankedServerRow {
    guildId: string;
    name: string;
    acronym: string;
    iconUrl: string | null;
    apiScore: number;
    channelScoreSum: number;
    combinedScore: number;
    channelCount: number;
    searchBlob: string;
}

interface RankedChannelRow {
    channelId: string;
    guildId: string | null;
    name: string;
    contextLabel: string;
    isDm: boolean;
    score: number;
    searchBlob: string;
}

interface ZeroFriendRow {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    overall: number;
    friendSinceMs: number | null;
    mutualGuildCount: number;
    dmChannelId: string | null;
    searchBlob: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string | null {
    for (const key of keys) {
        const val = obj[key];
        if (typeof val === "string" && val.length > 0) return val;
    }
    return null;
}

function readNumber(obj: Record<string, unknown>, ...keys: string[]): number | null {
    for (const key of keys) {
        const val = obj[key];
        if (typeof val === "number" && Number.isFinite(val)) return val;
    }
    return null;
}

function readBoolean(obj: Record<string, unknown>, ...keys: string[]): boolean | null {
    for (const key of keys) {
        const val = obj[key];
        if (typeof val === "boolean") return val;
    }
    return null;
}

function readRank(obj: Record<string, unknown>, ...keys: string[]): number | null {
    const val = readNumber(obj, ...keys);
    return val !== null && val > 0 ? Math.round(val) : null;
}

function extractMutualGuildId(item: unknown): string | null {
    if (!isRecord(item)) return null;
    const direct = readString(item, "id", "guild_id", "guildId");
    if (direct) return direct;
    if (isRecord(item.guild)) return readString(item.guild, "id");
    return null;
}

function normalizeUserAffinity(raw: unknown): RawUserAffinity | null {
    if (!isRecord(raw)) return null;

    const userId = readString(raw, "otherUserId", "other_user_id", "userId", "user_id");
    if (!userId) return null;

    const dmProb = readNumber(raw, "dmProbability", "dm_probability");
    const vcProb = readNumber(raw, "vcProbability", "vc_probability");
    const serverProb = readNumber(raw, "serverMessageProbability", "server_message_probability");
    const commProb = readNumber(raw, "communicationProbability", "communication_probability");
    const communicationRank = readRank(raw, "communicationRank", "communication_rank");
    const dmRank = readRank(raw, "dmRank", "dm_rank");
    const vcRank = readRank(raw, "vcRank", "vc_rank");
    const serverMessageRank = readRank(raw, "serverMessageRank", "server_message_rank");
    const legacyAffinity = readNumber(raw, "affinity", "score");
    const apiIsFriend = readBoolean(raw, "isFriend", "is_friend");

    const hasV2 = dmProb !== null || vcProb !== null || serverProb !== null || commProb !== null;
    if (hasV2) {
        const dm = Math.max(0, dmProb ?? 0);
        const voice = Math.max(0, vcProb ?? 0);
        const server = Math.max(0, serverProb ?? 0);
        const overall = Math.max(0, commProb ?? Math.max(dm, voice, server));
        return {
            userId,
            overall,
            dm,
            voice,
            server,
            communicationRank,
            dmRank,
            vcRank,
            serverMessageRank,
            isLegacyV1: false,
            apiIsFriend
        };
    }

    if (legacyAffinity !== null) {
        const safe = Math.max(0, legacyAffinity);
        return {
            userId,
            overall: safe,
            dm: 0,
            voice: 0,
            server: 0,
            communicationRank: null,
            dmRank: null,
            vcRank: null,
            serverMessageRank: null,
            isLegacyV1: true,
            apiIsFriend
        };
    }

    return null;
}

function extractUserAffinityList(payload: unknown): RawUserAffinity[] {
    let list: unknown[] = [];
    if (Array.isArray(payload)) {
        list = payload;
    } else if (isRecord(payload)) {
        const candidate = payload.user_affinities ?? payload.userAffinities ?? payload.affinities ?? payload.users;
        if (Array.isArray(candidate)) list = candidate;
    }

    const dedup = new Map<string, RawUserAffinity>();
    for (const item of list) {
        const normalized = normalizeUserAffinity(item);
        if (!normalized) continue;
        const existing = dedup.get(normalized.userId);
        if (!existing || normalized.overall > existing.overall) {
            dedup.set(normalized.userId, normalized);
        }
    }
    return Array.from(dedup.values());
}

function extractGuildAffinityList(payload: unknown): RawGuildAffinity[] {
    let list: unknown[] = [];
    if (Array.isArray(payload)) {
        list = payload;
    } else if (isRecord(payload)) {
        const candidate = payload.guild_affinities ?? payload.guildAffinities ?? payload.affinities ?? payload.guilds;
        if (Array.isArray(candidate)) list = candidate;
    }

    const dedup = new Map<string, RawGuildAffinity>();
    for (const item of list) {
        if (!isRecord(item)) continue;
        const guildId = readString(item, "guild_id", "guildId", "id");
        const affinity = readNumber(item, "affinity", "score");
        if (!guildId || affinity === null) continue;
        const safe = Math.max(0, affinity);
        const existing = dedup.get(guildId);
        if (!existing || safe > existing.affinity) {
            dedup.set(guildId, { guildId, affinity: safe });
        }
    }
    return Array.from(dedup.values());
}

function mixHash(hash: number, value: string): number {
    let h = hash;
    for (let i = 0; i < value.length; i++) {
        h ^= value.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function getLiveStores() {
    return [
        UserAffinitiesStore,
        ChannelAffinitiesStore,
        UserStore,
        UserProfileStore,
        RelationshipStore,
        GuildStore,
        GuildMemberStore,
        ChannelStore
    ].filter(Boolean);
}

function computeStoresFingerprint(): string {
    try {
        const userAffs = UserAffinitiesStore?.getUserAffinities?.() ?? [];
        const userLastFetched = UserAffinitiesStore?.getState?.()?.lastFetched ?? 0;
        const chanAffs = ChannelAffinitiesStore?.getChannelAffinities?.() ?? [];
        const chanLastFetched = ChannelAffinitiesStore?.getState?.()?.lastFetched ?? 0;
        const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
        const relVersion = RelationshipStore?.getVersion?.() ?? 0;
        const guildCount = GuildStore?.getGuildCount?.() ?? 0;
        const memberVersion = GuildMemberStore?.getMemberVersion?.() ?? 0;

        let h = 2166136261;
        for (let i = 0; i < Math.min(userAffs.length, 40); i++) {
            const raw = userAffs[i];
            const id = raw?.otherUserId ?? "";
            const cached = id ? UserStore?.getUser?.(id) : undefined;
            h = mixHash(h, `${id}:${cached?.globalName ?? ""}:${cached?.username ?? ""}:${cached?.avatar ?? ""}`);
        }
        let mutualProfileCount = 0;
        for (const fid of friendIds) {
            const mg = UserProfileStore?.getMutualGuilds?.(fid);
            if (mg !== undefined) mutualProfileCount += mg.length + 1;
        }
        return `${userAffs.length}:${userLastFetched}:${chanAffs.length}:${chanLastFetched}:${friendIds.length}:${relVersion}:${guildCount}:${memberVersion}:${mutualProfileCount}:${h.toString(36)}`;
    } catch {
        return "err";
    }
}

function formatScoreValue(score: number, isLegacyV1: boolean): string {
    if (isLegacyV1 || score > 1.0001) {
        return score.toFixed(2);
    }
    return `${(score * 100).toFixed(1)}%`;
}

function toBarPercent(score: number, maxScale: number, isLegacyV1: boolean): number {
    if (score <= 0) return 0;
    if (!isLegacyV1 && maxScale <= 1.0001) {
        return Math.min(100, Math.max(1.5, score * 100));
    }
    const denom = maxScale > 0 ? maxScale : 1;
    return Math.min(100, Math.max(1.5, (score / denom) * 100));
}

function formatDurationShort(ms: number, lang: EwogLanguage): string {
    const days = Math.max(0, Math.floor(ms / 86_400_000));
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const remDays = days % 30;
    const parts: string[] = [];
    if (years > 0) parts.push(t(`${years}y`, `${years} yıl`, lang));
    if (months > 0) parts.push(t(`${months}mo`, `${months} ay`, lang));
    if (remDays > 0 || parts.length === 0) parts.push(t(`${remDays}d`, `${remDays} gün`, lang));
    return parts.slice(0, 2).join(" ");
}

function dominantSignal(row: RankedUserRow, lang: EwogLanguage): { label: string; tone: "dm" | "voice" | "server" | "overall"; } {
    if (row.isLegacyV1) {
        return { label: t("Affinity Score", "Yakınlık Puanı", lang), tone: "overall" };
    }
    if (row.dm >= row.voice && row.dm >= row.server && row.dm > 0) {
        return { label: t("Strong DM Signal", "Güçlü DM Sinyali", lang), tone: "dm" };
    }
    if (row.voice >= row.dm && row.voice >= row.server && row.voice > 0) {
        return { label: t("Strong Voice Signal", "Güçlü Ses Sinyali", lang), tone: "voice" };
    }
    if (row.server > 0) {
        return { label: t("Strong Server Signal", "Güçlü Sunucu Sinyali", lang), tone: "server" };
    }
    return { label: t("Overall Signal", "Genel Sinyal", lang), tone: "overall" };
}

interface ScoreMeterProps {
    label: string;
    value: number;
    maxScale: number;
    isLegacyV1: boolean;
    tone: "overall" | "dm" | "voice" | "server";
    officialRank?: number | null;
}

function ScoreMeter({ label, value, maxScale, isLegacyV1, tone, officialRank }: ScoreMeterProps) {
    const pct = toBarPercent(value, maxScale, isLegacyV1);
    return (
        <div className={cl("meter")}>
            <div className={cl("meter-head")}>
                <span className={cl("meter-label")}>{label}</span>
                <span className={cl("meter-val-group")}>
                    {officialRank !== null && officialRank !== undefined && officialRank > 0 ? (
                        <span className={cl("official-rank")}>Discord #{officialRank}</span>
                    ) : null}
                    <span className={cl("meter-val")}>{formatScoreValue(value, isLegacyV1)}</span>
                </span>
            </div>
            <div className={cl("meter-track")}>
                <div
                    className={cl("meter-fill", `meter-${tone}`)}
                    style={{ width: `${pct.toFixed(1)}%` }}
                />
            </div>
        </div>
    );
}

interface UserAffinityCardProps {
    row: RankedUserRow;
    rank: number;
    maxOverall: number;
    lang: EwogLanguage;
    showSignalBadge?: boolean;
}

function UserAffinityCard({ row, rank, maxOverall, lang, showSignalBadge }: UserAffinityCardProps) {
    const rankTone = rank === 1 ? "rank-gold" : rank === 2 ? "rank-silver" : rank === 3 ? "rank-bronze" : "rank-default";
    const signal = showSignalBadge ? dominantSignal(row, lang) : null;

    return (
        <div className={cl("user-card")}>
            <div className={cl("user-top")}>
                <div className={cl("rank-badge", rankTone)}>#{rank}</div>

                <Clickable className={cl("avatar-btn")} onClick={() => openUserProfile(row.id)}>
                    {row.avatarUrl
                        ? <img className={cl("avatar")} src={row.avatarUrl} alt="" loading="lazy" />
                        : <div className={cl("avatar", "avatar-fallback")}>{row.displayName.slice(0, 1).toUpperCase()}</div>}
                </Clickable>

                <div className={cl("user-ident")}>
                    <div className={cl("ident-line")}>
                        <Clickable className={cl("display-name")} onClick={() => openUserProfile(row.id)}>
                            {row.displayName}
                        </Clickable>
                        <span className={cl("username")}>{row.username}</span>
                        <span className={cl("pill", row.isFriend ? "pill-friend" : "pill-nonfriend")}>
                            {row.isFriend
                                ? t("Friend", "Arkadaş", lang)
                                : t("Non-Friend", "Arkadaş Değil", lang)}
                        </span>
                        {signal ? (
                            <span className={cl("pill", `pill-sig-${signal.tone}`)}>
                                {signal.label}
                            </span>
                        ) : null}
                    </div>
                    <div className={cl("ident-sub")}>
                        <Clickable
                            className={cl("id-chip")}
                            onClick={() => void copyWithToast(row.id, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}
                        >
                            {row.id}
                        </Clickable>
                        {row.isLegacyV1 ? (
                            <span className={cl("v1-note")}>
                                {t("Legacy v1 score", "Eski v1 puanı", lang)}
                            </span>
                        ) : null}
                    </div>
                </div>

                <div className={cl("user-actions")}>
                    <Button size="small" variant="secondary" onClick={() => openUserProfile(row.id)}>
                        {t("Profile", "Profil", lang)}
                    </Button>
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => {
                            if (row.dmChannelId) NavigationRouter.transitionTo(`/channels/@me/${row.dmChannelId}`);
                            else void openPrivateChannel(row.id);
                        }}
                    >
                        DM
                    </Button>
                </div>
            </div>

            <div className={cl("meters-grid")}>
                <ScoreMeter
                    label={t("Overall", "Genel", lang)}
                    value={row.overall}
                    maxScale={maxOverall}
                    isLegacyV1={row.isLegacyV1}
                    tone="overall"
                    officialRank={row.communicationRank}
                />
                {!row.isLegacyV1 ? (
                    <>
                        <ScoreMeter
                            label="DM"
                            value={row.dm}
                            maxScale={1}
                            isLegacyV1={false}
                            tone="dm"
                            officialRank={row.dmRank}
                        />
                        <ScoreMeter
                            label={t("Voice", "Ses", lang)}
                            value={row.voice}
                            maxScale={1}
                            isLegacyV1={false}
                            tone="voice"
                            officialRank={row.vcRank}
                        />
                        <ScoreMeter
                            label={t("Server Msgs", "Sunucu Mesaj", lang)}
                            value={row.server}
                            maxScale={1}
                            isLegacyV1={false}
                            tone="server"
                            officialRank={row.serverMessageRank}
                        />
                    </>
                ) : null}
            </div>
        </div>
    );
}

function AffinityRadarInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const [activeTab, setActiveTab] = useState<RadarTab>("topUsers");
    const [sortBy, setSortBy] = useState<UserSortKey>("overall");
    const [query, setQuery] = useState("");
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [apiSnapshot, setApiSnapshot] = useState<ApiSnapshot | null>(null);
    const [resolvedTick, setResolvedTick] = useState(0);
    const [zeroVisible, setZeroVisible] = useState(ZERO_FRIENDS_PAGE_SIZE);

    const attemptedUserFetchRef = useRef<Set<string>>(new Set());

    const stores = useMemo(getLiveStores, []);
    const fingerprint = useStateFromStores(stores, computeStoresFingerprint, []);

    useEffect(() => {
        setZeroVisible(ZERO_FRIENDS_PAGE_SIZE);
    }, [activeTab, query]);

    const rawDataset = useMemo(() => {
        const storeUserRaw = UserAffinitiesStore?.getUserAffinities?.() ?? [];
        const storeUsers = extractUserAffinityList(storeUserRaw);
        const storeUserFetched = UserAffinitiesStore?.getState?.()?.lastFetched ?? 0;

        const storeChannels = ChannelAffinitiesStore?.getChannelAffinities?.() ?? [];
        const storeChanFetched = ChannelAffinitiesStore?.getState?.()?.lastFetched ?? 0;

        const mergedUsersMap = new Map<string, RawUserAffinity>();
        for (const u of storeUsers) mergedUsersMap.set(u.userId, u);
        if (apiSnapshot) {
            for (const u of apiSnapshot.users) {
                const existing = mergedUsersMap.get(u.userId);
                if (!existing || !u.isLegacyV1 || existing.isLegacyV1) {
                    mergedUsersMap.set(u.userId, {
                        ...u,
                        communicationRank: u.communicationRank ?? existing?.communicationRank ?? null,
                        dmRank: u.dmRank ?? existing?.dmRank ?? null,
                        vcRank: u.vcRank ?? existing?.vcRank ?? null,
                        serverMessageRank: u.serverMessageRank ?? existing?.serverMessageRank ?? null
                    });
                }
            }
        }

        const mergedUsers = Array.from(mergedUsersMap.values());
        const latestFetched = Math.max(storeUserFetched, storeChanFetched, apiSnapshot?.fetchedAt ?? 0);

        return {
            mergedUsers,
            storeChannels,
            apiGuilds: apiSnapshot?.guilds ?? [],
            latestFetched
        };
    }, [fingerprint, apiSnapshot, resolvedTick]);

    const unknownTopIds = useMemo(() => {
        void concealKey;
        const sorted = rawDataset.mergedUsers
            .slice()
            .sort((a, b) => b.overall - a.overall)
            .slice(0, FETCH_USER_CAP);
        const missing: string[] = [];
        for (const item of sorted) {
            if (isHiddenUser(item.userId)) continue;
            if (!UserStore?.getUser?.(item.userId) && !attemptedUserFetchRef.current.has(item.userId)) {
                missing.push(item.userId);
            }
        }
        return missing;
    }, [rawDataset.mergedUsers, resolvedTick, concealKey]);

    useEffect(() => {
        if (unknownTopIds.length === 0 || !UserUtils?.getUser) return;
        let cancelled = false;

        async function resolveMissingUsers() {
            const batchIds = unknownTopIds.slice(0, FETCH_USER_CAP);
            for (const id of batchIds) attemptedUserFetchRef.current.add(id);

            let resolvedAny = false;
            for (let i = 0; i < batchIds.length; i += FETCH_BATCH_SIZE) {
                if (cancelled) return;
                const chunk = batchIds.slice(i, i + FETCH_BATCH_SIZE);
                const results = await Promise.allSettled(chunk.map(id => UserUtils.getUser(id)));
                for (const res of results) {
                    if (res.status === "fulfilled" && res.value) resolvedAny = true;
                }
                if (!cancelled && i + FETCH_BATCH_SIZE < batchIds.length) {
                    await sleep(140);
                }
            }

            if (!cancelled && resolvedAny) {
                setResolvedTick(n => n + 1);
            }
        }

        void resolveMissingUsers();
        return () => {
            cancelled = true;
        };
    }, [unknownTopIds]);

    const viewData = useMemo(() => {
        void concealKey;
        const affinityByUserId = new Map<string, RawUserAffinity>();
        const rankedUsers: RankedUserRow[] = [];

        for (const raw of rawDataset.mergedUsers) {
            if (isHiddenUser(raw.userId)) continue;
            affinityByUserId.set(raw.userId, raw);
            const user = UserStore?.getUser?.(raw.userId);
            const displayName = user?.globalName ?? user?.username ?? `User ${raw.userId}`;
            const username = user?.username ? `@${user.username}` : raw.userId;
            const avatarUrl = user ? IconUtils.getUserAvatarURL(user, false, 64) : "";
            const isFriend = RelationshipStore?.isFriend?.(raw.userId) ?? Boolean(raw.apiIsFriend);
            const dmChannelId = ChannelStore?.getDMFromUserId?.(raw.userId) ?? null;

            rankedUsers.push({
                id: raw.userId,
                displayName,
                username,
                avatarUrl,
                isFriend,
                overall: raw.overall,
                dm: raw.dm,
                voice: raw.voice,
                server: raw.server,
                communicationRank: raw.communicationRank,
                dmRank: raw.dmRank,
                vcRank: raw.vcRank,
                serverMessageRank: raw.serverMessageRank,
                isLegacyV1: raw.isLegacyV1,
                dmChannelId,
                searchBlob: `${displayName} ${username} ${raw.userId}`.toLowerCase()
            });
        }

        const nonFriends = rankedUsers
            .filter(u => !u.isFriend && u.overall > 0)
            .sort((a, b) => b.overall - a.overall || b.dm - a.dm);

        const guilds = GuildStore?.getGuildsArray?.() ?? [];
        const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
        const zeroFriends: ZeroFriendRow[] = [];

        for (const friendId of friendIds) {
            if (isHiddenUser(friendId)) continue;
            const aff = affinityByUserId.get(friendId);
            const overall = aff?.overall ?? 0;
            if (overall >= ZERO_AFFINITY_THRESHOLD) continue;

            const user = UserStore?.getUser?.(friendId);
            const displayName = user?.globalName ?? user?.username ?? `User ${friendId}`;
            const username = user?.username ? `@${user.username}` : friendId;
            const avatarUrl = user ? IconUtils.getUserAvatarURL(user, false, 64) : "";
            const sinceRaw = RelationshipStore?.getSince?.(friendId) ?? "";
            const parsedSince = sinceRaw ? Date.parse(sinceRaw) : NaN;
            const friendSinceMs = Number.isFinite(parsedSince) ? parsedSince : null;
            const dmChannelId = ChannelStore?.getDMFromUserId?.(friendId) ?? null;

            const mutualIds = new Set<string>();
            const profileMutuals = UserProfileStore?.getMutualGuilds?.(friendId);
            if (Array.isArray(profileMutuals)) {
                for (const item of profileMutuals) {
                    const gid = extractMutualGuildId(item);
                    if (gid && !isHiddenGuild(gid)) mutualIds.add(gid);
                }
            }
            for (const g of guilds) {
                if (!isHiddenGuild(g.id) && GuildMemberStore?.isMember?.(g.id, friendId)) {
                    mutualIds.add(g.id);
                }
            }

            zeroFriends.push({
                id: friendId,
                displayName,
                username,
                avatarUrl,
                overall,
                friendSinceMs,
                mutualGuildCount: mutualIds.size,
                dmChannelId,
                searchBlob: `${displayName} ${username} ${friendId}`.toLowerCase()
            });
        }

        zeroFriends.sort((a, b) => {
            if (a.overall !== b.overall) return a.overall - b.overall;
            const aMs = a.friendSinceMs ?? Number.POSITIVE_INFINITY;
            const bMs = b.friendSinceMs ?? Number.POSITIVE_INFINITY;
            return aMs - bMs || a.displayName.localeCompare(b.displayName);
        });

        const serverAgg = new Map<string, { apiScore: number; channelScoreSum: number; channelCount: number; }>();
        for (const ga of rawDataset.apiGuilds) {
            if (isHiddenGuild(ga.guildId)) continue;
            serverAgg.set(ga.guildId, {
                apiScore: ga.affinity,
                channelScoreSum: 0,
                channelCount: 0
            });
        }

        const channels: RankedChannelRow[] = [];
        for (const chAff of rawDataset.storeChannels) {
            const channelId = chAff?.channelId;
            const score = typeof chAff?.score === "number" && Number.isFinite(chAff.score) ? chAff.score : 0;
            if (!channelId || isHiddenChannel(channelId)) continue;

            const channel = ChannelStore?.getChannel?.(channelId);
            const guildId = channel?.guild_id ?? null;
            if (guildId && isHiddenGuild(guildId)) continue;
            const guild = guildId ? GuildStore?.getGuild?.(guildId) : undefined;

            let name = `#${channelId}`;
            let contextLabel = t("Unknown Channel", "Bilinmeyen Kanal", lang);
            let isDm = false;

            if (channel) {
                if (guildId) {
                    name = channel.name ? `#${channel.name}` : `#${channelId}`;
                    contextLabel = guild?.name ?? guildId;
                } else {
                    isDm = true;
                    const recipients = Array.isArray(channel.recipients) ? channel.recipients : [];
                    if (recipients.some(uid => isHiddenUser(uid))) continue;
                    if (channel.name) {
                        name = channel.name;
                    } else if (recipients.length > 0) {
                        const names = recipients.map(uid => {
                            const u = UserStore?.getUser?.(uid);
                            return u?.globalName ?? u?.username ?? uid;
                        });
                        name = names.join(", ");
                    } else {
                        name = t("Direct Message", "Direkt Mesaj", lang);
                    }
                    contextLabel = recipients.length > 1
                        ? t("Group DM", "Grup DM", lang)
                        : t("Direct Message", "Direkt Mesaj", lang);
                }
            }

            channels.push({
                channelId,
                guildId,
                name,
                contextLabel,
                isDm,
                score,
                searchBlob: `${name} ${contextLabel} ${channelId}`.toLowerCase()
            });

            if (guildId) {
                const entry = serverAgg.get(guildId) ?? { apiScore: 0, channelScoreSum: 0, channelCount: 0 };
                entry.channelScoreSum += score;
                entry.channelCount += 1;
                serverAgg.set(guildId, entry);
            }
        }

        channels.sort((a, b) => b.score - a.score);

        const servers: RankedServerRow[] = [];
        for (const [guildId, entry] of serverAgg) {
            if (isHiddenGuild(guildId)) continue;
            const guild = GuildStore?.getGuild?.(guildId);
            const name = guild?.name ?? `Server ${guildId}`;
            const acronym = guild ? getGuildAcronym(guild) : name.slice(0, 2).toUpperCase();
            const iconUrl = guild?.icon
                ? (IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 64, canAnimate: false }) ?? null)
                : null;
            const combinedScore = entry.apiScore > 0 ? entry.apiScore : entry.channelScoreSum;

            servers.push({
                guildId,
                name,
                acronym,
                iconUrl,
                apiScore: entry.apiScore,
                channelScoreSum: entry.channelScoreSum,
                combinedScore,
                channelCount: entry.channelCount,
                searchBlob: `${name} ${guildId}`.toLowerCase()
            });
        }

        servers.sort((a, b) => b.combinedScore - a.combinedScore || b.channelCount - a.channelCount);

        return {
            rankedUsers,
            nonFriends,
            zeroFriends,
            servers,
            channels
        };
    }, [rawDataset, lang, concealKey]);

    async function fetchUserAffinitiesFromApi(): Promise<RawUserAffinity[]> {
        try {
            const v2Res = await RestAPI.get({ url: "/users/@me/affinities/v2/users" });
            const v2Users = extractUserAffinityList(v2Res?.body ?? v2Res);
            if (v2Users.length > 0) return v2Users;
        } catch (err) {
            logger.debug("v2 user affinities endpoint failed, falling back to v1", err);
        }
        const v1Res = await RestAPI.get({ url: "/users/@me/affinities/users" });
        return extractUserAffinityList(v1Res?.body ?? v1Res);
    }

    async function handleRefreshFromApi() {
        if (isRefreshing) return;
        setIsRefreshing(true);
        try {
            const [usersRes, guildsRes] = await Promise.allSettled([
                fetchUserAffinitiesFromApi(),
                RestAPI.get({ url: "/users/@me/affinities/guilds" })
            ]);

            const nextUsers = usersRes.status === "fulfilled" ? usersRes.value : [];
            const nextGuilds = guildsRes.status === "fulfilled"
                ? extractGuildAffinityList(guildsRes.value?.body ?? guildsRes.value)
                : [];

            if (usersRes.status === "rejected" && guildsRes.status === "rejected") {
                logger.warn("Failed to refresh Discord affinities", usersRes.reason, guildsRes.reason);
                showToast({
                    text: t(
                        "Could not refresh affinities from Discord API. Showing local store data.",
                        "Discord API üzerinden yakınlık verileri yenilenemedi. Yerel mağaza verileri gösteriliyor.",
                        lang
                    ),
                    variant: "critical"
                });
                return;
            }

            setApiSnapshot({
                users: nextUsers,
                guilds: nextGuilds,
                fetchedAt: Date.now()
            });

            showToast({
                text: t(
                    `Refreshed ${nextUsers.length} user and ${nextGuilds.length} server affinities.`,
                    `${nextUsers.length} kullanıcı ve ${nextGuilds.length} sunucu yakınlığı yenilendi.`,
                    lang
                ),
                variant: "success"
            });
        } catch (err) {
            logger.error("Unexpected error refreshing affinities", err);
            showToast({
                text: t("Failed to refresh Discord affinities.", "Discord yakınlıkları yenilenemedi.", lang),
                variant: "critical"
            });
        } finally {
            setIsRefreshing(false);
        }
    }

    const normalizedQuery = query.trim().toLowerCase();

    const sortedTopUsers = useMemo(() => {
        const list = normalizedQuery
            ? viewData.rankedUsers.filter(u => u.searchBlob.includes(normalizedQuery))
            : viewData.rankedUsers.slice();

        list.sort((a, b) => {
            switch (sortBy) {
                case "dm": return b.dm - a.dm || b.overall - a.overall;
                case "voice": return b.voice - a.voice || b.overall - a.overall;
                case "server": return b.server - a.server || b.overall - a.overall;
                default: return b.overall - a.overall || b.dm - a.dm;
            }
        });

        return list.slice(0, TOP_USERS_LIMIT);
    }, [viewData.rankedUsers, sortBy, normalizedQuery]);

    const maxOverallUsers = useMemo(() => {
        let max = 1;
        for (const u of viewData.rankedUsers) {
            if (u.overall > max) max = u.overall;
        }
        return max;
    }, [viewData.rankedUsers]);

    const filteredNonFriends = useMemo(() => {
        if (!normalizedQuery) return viewData.nonFriends;
        return viewData.nonFriends.filter(u => u.searchBlob.includes(normalizedQuery));
    }, [viewData.nonFriends, normalizedQuery]);

    const filteredZeroFriends = useMemo(() => {
        if (!normalizedQuery) return viewData.zeroFriends;
        return viewData.zeroFriends.filter(f => f.searchBlob.includes(normalizedQuery));
    }, [viewData.zeroFriends, normalizedQuery]);

    const filteredServers = useMemo(() => {
        const list = normalizedQuery
            ? viewData.servers.filter(s => s.searchBlob.includes(normalizedQuery))
            : viewData.servers;
        return list.slice(0, 25);
    }, [viewData.servers, normalizedQuery]);

    const filteredChannels = useMemo(() => {
        const list = normalizedQuery
            ? viewData.channels.filter(c => c.searchBlob.includes(normalizedQuery))
            : viewData.channels;
        return list.slice(0, 30);
    }, [viewData.channels, normalizedQuery]);

    const maxServerScore = useMemo(() => {
        let max = 0;
        for (const s of filteredServers) {
            if (s.combinedScore > max) max = s.combinedScore;
        }
        return max || 1;
    }, [filteredServers]);

    const maxChannelScore = useMemo(() => {
        let max = 0;
        for (const c of filteredChannels) {
            if (c.score > max) max = c.score;
        }
        return max || 1;
    }, [filteredChannels]);

    const lastUpdatedText = rawDataset.latestFetched > 0
        ? t(
            `Updated ${moment(rawDataset.latestFetched).locale("en").fromNow()} (${moment(rawDataset.latestFetched).format("HH:mm")})`,
            `Güncellendi: ${moment(rawDataset.latestFetched).locale("tr").fromNow()} (${moment(rawDataset.latestFetched).format("HH:mm")})`,
            lang
        )
        : t("Live store snapshot", "Canlı yerel veri", lang);

    const visibleZeroFriends = filteredZeroFriends.slice(0, zeroVisible);

    const sortOptions: { key: UserSortKey; label: string; }[] = [
        { key: "overall", label: t("Overall", "Genel", lang) },
        { key: "dm", label: "DM" },
        { key: "voice", label: t("Voice", "Ses", lang) },
        { key: "server", label: t("Server Messages", "Sunucu Mesajları", lang) }
    ];

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="📡"
                color="#8b5cf6"
                title={t("Affinity Radar", "Yakınlık Radarı", lang)}
                subtitle={`${lastUpdatedText} · ${t(
                    `${viewData.rankedUsers.length} users · ${viewData.servers.length} servers`,
                    `${viewData.rankedUsers.length} kullanıcı · ${viewData.servers.length} sunucu`,
                    lang
                )}`}
            >
                <Button
                    size="small"
                    variant="primary"
                    disabled={isRefreshing}
                    onClick={() => void handleRefreshFromApi()}
                >
                    {isRefreshing
                        ? t("Refreshing...", "Yenileniyor...", lang)
                        : t("Refresh from Discord API", "Discord API'den Yenile", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("scroll")}>
                <section className={cl("stats-strip")}>
                    <Clickable
                        className={cl("stat-card", { active: activeTab === "topUsers" })}
                        onClick={() => setActiveTab("topUsers")}
                    >
                        <span className={cl("stat-label")}>{t("Tracked Users", "İzlenen Kullanıcı", lang)}</span>
                        <strong className={cl("stat-val")}>{viewData.rankedUsers.length}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-servers", { active: activeTab === "serversChannels" })}
                        onClick={() => setActiveTab("serversChannels")}
                    >
                        <span className={cl("stat-label")}>{t("Servers / Channels", "Sunucu / Kanal", lang)}</span>
                        <strong className={cl("stat-val")}>{viewData.servers.length} / {viewData.channels.length}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-nonfriends", { active: activeTab === "nonFriends" })}
                        onClick={() => setActiveTab("nonFriends")}
                    >
                        <span className={cl("stat-label")}>{t("Non-Friends (High)", "Arkadaş Olmayan (Yüksek)", lang)}</span>
                        <strong className={cl("stat-val")}>{viewData.nonFriends.length}</strong>
                    </Clickable>

                    <Clickable
                        className={cl("stat-card", "stat-zero", { active: activeTab === "zeroFriends" })}
                        onClick={() => setActiveTab("zeroFriends")}
                    >
                        <span className={cl("stat-label")}>{t("Zero-Affinity Friends", "Sıfır Yakınlıklı Arkadaş", lang)}</span>
                        <strong className={cl("stat-val")}>{viewData.zeroFriends.length}</strong>
                    </Clickable>
                </section>

                <section className={cl("controls")}>
                    <div className={cl("controls-top")}>
                        <div className={cl("tabs")}>
                            <Clickable
                                className={cl("tab", { selected: activeTab === "topUsers" })}
                                onClick={() => setActiveTab("topUsers")}
                            >
                                <span>{t("Top 25 Users", "İlk 25 Kullanıcı", lang)}</span>
                                <span className={cl("count-badge")}>{Math.min(TOP_USERS_LIMIT, viewData.rankedUsers.length)}</span>
                            </Clickable>

                            <Clickable
                                className={cl("tab", { selected: activeTab === "serversChannels" })}
                                onClick={() => setActiveTab("serversChannels")}
                            >
                                <span>{t("Top Servers & Channels", "En İyi Sunucu & Kanallar", lang)}</span>
                                <span className={cl("count-badge")}>{viewData.servers.length + viewData.channels.length}</span>
                            </Clickable>

                            <Clickable
                                className={cl("tab", { selected: activeTab === "nonFriends" })}
                                onClick={() => setActiveTab("nonFriends")}
                            >
                                <span>{t("Non-Friends (High Affinity)", "Arkadaş Olmayan (Yüksek)", lang)}</span>
                                <span className={cl("count-badge")}>{viewData.nonFriends.length}</span>
                            </Clickable>

                            <Clickable
                                className={cl("tab", { selected: activeTab === "zeroFriends" })}
                                onClick={() => setActiveTab("zeroFriends")}
                            >
                                <span>{t("Zero-Affinity Friends", "Sıfır Yakınlıklı Arkadaşlar", lang)}</span>
                                <span className={cl("count-badge")}>{viewData.zeroFriends.length}</span>
                            </Clickable>
                        </div>

                        <div className={cl("search-box")}>
                            <TextInput
                                value={query}
                                onChange={setQuery}
                                placeholder={t("Search user, server, channel, or ID...", "Kullanıcı, sunucu, kanal veya ID ara...", lang)}
                            />
                        </div>
                    </div>

                    {activeTab === "topUsers" ? (
                        <div className={cl("sort-row")}>
                            <span className={cl("sort-label")}>{t("Sort by:", "Sırala:", lang)}</span>
                            <div className={cl("sort-pills")}>
                                {sortOptions.map(opt => (
                                    <Clickable
                                        key={opt.key}
                                        className={cl("sort-pill", { selected: sortBy === opt.key })}
                                        onClick={() => setSortBy(opt.key)}
                                    >
                                        {opt.label}
                                    </Clickable>
                                ))}
                            </div>
                        </div>
                    ) : null}
                </section>

                {activeTab === "topUsers" ? (
                    <section className={cl("list")}>
                        {sortedTopUsers.length === 0 ? (
                            <div className={cl("empty")}>
                                {t(
                                    "No user affinity scores found yet. Click 'Refresh from Discord API' to fetch your latest rankings.",
                                    "Henüz kullanıcı yakınlık puanı bulunamadı. Güncel sıralamanı çekmek için 'Discord API'den Yenile' butonuna tıkla.",
                                    lang
                                )}
                            </div>
                        ) : (
                            sortedTopUsers.map((row, index) => (
                                <UserAffinityCard
                                    key={row.id}
                                    row={row}
                                    rank={index + 1}
                                    maxOverall={maxOverallUsers}
                                    lang={lang}
                                />
                            ))
                        )}
                    </section>
                ) : null}

                {activeTab === "serversChannels" ? (
                    <section className={cl("split-grid")}>
                        <div className={cl("panel")}>
                            <div className={cl("panel-header")}>
                                <span>{t("Top Servers", "En Yüksek Sunucular", lang)}</span>
                                <span className={cl("panel-sub")}>
                                    {t(`${filteredServers.length} ranked`, `${filteredServers.length} sıralandı`, lang)}
                                </span>
                            </div>

                            {filteredServers.length === 0 ? (
                                <div className={cl("empty-compact")}>
                                    {t(
                                        "No server affinities loaded yet. Use 'Refresh from Discord API' to pull server scores.",
                                        "Henüz sunucu yakınlığı yüklenmedi. Sunucu puanlarını çekmek için 'Discord API'den Yenile'ye tıkla.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("compact-list")}>
                                    {filteredServers.map((srv, idx) => {
                                        const pct = Math.min(100, Math.max(2, (srv.combinedScore / maxServerScore) * 100));
                                        return (
                                            <div key={srv.guildId} className={cl("entity-row")}>
                                                <div className={cl("entity-rank")}>#{idx + 1}</div>
                                                {srv.iconUrl
                                                    ? <img className={cl("guild-icon")} src={srv.iconUrl} alt="" loading="lazy" />
                                                    : <div className={cl("guild-icon", "guild-fallback")}>{srv.acronym}</div>}
                                                <div className={cl("entity-main")}>
                                                    <div className={cl("entity-title-row")}>
                                                        <span className={cl("entity-name")}>{srv.name}</span>
                                                        <span className={cl("entity-score")}>{srv.combinedScore.toFixed(2)}</span>
                                                    </div>
                                                    <div className={cl("meter-track")}>
                                                        <div className={cl("meter-fill", "meter-server")} style={{ width: `${pct.toFixed(1)}%` }} />
                                                    </div>
                                                    <div className={cl("entity-meta")}>
                                                        {srv.channelCount > 0
                                                            ? t(
                                                                `${srv.channelCount} active ${srv.channelCount === 1 ? "channel" : "channels"}`,
                                                                `${srv.channelCount} aktif kanal`,
                                                                lang
                                                            )
                                                            : t("From Discord server affinities", "Discord sunucu yakınlığından", lang)}
                                                    </div>
                                                </div>
                                                <Button
                                                    size="small"
                                                    variant="secondary"
                                                    onClick={() => NavigationRouter.transitionTo(`/channels/${srv.guildId}`)}
                                                >
                                                    {t("Open", "Aç", lang)}
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className={cl("panel")}>
                            <div className={cl("panel-header")}>
                                <span>{t("Top Channels", "En Yüksek Kanallar", lang)}</span>
                                <span className={cl("panel-sub")}>
                                    {t(`${filteredChannels.length} ranked`, `${filteredChannels.length} sıralandı`, lang)}
                                </span>
                            </div>

                            {filteredChannels.length === 0 ? (
                                <div className={cl("empty-compact")}>
                                    {t("No channel affinities available in store.", "Mağazada kanal yakınlığı bulunamadı.", lang)}
                                </div>
                            ) : (
                                <div className={cl("compact-list")}>
                                    {filteredChannels.map((ch, idx) => {
                                        const pct = Math.min(100, Math.max(2, (ch.score / maxChannelScore) * 100));
                                        return (
                                            <div key={ch.channelId} className={cl("entity-row")}>
                                                <div className={cl("entity-rank")}>#{idx + 1}</div>
                                                <div className={cl("channel-glyph")}>{ch.isDm ? "@" : "#"}</div>
                                                <div className={cl("entity-main")}>
                                                    <div className={cl("entity-title-row")}>
                                                        <span className={cl("entity-name")}>{ch.name}</span>
                                                        <span className={cl("entity-score")}>{ch.score.toFixed(2)}</span>
                                                    </div>
                                                    <div className={cl("meter-track")}>
                                                        <div className={cl("meter-fill", ch.isDm ? "meter-dm" : "meter-overall")} style={{ width: `${pct.toFixed(1)}%` }} />
                                                    </div>
                                                    <div className={cl("entity-meta")}>{ch.contextLabel}</div>
                                                </div>
                                                <Button
                                                    size="small"
                                                    variant="secondary"
                                                    onClick={() => NavigationRouter.transitionTo(
                                                        ch.guildId
                                                            ? `/channels/${ch.guildId}/${ch.channelId}`
                                                            : `/channels/@me/${ch.channelId}`
                                                    )}
                                                >
                                                    {t("Jump", "Git", lang)}
                                                </Button>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </section>
                ) : null}

                {activeTab === "nonFriends" ? (
                    <section className={cl("list")}>
                        <div className={cl("info-banner")}>
                            {t(
                                "Users Discord ranks high in your interaction graph who are not currently on your friends list.",
                                "Discord'un etkileşim grafiğinde üst sıralara yerleştirdiği ancak şu an arkadaş listende olmayan kullanıcılar.",
                                lang
                            )}
                        </div>
                        {filteredNonFriends.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("No non-friend high-affinity users matched.", "Yüksek yakınlıklı arkadaş olmayan kullanıcı bulunamadı.", lang)}
                            </div>
                        ) : (
                            filteredNonFriends.slice(0, 40).map((row, index) => (
                                <UserAffinityCard
                                    key={row.id}
                                    row={row}
                                    rank={index + 1}
                                    maxOverall={maxOverallUsers}
                                    lang={lang}
                                    showSignalBadge
                                />
                            ))
                        )}
                    </section>
                ) : null}

                {activeTab === "zeroFriends" ? (
                    <section className={cl("list")}>
                        <div className={cl("info-banner")}>
                            {t(
                                "Friends with no recorded affinity score (or near zero) — helpful for spotting quiet or inactive friendships.",
                                "Kayıtlı yakınlık puanı olmayan (veya sıfıra yakın) arkadaşlar — uzun süredir etkileşim olmayan arkadaşlıkları görmek için ideal.",
                                lang
                            )}
                        </div>
                        {filteredZeroFriends.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("Every friend in this view has active affinity.", "Bu görünümdeki tüm arkadaşlarının aktif yakınlık puanı var.", lang)}
                            </div>
                        ) : (
                            <>
                                {visibleZeroFriends.map(friend => {
                                    const duration = friend.friendSinceMs !== null
                                        ? formatDurationShort(Date.now() - friend.friendSinceMs, lang)
                                        : null;
                                    const sinceDate = friend.friendSinceMs !== null
                                        ? moment(friend.friendSinceMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")
                                        : null;
                                    return (
                                        <div key={friend.id} className={cl("zero-row")}>
                                            <Clickable className={cl("avatar-btn")} onClick={() => openUserProfile(friend.id)}>
                                                {friend.avatarUrl
                                                    ? <img className={cl("avatar")} src={friend.avatarUrl} alt="" loading="lazy" />
                                                    : <div className={cl("avatar", "avatar-fallback")}>{friend.displayName.slice(0, 1).toUpperCase()}</div>}
                                            </Clickable>

                                            <div className={cl("user-ident")}>
                                                <div className={cl("ident-line")}>
                                                    <Clickable className={cl("display-name")} onClick={() => openUserProfile(friend.id)}>
                                                        {friend.displayName}
                                                    </Clickable>
                                                    <span className={cl("username")}>{friend.username}</span>
                                                    <span className={cl("pill", "pill-zero")}>
                                                        {friend.overall > 0
                                                            ? `${(friend.overall * 100).toFixed(2)}%`
                                                            : t("0% Affinity", "%0 Yakınlık", lang)}
                                                    </span>
                                                </div>
                                                <div className={cl("ident-sub")}>
                                                    {duration && sinceDate ? (
                                                        <Tooltip text={t(`Friends since ${sinceDate}`, `Arkadaşlık başlangıcı: ${sinceDate}`, lang)}>
                                                            {tooltipProps => (
                                                                <span {...tooltipProps} className={cl("sub-chip")}>
                                                                    {t(`Friends ${duration}`, `${duration} arkadaş`, lang)}
                                                                </span>
                                                            )}
                                                        </Tooltip>
                                                    ) : null}
                                                    <span className={cl("sub-chip")}>
                                                        {friend.mutualGuildCount > 0
                                                            ? t(
                                                                `${friend.mutualGuildCount} mutual ${friend.mutualGuildCount === 1 ? "server" : "servers"}`,
                                                                `${friend.mutualGuildCount} ortak sunucu`,
                                                                lang
                                                            )
                                                            : t("No mutual servers", "Ortak sunucu yok", lang)}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className={cl("user-actions")}>
                                                <Button size="small" variant="secondary" onClick={() => openUserProfile(friend.id)}>
                                                    {t("Profile", "Profil", lang)}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="secondary"
                                                    onClick={() => {
                                                        if (friend.dmChannelId) NavigationRouter.transitionTo(`/channels/@me/${friend.dmChannelId}`);
                                                        else void openPrivateChannel(friend.id);
                                                    }}
                                                >
                                                    DM
                                                </Button>
                                            </div>
                                        </div>
                                    );
                                })}

                                {filteredZeroFriends.length > zeroVisible ? (
                                    <div className={cl("pager")}>
                                        <span className={cl("pager-info")}>
                                            {t(
                                                `Showing ${visibleZeroFriends.length} of ${filteredZeroFriends.length}`,
                                                `${filteredZeroFriends.length} kişiden ${visibleZeroFriends.length} tanesi gösteriliyor`,
                                                lang
                                            )}
                                        </span>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setZeroVisible(c => c + ZERO_FRIENDS_PAGE_SIZE)}
                                        >
                                            {t("Show more", "Daha fazla göster", lang)}
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </section>
                ) : null}
            </div>
        </div>
    );
}

export const AffinityRadarView = ErrorBoundary.wrap(AffinityRadarInner);
