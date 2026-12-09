import type { Channel, Role } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel as isELockHiddenChannel, isHiddenGuild as isELockHiddenGuild } from "@userplugins/eLock/state";
import { ChannelStore, GuildStore, PermissionsBits, PermissionStore, SnowflakeUtils } from "@webpack/common";

export const enum ShowMode {
    LockIcon,
    LockIconRight,
    EyeIconRight,
}

export const enum ChannelStyle {
    Classic,
    Muted,
    Unread,
    MutedUnread,
}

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

const EXACT_DATE_FORMATTER = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
});

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric"
});

const SPECIAL_VIRTUAL_CHANNEL_IDS = new Set(["browse", "customize", "guide", "linked-roles", "shop"]);

export function getChannelTypeMeta(type: ChannelType): ChannelTypeMeta {
    switch (type) {
        case GuildChannelKind.GUILD_TEXT:
            return { label: "Metin Kanalı", shortLabel: "Metin", bucket: "text", isVoiceLike: false, isForumLike: false };
        case GuildChannelKind.GUILD_ANNOUNCEMENT:
            return { label: "Duyuru Kanalı", shortLabel: "Duyuru", bucket: "text", isVoiceLike: false, isForumLike: false };
        case GuildChannelKind.GUILD_VOICE:
            return { label: "Ses Kanalı", shortLabel: "Sesli", bucket: "voice", isVoiceLike: true, isForumLike: false };
        case GuildChannelKind.GUILD_STAGE_VOICE:
            return { label: "Sahne Kanalı", shortLabel: "Sahne", bucket: "voice", isVoiceLike: true, isForumLike: false };
        case GuildChannelKind.GUILD_FORUM:
            return { label: "Forum Kanalı", shortLabel: "Forum", bucket: "forum", isVoiceLike: false, isForumLike: true };
        case GuildChannelKind.GUILD_MEDIA:
            return { label: "Medya Kanalı", shortLabel: "Medya", bucket: "forum", isVoiceLike: false, isForumLike: true };
        default:
            return { label: "Sunucu Kanalı", shortLabel: "Kanal", bucket: "text", isVoiceLike: false, isForumLike: false };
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

        // Respect ELock privacy: never treat ELock-concealed guilds/channels as hidden channels to reveal
        if (isELockHiddenGuild(channel.guild_id) || isELockHiddenChannel(channel.id)) return false;

        const cannotView = !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel);
        if (cannotView) return true;

        if (checkConnect && (channel.type === GuildChannelKind.GUILD_VOICE || channel.type === GuildChannelKind.GUILD_STAGE_VOICE)) {
            return !PermissionStore.can(PermissionsBits.CONNECT, channel);
        }

        return false;
    } catch (e) {
        console.error("[EGizliKanallar#isHiddenChannel]:", e);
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

export function formatExactTurkish(timestampMs: number | null): string {
    if (!timestampMs) return "Bilinmiyor";
    return EXACT_DATE_FORMATTER.format(new Date(timestampMs));
}

export function formatRelativeTurkish(timestampMs: number | null): string {
    if (!timestampMs) return "Hiç mesaj yok";

    const diffMs = Date.now() - timestampMs;
    if (diffMs < 0) return "Az önce";

    const seconds = Math.floor(diffMs / 1000);
    if (seconds < 60) return "Az önce";

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} dk önce`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} sa önce`;

    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} gün önce`;

    const months = Math.floor(days / 30);
    if (months < 12) return `${months} ay önce`;

    return SHORT_DATE_FORMATTER.format(new Date(timestampMs));
}

export function formatDurationTurkish(totalSeconds: number): string {
    if (totalSeconds <= 0) return "Kapalı";
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours} saat`);
    if (minutes > 0) parts.push(`${minutes} dk`);
    if (seconds > 0) parts.push(`${seconds} sn`);
    return parts.join(" ");
}

export function formatAutoArchiveTurkish(minutes: number): string {
    if (minutes < 60) return `${minutes} dakika`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} saat`;
    const days = Math.floor(hours / 24);
    return `${days} gün`;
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
    categoryName: string | null
): string {
    const meta = getChannelTypeMeta(channel.type);
    const createdTs = extractSnowflakeTimestamp(channel.id);
    const lastMsgTs = extractSnowflakeTimestamp(channel.lastMessageId);

    const lines = [
        `Sunucu: ${guildName}`,
        `Kanal: #${channel.name} (${meta.label})`,
        `Kanal ID: ${channel.id}`,
        `Bağlantı: https://discord.com/channels/${channel.guild_id}/${channel.id}`,
        `Durum: ${access.missingView ? "Gizli Kanal (Görüntüleme Yok)" : "Kilitli Ses Kanalı (Bağlanma Yok)"}`,
        categoryName ? `Kategori: ${categoryName}` : null,
        `Oluşturulma: ${formatExactTurkish(createdTs)}`,
        `Son Aktivite: ${lastMsgTs ? `${formatExactTurkish(lastMsgTs)} (${formatRelativeTurkish(lastMsgTs)})` : "Hiç mesaj yok"}`,
        channel.topic ? `Konu: ${channel.topic}` : null,
        access.allowedRoles.length > 0 ? `Erişebilen Roller (${access.allowedRoles.length}): ${access.allowedRoles.map(r => r.name).join(", ")}` : null,
        access.adminRoles.length > 0 ? `Yönetici Roller (${access.adminRoles.length}): ${access.adminRoles.map(r => r.name).join(", ")}` : null,
        access.allowedUserIds.length > 0 ? `Özel İzinli Kullanıcı Sayısı: ${access.allowedUserIds.length}` : null,
        access.deniedRoles.length > 0 ? `Engellenen Roller (${access.deniedRoles.length}): ${access.deniedRoles.map(r => r.name).join(", ")}` : null
    ].filter((line): line is string => Boolean(line));

    return lines.join("\n");
}
