import { type EwogLanguage, getEwogLanguage, t } from "@api/EwogI18n";
import type { Channel, Role } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel as isPrivacyLockHiddenChannel, isHiddenGuild as isPrivacyLockHiddenGuild } from "@userplugins/privacyLock/state";
import { Logger } from "@utils/Logger";
import { ChannelStore, GuildStore, PermissionsBits, PermissionStore, SnowflakeUtils } from "@webpack/common";

const logger = new Logger("HiddenChannels");

export const ShowMode = {
    LockIcon: 0,
    LockIconRight: 1,
    EyeIconRight: 2,
} as const;

export const ChannelStyle = {
    Classic: 0,
    Muted: 1,
    Unread: 2,
    MutedUnread: 3,
} as const;

export const GuildChannelKind = {
    GUILD_TEXT: ChannelType.GUILD_TEXT,
    GUILD_VOICE: ChannelType.GUILD_VOICE,
    GUILD_CATEGORY: ChannelType.GUILD_CATEGORY,
    GUILD_ANNOUNCEMENT: ChannelType.GUILD_ANNOUNCEMENT,
    GUILD_STAGE_VOICE: ChannelType.GUILD_STAGE_VOICE,
    GUILD_FORUM: ChannelType.GUILD_FORUM,
    GUILD_MEDIA: ChannelType.GUILD_MEDIA,
} as const;

export type ChannelCategoryBucket = "text" | "voice" | "forum";

export interface ChannelTypeMeta {
    label: string;
    shortLabel: string;
    bucket: ChannelCategoryBucket;
    isVoiceLike: boolean;
    isForumLike: boolean;
}

export interface ChannelAccessSummary {
    missingView: boolean;
    missingConnect: boolean;
    everyoneAllowed: boolean;
    allowedRoles: Role[];
    adminRoles: Role[];
    allowedUserIds: string[];
    deniedRoles: Role[];
    deniedUserIds: string[];
    guildOwnerId?: string;
}

const EXACT_DATE_FORMATTERS: Record<EwogLanguage, Intl.DateTimeFormat> = {
    en: new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    }),
    tr: new Intl.DateTimeFormat("tr-TR", {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    })
};

const SHORT_DATE_FORMATTERS: Record<EwogLanguage, Intl.DateTimeFormat> = {
    en: new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        month: "short",
        year: "numeric"
    }),
    tr: new Intl.DateTimeFormat("tr-TR", {
        day: "numeric",
        month: "short",
        year: "numeric"
    })
};

const SPECIAL_VIRTUAL_CHANNEL_IDS = new Set(["browse", "customize", "guide", "linked-roles", "shop"]);

export function getChannelTypeMeta(type: ChannelType, lang?: EwogLanguage): ChannelTypeMeta {
    switch (type) {
        case GuildChannelKind.GUILD_TEXT:
            return {
                label: t("Text Channel", "Metin Kanalı", lang),
                shortLabel: t("Text", "Metin", lang),
                bucket: "text",
                isVoiceLike: false,
                isForumLike: false
            };
        case GuildChannelKind.GUILD_ANNOUNCEMENT:
            return {
                label: t("Announcement Channel", "Duyuru Kanalı", lang),
                shortLabel: t("News", "Duyuru", lang),
                bucket: "text",
                isVoiceLike: false,
                isForumLike: false
            };
        case GuildChannelKind.GUILD_VOICE:
            return {
                label: t("Voice Channel", "Ses Kanalı", lang),
                shortLabel: t("Voice", "Sesli", lang),
                bucket: "voice",
                isVoiceLike: true,
                isForumLike: false
            };
        case GuildChannelKind.GUILD_STAGE_VOICE:
            return {
                label: t("Stage Channel", "Sahne Kanalı", lang),
                shortLabel: t("Stage", "Sahne", lang),
                bucket: "voice",
                isVoiceLike: true,
                isForumLike: false
            };
        case GuildChannelKind.GUILD_FORUM:
            return {
                label: t("Forum Channel", "Forum Kanalı", lang),
                shortLabel: t("Forum", "Forum", lang),
                bucket: "forum",
                isVoiceLike: false,
                isForumLike: true
            };
        case GuildChannelKind.GUILD_MEDIA:
            return {
                label: t("Media Channel", "Medya Kanalı", lang),
                shortLabel: t("Media", "Medya", lang),
                bucket: "forum",
                isVoiceLike: false,
                isForumLike: true
            };
        default:
            return {
                label: t("Server Channel", "Sunucu Kanalı", lang),
                shortLabel: t("Channel", "Kanal", lang),
                bucket: "text",
                isVoiceLike: false,
                isForumLike: false
            };
    }
}

export function isHiddenChannelRecord(
    channelOrRef: (Channel & { channelId?: string | null; }) | { channelId?: string | null; } | null | undefined,
    checkConnect = false
): boolean {
    try {
        if (channelOrRef == null) return false;
        if (Object.hasOwn(channelOrRef, "channelId") && channelOrRef.channelId == null) return false;

        const channel = "channelId" in channelOrRef && channelOrRef.channelId != null
            ? ChannelStore.getChannel(channelOrRef.channelId)
            : channelOrRef as Channel | undefined;

        if (channel == null) return false;
        if (typeof channel.isDM === "function" && (channel.isDM() || channel.isGroupDM() || channel.isMultiUserDM())) return false;
        if (!channel.guild_id || SPECIAL_VIRTUAL_CHANNEL_IDS.has(channel.id)) return false;
        if (channel.type === GuildChannelKind.GUILD_CATEGORY) return false;

        // Respect PrivacyLock: never treat concealed guilds/channels as hidden channels to reveal
        if (isPrivacyLockHiddenGuild(channel.guild_id) || isPrivacyLockHiddenChannel(channel.id)) return false;

        const cannotView = !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel);
        if (cannotView) return true;

        if (checkConnect && (channel.type === GuildChannelKind.GUILD_VOICE || channel.type === GuildChannelKind.GUILD_STAGE_VOICE)) {
            return !PermissionStore.can(PermissionsBits.CONNECT, channel);
        }

        return false;
    } catch (e) {
        logger.error("isHiddenChannel failed:", e);
        return false;
    }
}

export function extractSnowflakeTimestamp(id: string | null | undefined): number | null {
    if (!id || !/^\d{16,22}$/.test(id)) return null;
    try {
        const ts = SnowflakeUtils.extractTimestamp(id);
        return Number.isFinite(ts) && ts > 0 ? ts : null;
    } catch {
        return null;
    }
}

export function formatExactDate(timestampMs: number | null, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (!timestampMs) return t("Unknown", "Bilinmiyor", active);
    return EXACT_DATE_FORMATTERS[active].format(new Date(timestampMs));
}

export function formatRelativeDate(timestampMs: number | null, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (!timestampMs) return t("No messages yet", "Hiç mesaj yok", active);

    const diffMs = Date.now() - timestampMs;
    if (diffMs < 0) return t("Just now", "Az önce", active);

    const seconds = Math.floor(diffMs / 1000);
    if (seconds < 60) return t("Just now", "Az önce", active);

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return t(`${minutes}m ago`, `${minutes} dk önce`, active);

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t(`${hours}h ago`, `${hours} sa önce`, active);

    const days = Math.floor(hours / 24);
    if (days < 30) return t(`${days}d ago`, `${days} gün önce`, active);

    const months = Math.floor(days / 30);
    if (months < 12) return t(`${months}mo ago`, `${months} ay önce`, active);

    return SHORT_DATE_FORMATTERS[active].format(new Date(timestampMs));
}

export function formatDurationSec(totalSeconds: number, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (totalSeconds <= 0) return t("Off", "Kapalı", active);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts: string[] = [];
    if (hours > 0) parts.push(t(`${hours}h`, `${hours} saat`, active));
    if (minutes > 0) parts.push(t(`${minutes}m`, `${minutes} dk`, active));
    if (seconds > 0) parts.push(t(`${seconds}s`, `${seconds} sn`, active));
    return parts.join(" ");
}

export function formatAutoArchive(minutes: number, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (minutes < 60) return t(`${minutes} min`, `${minutes} dakika`, active);
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t(hours === 1 ? "1 hour" : `${hours} hours`, `${hours} saat`, active);
    const days = Math.floor(hours / 24);
    return t(days === 1 ? "1 day" : `${days} days`, `${days} gün`, active);
}

export function analyzeChannelAccess(
    channel: Channel,
    rolesSnapshot: Record<string, Role> | null | undefined
): ChannelAccessSummary {
    const guildId = channel.guild_id;
    const guild = GuildStore.getGuild(guildId);
    const guildOwnerId = guild?.ownerId;

    const missingView = !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel);
    const isVoiceLike = channel.type === GuildChannelKind.GUILD_VOICE || channel.type === GuildChannelKind.GUILD_STAGE_VOICE;
    const missingConnect = isVoiceLike && !PermissionStore.can(PermissionsBits.CONNECT, channel);

    // If user can view a voice/stage channel but cannot connect, inspect CONNECT permission instead
    const targetBit = missingView ? PermissionsBits.VIEW_CHANNEL : PermissionsBits.CONNECT;

    const overwrites = channel.permissionOverwrites ?? {};
    const roles = rolesSnapshot ? Object.values(rolesSnapshot) : [];
    const sortedRoles = roles.slice().sort((a, b) => b.position - a.position);

    const everyoneRole = rolesSnapshot?.[guildId];
    const everyoneOverwrite = overwrites[guildId];
    const everyoneBaseHas = everyoneRole ? (everyoneRole.permissions & targetBit) === targetBit : false;
    const everyoneDenied = Boolean(everyoneOverwrite && (everyoneOverwrite.deny & targetBit) === targetBit);
    const everyoneExplicitAllow = Boolean(everyoneOverwrite && (everyoneOverwrite.allow & targetBit) === targetBit);
    const everyoneAllowed = (everyoneBaseHas && !everyoneDenied) || everyoneExplicitAllow;

    const allowedRoles: Role[] = [];
    const adminRoles: Role[] = [];
    const deniedRoles: Role[] = [];

    for (const role of sortedRoles) {
        const isEveryone = role.id === guildId;
        const ow = overwrites[role.id];
        const isAdmin = (role.permissions & PermissionsBits.ADMINISTRATOR) === PermissionsBits.ADMINISTRATOR;

        if (isAdmin) {
            adminRoles.push(role);
            continue;
        }

        if (ow && (ow.deny & targetBit) === targetBit) {
            if (!isEveryone) deniedRoles.push(role);
            continue;
        }

        if (isEveryone) {
            if (everyoneAllowed) allowedRoles.push(role);
            continue;
        }

        if (ow && (ow.allow & targetBit) === targetBit) {
            allowedRoles.push(role);
        } else if (everyoneAllowed && (role.permissions & targetBit) === targetBit) {
            // Skip listing every ordinary role when @everyone already has access
        }
    }

    const allowedUserIds: string[] = [];
    const deniedUserIds: string[] = [];

    for (const ow of Object.values(overwrites)) {
        if (ow.type !== 1) continue; // 0 = role, 1 = member
        if ((ow.allow & targetBit) === targetBit) {
            allowedUserIds.push(ow.id);
        } else if ((ow.deny & targetBit) === targetBit) {
            deniedUserIds.push(ow.id);
        }
    }

    return {
        missingView,
        missingConnect,
        everyoneAllowed,
        allowedRoles,
        adminRoles,
        allowedUserIds,
        deniedRoles,
        deniedUserIds,
        guildOwnerId
    };
}

export function buildChannelSummaryText(
    channel: Channel,
    access: ChannelAccessSummary,
    guildName: string,
    categoryName: string | null,
    lang?: EwogLanguage
): string {
    const active = lang ?? getEwogLanguage();
    const meta = getChannelTypeMeta(channel.type, active);
    const createdTs = extractSnowflakeTimestamp(channel.id);
    const lastMsgTs = extractSnowflakeTimestamp(channel.lastMessageId);

    const lines = [
        `${t("Server", "Sunucu", active)}: ${guildName}`,
        `${t("Channel", "Kanal", active)}: #${channel.name} (${meta.label})`,
        `${t("Channel ID", "Kanal ID", active)}: ${channel.id}`,
        `${t("Link", "Bağlantı", active)}: https://discord.com/channels/${channel.guild_id}/${channel.id}`,
        `${t("Status", "Durum", active)}: ${access.missingView
            ? t("Hidden Channel (No View Access)", "Gizli Kanal (Görüntüleme Yok)", active)
            : t("Locked Voice Channel (No Connect Access)", "Kilitli Ses Kanalı (Bağlanma Yok)", active)}`,
        categoryName ? `${t("Category", "Kategori", active)}: ${categoryName}` : null,
        `${t("Created", "Oluşturulma", active)}: ${formatExactDate(createdTs, active)}`,
        `${t("Last Activity", "Son Aktivite", active)}: ${lastMsgTs
            ? `${formatExactDate(lastMsgTs, active)} (${formatRelativeDate(lastMsgTs, active)})`
            : t("No messages yet", "Hiç mesaj yok", active)}`,
        channel.topic ? `${t("Topic", "Konu", active)}: ${channel.topic}` : null,
        access.allowedRoles.length > 0
            ? `${t("Allowed Roles", "Erişebilen Roller", active)} (${access.allowedRoles.length}): ${access.allowedRoles.map(r => r.name).join(", ")}`
            : null,
        access.adminRoles.length > 0
            ? `${t("Admin Roles", "Yönetici Roller", active)} (${access.adminRoles.length}): ${access.adminRoles.map(r => r.name).join(", ")}`
            : null,
        access.allowedUserIds.length > 0
            ? `${t("Users with Explicit Access", "Özel İzinli Kullanıcı Sayısı", active)}: ${access.allowedUserIds.length}`
            : null,
        access.deniedRoles.length > 0
            ? `${t("Denied Roles", "Engellenen Roller", active)} (${access.deniedRoles.length}): ${access.deniedRoles.map(r => r.name).join(", ")}`
            : null
    ].filter((line): line is string => Boolean(line));

    return lines.join("\n");
}
