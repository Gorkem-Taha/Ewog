import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Activity, RenderModalProps, Role } from "@ewog/discord-types";
import { openAvatarLightbox, toHighResAvatarUrl } from "@userplugins/reportsHub/InboxPage";
import { categoryOf, getCategoryName, jumpTo, type Report, reportTime, useInbox } from "@userplugins/reportsHub/store";
import { openNote, personNotes } from "@userplugins/userNotes";
import {
    EVENT_META,
    formatDateTimeFull,
    getEventLabel,
    loadVoiceLogs,
    useVoiceLog,
    type VoiceLogEvent
} from "@userplugins/voiceActivityLog/store";
import { isWatchedUser, toggleWatchedUser, useWatchedUserIds } from "@userplugins/watchlistAlerts";
import { classNameFactory } from "@utils/css";
import { copyWithToast, getGuildAcronym, openUserProfile } from "@utils/discord";
import { Logger } from "@utils/Logger";
import {
    ChannelStore,
    Clickable,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    IconUtils,
    Modal,
    moment,
    PermissionsBits,
    PresenceStore,
    React,
    RelationshipStore,
    RestAPI,
    SnowflakeUtils,
    useEffect,
    useMemo,
    UserProfileStore,
    UserStore,
    UserUtils,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

const cl = classNameFactory("vc-userintel-");
const logger = new Logger("UserIntel");

type IntelTab = "overview" | "servers" | "history";

interface FlagBadgeDef {
    bit: number;
    id: string;
    label: string;
    labelTr: string;
    emoji: string;
}

const FLAG_BADGES: readonly FlagBadgeDef[] = [
    { bit: 1 << 0, id: "staff", label: "Discord Staff", labelTr: "Discord Ekibi", emoji: "🛡️" },
    { bit: 1 << 1, id: "partner", label: "Partnered Server Owner", labelTr: "Partner Sunucu Sahibi", emoji: "♾️" },
    { bit: 1 << 2, id: "hypesquad", label: "HypeSquad Events", labelTr: "HypeSquad Etkinlikleri", emoji: "🎉" },
    { bit: 1 << 3, id: "bug_hunter_1", label: "Bug Hunter Level 1", labelTr: "Hata Avcısı Seviye 1", emoji: "🐛" },
    { bit: 1 << 6, id: "bravery", label: "HypeSquad Bravery", labelTr: "HypeSquad Bravery", emoji: "💜" },
    { bit: 1 << 7, id: "brilliance", label: "HypeSquad Brilliance", labelTr: "HypeSquad Brilliance", emoji: "🧡" },
    { bit: 1 << 8, id: "balance", label: "HypeSquad Balance", labelTr: "HypeSquad Balance", emoji: "💚" },
    { bit: 1 << 9, id: "early_supporter", label: "Early Supporter", labelTr: "Erken Dönem Destekçisi", emoji: "⭐" },
    { bit: 1 << 14, id: "bug_hunter_2", label: "Bug Hunter Level 2", labelTr: "Hata Avcısı Seviye 2", emoji: "🐞" },
    { bit: 1 << 17, id: "verified_dev", label: "Early Verified Bot Developer", labelTr: "Erken Doğrulanmış Bot Geliştiricisi", emoji: "⚙️" },
    { bit: 1 << 18, id: "certified_mod", label: "Moderator Programs Alumni", labelTr: "Moderatör Programları Mezunu", emoji: "⚖️" },
    { bit: 1 << 22, id: "active_dev", label: "Active Developer", labelTr: "Aktif Geliştirici", emoji: "💻" }
];

const CONNECTION_META: Record<string, { label: string; emoji: string; }> = {
    steam: { label: "Steam", emoji: "🎮" },
    github: { label: "GitHub", emoji: "🐙" },
    spotify: { label: "Spotify", emoji: "🎵" },
    youtube: { label: "YouTube", emoji: "▶️" },
    twitch: { label: "Twitch", emoji: "📺" },
    twitter: { label: "X (Twitter)", emoji: "𝕏" },
    twitter_legacy: { label: "Twitter", emoji: "🐦" },
    reddit: { label: "Reddit", emoji: "👽" },
    playstation: { label: "PlayStation", emoji: "🎮" },
    xbox: { label: "Xbox", emoji: "🎮" },
    epicgames: { label: "Epic Games", emoji: "🕹️" },
    riotgames: { label: "Riot Games", emoji: "⚔️" },
    leagueoflegends: { label: "League of Legends", emoji: "⚔️" },
    battlenet: { label: "Battle.net", emoji: "🛡️" },
    roblox: { label: "Roblox", emoji: "🧱" },
    tiktok: { label: "TikTok", emoji: "🎬" },
    instagram: { label: "Instagram", emoji: "📷" },
    bluesky: { label: "Bluesky", emoji: "🦋" },
    mastodon: { label: "Mastodon", emoji: "🐘" },
    soundcloud: { label: "SoundCloud", emoji: "☁️" },
    crunchyroll: { label: "Crunchyroll", emoji: "🍥" },
    domain: { label: "Domain", emoji: "🌐" },
    paypal: { label: "PayPal", emoji: "💳" },
    ebay: { label: "eBay", emoji: "🛒" },
    facebook: { label: "Facebook", emoji: "📘" },
    bungie: { label: "Bungie", emoji: "🚀" },
    "amazon-music": { label: "Amazon Music", emoji: "🎧" }
};

interface LiveBadge {
    id: string;
    description: string;
    icon: string;
    link?: string;
}

interface LiveConnection {
    type: string;
    id: string;
    name: string;
    verified: boolean;
}

interface LiveProfileData {
    badges: LiveBadge[];
    banner: string | null;
    bio: string | null;
    pronouns: string | null;
    accentColor: number | null;
    legacyUsername: string | null;
    premiumSince: string | null;
    premiumGuildSince: string | null;
    connectedAccounts: LiveConnection[];
    mutualFriendsCount: number | null;
    mutualGuildNicks: Record<string, string | null>;
    fallbackUser: {
        username: string | null;
        globalName: string | null;
        bot: boolean;
        publicFlags: number;
        primaryGuildTag: string | null;
    };
}

interface ResolvedRole {
    id: string;
    name: string;
    colorHex: string | null;
    position: number;
    isAdmin: boolean;
    isMod: boolean;
}

interface MutualGuildInfo {
    id: string;
    name: string;
    acronym: string;
    iconUrl: string | null;
    isOwner: boolean;
    hasAdmin: boolean;
    hasMod: boolean;
    nick: string | null;
    joinedAt: string | null;
    roles: ResolvedRole[];
}

function asRecord(val: unknown): Record<string, unknown> | null {
    return typeof val === "object" && val !== null ? val as Record<string, unknown> : null;
}

function nonEmptyString(val: unknown): string | null {
    if (typeof val !== "string") return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function parseLiveProfile(raw: unknown): LiveProfileData | null {
    const rec = asRecord(raw);
    if (!rec) return null;

    const userObj = asRecord(rec.user);
    const userProfile = asRecord(rec.user_profile);
    const primaryGuild = asRecord(userObj?.primary_guild);

    const badges: LiveBadge[] = [];
    if (Array.isArray(rec.badges)) {
        for (const item of rec.badges) {
            const br = asRecord(item);
            if (!br) continue;
            const id = typeof br.id === "string" ? br.id : "";
            const description = typeof br.description === "string" ? br.description : "";
            const icon = typeof br.icon === "string" ? br.icon : "";
            const link = typeof br.link === "string" ? br.link : undefined;
            if (!id && !description) continue;
            badges.push({ id: id || description, description: description || id, icon, link });
        }
    }

    const connectedAccounts: LiveConnection[] = [];
    if (Array.isArray(rec.connected_accounts)) {
        for (const item of rec.connected_accounts) {
            const cr = asRecord(item);
            if (!cr) continue;
            const type = typeof cr.type === "string" ? cr.type : "";
            const name = typeof cr.name === "string" ? cr.name : "";
            const id = typeof cr.id === "string" ? cr.id : name;
            if (!type || !name) continue;
            connectedAccounts.push({ type, id, name, verified: Boolean(cr.verified) });
        }
    }

    const mutualGuildNicks: Record<string, string | null> = {};
    if (Array.isArray(rec.mutual_guilds)) {
        for (const item of rec.mutual_guilds) {
            const mr = asRecord(item);
            if (!mr || typeof mr.id !== "string") continue;
            mutualGuildNicks[mr.id] = typeof mr.nick === "string" && mr.nick.trim() ? mr.nick.trim() : null;
        }
    }

    const banner = nonEmptyString(userProfile?.banner) ?? nonEmptyString(userObj?.banner);
    const bio = nonEmptyString(userProfile?.bio) ?? nonEmptyString(userObj?.bio);
    const pronouns = nonEmptyString(userProfile?.pronouns);
    const accentColor = typeof userProfile?.accent_color === "number"
        ? userProfile.accent_color
        : (typeof userObj?.accent_color === "number" ? userObj.accent_color : null);

    return {
        badges,
        banner,
        bio,
        pronouns,
        accentColor,
        legacyUsername: nonEmptyString(rec.legacy_username),
        premiumSince: nonEmptyString(rec.premium_since),
        premiumGuildSince: nonEmptyString(rec.premium_guild_since),
        connectedAccounts,
        mutualFriendsCount: typeof rec.mutual_friends_count === "number" ? rec.mutual_friends_count : null,
        mutualGuildNicks,
        fallbackUser: {
            username: nonEmptyString(userObj?.username),
            globalName: nonEmptyString(userObj?.global_name),
            bot: Boolean(userObj?.bot),
            publicFlags: typeof userObj?.public_flags === "number" ? userObj.public_flags : 0,
            primaryGuildTag: nonEmptyString(primaryGuild?.tag)
        }
    };
}

function formatAge(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const days = Math.floor(safe / 86_400_000);
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const remDays = days % 30;
    const parts: string[] = [];
    if (years > 0) parts.push(t(`${years}y`, `${years} yıl`, lang));
    if (months > 0) parts.push(t(`${months}mo`, `${months} ay`, lang));
    if (remDays > 0 || parts.length === 0) parts.push(t(`${remDays}d`, `${remDays} gün`, lang));
    return parts.join(" ");
}

function formatColorHex(color: number | null | undefined): string | null {
    if (typeof color !== "number" || !Number.isFinite(color) || color <= 0) return null;
    return `#${color.toString(16).padStart(6, "0").toUpperCase()}`;
}

function premiumName(premiumType: number | undefined, lang: EwogLanguage): string {
    switch (premiumType) {
        case 1: return "Nitro Classic";
        case 2: return "Nitro";
        case 3: return "Nitro Basic";
        default: return t("Nitro", "Nitro", lang);
    }
}

function statusMeta(status: string, lang: EwogLanguage): { label: string; color: string; } {
    switch (status) {
        case "online": return { label: t("Online", "Çevrimiçi", lang), color: "#23a55a" };
        case "idle": return { label: t("Idle", "Boşta", lang), color: "#f0b232" };
        case "dnd": return { label: t("Do Not Disturb", "Rahatsız Etmeyin", lang), color: "#f23f43" };
        case "streaming": return { label: t("Streaming", "Yayında", lang), color: "#593695" };
        default: return { label: t("Offline", "Çevrimdışı", lang), color: "#80848e" };
    }
}

function formatActivity(activity: Activity, lang: EwogLanguage): { icon: string; kind: string; title: string; detail: string | null; } | null {
    if (activity.type === 4) {
        const emojiPrefix = activity.emoji?.name && !activity.emoji.id ? `${activity.emoji.name} ` : "";
        const text = `${emojiPrefix}${activity.state ?? ""}`.trim();
        if (!text) return null;
        return {
            icon: "💬",
            kind: t("Status", "Durum", lang),
            title: text,
            detail: null
        };
    }

    const detailParts = [activity.details, activity.state].filter((s): s is string => Boolean(s && s.trim()));
    const detail = detailParts.length > 0 ? detailParts.join(" · ") : null;

    switch (activity.type) {
        case 0:
            return { icon: "🎮", kind: t("Playing", "Oynuyor", lang), title: activity.name, detail };
        case 1:
            return { icon: "📺", kind: t("Streaming", "Yayında", lang), title: activity.name, detail };
        case 2:
            return { icon: "🎵", kind: t("Listening", "Dinliyor", lang), title: activity.name, detail };
        case 3:
            return { icon: "👀", kind: t("Watching", "İzliyor", lang), title: activity.name, detail };
        case 5:
            return { icon: "🏆", kind: t("Competing", "Yarışıyor", lang), title: activity.name, detail };
        default:
            return { icon: "✨", kind: t("Activity", "Etkinlik", lang), title: activity.name, detail };
    }
}

function getModPermissionMask(): bigint {
    const bits = [
        PermissionsBits?.MANAGE_GUILD,
        PermissionsBits?.KICK_MEMBERS,
        PermissionsBits?.BAN_MEMBERS,
        PermissionsBits?.MANAGE_CHANNELS,
        PermissionsBits?.MANAGE_ROLES,
        PermissionsBits?.MANAGE_MESSAGES,
        PermissionsBits?.MODERATE_MEMBERS
    ];
    let mask = 0n;
    for (const bit of bits) {
        if (typeof bit === "bigint") mask |= bit;
    }
    return mask;
}

function getConnectionInfo(type: string): { label: string; emoji: string; } {
    const lower = type.toLowerCase();
    const known = CONNECTION_META[lower];
    if (known) return known;
    return {
        label: lower.charAt(0).toUpperCase() + lower.slice(1).replace(/[_-]+/g, " "),
        emoji: "🔗"
    };
}

function formatDateWithAge(dateInput: string | number | Date | null | undefined, lang: EwogLanguage): string | null {
    if (!dateInput) return null;
    const ms = dateInput instanceof Date
        ? dateInput.getTime()
        : (typeof dateInput === "number" ? dateInput : Date.parse(dateInput));
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const formatted = moment(ms).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY");
    return `${formatted} (${formatAge(Date.now() - ms, lang)})`;
}

function collectRoleList(guildId: string): Role[] {
    try {
        const sorted = GuildRoleStore?.getSortedRoles?.(guildId);
        if (Array.isArray(sorted) && sorted.length > 0) return sorted;
    } catch (err) {
        logger.debug("getSortedRoles fallback", err);
    }
    try {
        const snapshot = GuildRoleStore?.getRolesSnapshot?.(guildId);
        if (snapshot) return Object.values(snapshot);
    } catch (err) {
        logger.debug("getRolesSnapshot failed", err);
    }
    return [];
}

export interface UserIntelModalProps extends RenderModalProps {
    userId: string;
}

export function UserIntelModal({ userId, ...modalProps }: UserIntelModalProps) {
    const lang = useEwogLanguage();
    const [tab, setTab] = useState<IntelTab>("overview");
    const [liveProfile, setLiveProfile] = useState<LiveProfileData | null>(null);
    const [loadingLive, setLoadingLive] = useState(true);
    const [liveFailed, setLiveFailed] = useState(false);

    useWatchedUserIds();
    const allReports = useInbox(s => s.reports);
    const voiceThreads = useVoiceLog(s => s.threads);

    const currentUserId = UserStore?.getCurrentUser?.()?.id;
    const isSelf = currentUserId === userId;
    const noteEntry = personNotes.useList(s => s.items.find(item => item.ownerId === currentUserId && item.userId === userId));

    useEffect(() => {
        void personNotes.load().catch(err => logger.debug("Failed to load user notes.", err));
        void loadVoiceLogs().catch(err => logger.debug("Failed to load voice logs.", err));
    }, []);

    useEffect(() => {
        let cancelled = false;
        setLoadingLive(true);
        setLiveFailed(false);
        setLiveProfile(null);

        if (!UserStore?.getUser?.(userId)) {
            void UserUtils.getUser(userId).catch(err => logger.debug("UserUtils.getUser failed.", err));
        }

        RestAPI.get({
            url: `/users/${userId}/profile`,
            query: {
                with_mutual_guilds: true,
                with_mutual_friends_count: true
            }
        }).then(res => {
            if (cancelled) return;
            const parsed = parseLiveProfile(res?.body);
            if (parsed) setLiveProfile(parsed);
        }).catch(err => {
            if (cancelled) return;
            logger.debug("Live profile fetch unavailable, using local stores.", err);
            setLiveFailed(true);
        }).finally(() => {
            if (!cancelled) setLoadingLive(false);
        });

        return () => {
            cancelled = true;
        };
    }, [userId]);

    const stores = useMemo(
        () => [
            UserStore,
            UserProfileStore,
            PresenceStore,
            VoiceStateStore,
            RelationshipStore,
            GuildStore,
            GuildMemberStore,
            GuildRoleStore,
            ChannelStore
        ].filter(Boolean),
        []
    );

    const storeKey = useStateFromStores(
        stores,
        () => {
            try {
                const user = UserStore?.getUser?.(userId);
                const profile = UserProfileStore?.getUserProfile?.(userId);
                const status = PresenceStore?.getStatus?.(userId) ?? "offline";
                const activities = PresenceStore?.getActivities?.(userId) ?? [];
                const actSig = activities.map(a => `${a.type}:${a.name}:${a.details ?? ""}:${a.state ?? ""}`).join(";");
                const voice = VoiceStateStore?.getVoiceStateForUser?.(userId);
                const isFriend = RelationshipStore?.isFriend?.(userId) ? "1" : "0";
                const since = isFriend === "1" ? (RelationshipStore?.getSince?.(userId) ?? "") : "";
                const dmId = ChannelStore?.getDMFromUserId?.(userId) ?? "";
                const guildCount = GuildStore?.getGuildCount?.() ?? 0;
                const memberVersion = GuildMemberStore?.getMemberVersion?.() ?? 0;
                const mutualFriends = UserProfileStore?.getMutualFriendsCount?.(userId) ?? -1;
                return [
                    user?.username ?? "",
                    user?.globalName ?? "",
                    user?.avatar ?? "",
                    user?.banner ?? "",
                    user?.bot ? "1" : "0",
                    String(user?.publicFlags ?? 0),
                    String(user?.flags ?? 0),
                    user?.primaryGuild?.tag ?? "",
                    String(profile?.badges?.length ?? 0),
                    profile?.bio ?? "",
                    profile?.pronouns ?? "",
                    String(profile?.accentColor ?? ""),
                    status,
                    actSig,
                    voice?.channelId ?? "",
                    voice?.selfStream || voice?.stream ? "1" : "0",
                    voice?.selfVideo ? "1" : "0",
                    voice?.selfMute ? "1" : "0",
                    voice?.mute ? "1" : "0",
                    voice?.selfDeaf ? "1" : "0",
                    voice?.deaf ? "1" : "0",
                    voice?.suppress ? "1" : "0",
                    isFriend,
                    since,
                    dmId,
                    String(guildCount),
                    String(memberVersion),
                    String(mutualFriends)
                ].join("|");
            } catch (err) {
                logger.debug("Store fingerprint error.", err);
                return userId;
            }
        },
        [userId]
    );

    const intel = useMemo(() => {
        const user = UserStore?.getUser?.(userId);
        const profile = UserProfileStore?.getUserProfile?.(userId);

        const displayName = user?.globalName
            ?? user?.username
            ?? liveProfile?.fallbackUser.globalName
            ?? liveProfile?.fallbackUser.username
            ?? `User ${userId}`;
        const username = user?.username ?? liveProfile?.fallbackUser.username ?? userId;
        const isBot = Boolean(user?.bot ?? liveProfile?.fallbackUser.bot);
        const primaryGuildTag = user?.primaryGuild?.tag ?? liveProfile?.fallbackUser.primaryGuildTag ?? null;
        const avatarUrl = user?.getAvatarURL?.(undefined, 256, true) ?? IconUtils.getDefaultAvatarURL(userId);

        const bannerHash = liveProfile?.banner ?? profile?.banner ?? user?.banner ?? null;
        const bannerUrl = bannerHash
            ? (IconUtils.getUserBannerURL({ id: userId, banner: bannerHash, canAnimate: true, size: 1024 }) ?? null)
            : null;

        const accentColor = liveProfile?.accentColor ?? profile?.accentColor ?? null;
        const accentHex = formatColorHex(accentColor);
        const bio = liveProfile?.bio ?? nonEmptyString(profile?.bio);
        const pronouns = liveProfile?.pronouns ?? nonEmptyString(profile?.pronouns);
        const legacyUsername = liveProfile?.legacyUsername ?? nonEmptyString(profile?.legacyUsername);
        const premiumSince = liveProfile?.premiumSince ?? (profile?.premiumSince ? profile.premiumSince.toISOString() : null);
        const premiumGuildSince = liveProfile?.premiumGuildSince ?? (profile?.premiumGuildSince ? profile.premiumGuildSince.toISOString() : null);

        let createdAtMs = 0;
        try {
            createdAtMs = SnowflakeUtils.extractTimestamp(userId);
        } catch {
            createdAtMs = user?.createdAt?.getTime?.() ?? 0;
        }

        const isFriend = RelationshipStore?.isFriend?.(userId) ?? false;
        const friendSince = isFriend ? nonEmptyString(RelationshipStore?.getSince?.(userId)) : null;
        const dmChannelId = ChannelStore?.getDMFromUserId?.(userId) ?? null;

        const mutualFriendsCount = liveProfile?.mutualFriendsCount
            ?? UserProfileStore?.getMutualFriendsCount?.(userId)
            ?? null;

        const status = PresenceStore?.getStatus?.(userId) ?? "offline";
        const rawActivities = PresenceStore?.getActivities?.(userId) ?? [];

        const voiceState = VoiceStateStore?.getVoiceStateForUser?.(userId);
        const voiceChannel = voiceState?.channelId ? ChannelStore?.getChannel?.(voiceState.channelId) : undefined;
        const voiceGuild = voiceChannel?.guild_id ? GuildStore?.getGuild?.(voiceChannel.guild_id) : undefined;
        const voiceJump = voiceChannel
            ? (voiceChannel.guild_id ? `/channels/${voiceChannel.guild_id}/${voiceChannel.id}` : `/channels/@me/${voiceChannel.id}`)
            : null;

        const voice = voiceState?.channelId
            ? {
                channelId: voiceState.channelId,
                channelName: voiceChannel?.name || t("Voice Channel", "Sesli Kanal", lang),
                guildName: voiceGuild?.name ?? t("Direct Call", "Özel Arama", lang),
                jump: voiceJump,
                streaming: Boolean(voiceState.selfStream || voiceState.stream),
                camera: Boolean(voiceState.selfVideo),
                selfMute: Boolean(voiceState.selfMute),
                serverMute: Boolean(voiceState.mute),
                selfDeaf: Boolean(voiceState.selfDeaf),
                serverDeaf: Boolean(voiceState.deaf),
                suppressed: Boolean(voiceState.suppress)
            }
            : null;

        const badges: { key: string; label: string; iconUrl?: string; emoji?: string; }[] = [];
        const seenBadges = new Set<string>();
        const officialBadges = (liveProfile && liveProfile.badges.length > 0)
            ? liveProfile.badges
            : (profile?.badges ?? []);

        for (const badge of officialBadges) {
            const key = badge.id || badge.description;
            if (seenBadges.has(key)) continue;
            seenBadges.add(key);
            badges.push({
                key,
                label: badge.description || badge.id,
                iconUrl: badge.icon ? `https://cdn.discordapp.com/badge-icons/${badge.icon}.png` : undefined
            });
        }

        if (badges.length === 0) {
            const flagsMask = Number(user?.publicFlags ?? liveProfile?.fallbackUser.publicFlags ?? 0) | Number(user?.flags ?? 0);
            for (const fb of FLAG_BADGES) {
                if ((flagsMask & fb.bit) !== 0) {
                    badges.push({
                        key: `flag:${fb.id}`,
                        label: t(fb.label, fb.labelTr, lang),
                        emoji: fb.emoji
                    });
                }
            }
            if (user?.premiumType && user.premiumType > 0) {
                badges.push({
                    key: "nitro",
                    label: premiumName(user.premiumType, lang),
                    emoji: "💎"
                });
            }
        }

        const connectedAccounts: LiveConnection[] = (liveProfile && liveProfile.connectedAccounts.length > 0)
            ? liveProfile.connectedAccounts
            : (profile?.connectedAccounts ?? []).map(acc => ({
                type: acc.type,
                id: acc.id,
                name: acc.name,
                verified: Boolean(acc.verified)
            }));

        const adminBit = typeof PermissionsBits?.ADMINISTRATOR === "bigint" ? PermissionsBits.ADMINISTRATOR : 0n;
        const modMask = getModPermissionMask();
        const mutualGuilds: MutualGuildInfo[] = [];
        const guilds = GuildStore?.getGuildsArray?.() ?? [];

        for (const guild of guilds) {
            if (!GuildMemberStore?.isMember?.(guild.id, userId)) continue;
            const member = GuildMemberStore?.getMember?.(guild.id, userId);
            const memberRoleIds = new Set(member?.roles ?? []);
            const allRoles = collectRoleList(guild.id);
            const roles: ResolvedRole[] = [];

            for (const role of allRoles) {
                if (role.id === guild.id || !memberRoleIds.has(role.id)) continue;
                const perms = typeof role.permissions === "bigint" ? role.permissions : 0n;
                const isAdmin = adminBit !== 0n && (perms & adminBit) !== 0n;
                const isMod = !isAdmin && modMask !== 0n && (perms & modMask) !== 0n;
                const colorHex = role.colorString && role.colorString !== "#000000"
                    ? role.colorString
                    : formatColorHex(role.color);
                roles.push({
                    id: role.id,
                    name: role.name,
                    colorHex,
                    position: role.position,
                    isAdmin,
                    isMod
                });
            }

            roles.sort((a, b) => b.position - a.position);

            const isOwner = guild.ownerId === userId;
            const hasAdmin = isOwner || roles.some(r => r.isAdmin);
            const hasMod = !hasAdmin && roles.some(r => r.isMod);
            const iconUrl = guild.icon
                ? (IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 64, canAnimate: false }) ?? null)
                : null;

            mutualGuilds.push({
                id: guild.id,
                name: guild.name,
                acronym: getGuildAcronym(guild),
                iconUrl,
                isOwner,
                hasAdmin,
                hasMod,
                nick: member?.nick ?? liveProfile?.mutualGuildNicks[guild.id] ?? null,
                joinedAt: member?.joinedAt ?? null,
                roles
            });
        }

        mutualGuilds.sort((a, b) => {
            const rank = (g: MutualGuildInfo) => (g.isOwner ? 3 : g.hasAdmin ? 2 : g.hasMod ? 1 : 0);
            return rank(b) - rank(a) || b.roles.length - a.roles.length || a.name.localeCompare(b.name);
        });

        return {
            displayName,
            username,
            isBot,
            primaryGuildTag,
            avatarUrl,
            bannerUrl,
            accentHex,
            bio,
            pronouns,
            legacyUsername,
            premiumSince,
            premiumGuildSince,
            createdAtMs,
            isFriend,
            friendSince,
            dmChannelId,
            mutualFriendsCount,
            status,
            rawActivities,
            voice,
            badges,
            connectedAccounts,
            mutualGuilds
        };
    }, [userId, storeKey, liveProfile, lang]);

    const userReports = useMemo<Report[]>(() => {
        return allReports
            .filter(r => r.userId === userId)
            .slice()
            .sort((a, b) => reportTime(b) - reportTime(a));
    }, [allReports, userId]);

    const userVoiceEvents = useMemo<VoiceLogEvent[]>(() => {
        const events: VoiceLogEvent[] = [];
        for (const thread of Object.values(voiceThreads)) {
            for (const ev of thread.events) {
                if (ev.userId === userId) events.push(ev);
            }
        }
        events.sort((a, b) => b.time - a.time);
        return events.slice(0, 50);
    }, [voiceThreads, userId]);

    const formattedActivities = useMemo(() => {
        const list: { key: string; icon: string; kind: string; title: string; detail: string | null; }[] = [];
        for (let i = 0; i < intel.rawActivities.length; i++) {
            const act = intel.rawActivities[i];
            const formatted = formatActivity(act, lang);
            if (!formatted) continue;
            list.push({ key: `${act.type}:${act.id ?? act.name}:${i}`, ...formatted });
        }
        return list;
    }, [intel.rawActivities, lang]);

    const watched = !isSelf && isWatchedUser(userId);
    const status = statusMeta(intel.status, lang);
    const createdText = intel.createdAtMs > 0
        ? `${moment(intel.createdAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")} (${formatAge(Date.now() - intel.createdAtMs, lang)})`
        : "—";
    const friendSinceText = formatDateWithAge(intel.friendSince, lang);
    const nitroSinceText = formatDateWithAge(intel.premiumSince, lang);
    const boostSinceText = formatDateWithAge(intel.premiumGuildSince, lang);

    function handleJump(path: string) {
        modalProps.onClose();
        jumpTo(path);
    }

    function handleCopyDossier() {
        const lines = [
            `${intel.displayName} (@${intel.username})${intel.isBot ? " [BOT]" : ""}${intel.primaryGuildTag ? ` [${intel.primaryGuildTag}]` : ""}`,
            `ID: ${userId}`,
            `${t("Status", "Durum", lang)}: ${status.label}`,
            `${t("Account Created", "Hesap Kuruluşu", lang)}: ${createdText}`,
            friendSinceText ? `${t("Friends Since", "Arkadaşlık Süresi", lang)}: ${friendSinceText}` : "",
            intel.mutualFriendsCount !== null ? `${t("Mutual Friends", "Ortak Arkadaşlar", lang)}: ${intel.mutualFriendsCount}` : "",
            intel.voice ? `${t("Voice", "Ses", lang)}: ${intel.voice.guildName} › ${intel.voice.channelName}${intel.voice.streaming ? " [LIVE]" : ""}` : "",
            formattedActivities.length > 0
                ? `${t("Activities", "Etkinlikler", lang)}: ${formattedActivities.map(a => `${a.kind} ${a.title}${a.detail ? ` (${a.detail})` : ""}`).join(" | ")}`
                : "",
            intel.pronouns ? `${t("Pronouns", "Zamirler", lang)}: ${intel.pronouns}` : "",
            intel.legacyUsername ? `${t("Legacy Username", "Eski Kullanıcı Adı", lang)}: ${intel.legacyUsername}` : "",
            nitroSinceText ? `${t("Nitro Since", "Nitro Başlangıcı", lang)}: ${nitroSinceText}` : "",
            boostSinceText ? `${t("Boosting Since", "Takviye Başlangıcı", lang)}: ${boostSinceText}` : "",
            intel.accentHex ? `${t("Accent Color", "Vurgu Rengi", lang)}: ${intel.accentHex}` : "",
            `${t("Badges", "Rozetler", lang)} (${intel.badges.length}): ${intel.badges.map(b => b.label).join(", ") || t("None", "Yok", lang)}`,
            intel.connectedAccounts.length > 0
                ? `${t("Connected Accounts", "Bağlı Hesaplar", lang)}: ${intel.connectedAccounts.map(c => `${getConnectionInfo(c.type).label}: ${c.name}`).join(", ")}`
                : "",
            `${t("Mutual Servers", "Ortak Sunucular", lang)} (${intel.mutualGuilds.length}): ${intel.mutualGuilds.slice(0, 10).map(g => `${g.name}${g.nick ? ` (${g.nick})` : ""}`).join(", ") || t("None", "Yok", lang)}`,
            intel.bio ? `${t("Bio", "Hakkında", lang)}: ${intel.bio}` : "",
            noteEntry?.note ? `${t("Private Note", "Özel Not", lang)}: ${noteEntry.note}` : "",
            `${t("Local History", "Yerel Geçmiş", lang)}: ${userReports.length} ${t("reports", "rapor", lang)} · ${userVoiceEvents.length} ${t("voice events", "ses olayı", lang)}`
        ].filter(Boolean);

        void copyWithToast(lines.join("\n"), t("Full user dossier copied.", "Kullanıcı dosyası kopyalandı.", lang));
    }

    const totalHistoryCount = userReports.length + userVoiceEvents.length;

    return (
        <Modal
            {...modalProps}
            size="lg"
            title={t("User Intelligence", "Kullanıcı İnceleme", lang)}
            subtitle={`${intel.displayName} (@${intel.username})`}
            actions={[
                {
                    text: t("Close", "Kapat", lang),
                    variant: "secondary",
                    onClick: modalProps.onClose
                }
            ]}
        >
            <div className={cl("root")}>
                <section className={cl("hero", { "hero-has-banner": Boolean(intel.bannerUrl) })}>
                    {intel.bannerUrl ? (
                        <Clickable
                            className={cl("banner-btn")}
                            onClick={() => openAvatarLightbox({
                                url: intel.bannerUrl ?? "",
                                title: `${intel.displayName} — ${t("Banner", "Afiş", lang)}`,
                                subtitle: `@${intel.username}`,
                                filenameBase: `banner-${userId}`
                            })}
                        >
                            <img className={cl("banner-img")} src={intel.bannerUrl} alt="" />
                            <span className={cl("banner-hint")}>{t("Click to enlarge banner", "Afişi büyütmek için tıkla", lang)}</span>
                        </Clickable>
                    ) : (
                        <div
                            className={cl("accent-strip")}
                            style={intel.accentHex ? { background: intel.accentHex } : undefined}
                        />
                    )}

                    <div className={cl("hero-body")}>
                        <Clickable
                            className={cl("avatar-wrap")}
                            onClick={() => openAvatarLightbox({
                                url: intel.avatarUrl,
                                title: intel.displayName,
                                subtitle: `@${intel.username}`,
                                filenameBase: `avatar-${userId}`
                            })}
                        >
                            <img className={cl("avatar")} src={toHighResAvatarUrl(intel.avatarUrl, 256)} alt="" />
                            <span className={cl("status-dot")} style={{ backgroundColor: status.color }} title={status.label} />
                        </Clickable>

                        <div className={cl("identity")}>
                            <div className={cl("name-row")}>
                                <h2 className={cl("display-name")}>{intel.displayName}</h2>
                                {intel.isBot ? <span className={cl("pill", "pill-bot")}>BOT</span> : null}
                                {intel.primaryGuildTag ? <span className={cl("pill", "pill-clan")}>🏷️ {intel.primaryGuildTag}</span> : null}
                                <span className={cl("pill")} style={{ borderColor: status.color, color: status.color }}>
                                    {status.label}
                                </span>
                                {loadingLive ? (
                                    <span className={cl("pill")}>{t("Fetching live profile...", "Canlı profil alınıyor...", lang)}</span>
                                ) : liveFailed ? (
                                    <span className={cl("pill")}>{t("Local cache", "Yerel önbellek", lang)}</span>
                                ) : null}
                            </div>

                            <div className={cl("sub-row")}>
                                <span>@{intel.username}</span>
                                <span>·</span>
                                <Clickable
                                    className={cl("copy-id")}
                                    onClick={() => void copyWithToast(userId, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}
                                >
                                    ID: {userId}
                                </Clickable>
                            </div>

                            <div className={cl("meta-row")}>
                                <span className={cl("meta-item")}>
                                    <span>{t("Created:", "Kuruluş:", lang)}</span>
                                    <strong>{createdText}</strong>
                                </span>
                                {friendSinceText ? (
                                    <span className={cl("meta-item")}>
                                        <span>{t("Friends:", "Arkadaşlık:", lang)}</span>
                                        <strong>{friendSinceText}</strong>
                                    </span>
                                ) : null}
                                {intel.mutualFriendsCount !== null && !isSelf ? (
                                    <span className={cl("meta-item")}>
                                        <span>{t("Mutual friends:", "Ortak arkadaş:", lang)}</span>
                                        <strong>{intel.mutualFriendsCount}</strong>
                                    </span>
                                ) : null}
                            </div>

                            <div className={cl("actions")}>
                                <Button
                                    size="small"
                                    variant="primary"
                                    onClick={() => {
                                        modalProps.onClose();
                                        openUserProfile(userId);
                                    }}
                                >
                                    {t("Open Discord Profile", "Discord Profilini Aç", lang)}
                                </Button>

                                {intel.dmChannelId && !isSelf ? (
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        onClick={() => handleJump(`/channels/@me/${intel.dmChannelId}`)}
                                    >
                                        {t("Open DM", "DM Aç", lang)}
                                    </Button>
                                ) : null}

                                {!isSelf ? (
                                    <Button
                                        size="small"
                                        variant={watched ? "dangerSecondary" : "secondary"}
                                        onClick={() => toggleWatchedUser(userId)}
                                    >
                                        {watched ? t("Remove Watchlist", "İzlemeden Çıkar", lang) : t("Add to Watchlist", "İzleme Listesine Ekle", lang)}
                                    </Button>
                                ) : null}

                                <Button size="small" variant="secondary" onClick={handleCopyDossier}>
                                    {t("Copy Full Dossier", "Tam Dosyayı Kopyala", lang)}
                                </Button>
                            </div>
                        </div>
                    </div>
                </section>

                {intel.voice || formattedActivities.length > 0 ? (
                    <section className={cl("live-stack")}>
                        {intel.voice ? (
                            <div className={cl("live-banner", "live-voice")}>
                                <div className={cl("live-left")}>
                                    <span className={cl("live-title")}>
                                        {intel.voice.guildName} › 🔊 {intel.voice.channelName}
                                    </span>
                                    {intel.voice.streaming ? <span className={cl("pill", "pill-live")}>LIVE</span> : null}
                                    {intel.voice.camera ? <span className={cl("pill", "pill-voice")}>📷 {t("Cam", "Kamera", lang)}</span> : null}
                                    {intel.voice.serverMute ? (
                                        <span className={cl("pill", "pill-admin")}>🔇 {t("Server Muted", "Sunucu Susturdu", lang)}</span>
                                    ) : intel.voice.selfMute ? (
                                        <span className={cl("pill", "pill-warn")}>🎙️ {t("Muted", "Mikrofon Kapalı", lang)}</span>
                                    ) : null}
                                    {intel.voice.serverDeaf ? (
                                        <span className={cl("pill", "pill-admin")}>🔇 {t("Server Deaf", "Sunucu Sağırlaştırdı", lang)}</span>
                                    ) : intel.voice.selfDeaf ? (
                                        <span className={cl("pill", "pill-warn")}>🎧 {t("Deafened", "Sağır", lang)}</span>
                                    ) : null}
                                    {intel.voice.suppressed ? <span className={cl("pill")}>{t("Suppressed", "Bastırıldı", lang)}</span> : null}
                                </div>
                                {intel.voice.jump ? (
                                    <Button size="small" variant="secondary" onClick={() => intel.voice?.jump && handleJump(intel.voice.jump)}>
                                        {t("Jump to Channel", "Kanala Git", lang)}
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}

                        {formattedActivities.length > 0 ? (
                            <div className={cl("activities-list")}>
                                {formattedActivities.map(act => (
                                    <div key={act.key} className={cl("activity-row")}>
                                        <span>{act.icon}</span>
                                        <span className={cl("activity-kind")}>{act.kind}</span>
                                        <span className={cl("activity-name")}>{act.title}</span>
                                        {act.detail ? <span className={cl("activity-detail")}>— {act.detail}</span> : null}
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </section>
                ) : null}

                <div className={cl("tabs")}>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "overview" })}
                        onClick={() => setTab("overview")}
                    >
                        <span>{t("Overview", "Genel Bakış", lang)}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "servers" })}
                        onClick={() => setTab("servers")}
                    >
                        <span>{t("Mutual Servers & Roles", "Ortak Sunucular & Roller", lang)}</span>
                        <span className={cl("tab-count")}>{intel.mutualGuilds.length}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "history" })}
                        onClick={() => setTab("history")}
                    >
                        <span>{t("History", "Geçmiş", lang)}</span>
                        <span className={cl("tab-count")}>{totalHistoryCount}</span>
                    </Clickable>
                </div>

                {tab === "overview" ? (
                    <div className={cl("section-stack")}>
                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>
                                    {t("Official Badges", "Resmi Rozetler", lang)} ({intel.badges.length})
                                </span>
                            </div>
                            {intel.badges.length === 0 ? (
                                <span className={cl("muted")}>
                                    {loadingLive
                                        ? t("Loading badges...", "Rozetler yükleniyor...", lang)
                                        : t("No visible badges on this account.", "Bu hesapta görünen rozet yok.", lang)}
                                </span>
                            ) : (
                                <div className={cl("badges-grid")}>
                                    {intel.badges.map(badge => (
                                        <div key={badge.key} className={cl("badge-chip")}>
                                            {badge.iconUrl
                                                ? <img className={cl("badge-icon")} src={badge.iconUrl} alt="" />
                                                : <span>{badge.emoji ?? "🏅"}</span>}
                                            <span>{badge.label}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>
                                    {t("Connected Accounts", "Bağlı Hesaplar", lang)} ({intel.connectedAccounts.length})
                                </span>
                            </div>
                            {intel.connectedAccounts.length === 0 ? (
                                <span className={cl("muted")}>
                                    {t("No public connected accounts.", "Herkese açık bağlı hesap yok.", lang)}
                                </span>
                            ) : (
                                <div className={cl("connections-grid")}>
                                    {intel.connectedAccounts.map(conn => {
                                        const meta = getConnectionInfo(conn.type);
                                        return (
                                            <Clickable
                                                key={`${conn.type}:${conn.id}`}
                                                className={cl("connection-card")}
                                                onClick={() => void copyWithToast(conn.name, t(`${meta.label} username copied.`, `${meta.label} kullanıcı adı kopyalandı.`, lang))}
                                            >
                                                <div className={cl("connection-left")}>
                                                    <span className={cl("connection-emoji")}>{meta.emoji}</span>
                                                    <div className={cl("connection-text")}>
                                                        <span className={cl("connection-name")}>{conn.name}</span>
                                                        <span className={cl("connection-type")}>{meta.label}</span>
                                                    </div>
                                                </div>
                                                {conn.verified ? (
                                                    <span className={cl("verified-check")} title={t("Verified", "Doğrulanmış", lang)}>✓</span>
                                                ) : null}
                                            </Clickable>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>{t("Profile Details", "Profil Ayrıntıları", lang)}</span>
                            </div>
                            {intel.bio ? <div className={cl("bio-box")}>{intel.bio}</div> : null}
                            <div className={cl("details-grid")}>
                                <div className={cl("detail-item")}>
                                    <span className={cl("detail-label")}>{t("Created Date", "Kuruluş Tarihi", lang)}</span>
                                    <span className={cl("detail-val")}>{createdText}</span>
                                </div>
                                <div className={cl("detail-item")}>
                                    <span className={cl("detail-label")}>{t("Friend Since", "Arkadaşlık Başlangıcı", lang)}</span>
                                    <span className={cl("detail-val")}>
                                        {friendSinceText ?? (isSelf ? t("Your account", "Senin hesabın", lang) : t("Not friends", "Arkadaş değil", lang))}
                                    </span>
                                </div>
                                {intel.pronouns ? (
                                    <div className={cl("detail-item")}>
                                        <span className={cl("detail-label")}>{t("Pronouns", "Zamirler", lang)}</span>
                                        <span className={cl("detail-val")}>{intel.pronouns}</span>
                                    </div>
                                ) : null}
                                {intel.legacyUsername ? (
                                    <div className={cl("detail-item")}>
                                        <span className={cl("detail-label")}>{t("Legacy Username", "Eski Kullanıcı Adı", lang)}</span>
                                        <span className={cl("detail-val")}>{intel.legacyUsername}</span>
                                    </div>
                                ) : null}
                                {nitroSinceText ? (
                                    <div className={cl("detail-item")}>
                                        <span className={cl("detail-label")}>{t("Nitro Since", "Nitro Başlangıcı", lang)}</span>
                                        <span className={cl("detail-val")}>{nitroSinceText}</span>
                                    </div>
                                ) : null}
                                {boostSinceText ? (
                                    <div className={cl("detail-item")}>
                                        <span className={cl("detail-label")}>{t("Boost Since", "Takviye Başlangıcı", lang)}</span>
                                        <span className={cl("detail-val")}>{boostSinceText}</span>
                                    </div>
                                ) : null}
                                {intel.accentHex ? (
                                    <div className={cl("detail-item")}>
                                        <span className={cl("detail-label")}>{t("Accent Color", "Vurgu Rengi", lang)}</span>
                                        <span className={cl("detail-val")}>
                                            <span className={cl("color-swatch")} style={{ backgroundColor: intel.accentHex }} />
                                            <span>{intel.accentHex}</span>
                                        </span>
                                    </div>
                                ) : null}
                            </div>
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>{t("Private Note", "Özel Not", lang)}</span>
                                <Button size="small" variant="secondary" onClick={() => void openNote(userId)}>
                                    {noteEntry?.note ? t("Edit Note", "Notu Düzenle", lang) : t("Add Note", "Not Ekle", lang)}
                                </Button>
                            </div>
                            <div className={cl("note-body")}>
                                {noteEntry?.note
                                    ? noteEntry.note
                                    : <span className={cl("muted")}>{t("No private note saved for this user yet.", "Bu kişi için henüz özel not kaydedilmemiş.", lang)}</span>}
                            </div>
                        </section>
                    </div>
                ) : tab === "servers" ? (
                    <div className={cl("section-stack")}>
                        {intel.mutualGuilds.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("No mutual servers found in local Discord cache.", "Yerel Discord önbelleğinde ortak sunucu bulunamadı.", lang)}
                            </div>
                        ) : (
                            intel.mutualGuilds.map(guild => {
                                const joinedText = formatDateWithAge(guild.joinedAt, lang);
                                return (
                                    <section key={guild.id} className={cl("guild-card")}>
                                        <div className={cl("guild-head")}>
                                            <Clickable className={cl("guild-ident")} onClick={() => handleJump(`/channels/${guild.id}`)}>
                                                {guild.iconUrl
                                                    ? <img className={cl("guild-icon")} src={guild.iconUrl} alt="" />
                                                    : <div className={cl("guild-acronym")}>{guild.acronym}</div>}
                                                <div className={cl("guild-info")}>
                                                    <div className={cl("guild-name-row")}>
                                                        <span className={cl("guild-name")}>{guild.name}</span>
                                                        {guild.isOwner ? <span className={cl("pill", "pill-warn")}>👑 {t("Owner", "Sahip", lang)}</span> : null}
                                                        {!guild.isOwner && guild.hasAdmin ? <span className={cl("pill", "pill-admin")}>ADMIN</span> : null}
                                                        {!guild.isOwner && !guild.hasAdmin && guild.hasMod ? <span className={cl("pill", "pill-mod")}>MOD</span> : null}
                                                    </div>
                                                    <div className={cl("guild-meta")}>
                                                        {guild.nick ? <span>{t("Nickname:", "Takma Ad:", lang)} <strong>{guild.nick}</strong></span> : null}
                                                        {guild.nick && joinedText ? <span>·</span> : null}
                                                        {joinedText ? <span>{t("Joined:", "Katılım:", lang)} {joinedText}</span> : null}
                                                    </div>
                                                </div>
                                            </Clickable>

                                            <Button size="small" variant="secondary" onClick={() => handleJump(`/channels/${guild.id}`)}>
                                                {t("Jump", "Git", lang)}
                                            </Button>
                                        </div>

                                        {guild.roles.length > 0 ? (
                                            <div className={cl("roles-wrap")}>
                                                {guild.roles.map(role => (
                                                    <span
                                                        key={role.id}
                                                        className={cl("role-pill")}
                                                        style={role.colorHex ? { borderColor: `${role.colorHex}66` } : undefined}
                                                    >
                                                        <span
                                                            className={cl("role-dot")}
                                                            style={{ backgroundColor: role.colorHex ?? "#99aab5" }}
                                                        />
                                                        <span>{role.name}</span>
                                                        {role.isAdmin ? (
                                                            <span className={cl("role-tag", "role-tag-admin")}>ADMIN</span>
                                                        ) : role.isMod ? (
                                                            <span className={cl("role-tag", "role-tag-mod")}>MOD</span>
                                                        ) : null}
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <span className={cl("muted")}>{t("No assigned roles.", "Atanmış rol yok.", lang)}</span>
                                        )}
                                    </section>
                                );
                            })
                        )}
                    </div>
                ) : (
                    <div className={cl("section-stack")}>
                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>
                                    {t("ReportsHub History", "ReportsHub Geçmişi", lang)} ({userReports.length})
                                </span>
                            </div>
                            {userReports.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t("No locally stored reports for this user.", "Bu kullanıcı için yerel olarak saklanmış rapor yok.", lang)}
                                </div>
                            ) : (
                                <div className={cl("feed")}>
                                    {userReports.slice(0, 60).map(report => {
                                        const thumbUrls = [report.previewImageUrl, report.previousImageUrl, report.avatarUrl]
                                            .filter((url, idx, arr): url is string => Boolean(url) && arr.indexOf(url) === idx);
                                        return (
                                            <div key={report.id} className={cl("event-row")}>
                                                <div className={cl("event-body")}>
                                                    <div className={cl("event-title")}>
                                                        <span className={cl("pill")}>{getCategoryName(categoryOf(report), lang)}</span>
                                                        <strong>{report.title ?? t("Report", "Rapor", lang)}</strong>
                                                    </div>
                                                    <div className={cl("event-text")}>{report.text.replaceAll("**", "")}</div>
                                                    {report.lines?.map((line, idx) => (
                                                        <div key={`${report.id}:line:${idx}`} className={cl("event-detail")}>{line}</div>
                                                    ))}
                                                    {thumbUrls.length > 0 ? (
                                                        <div className={cl("thumbs")}>
                                                            {thumbUrls.map((url, idx) => (
                                                                <Clickable
                                                                    key={`${report.id}:img:${idx}`}
                                                                    className={cl("thumb")}
                                                                    onClick={() => openAvatarLightbox({
                                                                        url,
                                                                        title: report.title ?? intel.displayName,
                                                                        subtitle: `@${intel.username}`,
                                                                        filenameBase: `report-${userId}-${report.id}`
                                                                    })}
                                                                >
                                                                    <img src={toHighResAvatarUrl(url, 128)} alt="" loading="lazy" />
                                                                </Clickable>
                                                            ))}
                                                        </div>
                                                    ) : null}
                                                    <div className={cl("event-meta")}>
                                                        <span>{moment(reportTime(report)).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")}</span>
                                                    </div>
                                                </div>
                                                {report.jump ? (
                                                    <Button size="small" variant="secondary" onClick={() => report.jump && handleJump(report.jump)}>
                                                        {t("Jump", "Git", lang)}
                                                    </Button>
                                                ) : null}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-header")}>
                                <span className={cl("card-title")}>
                                    {t("Recent Voice Activity", "Son Ses Etkinlikleri", lang)} ({userVoiceEvents.length})
                                </span>
                            </div>
                            {userVoiceEvents.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t("No voice activity log entries recorded for this user.", "Bu kullanıcı için kaydedilmiş ses günlüğü olayı yok.", lang)}
                                </div>
                            ) : (
                                <div className={cl("feed")}>
                                    {userVoiceEvents.map(ev => (
                                        <div key={ev.id} className={cl("event-row")}>
                                            <span className={cl("event-icon")}>{EVENT_META[ev.kind].icon}</span>
                                            <div className={cl("event-body")}>
                                                <div className={cl("event-title")}>
                                                    <strong>{getEventLabel(ev.kind, lang)}</strong>
                                                    {ev.troll ? <span className={cl("pill", "pill-live")}>⚠ {t("Rapid toggle", "Hızlı gir-çık", lang)}</span> : null}
                                                </div>
                                                <div className={cl("event-meta")}>
                                                    <span>{ev.guildName} › 🔊 {ev.channelName}</span>
                                                    <span>·</span>
                                                    <span>{formatDateTimeFull(ev.time)}</span>
                                                </div>
                                                {ev.detail ? <div className={cl("event-detail")}>{ev.detail}</div> : null}
                                            </div>
                                            {ev.guildId ? (
                                                <Button size="small" variant="secondary" onClick={() => handleJump(`/channels/${ev.guildId}/${ev.channelId}`)}>
                                                    {t("Jump", "Git", lang)}
                                                </Button>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    </div>
                )}
            </div>
        </Modal>
    );
}
