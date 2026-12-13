import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import type { Guild, Permissions, Role, User } from "@ewog/discord-types";
import { openAvatarLightbox, toHighResAvatarUrl } from "@userplugins/reportsHub/InboxPage";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { consumePendingInboxTarget } from "@userplugins/reportsHub/viewMeta";
import { openUserIntelModal } from "@userplugins/userIntel";
import { classNameFactory } from "@utils/css";
import { copyWithToast, getGuildAcronym, openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import { saveFile } from "@utils/web";
import {
    ChannelStore,
    Clickable,
    Constants,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    IconUtils,
    moment,
    PermissionsBits,
    PermissionStore,
    PresenceStore,
    React,
    RestAPI,
    Select,
    SelectedGuildStore,
    showToast,
    SnowflakeUtils,
    TextInput,
    useCallback,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

import {
    type AltPeerUser,
    type AltRiskResult,
    buildUsernamePeerIndex,
    evaluateAltRisk,
    extractAccountCreatedMs
} from "./altScore";

const cl = classNameFactory("vc-modcenter-");
const PAGE_SIZE = 50;
const THRESHOLD_SETTING_PATHS: Parameters<typeof useSettings>[0] = [
    "plugins.ModCommandCenter.newAccountThresholdDays"
];

type MainTab = "scanner" | "audit" | "roles";
type RiskFilter = "all" | "high" | "medium" | "newAccount";
type RiskSort = "risk" | "newestAccount" | "recentJoin";
type AuditCategory = "all" | "bansKicks" | "timeouts" | "roles" | "channels" | "messages";
type PermSeverity = "critical" | "high" | "medium" | "caution" | "normal";

interface PermMeta {
    label: string;
    labelTr: string;
    severity: PermSeverity;
}

interface PermDef extends PermMeta {
    key: string;
}

const SEVERITY_ORDER: Record<PermSeverity, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    caution: 3,
    normal: 4
};

const PERMISSION_META: Record<Permissions, PermMeta> = {
    ADMINISTRATOR: { label: "Administrator", labelTr: "Yönetici", severity: "critical" },
    MANAGE_GUILD: { label: "Manage Server", labelTr: "Sunucuyu Yönet", severity: "high" },
    MANAGE_ROLES: { label: "Manage Roles", labelTr: "Rolleri Yönet", severity: "high" },
    BAN_MEMBERS: { label: "Ban Members", labelTr: "Üyeleri Yasakla", severity: "high" },
    KICK_MEMBERS: { label: "Kick Members", labelTr: "Üyeleri At", severity: "high" },
    MANAGE_CHANNELS: { label: "Manage Channels", labelTr: "Kanalları Yönet", severity: "medium" },
    MODERATE_MEMBERS: { label: "Timeout Members", labelTr: "Üyelere Zaman Aşımı", severity: "medium" },
    MANAGE_MESSAGES: { label: "Manage Messages", labelTr: "Mesajları Yönet", severity: "medium" },
    MANAGE_THREADS: { label: "Manage Threads", labelTr: "Alt Başlıkları Yönet", severity: "medium" },
    MANAGE_WEBHOOKS: { label: "Manage Webhooks", labelTr: "Webhook'ları Yönet", severity: "medium" },
    MENTION_EVERYONE: { label: "Mention Everyone", labelTr: "@everyone Etiketle", severity: "caution" },
    MANAGE_NICKNAMES: { label: "Manage Nicknames", labelTr: "Takma Adları Yönet", severity: "caution" },
    MANAGE_GUILD_EXPRESSIONS: { label: "Manage Expressions", labelTr: "İfadeleri Yönet", severity: "caution" },
    MANAGE_EVENTS: { label: "Manage Events", labelTr: "Etkinlikleri Yönet", severity: "caution" },
    VIEW_AUDIT_LOG: { label: "View Audit Log", labelTr: "Denetim Kaydını Görüntüle", severity: "caution" },
    MUTE_MEMBERS: { label: "Mute Members", labelTr: "Üyeleri Sustur", severity: "caution" },
    DEAFEN_MEMBERS: { label: "Deafen Members", labelTr: "Üyeleri Sağırlaştır", severity: "caution" },
    MOVE_MEMBERS: { label: "Move Members", labelTr: "Üyeleri Taşı", severity: "caution" },
    CREATE_GUILD_EXPRESSIONS: { label: "Create Expressions", labelTr: "İfade Oluştur", severity: "normal" },
    CREATE_EVENTS: { label: "Create Events", labelTr: "Etkinlik Oluştur", severity: "normal" },
    VIEW_GUILD_ANALYTICS: { label: "View Server Insights", labelTr: "Sunucu İstatistiklerini Gör", severity: "normal" },
    VIEW_CREATOR_MONETIZATION_ANALYTICS: { label: "View Monetization Analytics", labelTr: "Gelir İstatistiklerini Gör", severity: "normal" },
    PRIORITY_SPEAKER: { label: "Priority Speaker", labelTr: "Öncelikli Konuşmacı", severity: "normal" },
    VIEW_CHANNEL: { label: "View Channels", labelTr: "Kanalları Görüntüle", severity: "normal" },
    CREATE_INSTANT_INVITE: { label: "Create Invite", labelTr: "Davet Oluştur", severity: "normal" },
    CHANGE_NICKNAME: { label: "Change Nickname", labelTr: "Takma Ad Değiştir", severity: "normal" },
    SEND_MESSAGES: { label: "Send Messages", labelTr: "Mesaj Gönder", severity: "normal" },
    SEND_MESSAGES_IN_THREADS: { label: "Send Messages in Threads", labelTr: "Alt Başlıklarda Mesaj Gönder", severity: "normal" },
    CREATE_PUBLIC_THREADS: { label: "Create Public Threads", labelTr: "Herkese Açık Alt Başlık Oluştur", severity: "normal" },
    CREATE_PRIVATE_THREADS: { label: "Create Private Threads", labelTr: "Özel Alt Başlık Oluştur", severity: "normal" },
    EMBED_LINKS: { label: "Embed Links", labelTr: "Bağlantı Yerleştir", severity: "normal" },
    ATTACH_FILES: { label: "Attach Files", labelTr: "Dosya Ekle", severity: "normal" },
    ADD_REACTIONS: { label: "Add Reactions", labelTr: "Tepki Ekle", severity: "normal" },
    USE_EXTERNAL_EMOJIS: { label: "Use External Emojis", labelTr: "Harici Emoji Kullan", severity: "normal" },
    USE_EXTERNAL_STICKERS: { label: "Use External Stickers", labelTr: "Harici Çıkartma Kullan", severity: "normal" },
    READ_MESSAGE_HISTORY: { label: "Read Message History", labelTr: "Mesaj Geçmişini Oku", severity: "normal" },
    SEND_TTS_MESSAGES: { label: "Send TTS Messages", labelTr: "Metin Okuma Mesajı Gönder", severity: "normal" },
    USE_APPLICATION_COMMANDS: { label: "Use Application Commands", labelTr: "Uygulama Komutlarını Kullan", severity: "normal" },
    USE_EMBEDDED_ACTIVITIES: { label: "Use Activities", labelTr: "Etkinlikleri Kullan", severity: "normal" },
    USE_EXTERNAL_APPS: { label: "Use External Apps", labelTr: "Harici Uygulamaları Kullan", severity: "normal" },
    SEND_VOICE_MESSAGES: { label: "Send Voice Messages", labelTr: "Sesli Mesaj Gönder", severity: "normal" },
    SEND_POLLS: { label: "Create Polls", labelTr: "Anket Oluştur", severity: "normal" },
    PIN_MESSAGES: { label: "Pin Messages", labelTr: "Mesajları Sabitle", severity: "normal" },
    BYPASS_SLOWMODE: { label: "Bypass Slowmode", labelTr: "Yavaş Modu Atla", severity: "normal" },
    CONNECT: { label: "Connect", labelTr: "Bağlan", severity: "normal" },
    SPEAK: { label: "Speak", labelTr: "Konuş", severity: "normal" },
    STREAM: { label: "Video / Screen Share", labelTr: "Video / Ekran Paylaş", severity: "normal" },
    USE_VAD: { label: "Use Voice Activity", labelTr: "Ses Eylemini Kullan", severity: "normal" },
    USE_SOUNDBOARD: { label: "Use Soundboard", labelTr: "Ses Paneli Kullan", severity: "normal" },
    USE_EXTERNAL_SOUNDS: { label: "Use External Sounds", labelTr: "Harici Sesler Kullan", severity: "normal" },
    SET_VOICE_CHANNEL_STATUS: { label: "Set Voice Channel Status", labelTr: "Ses Kanalı Durumu Ayarla", severity: "normal" },
    REQUEST_TO_SPEAK: { label: "Request to Speak", labelTr: "Konuşma İsteği Gönder", severity: "normal" }
};

const ALL_PERMISSIONS: readonly PermDef[] = Object.entries(PERMISSION_META).map(([key, meta]) => ({
    key,
    ...meta
}));

function formatUnknownPermKey(key: string): string {
    return key
        .split("_")
        .filter(Boolean)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(" ");
}

const AUDIT_ACTION = {
    GUILD_UPDATE: 1,
    CHANNEL_CREATE: 10,
    CHANNEL_UPDATE: 11,
    CHANNEL_DELETE: 12,
    CHANNEL_OVERWRITE_CREATE: 13,
    CHANNEL_OVERWRITE_UPDATE: 14,
    CHANNEL_OVERWRITE_DELETE: 15,
    MEMBER_KICK: 20,
    MEMBER_PRUNE: 21,
    MEMBER_BAN_ADD: 22,
    MEMBER_BAN_REMOVE: 23,
    MEMBER_UPDATE: 24,
    MEMBER_ROLE_UPDATE: 25,
    MEMBER_MOVE: 26,
    MEMBER_DISCONNECT: 27,
    BOT_ADD: 28,
    ROLE_CREATE: 30,
    ROLE_UPDATE: 31,
    ROLE_DELETE: 32,
    INVITE_CREATE: 40,
    INVITE_UPDATE: 41,
    INVITE_DELETE: 42,
    WEBHOOK_CREATE: 50,
    WEBHOOK_UPDATE: 51,
    WEBHOOK_DELETE: 52,
    EMOJI_CREATE: 60,
    EMOJI_UPDATE: 61,
    EMOJI_DELETE: 62,
    MESSAGE_DELETE: 72,
    MESSAGE_BULK_DELETE: 73,
    MESSAGE_PIN: 74,
    MESSAGE_UNPIN: 75,
    INTEGRATION_CREATE: 80,
    INTEGRATION_UPDATE: 81,
    INTEGRATION_DELETE: 82,
    STICKER_CREATE: 90,
    STICKER_UPDATE: 91,
    STICKER_DELETE: 92,
    THREAD_CREATE: 110,
    THREAD_UPDATE: 111,
    THREAD_DELETE: 112,
    AUTO_MOD_RULE_CREATE: 140,
    AUTO_MOD_RULE_UPDATE: 141,
    AUTO_MOD_RULE_DELETE: 142,
    AUTO_MOD_BLOCK_MESSAGE: 143,
    AUTO_MOD_FLAG_MESSAGE: 144,
    AUTO_MOD_TIMEOUT_USER: 145
} as const;

interface AuditChange {
    key: string;
    oldValue?: unknown;
    newValue?: unknown;
}

interface AuditUserInfo {
    id: string;
    username: string;
    globalName: string | null;
    avatar: string | null;
}

interface ParsedAuditEntry {
    id: string;
    actionType: number;
    userId: string | null;
    targetId: string | null;
    reason: string | null;
    changes: AuditChange[];
    options: Record<string, string>;
    timestamp: number;
}

interface AuditLogSnapshot {
    entries: ParsedAuditEntry[];
    users: Map<string, AuditUserInfo>;
    channels: Map<string, string>;
    webhooks: Map<string, string>;
    rawBody: unknown;
}

interface ScannedMember {
    userId: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    avatarLargeUrl: string;
    createdAtMs: number;
    joinedAtMs: number;
    risk: AltRiskResult;
    searchBlob: string;
}

interface RoleMatrixRow {
    role: Role;
    memberCount: number;
    isEveryone: boolean;
    grantedPerms: PermDef[];
    dangerousPerms: PermDef[];
    hasAdmin: boolean;
}

export function canModerateGuild(guild: Guild, currentUserId?: string): boolean {
    if (currentUserId && guild.ownerId === currentUserId) return true;
    if (!PermissionsBits || !PermissionStore) return false;
    return (
        PermissionStore.can(PermissionsBits.KICK_MEMBERS, guild) ||
        PermissionStore.can(PermissionsBits.BAN_MEMBERS, guild) ||
        PermissionStore.can(PermissionsBits.MODERATE_MEMBERS, guild) ||
        PermissionStore.can(PermissionsBits.MANAGE_GUILD, guild)
    );
}

function inspectUser(userId: string) {
    if (isPluginEnabled("UserIntel")) openUserIntelModal(userId);
    else openUserProfile(userId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatAgeDuration(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const totalHours = Math.floor(safe / 3_600_000);
    if (totalHours < 24) {
        return t(`${totalHours}h`, `${totalHours} sa`, lang);
    }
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

function resolveUserAvatar(user: User | undefined, userId: string, size = 128): string {
    if (user) {
        try {
            return IconUtils.getUserAvatarURL(user, true, size);
        } catch {
            return user.getAvatarURL(undefined, size, true);
        }
    }
    return IconUtils.getDefaultAvatarURL(userId);
}

function resolveAuditUserAvatar(userId: string): string {
    const cached = UserStore.getUser(userId) as User | undefined;
    if (cached) return resolveUserAvatar(cached, userId, 64);
    return IconUtils.getDefaultAvatarURL(userId);
}

function parseAuditResponse(raw: unknown): AuditLogSnapshot {
    const users = new Map<string, AuditUserInfo>();
    const channels = new Map<string, string>();
    const webhooks = new Map<string, string>();
    const entries: ParsedAuditEntry[] = [];

    if (!isRecord(raw)) {
        return { entries, users, channels, webhooks, rawBody: raw };
    }

    if (Array.isArray(raw.users)) {
        for (const item of raw.users) {
            if (!isRecord(item) || typeof item.id !== "string") continue;
            users.set(item.id, {
                id: item.id,
                username: typeof item.username === "string" ? item.username : item.id,
                globalName: typeof item.global_name === "string" ? item.global_name : null,
                avatar: typeof item.avatar === "string" ? item.avatar : null
            });
        }
    }

    if (Array.isArray(raw.threads)) {
        for (const item of raw.threads) {
            if (!isRecord(item) || typeof item.id !== "string") continue;
            if (typeof item.name === "string" && item.name) channels.set(item.id, item.name);
        }
    }

    if (Array.isArray(raw.webhooks)) {
        for (const item of raw.webhooks) {
            if (!isRecord(item) || typeof item.id !== "string") continue;
            if (typeof item.name === "string" && item.name) webhooks.set(item.id, item.name);
        }
    }

    if (Array.isArray(raw.audit_log_entries)) {
        for (const item of raw.audit_log_entries) {
            if (!isRecord(item) || typeof item.id !== "string" || typeof item.action_type !== "number") continue;
            const changes: AuditChange[] = [];
            if (Array.isArray(item.changes)) {
                for (const ch of item.changes) {
                    if (!isRecord(ch) || typeof ch.key !== "string") continue;
                    changes.push({
                        key: ch.key,
                        oldValue: ch.old_value,
                        newValue: ch.new_value
                    });
                }
            }
            const options: Record<string, string> = {};
            if (isRecord(item.options)) {
                for (const [k, v] of Object.entries(item.options)) {
                    if (typeof v === "string" || typeof v === "number") options[k] = String(v);
                }
            }
            let timestamp = 0;
            try {
                timestamp = SnowflakeUtils.extractTimestamp(item.id);
            } catch {
                timestamp = 0;
            }
            entries.push({
                id: item.id,
                actionType: item.action_type,
                userId: typeof item.user_id === "string" ? item.user_id : null,
                targetId: typeof item.target_id === "string" ? item.target_id : null,
                reason: typeof item.reason === "string" && item.reason.trim() ? item.reason.trim() : null,
                changes,
                options,
                timestamp: Number.isFinite(timestamp) ? timestamp : 0
            });
        }
    }

    return { entries, users, channels, webhooks, rawBody: raw };
}

function isTimeoutEntry(entry: ParsedAuditEntry): boolean {
    if (entry.actionType === AUDIT_ACTION.AUTO_MOD_TIMEOUT_USER) return true;
    if (entry.actionType !== AUDIT_ACTION.MEMBER_UPDATE) return false;
    return entry.changes.some(ch => ch.key === "communication_disabled_until");
}

function classifyAuditCategory(entry: ParsedAuditEntry): AuditCategory {
    if (
        entry.actionType === AUDIT_ACTION.MEMBER_BAN_ADD ||
        entry.actionType === AUDIT_ACTION.MEMBER_BAN_REMOVE ||
        entry.actionType === AUDIT_ACTION.MEMBER_KICK ||
        entry.actionType === AUDIT_ACTION.MEMBER_PRUNE
    ) {
        return "bansKicks";
    }
    if (isTimeoutEntry(entry)) return "timeouts";
    if (
        entry.actionType === AUDIT_ACTION.MEMBER_ROLE_UPDATE ||
        entry.actionType === AUDIT_ACTION.ROLE_CREATE ||
        entry.actionType === AUDIT_ACTION.ROLE_UPDATE ||
        entry.actionType === AUDIT_ACTION.ROLE_DELETE
    ) {
        return "roles";
    }
    if (
        (entry.actionType >= AUDIT_ACTION.CHANNEL_CREATE && entry.actionType <= AUDIT_ACTION.CHANNEL_OVERWRITE_DELETE) ||
        (entry.actionType >= AUDIT_ACTION.THREAD_CREATE && entry.actionType <= AUDIT_ACTION.THREAD_DELETE)
    ) {
        return "channels";
    }
    if (
        entry.actionType === AUDIT_ACTION.MESSAGE_DELETE ||
        entry.actionType === AUDIT_ACTION.MESSAGE_BULK_DELETE ||
        entry.actionType === AUDIT_ACTION.MESSAGE_PIN ||
        entry.actionType === AUDIT_ACTION.MESSAGE_UNPIN ||
        entry.actionType === AUDIT_ACTION.AUTO_MOD_BLOCK_MESSAGE ||
        entry.actionType === AUDIT_ACTION.AUTO_MOD_FLAG_MESSAGE
    ) {
        return "messages";
    }
    return "all";
}

function extractRoleNames(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const names: string[] = [];
    for (const item of value) {
        if (isRecord(item) && typeof item.name === "string") names.push(item.name);
    }
    return names;
}

function describeAuditAction(
    entry: ParsedAuditEntry,
    guildId: string,
    snapshot: AuditLogSnapshot,
    lang: EwogLanguage
): { badge: string; tone: "danger" | "warn" | "info" | "success"; summary: string; } {
    const channelFromOption = entry.options.channel_id
        ? (ChannelStore.getChannel(entry.options.channel_id)?.name ?? snapshot.channels.get(entry.options.channel_id))
        : undefined;

    switch (entry.actionType) {
        case AUDIT_ACTION.MEMBER_BAN_ADD:
            return {
                badge: t("Ban", "Yasaklama", lang),
                tone: "danger",
                summary: t("Banned member from server", "Üyeyi sunucudan yasakladı", lang)
            };
        case AUDIT_ACTION.MEMBER_BAN_REMOVE:
            return {
                badge: t("Unban", "Yasak Kaldırma", lang),
                tone: "success",
                summary: t("Removed member ban", "Üyenin yasağını kaldırdı", lang)
            };
        case AUDIT_ACTION.MEMBER_KICK:
            return {
                badge: t("Kick", "Atma", lang),
                tone: "danger",
                summary: t("Kicked member from server", "Üyeyi sunucudan attı", lang)
            };
        case AUDIT_ACTION.MEMBER_PRUNE:
            return {
                badge: t("Prune", "Üye Temizliği", lang),
                tone: "danger",
                summary: t(
                    `Pruned ${entry.options.members_removed ?? "?"} inactive members`,
                    `${entry.options.members_removed ?? "?"} pasif üyeyi temizledi`,
                    lang
                )
            };
        case AUDIT_ACTION.MEMBER_UPDATE: {
            const timeoutChange = entry.changes.find(ch => ch.key === "communication_disabled_until");
            if (timeoutChange) {
                if (typeof timeoutChange.newValue === "string" && timeoutChange.newValue) {
                    const untilStr = moment(timeoutChange.newValue).locale(lang === "tr" ? "tr" : "en").format("D MMM HH:mm");
                    return {
                        badge: t("Timeout", "Zaman Aşımı", lang),
                        tone: "warn",
                        summary: t(`Timed out member until ${untilStr}`, `Üyeye ${untilStr} tarihine kadar zaman aşımı verdi`, lang)
                    };
                }
                return {
                    badge: t("Timeout Cleared", "Zaman Aşımı Kaldırıldı", lang),
                    tone: "success",
                    summary: t("Cleared member timeout", "Üyenin zaman aşımını kaldırdı", lang)
                };
            }
            const nickChange = entry.changes.find(ch => ch.key === "nick");
            if (nickChange) {
                return {
                    badge: t("Nickname", "Takma Ad", lang),
                    tone: "info",
                    summary: t(
                        `Changed nickname to "${String(nickChange.newValue ?? "none")}"`,
                        `Takma adı "${String(nickChange.newValue ?? "yok")}" olarak değiştirdi`,
                        lang
                    )
                };
            }
            const muteChange = entry.changes.find(ch => ch.key === "mute");
            if (muteChange) {
                return {
                    badge: t("Voice Mute", "Ses Susturma", lang),
                    tone: "warn",
                    summary: muteChange.newValue
                        ? t("Server-muted member in voice", "Üyeyi seste sunucu susturmasına aldı", lang)
                        : t("Removed server voice mute", "Sunucu ses susturmasını kaldırdı", lang)
                };
            }
            const deafChange = entry.changes.find(ch => ch.key === "deaf");
            if (deafChange) {
                return {
                    badge: t("Voice Deafen", "Sağırlaştırma", lang),
                    tone: "warn",
                    summary: deafChange.newValue
                        ? t("Server-deafened member in voice", "Üyeyi seste sağırlaştırdı", lang)
                        : t("Removed server voice deafen", "Sunucu sağırlaştırmasını kaldırdı", lang)
                };
            }
            return {
                badge: t("Member Update", "Üye Güncelleme", lang),
                tone: "info",
                summary: t("Updated member settings", "Üye ayarlarını güncelledi", lang)
            };
        }
        case AUDIT_ACTION.MEMBER_ROLE_UPDATE: {
            const added = entry.changes.filter(c => c.key === "$add").flatMap(c => extractRoleNames(c.newValue));
            const removed = entry.changes.filter(c => c.key === "$remove").flatMap(c => extractRoleNames(c.newValue));
            const parts: string[] = [];
            if (added.length) parts.push(`+${added.join(", +")}`);
            if (removed.length) parts.push(`-${removed.join(", -")}`);
            return {
                badge: t("Member Roles", "Üye Rolleri", lang),
                tone: "info",
                summary: parts.length
                    ? t(`Updated roles (${parts.join(" · ")})`, `Rolleri güncelledi (${parts.join(" · ")})`, lang)
                    : t("Updated member roles", "Üye rollerini güncelledi", lang)
            };
        }
        case AUDIT_ACTION.MEMBER_MOVE:
            return {
                badge: t("Voice Move", "Ses Taşıma", lang),
                tone: "info",
                summary: channelFromOption
                    ? t(`Moved ${entry.options.count ?? "1"} member(s) to #${channelFromOption}`, `${entry.options.count ?? "1"} üyeyi #${channelFromOption} kanalına taşıdı`, lang)
                    : t("Moved member between voice channels", "Üyeyi ses kanalları arasında taşıdı", lang)
            };
        case AUDIT_ACTION.MEMBER_DISCONNECT:
            return {
                badge: t("Voice Disconnect", "Sesten Çıkarma", lang),
                tone: "warn",
                summary: t(`Disconnected ${entry.options.count ?? "1"} member(s) from voice`, `${entry.options.count ?? "1"} üyeyi sesten çıkardı`, lang)
            };
        case AUDIT_ACTION.BOT_ADD:
            return {
                badge: t("Bot Added", "Bot Eklendi", lang),
                tone: "info",
                summary: t("Added bot to server", "Sunucuya bot ekledi", lang)
            };
        case AUDIT_ACTION.ROLE_CREATE:
        case AUDIT_ACTION.ROLE_UPDATE:
        case AUDIT_ACTION.ROLE_DELETE: {
            const nameChange = entry.changes.find(c => c.key === "name");
            const roleFromStore = entry.targetId ? GuildRoleStore.getRole(guildId, entry.targetId) : undefined;
            const roleName = typeof nameChange?.newValue === "string"
                ? nameChange.newValue
                : (typeof nameChange?.oldValue === "string" ? nameChange.oldValue : roleFromStore?.name);
            const label = roleName ? ` @${roleName}` : "";
            if (entry.actionType === AUDIT_ACTION.ROLE_CREATE) {
                return { badge: t("Role Created", "Rol Oluşturuldu", lang), tone: "success", summary: t(`Created role${label}`, `${label} rolünü oluşturdu`, lang) };
            }
            if (entry.actionType === AUDIT_ACTION.ROLE_DELETE) {
                return { badge: t("Role Deleted", "Rol Silindi", lang), tone: "danger", summary: t(`Deleted role${label}`, `${label} rolünü sildi`, lang) };
            }
            return { badge: t("Role Updated", "Rol Güncellendi", lang), tone: "warn", summary: t(`Updated role${label}`, `${label} rolünü güncelledi`, lang) };
        }
        case AUDIT_ACTION.CHANNEL_CREATE:
        case AUDIT_ACTION.CHANNEL_UPDATE:
        case AUDIT_ACTION.CHANNEL_DELETE:
        case AUDIT_ACTION.THREAD_CREATE:
        case AUDIT_ACTION.THREAD_UPDATE:
        case AUDIT_ACTION.THREAD_DELETE: {
            const nameChange = entry.changes.find(c => c.key === "name");
            const targetCh = entry.targetId ? ChannelStore.getChannel(entry.targetId) : undefined;
            const chName = typeof nameChange?.newValue === "string"
                ? nameChange.newValue
                : (typeof nameChange?.oldValue === "string" ? nameChange.oldValue : (targetCh?.name ?? (entry.targetId ? snapshot.channels.get(entry.targetId) : undefined)));
            const suffix = chName ? ` #${chName}` : "";
            if (entry.actionType === AUDIT_ACTION.CHANNEL_CREATE || entry.actionType === AUDIT_ACTION.THREAD_CREATE) {
                return { badge: t("Channel Created", "Kanal Oluşturuldu", lang), tone: "success", summary: t(`Created channel${suffix}`, `${suffix} kanalını oluşturdu`, lang) };
            }
            if (entry.actionType === AUDIT_ACTION.CHANNEL_DELETE || entry.actionType === AUDIT_ACTION.THREAD_DELETE) {
                return { badge: t("Channel Deleted", "Kanal Silindi", lang), tone: "danger", summary: t(`Deleted channel${suffix}`, `${suffix} kanalını sildi`, lang) };
            }
            return { badge: t("Channel Updated", "Kanal Güncellendi", lang), tone: "info", summary: t(`Updated channel${suffix}`, `${suffix} kanalını güncelledi`, lang) };
        }
        case AUDIT_ACTION.CHANNEL_OVERWRITE_CREATE:
        case AUDIT_ACTION.CHANNEL_OVERWRITE_UPDATE:
        case AUDIT_ACTION.CHANNEL_OVERWRITE_DELETE:
            return {
                badge: t("Channel Perms", "Kanal İzinleri", lang),
                tone: "warn",
                summary: t("Modified channel permission overwrites", "Kanal izin geçersiz kılmalarını düzenledi", lang)
            };
        case AUDIT_ACTION.MESSAGE_DELETE:
        case AUDIT_ACTION.MESSAGE_BULK_DELETE: {
            const count = entry.options.count ?? "1";
            const loc = channelFromOption ? ` #${channelFromOption}` : "";
            return {
                badge: entry.actionType === AUDIT_ACTION.MESSAGE_BULK_DELETE
                    ? t("Bulk Delete", "Toplu Silme", lang)
                    : t("Message Delete", "Mesaj Silme", lang),
                tone: "warn",
                summary: t(`Deleted ${count} message(s)${loc}`, `${loc ? `${loc} kanalında ` : ""}${count} mesaj sildi`, lang)
            };
        }
        case AUDIT_ACTION.MESSAGE_PIN:
            return { badge: t("Message Pin", "Mesaj Sabitleme", lang), tone: "info", summary: t("Pinned a message", "Bir mesajı sabitledi", lang) };
        case AUDIT_ACTION.MESSAGE_UNPIN:
            return { badge: t("Message Unpin", "Sabit Kaldırma", lang), tone: "info", summary: t("Unpinned a message", "Sabitlenmiş mesajı kaldırdı", lang) };
        case AUDIT_ACTION.GUILD_UPDATE:
            return {
                badge: t("Server Settings", "Sunucu Ayarları", lang),
                tone: "warn",
                summary: t("Updated server settings", "Sunucu ayarlarını güncelledi", lang)
            };
        case AUDIT_ACTION.INVITE_CREATE:
        case AUDIT_ACTION.INVITE_DELETE:
            return {
                badge: entry.actionType === AUDIT_ACTION.INVITE_CREATE ? t("Invite Created", "Davet Oluşturuldu", lang) : t("Invite Deleted", "Davet Silindi", lang),
                tone: "info",
                summary: entry.actionType === AUDIT_ACTION.INVITE_CREATE
                    ? t("Created a server invite", "Sunucu daveti oluşturdu", lang)
                    : t("Deleted a server invite", "Sunucu davetini sildi", lang)
            };
        case AUDIT_ACTION.WEBHOOK_CREATE:
        case AUDIT_ACTION.WEBHOOK_UPDATE:
        case AUDIT_ACTION.WEBHOOK_DELETE:
            return {
                badge: t("Webhook", "Webhook", lang),
                tone: "warn",
                summary: entry.actionType === AUDIT_ACTION.WEBHOOK_DELETE
                    ? t("Deleted a webhook", "Bir webhook sildi", lang)
                    : t("Created or updated a webhook", "Bir webhook oluşturdu veya güncelledi", lang)
            };
        case AUDIT_ACTION.AUTO_MOD_TIMEOUT_USER:
            return {
                badge: t("AutoMod Timeout", "AutoMod Zaman Aşımı", lang),
                tone: "warn",
                summary: t("AutoMod timed out member", "AutoMod üyeye zaman aşımı uyguladı", lang)
            };
        case AUDIT_ACTION.AUTO_MOD_BLOCK_MESSAGE:
        case AUDIT_ACTION.AUTO_MOD_FLAG_MESSAGE:
            return {
                badge: t("AutoMod", "AutoMod", lang),
                tone: "warn",
                summary: t("AutoMod moderated a message", "AutoMod bir mesaja müdahale etti", lang)
            };
        default: {
            const changedKeys = entry.changes.slice(0, 3).map(c => c.key).join(", ");
            return {
                badge: t(`Action #${entry.actionType}`, `İşlem #${entry.actionType}`, lang),
                tone: "info",
                summary: changedKeys
                    ? t(`Audit action #${entry.actionType} (${changedKeys})`, `Denetim işlemi #${entry.actionType} (${changedKeys})`, lang)
                    : t(`Audit action #${entry.actionType}`, `Denetim işlemi #${entry.actionType}`, lang)
            };
        }
    }
}

function extractRestErrorStatus(err: unknown): { status: number; code: number; message: string; } {
    if (!isRecord(err)) return { status: 0, code: 0, message: "" };
    const status = typeof err.status === "number" ? err.status : 0;
    const body = isRecord(err.body) ? err.body : undefined;
    const code = body && typeof body.code === "number" ? body.code : 0;
    const message = body && typeof body.message === "string"
        ? body.message
        : (typeof err.message === "string" ? err.message : "");
    return { status, code, message };
}

function pickInitialGuildId(): string {
    const pending = consumePendingInboxTarget();
    if (pending && GuildStore?.getGuild?.(pending)) return pending;

    const current = SelectedGuildStore?.getGuildId?.();
    if (current && GuildStore?.getGuild?.(current)) return current;

    const last = SelectedGuildStore?.getLastSelectedGuildId?.();
    if (last && GuildStore?.getGuild?.(last)) return last;

    const me = UserStore?.getCurrentUser?.()?.id;
    const guilds = GuildStore?.getGuildsArray?.() ?? [];
    const moderated = guilds.find(g => canModerateGuild(g, me));
    return moderated?.id ?? guilds[0]?.id ?? "";
}

function ModCenterInner() {
    const lang = useEwogLanguage();
    const allSettings = useSettings(THRESHOLD_SETTING_PATHS);
    const thresholdRaw = allSettings.plugins?.ModCommandCenter?.newAccountThresholdDays;
    const thresholdDays = typeof thresholdRaw === "number" && Number.isFinite(thresholdRaw)
        ? Math.max(1, Math.round(thresholdRaw))
        : 14;

    const [selectedGuildId, setSelectedGuildId] = useState<string>(() => pickInitialGuildId());
    const [activeTab, setActiveTab] = useState<MainTab>("scanner");

    const [riskFilter, setRiskFilter] = useState<RiskFilter>("all");
    const [riskSort, setRiskSort] = useState<RiskSort>("risk");
    const [scannerQuery, setScannerQuery] = useState("");
    const [scannerPage, setScannerPage] = useState(1);

    const [auditCategory, setAuditCategory] = useState<AuditCategory>("all");
    const [auditQuery, setAuditQuery] = useState("");
    const [auditLoading, setAuditLoading] = useState(false);
    const [auditForbidden, setAuditForbidden] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditData, setAuditData] = useState<AuditLogSnapshot | null>(null);
    const [auditGuildId, setAuditGuildId] = useState<string>("");

    const [onlyDangerousRoles, setOnlyDangerousRoles] = useState(false);
    const [roleQuery, setRoleQuery] = useState("");

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; target?: unknown; }>;
            if (detail?.view === "modCenter" && typeof detail.target === "string" && detail.target.length > 0) {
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
            GuildRoleStore,
            PermissionStore,
            PresenceStore,
            VoiceStateStore,
            UserStore,
            SelectedGuildStore
        ].filter(Boolean),
        []
    );

    const storeFingerprint = useStateFromStores(
        liveStores,
        () => {
            try {
                const me = UserStore?.getCurrentUser?.()?.id ?? "";
                const guildCount = GuildStore?.getGuildCount?.() ?? 0;
                const guild = selectedGuildId ? GuildStore?.getGuild?.(selectedGuildId) : undefined;
                const memberVersion = GuildMemberStore?.getMemberVersion?.() ?? 0;
                const memberCount = selectedGuildId ? (GuildMemberStore?.getMembers?.(selectedGuildId)?.length ?? 0) : 0;
                const roleCount = selectedGuildId ? (GuildRoleStore?.getNumRoles?.(selectedGuildId) ?? 0) : 0;
                const permVersion = selectedGuildId ? (PermissionStore?.getGuildVersion?.(selectedGuildId) ?? 0) : 0;
                const voiceVersion = VoiceStateStore?.getVoiceStateVersion?.() ?? 0;
                const userVersion = UserStore?.getUserStoreVersion?.() ?? 0;
                return [
                    me,
                    String(guildCount),
                    guild?.id ?? "",
                    guild?.name ?? "",
                    guild?.icon ?? "",
                    guild?.banner ?? "",
                    String(guild?.premiumTier ?? 0),
                    String(guild?.premiumSubscriberCount ?? 0),
                    String(memberVersion),
                    String(memberCount),
                    String(roleCount),
                    String(permVersion),
                    String(voiceVersion),
                    String(userVersion)
                ].join("|");
            } catch {
                return "err";
            }
        },
        [selectedGuildId]
    );

    const guildSelectData = useMemo(() => {
        const me = UserStore?.getCurrentUser?.()?.id;
        const all = GuildStore?.getGuildsArray?.() ?? [];
        const moderated: Guild[] = [];
        const other: Guild[] = [];

        for (const g of all) {
            if (canModerateGuild(g, me)) moderated.push(g);
            else other.push(g);
        }

        const sortByName = (a: Guild, b: Guild) => a.name.localeCompare(b.name);
        moderated.sort(sortByName);
        other.sort(sortByName);

        const options = [
            ...moderated.map(g => ({
                label: `🛡️ ${g.name}`,
                value: g.id
            })),
            ...other.map(g => ({
                label: g.name,
                value: g.id
            }))
        ];

        return { options, moderatedCount: moderated.length, totalCount: all.length };
    }, [storeFingerprint]);

    useEffect(() => {
        if (!selectedGuildId && guildSelectData.options.length > 0) {
            setSelectedGuildId(guildSelectData.options[0].value);
            return;
        }
        if (selectedGuildId && !GuildStore?.getGuild?.(selectedGuildId) && guildSelectData.options.length > 0) {
            setSelectedGuildId(guildSelectData.options[0].value);
        }
    }, [selectedGuildId, guildSelectData.options]);

    useEffect(() => {
        setScannerPage(1);
    }, [selectedGuildId, riskFilter, riskSort, scannerQuery]);

    const currentGuild = useMemo(
        () => (selectedGuildId ? (GuildStore?.getGuild?.(selectedGuildId) as Guild | undefined) : undefined),
        [selectedGuildId, storeFingerprint]
    );

    const meId = UserStore?.getCurrentUser?.()?.id;
    const isModeratedGuild = currentGuild ? canModerateGuild(currentGuild, meId) : false;
    const canViewAuditLog = Boolean(
        currentGuild &&
        ((meId && currentGuild.ownerId === meId) ||
            (PermissionsBits?.VIEW_AUDIT_LOG !== undefined && PermissionStore?.can?.(PermissionsBits.VIEW_AUDIT_LOG, currentGuild)))
    );

    const overview = useMemo(() => {
        if (!currentGuild) return null;
        const members = GuildMemberStore?.getMembers?.(currentGuild.id) ?? [];
        let onlineCount = 0;
        let nonBotCount = 0;

        for (const m of members) {
            const u = UserStore?.getUser?.(m.userId) as User | undefined;
            if (!u?.bot) nonBotCount++;
            const st = PresenceStore?.getStatus?.(m.userId);
            if (st && st !== "offline" && st !== "invisible") onlineCount++;
        }

        const voiceStates = VoiceStateStore?.getVoiceStates?.(currentGuild.id);
        const voiceCount = voiceStates ? Object.keys(voiceStates).length : 0;

        let createdAtMs = 0;
        try {
            createdAtMs = SnowflakeUtils.extractTimestamp(currentGuild.id);
        } catch {
            createdAtMs = 0;
        }

        const iconThumbUrl = currentGuild.icon
            ? IconUtils.getGuildIconURL({ id: currentGuild.id, icon: currentGuild.icon, size: 128, canAnimate: true }) ?? null
            : null;
        const iconFullUrl = currentGuild.icon
            ? IconUtils.getGuildIconURL({ id: currentGuild.id, icon: currentGuild.icon, size: 4096, canAnimate: true }) ?? iconThumbUrl
            : null;
        const rawBannerUrl = currentGuild.banner ? IconUtils.getGuildBannerURL(currentGuild, true) : null;
        const bannerFullUrl = rawBannerUrl ? toHighResAvatarUrl(rawBannerUrl, 4096) : null;

        return {
            createdAtMs,
            iconThumbUrl,
            iconFullUrl,
            bannerFullUrl,
            loadedMembers: members.length,
            nonBotCount,
            onlineCount,
            voiceCount,
            boostTier: currentGuild.premiumTier ?? 0,
            boostCount: currentGuild.premiumSubscriberCount ?? 0
        };
    }, [currentGuild, storeFingerprint]);

    const scannedMembers = useMemo<ScannedMember[]>(() => {
        if (!currentGuild) return [];
        const rawMembers = GuildMemberStore?.getMembers?.(currentGuild.id) ?? [];
        const peerUsers: AltPeerUser[] = [];
        const resolved: { user: User; joinedAtMs: number; nick: string | null; }[] = [];

        for (const m of rawMembers) {
            const u = UserStore?.getUser?.(m.userId) as User | undefined;
            if (!u || u.bot) continue;
            const joinedAtMs = m.joinedAt ? Date.parse(m.joinedAt) : 0;
            peerUsers.push({ id: u.id, username: u.username, bot: u.bot });
            resolved.push({
                user: u,
                joinedAtMs: Number.isFinite(joinedAtMs) ? joinedAtMs : 0,
                nick: m.nick ?? null
            });
        }

        const peerIndex = buildUsernamePeerIndex(peerUsers);
        const nowMs = Date.now();
        const list: ScannedMember[] = [];

        for (const item of resolved) {
            const { user, joinedAtMs, nick } = item;
            const risk = evaluateAltRisk({
                user: {
                    id: user.id,
                    username: user.username,
                    globalName: user.globalName,
                    avatar: user.avatar,
                    publicFlags: Number(user.publicFlags ?? 0),
                    bot: user.bot
                },
                joinedAtMs: joinedAtMs > 0 ? joinedAtMs : null,
                thresholdDays,
                peerIndex,
                nowMs
            });

            const displayName = nick || user.globalName || user.username;
            const createdAtMs = extractAccountCreatedMs(user.id);
            const avatarUrl = resolveUserAvatar(user, user.id, 128);
            const avatarLargeUrl = resolveUserAvatar(user, user.id, 4096);
            const reasonText = risk.reasons.map(r => `${r.label} ${r.labelTr}`).join(" ");

            list.push({
                userId: user.id,
                username: user.username,
                displayName,
                avatarUrl,
                avatarLargeUrl,
                createdAtMs,
                joinedAtMs,
                risk,
                searchBlob: `${displayName} ${user.username} ${user.id} ${reasonText} ${risk.similarTo ?? ""}`.toLowerCase()
            });
        }

        return list;
    }, [currentGuild, storeFingerprint, thresholdDays]);

    const scannerCounts = useMemo(() => {
        let high = 0;
        let medium = 0;
        let newAccount = 0;
        for (const item of scannedMembers) {
            if (item.risk.score >= 60) high++;
            if (item.risk.score >= 35) medium++;
            if (item.risk.accountAgeDays < thresholdDays) newAccount++;
        }
        return { all: scannedMembers.length, high, medium, newAccount };
    }, [scannedMembers, thresholdDays]);

    const filteredScanned = useMemo(() => {
        const q = scannerQuery.trim().toLowerCase();
        const filtered = scannedMembers.filter(item => {
            if (riskFilter === "high" && item.risk.score < 60) return false;
            if (riskFilter === "medium" && item.risk.score < 35) return false;
            if (riskFilter === "newAccount" && item.risk.accountAgeDays >= thresholdDays) return false;
            if (q && !item.searchBlob.includes(q)) return false;
            return true;
        });

        filtered.sort((a, b) => {
            if (riskSort === "newestAccount") {
                return b.createdAtMs - a.createdAtMs || b.risk.score - a.risk.score;
            }
            if (riskSort === "recentJoin") {
                return b.joinedAtMs - a.joinedAtMs || b.risk.score - a.risk.score;
            }
            return b.risk.score - a.risk.score || b.createdAtMs - a.createdAtMs;
        });

        return filtered;
    }, [scannedMembers, riskFilter, riskSort, scannerQuery, thresholdDays]);

    const totalScannerPages = Math.max(1, Math.ceil(filteredScanned.length / PAGE_SIZE));
    const safeScannerPage = Math.min(scannerPage, totalScannerPages);
    const paginatedScanned = useMemo(() => {
        const start = (safeScannerPage - 1) * PAGE_SIZE;
        return filteredScanned.slice(start, start + PAGE_SIZE);
    }, [filteredScanned, safeScannerPage]);

    const fetchAuditLog = useCallback(async (guildId: string, manual = false) => {
        if (!guildId) return;
        const guild = GuildStore?.getGuild?.(guildId) as Guild | undefined;
        const selfId = UserStore?.getCurrentUser?.()?.id;
        const permitted = Boolean(
            guild &&
            ((selfId && guild.ownerId === selfId) ||
                (PermissionsBits?.VIEW_AUDIT_LOG !== undefined && PermissionStore?.can?.(PermissionsBits.VIEW_AUDIT_LOG, guild)))
        );

        if (!permitted) {
            setAuditGuildId(guildId);
            setAuditData(null);
            setAuditError(null);
            setAuditForbidden(true);
            setAuditLoading(false);
            return;
        }

        setAuditLoading(true);
        setAuditForbidden(false);
        setAuditError(null);

        try {
            const endpoint = Constants.Endpoints?.GUILD_AUDIT_LOG;
            const url = typeof (endpoint as unknown) === "function"
                ? endpoint(guildId)
                : `/guilds/${guildId}/audit-logs`;
            const res = await RestAPI.get({ url, query: { limit: 50 } });
            const parsed = parseAuditResponse(res?.body);
            setAuditGuildId(guildId);
            setAuditData(parsed);
            if (manual) {
                showToast({
                    text: t(`Loaded ${parsed.entries.length} audit log entries.`, `${parsed.entries.length} denetim kaydı yüklendi.`, lang),
                    variant: "success"
                });
            }
        } catch (err) {
            const info = extractRestErrorStatus(err);
            setAuditGuildId(guildId);
            setAuditData(null);
            if (info.status === 403 || info.code === 50013) {
                setAuditForbidden(true);
            } else {
                setAuditError(
                    info.message ||
                    t("Could not fetch audit log entries from Discord.", "Discord'dan denetim kayıtları alınamadı.", lang)
                );
            }
        } finally {
            setAuditLoading(false);
        }
    }, [lang]);

    useEffect(() => {
        if (activeTab !== "audit" || !selectedGuildId) return;
        if (auditGuildId === selectedGuildId && (auditData !== null || auditForbidden)) return;
        void fetchAuditLog(selectedGuildId, false);
    }, [activeTab, selectedGuildId, auditGuildId, auditData, auditForbidden, fetchAuditLog]);

    const auditEntriesForGuild = auditGuildId === selectedGuildId ? (auditData?.entries ?? []) : [];

    const filteredAuditEntries = useMemo(() => {
        if (!currentGuild || !auditData || auditGuildId !== currentGuild.id) return [];
        const q = auditQuery.trim().toLowerCase();
        return auditData.entries.filter(entry => {
            if (auditCategory !== "all" && classifyAuditCategory(entry) !== auditCategory) return false;
            if (!q) return true;

            const actor = entry.userId ? auditData.users.get(entry.userId) : undefined;
            const targetUser = entry.targetId ? auditData.users.get(entry.targetId) : undefined;
            const desc = describeAuditAction(entry, currentGuild.id, auditData, lang);
            const blob = [
                actor?.username ?? "",
                actor?.globalName ?? "",
                entry.userId ?? "",
                targetUser?.username ?? "",
                targetUser?.globalName ?? "",
                entry.targetId ?? "",
                desc.badge,
                desc.summary,
                entry.reason ?? ""
            ].join(" ").toLowerCase();
            return blob.includes(q);
        });
    }, [currentGuild, auditData, auditGuildId, auditCategory, auditQuery, lang]);

    function handleExportAuditJson() {
        if (!currentGuild || !auditData || auditGuildId !== currentGuild.id) return;
        const payload = {
            exportedAt: new Date().toISOString(),
            guild: { id: currentGuild.id, name: currentGuild.name },
            entryCount: auditData.entries.length,
            entries: auditData.entries
        };
        const safeName = currentGuild.name.replace(/[^a-z0-9_-]+/gi, "_").slice(0, 32) || currentGuild.id;
        const file = new File(
            [JSON.stringify(payload, null, 2)],
            `audit-log-${safeName}-${Date.now()}.json`,
            { type: "application/json" }
        );
        saveFile(file);
        showToast({
            text: t("Audit log exported as JSON.", "Denetim kaydı JSON olarak dışa aktarıldı.", lang),
            variant: "success"
        });
    }

    const roleRows = useMemo<RoleMatrixRow[]>(() => {
        if (!currentGuild) return [];
        const sortedRoles = GuildRoleStore?.getSortedRoles?.(currentGuild.id) ?? [];
        const members = GuildMemberStore?.getMembers?.(currentGuild.id) ?? [];
        const roleMemberCounts = new Map<string, number>();

        for (const m of members) {
            for (const rid of m.roles) {
                roleMemberCounts.set(rid, (roleMemberCounts.get(rid) ?? 0) + 1);
            }
        }

        const bitsByKey = new Map<string, bigint>();
        const extraEntries: Array<{ key: string; bit: bigint; }> = [];
        if (PermissionsBits) {
            for (const [key, bit] of Object.entries(PermissionsBits)) {
                if (typeof bit === "bigint" && bit > 0n && (bit & (bit - 1n)) === 0n) {
                    bitsByKey.set(key, bit);
                    if (!(key in PERMISSION_META)) {
                        extraEntries.push({ key, bit });
                    }
                }
            }
        }

        return sortedRoles.map(role => {
            const isEveryone = role.id === currentGuild.id;
            const perms = typeof role.permissions === "bigint" ? role.permissions : 0n;
            const grantedPerms: PermDef[] = [];
            const seenBits = new Set<bigint>();

            for (const def of ALL_PERMISSIONS) {
                const bit = bitsByKey.get(def.key);
                if (bit !== undefined && (perms & bit) === bit && !seenBits.has(bit)) {
                    seenBits.add(bit);
                    grantedPerms.push(def);
                }
            }

            for (const { key, bit } of extraEntries) {
                if ((perms & bit) === bit && !seenBits.has(bit)) {
                    seenBits.add(bit);
                    const formatted = formatUnknownPermKey(key);
                    grantedPerms.push({
                        key,
                        label: formatted,
                        labelTr: formatted,
                        severity: "normal"
                    });
                }
            }

            grantedPerms.sort((a, b) => {
                const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
                if (sevDiff !== 0) return sevDiff;
                return lang === "tr"
                    ? a.labelTr.localeCompare(b.labelTr, "tr")
                    : a.label.localeCompare(b.label);
            });

            const dangerousPerms = grantedPerms.filter(p => p.severity !== "normal");
            const hasAdmin = grantedPerms.some(p => p.key === "ADMINISTRATOR");

            return {
                role,
                memberCount: isEveryone ? members.length : (roleMemberCounts.get(role.id) ?? 0),
                isEveryone,
                grantedPerms,
                dangerousPerms,
                hasAdmin
            };
        });
    }, [currentGuild, storeFingerprint, lang]);

    const roleStats = useMemo(() => {
        let dangerousCount = 0;
        let adminCount = 0;
        for (const row of roleRows) {
            if (row.dangerousPerms.length > 0) dangerousCount++;
            if (row.hasAdmin) adminCount++;
        }
        return { total: roleRows.length, dangerousCount, adminCount };
    }, [roleRows]);

    const filteredRoleRows = useMemo(() => {
        const trimmed = roleQuery.trim();
        const q = trimmed.toLowerCase();
        const qTr = trimmed.toLocaleLowerCase("tr");
        return roleRows.filter(row => {
            if (onlyDangerousRoles && row.dangerousPerms.length === 0) return false;
            if (!trimmed) return true;
            const roleNameEn = row.role.name.toLowerCase();
            const roleNameTr = row.role.name.toLocaleLowerCase("tr");
            const permTextEn = row.grantedPerms.map(p => p.label.toLowerCase()).join(" ");
            const permTextTr = row.grantedPerms.map(p => p.labelTr.toLocaleLowerCase("tr")).join(" ");
            return (
                roleNameEn.includes(q)
                || roleNameTr.includes(qTr)
                || row.role.id.includes(q)
                || permTextEn.includes(q)
                || permTextTr.includes(qTr)
            );
        });
    }, [roleRows, onlyDangerousRoles, roleQuery]);

    const sortOptions = useMemo(() => [
        { label: t("Highest Risk First", "En Yüksek Risk Önce", lang), value: "risk" },
        { label: t("Newest Account First", "En Yeni Hesap Önce", lang), value: "newestAccount" },
        { label: t("Most Recent Join First", "En Son Katılan Önce", lang), value: "recentJoin" }
    ], [lang]);

    if (!currentGuild || !overview) {
        return (
            <div className={cl("page")}>
                <PaneHeader
                    icon="⚖️"
                    color="#ef4444"
                    title={t("Mod Command Center", "Moderasyon Komuta Merkezi", lang)}
                />
                <div className={cl("empty")}>
                    {t("No servers available to inspect.", "İncelenecek sunucu bulunamadı.", lang)}
                </div>
            </div>
        );
    }

    const createdLabel = overview.createdAtMs > 0
        ? `${moment(overview.createdAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")} (${formatAgeDuration(Date.now() - overview.createdAtMs, lang)})`
        : "—";

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="⚖️"
                color="#ef4444"
                title={t("Mod Command Center", "Moderasyon Komuta Merkezi", lang)}
                subtitle={t(
                    `${guildSelectData.moderatedCount} moderated · ${guildSelectData.totalCount} total servers`,
                    `${guildSelectData.moderatedCount} yönetilen · ${guildSelectData.totalCount} toplam sunucu`,
                    lang
                )}
            >
                <div className={cl("guild-select-wrap")}>
                    <Select
                        options={guildSelectData.options}
                        isSelected={(val: unknown) => val === selectedGuildId}
                        select={(val: unknown) => {
                            if (typeof val === "string") setSelectedGuildId(val);
                        }}
                        serialize={(val: unknown) => String(val)}
                    />
                </div>
            </PaneHeader>

            <div className={cl("scroll")}>
                <section className={cl("overview")}>
                    <div className={cl("overview-identity")}>
                        {overview.iconThumbUrl ? (
                            <Clickable
                                className={cl("guild-icon-btn")}
                                onClick={() => openAvatarLightbox({
                                    url: overview.iconFullUrl ?? overview.iconThumbUrl ?? "",
                                    title: currentGuild.name,
                                    subtitle: `ID: ${currentGuild.id}`,
                                    filenameBase: `server-icon-${currentGuild.id}`
                                })}
                            >
                                <img className={cl("guild-icon")} src={overview.iconThumbUrl} alt="" />
                            </Clickable>
                        ) : (
                            <div className={cl("guild-acronym")}>{getGuildAcronym(currentGuild)}</div>
                        )}

                        <div className={cl("overview-title-col")}>
                            <div className={cl("overview-name-row")}>
                                <h2 className={cl("guild-name")}>{currentGuild.name}</h2>
                                {isModeratedGuild ? (
                                    <span className={cl("badge", "badge-mod")}>
                                        🛡️ {meId === currentGuild.ownerId ? t("Owner", "Sahip", lang) : t("Moderator", "Moderatör", lang)}
                                    </span>
                                ) : (
                                    <span className={cl("badge")}>
                                        {t("Read-Only Member", "Üye Görünümü", lang)}
                                    </span>
                                )}
                            </div>
                            <div className={cl("overview-sub")}>
                                <Clickable
                                    className={cl("id-copy")}
                                    onClick={() => copyWithToast(currentGuild.id, t("Server ID copied.", "Sunucu ID kopyalandı.", lang))}
                                >
                                    ID: {currentGuild.id}
                                </Clickable>
                                {overview.bannerFullUrl ? (
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        onClick={() => openAvatarLightbox({
                                            url: overview.bannerFullUrl ?? "",
                                            title: t(`${currentGuild.name} Banner`, `${currentGuild.name} Afişi`, lang),
                                            subtitle: `ID: ${currentGuild.id}`,
                                            filenameBase: `server-banner-${currentGuild.id}`
                                        })}
                                    >
                                        {t("View Banner", "Afişi Büyüt", lang)}
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    <div className={cl("overview-metrics")}>
                        <div className={cl("metric-box")}>
                            <span className={cl("metric-label")}>{t("Created", "Kuruluş", lang)}</span>
                            <strong className={cl("metric-val", "metric-val-sm")}>{createdLabel}</strong>
                        </div>
                        <div className={cl("metric-box")}>
                            <span className={cl("metric-label")}>{t("Boost Tier", "Takviye Seviyesi", lang)}</span>
                            <strong className={cl("metric-val")}>
                                {t(`Tier ${overview.boostTier}`, `Seviye ${overview.boostTier}`, lang)}
                                <span className={cl("metric-sub")}> ({overview.boostCount})</span>
                            </strong>
                        </div>
                        <div className={cl("metric-box")}>
                            <span className={cl("metric-label")}>{t("Loaded Members", "Yüklü Üyeler", lang)}</span>
                            <strong className={cl("metric-val")}>
                                {overview.loadedMembers}
                                <span className={cl("metric-sub")}> ({overview.nonBotCount} {t("humans", "kişi", lang)})</span>
                            </strong>
                        </div>
                        <div className={cl("metric-box")}>
                            <span className={cl("metric-label")}>{t("Online / In Voice", "Çevrimiçi / Seste", lang)}</span>
                            <strong className={cl("metric-val")}>
                                <span className={cl("val-online")}>{overview.onlineCount}</span>
                                <span className={cl("metric-sub")}> / 🔊 {overview.voiceCount}</span>
                            </strong>
                        </div>
                    </div>
                </section>

                <nav className={cl("tabs")} role="tablist">
                    <Clickable
                        className={classes(cl("tab"), activeTab === "scanner" && cl("tab-active"))}
                        onClick={() => setActiveTab("scanner")}
                    >
                        <span>🔍 {t("Fake / Alt Scanner", "Sahte Hesap Tarayıcı", lang)}</span>
                        <span className={classes(cl("tab-count"), scannerCounts.high > 0 && cl("tab-count-danger"))}>
                            {scannerCounts.high > 0 ? `${scannerCounts.high}!` : scannerCounts.all}
                        </span>
                    </Clickable>

                    <Clickable
                        className={classes(cl("tab"), activeTab === "audit" && cl("tab-active"))}
                        onClick={() => setActiveTab("audit")}
                    >
                        <span>📜 {t("Live Audit Log", "Denetim Kaydı", lang)}</span>
                        {auditEntriesForGuild.length > 0 ? (
                            <span className={cl("tab-count")}>{auditEntriesForGuild.length}</span>
                        ) : null}
                    </Clickable>

                    <Clickable
                        className={classes(cl("tab"), activeTab === "roles" && cl("tab-active"))}
                        onClick={() => setActiveTab("roles")}
                    >
                        <span>🛡️ {t("Roles & Permissions Matrix", "Rol & Yetki Matrisi", lang)}</span>
                        <span className={classes(cl("tab-count"), roleStats.adminCount > 0 && cl("tab-count-warn"))}>
                            {roleStats.dangerousCount}/{roleStats.total}
                        </span>
                    </Clickable>
                </nav>

                {activeTab === "scanner" ? (
                    <section className={cl("section")}>
                        <div className={cl("disclosure")}>
                            <span>ℹ️</span>
                            <span>
                                {t(
                                    "Heuristic risk analysis based solely on public Discord signals (account age, join timing, default avatar, badges, display name, and username similarity). Not IP or hardware ID detection.",
                                    "Yalnızca herkese açık Discord sinyallerine (hesap yaşı, katılım zamanı, varsayılan profil resmi, rozetler, görünen ad ve kullanıcı adı benzerliği) dayalı sezgisel risk analizidir. IP veya donanım kimliği tespiti değildir.",
                                    lang
                                )}
                            </span>
                        </div>

                        <div className={cl("controls")}>
                            <div className={cl("controls-row")}>
                                <div className={cl("search-wrap")}>
                                    <TextInput
                                        value={scannerQuery}
                                        onChange={setScannerQuery}
                                        placeholder={t("Search member, username, ID, or risk reason...", "Üye, kullanıcı adı, ID veya risk nedeni ara...", lang)}
                                    />
                                </div>
                                <div className={cl("sort-wrap")}>
                                    <Select
                                        options={sortOptions}
                                        isSelected={(val: unknown) => val === riskSort}
                                        select={(val: unknown) => {
                                            if (val === "risk" || val === "newestAccount" || val === "recentJoin") {
                                                setRiskSort(val);
                                            }
                                        }}
                                        serialize={(val: unknown) => String(val)}
                                    />
                                </div>
                            </div>

                            <div className={cl("chip-row")}>
                                <Clickable
                                    className={classes(cl("chip"), riskFilter === "all" && cl("chip-active"))}
                                    onClick={() => setRiskFilter("all")}
                                >
                                    {t("All", "Tümü", lang)} ({scannerCounts.all})
                                </Clickable>
                                <Clickable
                                    className={classes(cl("chip"), riskFilter === "high" && cl("chip-active"))}
                                    onClick={() => setRiskFilter("high")}
                                >
                                    {t("High Risk (>=60)", "Yüksek Risk (>=60)", lang)} ({scannerCounts.high})
                                </Clickable>
                                <Clickable
                                    className={classes(cl("chip"), riskFilter === "medium" && cl("chip-active"))}
                                    onClick={() => setRiskFilter("medium")}
                                >
                                    {t("Medium+ (>=35)", "Orta+ (>=35)", lang)} ({scannerCounts.medium})
                                </Clickable>
                                <Clickable
                                    className={classes(cl("chip"), riskFilter === "newAccount" && cl("chip-active"))}
                                    onClick={() => setRiskFilter("newAccount")}
                                >
                                    {t(`New Accounts (<${thresholdDays}d)`, `Yeni Hesaplar (<${thresholdDays}g)`, lang)} ({scannerCounts.newAccount})
                                </Clickable>
                            </div>
                        </div>

                        {paginatedScanned.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("No loaded members match this filter.", "Bu filtreyle eşleşen yüklü üye bulunamadı.", lang)}
                            </div>
                        ) : (
                            <div className={cl("card-list")}>
                                {paginatedScanned.map(member => {
                                    const createdText = member.createdAtMs > 0
                                        ? `${moment(member.createdAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")} (${formatAgeDuration(Date.now() - member.createdAtMs, lang)})`
                                        : "—";
                                    const joinedText = member.joinedAtMs > 0
                                        ? moment(member.joinedAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")
                                        : "—";

                                    return (
                                        <div key={member.userId} className={cl("member-card")}>
                                            <Clickable
                                                className={cl("avatar-btn")}
                                                onClick={() => openAvatarLightbox({
                                                    url: member.avatarLargeUrl,
                                                    title: member.displayName,
                                                    subtitle: `@${member.username}`,
                                                    filenameBase: `avatar-${member.userId}`
                                                })}
                                            >
                                                <img className={cl("avatar")} src={member.avatarUrl} alt="" />
                                            </Clickable>

                                            <div className={cl("member-body")}>
                                                <div className={cl("member-top")}>
                                                    <div className={cl("member-names")}>
                                                        <strong className={cl("member-display")}>{member.displayName}</strong>
                                                        <span className={cl("member-handle")}>@{member.username}</span>
                                                    </div>

                                                    <span className={cl("risk-badge", `risk-${member.risk.level}`)}>
                                                        {t("Risk", "Risk", lang)} {member.risk.score}/100
                                                    </span>
                                                </div>

                                                <div className={cl("member-meta")}>
                                                    <span>{t("Account:", "Hesap:", lang)} {createdText}</span>
                                                    <span>·</span>
                                                    <span>{t("Joined:", "Katılım:", lang)} {joinedText}</span>
                                                </div>

                                                <div className={cl("reasons-row")}>
                                                    {member.risk.reasons.length > 0 ? (
                                                        member.risk.reasons.map(reason => (
                                                            <span key={`${member.userId}:${reason.label}`} className={cl("reason-chip")}>
                                                                <span>{t(reason.label, reason.labelTr, lang)}</span>
                                                                <span className={cl("reason-pts")}>+{reason.points}</span>
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <span className={cl("reason-clean")}>
                                                            {t("No elevated risk signals detected", "Belirgin risk sinyali tespit edilmedi", lang)}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            <div className={cl("member-actions")}>
                                                <Button size="small" variant="secondary" onClick={() => inspectUser(member.userId)}>
                                                    {t("Inspect", "İncele", lang)}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="secondary"
                                                    onClick={() => copyWithToast(member.userId, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}
                                                >
                                                    {t("Copy ID", "ID Kopyala", lang)}
                                                </Button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {totalScannerPages > 1 ? (
                            <div className={cl("pagination")}>
                                <Button
                                    size="small"
                                    variant="secondary"
                                    disabled={safeScannerPage <= 1}
                                    onClick={() => setScannerPage(p => Math.max(1, p - 1))}
                                >
                                    {t("Previous", "Önceki", lang)}
                                </Button>
                                <span className={cl("page-indicator")}>
                                    {t(
                                        `Page ${safeScannerPage} of ${totalScannerPages} (${filteredScanned.length} members)`,
                                        `Sayfa ${safeScannerPage} / ${totalScannerPages} (${filteredScanned.length} üye)`,
                                        lang
                                    )}
                                </span>
                                <Button
                                    size="small"
                                    variant="secondary"
                                    disabled={safeScannerPage >= totalScannerPages}
                                    onClick={() => setScannerPage(p => Math.min(totalScannerPages, p + 1))}
                                >
                                    {t("Next", "Sonraki", lang)}
                                </Button>
                            </div>
                        ) : null}
                    </section>
                ) : null}

                {activeTab === "audit" ? (
                    <section className={cl("section")}>
                        <div className={cl("controls")}>
                            <div className={cl("controls-row")}>
                                <div className={cl("search-wrap")}>
                                    <TextInput
                                        value={auditQuery}
                                        onChange={setAuditQuery}
                                        placeholder={t("Search actor, target, action, or reason...", "Yetkili, hedef, işlem veya sebep ara...", lang)}
                                    />
                                </div>
                                <div className={cl("action-btns")}>
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        disabled={auditLoading}
                                        onClick={() => void fetchAuditLog(currentGuild.id, true)}
                                    >
                                        {auditLoading ? t("Refreshing...", "Yenileniyor...", lang) : t("Refresh", "Yenile", lang)}
                                    </Button>
                                    <Button
                                        size="small"
                                        variant="secondary"
                                        disabled={auditEntriesForGuild.length === 0}
                                        onClick={handleExportAuditJson}
                                    >
                                        {t("Export JSON", "JSON Dışa Aktar", lang)}
                                    </Button>
                                </div>
                            </div>

                            <div className={cl("chip-row")}>
                                {([
                                    ["all", "All", "Tümü"],
                                    ["bansKicks", "Bans & Kicks", "Yasaklama ve Atma"],
                                    ["timeouts", "Timeouts", "Zaman Aşımı"],
                                    ["roles", "Roles", "Roller"],
                                    ["channels", "Channels", "Kanallar"],
                                    ["messages", "Messages", "Mesajlar"]
                                ] as const).map(([key, en, tr]) => (
                                    <Clickable
                                        key={key}
                                        className={classes(cl("chip"), auditCategory === key && cl("chip-active"))}
                                        onClick={() => setAuditCategory(key)}
                                    >
                                        {t(en, tr, lang)}
                                    </Clickable>
                                ))}
                            </div>
                        </div>

                        {auditForbidden || !canViewAuditLog ? (
                            <div className={cl("perm-banner")}>
                                <span className={cl("perm-icon")}>🔒</span>
                                <div>
                                    <strong>{t("Missing View Audit Log Permission (403)", "Denetim Kaydını Görüntüleme Yetkisi Yok (403)", lang)}</strong>
                                    <p>
                                        {t(
                                            "Your role in this server does not include the View Audit Log permission. Select a server where you are an owner or moderator.",
                                            "Bu sunucudaki rolünde Denetim Kaydını Görüntüle yetkisi bulunmuyor. Sahip veya moderatör olduğun bir sunucu seç.",
                                            lang
                                        )}
                                    </p>
                                </div>
                            </div>
                        ) : auditError ? (
                            <div className={cl("perm-banner")}>
                                <span className={cl("perm-icon")}>⚠️</span>
                                <div>
                                    <strong>{t("Failed to load audit log", "Denetim kaydı yüklenemedi", lang)}</strong>
                                    <p>{auditError}</p>
                                </div>
                            </div>
                        ) : auditLoading && auditEntriesForGuild.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("Loading audit log entries...", "Denetim kayıtları yükleniyor...", lang)}
                            </div>
                        ) : !auditData || filteredAuditEntries.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("No audit log entries match your filter.", "Filtrenle eşleşen denetim kaydı yok.", lang)}
                            </div>
                        ) : (
                            <div className={cl("card-list")}>
                                {filteredAuditEntries.map(entry => {
                                    const desc = describeAuditAction(entry, currentGuild.id, auditData, lang);
                                    const { userId: actorId, targetId } = entry;
                                    const actorInfo = actorId ? auditData.users.get(actorId) : undefined;
                                    const actorName = actorInfo?.globalName ?? actorInfo?.username ?? actorId ?? t("System", "Sistem", lang);
                                    const targetUserInfo = targetId ? auditData.users.get(targetId) : undefined;
                                    const targetChannel = targetId ? ChannelStore.getChannel(targetId) : undefined;
                                    const targetRole = targetId ? GuildRoleStore.getRole(currentGuild.id, targetId) : undefined;
                                    const targetWebhook = targetId ? auditData.webhooks.get(targetId) : undefined;
                                    const targetLabel = targetUserInfo
                                        ? (targetUserInfo.globalName ?? `@${targetUserInfo.username}`)
                                        : targetChannel?.name
                                            ? `#${targetChannel.name}`
                                            : targetRole?.name
                                                ? `@${targetRole.name}`
                                                : targetWebhook ?? targetId;
                                    const timeLabel = entry.timestamp > 0
                                        ? `${moment(entry.timestamp).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm:ss")} · ${moment(entry.timestamp).locale(lang === "tr" ? "tr" : "en").fromNow()}`
                                        : "—";

                                    return (
                                        <div key={entry.id} className={cl("audit-card")}>
                                            <div className={cl("audit-head")}>
                                                <span className={cl("audit-badge", `audit-${desc.tone}`)}>{desc.badge}</span>

                                                <div className={cl("audit-actors")}>
                                                    {actorId ? (
                                                        <Clickable className={cl("actor-pill")} onClick={() => inspectUser(actorId)}>
                                                            <img className={cl("mini-avatar")} src={resolveAuditUserAvatar(actorId)} alt="" />
                                                            <span>{actorName}</span>
                                                        </Clickable>
                                                    ) : (
                                                        <span className={cl("actor-pill")}>{actorName}</span>
                                                    )}

                                                    {targetLabel ? (
                                                        <>
                                                            <span className={cl("audit-arrow")}>→</span>
                                                            {targetUserInfo && targetId ? (
                                                                <Clickable className={cl("actor-pill")} onClick={() => inspectUser(targetId)}>
                                                                    <img className={cl("mini-avatar")} src={resolveAuditUserAvatar(targetId)} alt="" />
                                                                    <span>{targetLabel}</span>
                                                                </Clickable>
                                                            ) : (
                                                                <span className={cl("actor-pill")}>{targetLabel}</span>
                                                            )}
                                                        </>
                                                    ) : null}
                                                </div>

                                                <span className={cl("audit-time")}>{timeLabel}</span>
                                            </div>

                                            <div className={cl("audit-summary")}>{desc.summary}</div>

                                            {entry.reason ? (
                                                <div className={cl("audit-reason")}>
                                                    <strong>{t("Reason:", "Sebep:", lang)}</strong> {entry.reason}
                                                </div>
                                            ) : null}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                ) : null}

                {activeTab === "roles" ? (
                    <section className={cl("section")}>
                        <div className={cl("controls")}>
                            <div className={cl("controls-row")}>
                                <div className={cl("search-wrap")}>
                                    <TextInput
                                        value={roleQuery}
                                        onChange={setRoleQuery}
                                        placeholder={t("Search role name or permission...", "Rol adı veya yetki ara...", lang)}
                                    />
                                </div>
                                <div className={cl("switch-row")}>
                                    <Switch checked={onlyDangerousRoles} onChange={setOnlyDangerousRoles} />
                                    <span className={cl("switch-label")}>
                                        {t("Only elevated roles", "Yalnızca yüksek yetkili roller", lang)}
                                    </span>
                                </div>
                            </div>

                            <div className={cl("role-summary-strip")}>
                                <span className={cl("badge")}>
                                    {t(`Total Roles: ${roleStats.total}`, `Toplam Rol: ${roleStats.total}`, lang)}
                                </span>
                                <span className={cl("badge", "badge-warn")}>
                                    {t(`Elevated Roles: ${roleStats.dangerousCount}`, `Yüksek Yetkili Rol: ${roleStats.dangerousCount}`, lang)}
                                </span>
                                <span className={cl("badge", "badge-danger")}>
                                    {t(`Administrator Roles: ${roleStats.adminCount}`, `Yönetici Rolü: ${roleStats.adminCount}`, lang)}
                                </span>
                            </div>
                        </div>

                        {filteredRoleRows.length === 0 ? (
                            <div className={cl("empty")}>
                                {t("No roles match this filter.", "Bu filtreyle eşleşen rol bulunamadı.", lang)}
                            </div>
                        ) : (
                            <div className={cl("card-list")}>
                                {filteredRoleRows.map(row => {
                                    const dotColor = row.role.colorString || "#99aab5";
                                    return (
                                        <div key={row.role.id} className={cl("role-card")}>
                                            <div className={cl("role-head")}>
                                                <div className={cl("role-name-wrap")}>
                                                    <span className={cl("role-dot")} style={{ backgroundColor: dotColor }} />
                                                    <strong className={cl("role-name")}>{row.role.name}</strong>
                                                    {row.isEveryone ? <span className={cl("badge")}>@everyone</span> : null}
                                                    {row.role.managed ? <span className={cl("badge")}>{t("Managed", "Entegrasyon", lang)}</span> : null}
                                                    {row.role.hoist ? <span className={cl("badge")}>{t("Hoisted", "Ayrı Gösterim", lang)}</span> : null}
                                                    <span className={cl("badge")}>
                                                        {t(`${row.grantedPerms.length} perms`, `${row.grantedPerms.length} yetki`, lang)}
                                                    </span>
                                                </div>
                                                <span className={cl("role-members")}>
                                                    {t(`${row.memberCount} loaded members`, `${row.memberCount} yüklü üye`, lang)}
                                                </span>
                                            </div>

                                            {row.hasAdmin ? (
                                                <span className={cl("admin-note")}>
                                                    {t(
                                                        "Administrator grants all server permissions",
                                                        "Yönetici yetkisi sunucudaki tüm yetkileri otomatik verir",
                                                        lang
                                                    )}
                                                </span>
                                            ) : null}

                                            <div className={cl("perms-row")}>
                                                {row.grantedPerms.length > 0 ? (
                                                    row.grantedPerms.map(perm => (
                                                        <span key={perm.key} className={cl("perm-chip", `perm-${perm.severity}`)}>
                                                            {t(perm.label, perm.labelTr, lang)}
                                                        </span>
                                                    ))
                                                ) : (
                                                    <span className={cl("perm-empty")}>
                                                        {t("No permissions granted", "Atanmış yetki yok", lang)}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                ) : null}
            </div>
        </div>
    );
}

export const ModCenterView = ErrorBoundary.wrap(ModCenterInner);
