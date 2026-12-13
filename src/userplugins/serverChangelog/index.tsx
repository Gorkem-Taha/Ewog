import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import {
    ChannelStore,
    EmojiStore,
    GuildChannelStore,
    GuildRoleStore,
    GuildStore,
    IconUtils,
    PermissionsBits,
    StickersStore
} from "@webpack/common";

import { ServerChangelogView } from "./ServerChangelogView";
import {
    appendChangelogEntries,
    appendChangelogEntry,
    type ChangelogDiffItem,
    flushServerChangelog,
    loadServerChangelog,
    type NewServerChangelogEntry,
    resetServerChangelogLoadState
} from "./store";

export { ServerChangelogView };

interface GuildSnapshot {
    id: string;
    name: string;
    icon: string | null;
    banner: string | null;
    vanityURLCode: string | null;
    description: string | null;
    verificationLevel: number;
}

interface ChannelSnapshot {
    id: string;
    guildId: string;
    name: string;
    type: number;
    topic: string;
    nsfw: boolean;
    rateLimitPerUser: number;
}

interface RoleSnapshot {
    id: string;
    guildId: string;
    name: string;
    color: number;
    colorString: string;
    permissions: bigint;
}

interface EmojiSnapshot {
    id: string;
    name: string;
    animated: boolean;
}

interface StickerSnapshot {
    id: string;
    name: string;
    formatType: number;
    description: string;
    tags: string;
}

const guildSnapshots = new Map<string, GuildSnapshot>();
const channelSnapshots = new Map<string, ChannelSnapshot>();
const roleSnapshots = new Map<string, Map<string, RoleSnapshot>>();
const emojiSnapshots = new Map<string, Map<string, EmojiSnapshot>>();
const stickerSnapshots = new Map<string, Map<string, StickerSnapshot>>();

const CHANNEL_TYPE_CATEGORY = 4;
const STICKER_FORMAT_PNG = 1;
const STICKER_FORMAT_APNG = 2;
const STICKER_FORMAT_LOTTIE = 3;
const STICKER_FORMAT_GIF = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function readStr(value: unknown): string | null {
    return typeof value === "string" ? value : null;
}

function readNum(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readBool(value: unknown): boolean | null {
    return typeof value === "boolean" ? value : null;
}

function toBigIntPerm(value: unknown): bigint {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        try {
            return BigInt(value.trim());
        } catch {
            return 0n;
        }
    }
    return 0n;
}

function colorIntToHex(color: number): string {
    if (!Number.isFinite(color) || color <= 0) return "";
    return `#${color.toString(16).padStart(6, "0")}`;
}

function formatVerificationLevel(level: number): string {
    switch (level) {
        case 0: return "None (0)";
        case 1: return "Low (1)";
        case 2: return "Medium (2)";
        case 3: return "High (3)";
        case 4: return "Highest (4)";
        default: return `Level ${level}`;
    }
}

function formatSlowmode(seconds: number): string {
    if (!seconds || seconds <= 0) return "Off";
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const remSec = seconds % 60;
    if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMin = mins % 60;
    return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
}

function formatAssetHash(hash: string | null): string {
    if (!hash) return "None";
    return hash.length > 10 ? `${hash.slice(0, 10)}…` : hash;
}

function truncateText(text: string, maxLen = 120): string {
    const trimmed = text.trim();
    if (!trimmed) return "None";
    return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function buildEmojiCdnUrl(id: string, animated: boolean): string {
    return `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}?size=128`;
}

function buildStickerCdnUrl(id: string, formatType: number): string {
    if (formatType === STICKER_FORMAT_GIF) {
        return `https://media.discordapp.net/stickers/${id}.gif?size=160`;
    }
    if (formatType === STICKER_FORMAT_LOTTIE) {
        return `https://cdn.discordapp.com/stickers/${id}.json`;
    }
    if (formatType === STICKER_FORMAT_APNG || formatType === STICKER_FORMAT_PNG) {
        return `https://media.discordapp.net/stickers/${id}.png?size=160`;
    }
    return `https://media.discordapp.net/stickers/${id}.png?size=160`;
}

function formatPermissionName(key: string): string {
    return key
        .toLowerCase()
        .split("_")
        .map(part => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : ""))
        .join(" ");
}

function summarizePermissionDiff(oldBits: bigint, newBits: bigint): { oldValue: string; newValue: string; } {
    const added: string[] = [];
    const removed: string[] = [];

    const permEntries = PermissionsBits ? Object.entries(PermissionsBits) : [];
    for (const [key, bitVal] of permEntries) {
        const bit = toBigIntPerm(bitVal);
        if (bit === 0n) continue;
        const had = (oldBits & bit) === bit;
        const has = (newBits & bit) === bit;
        if (!had && has) added.push(formatPermissionName(key));
        else if (had && !has) removed.push(formatPermissionName(key));
    }

    if (added.length === 0 && removed.length === 0) {
        return {
            oldValue: `0x${oldBits.toString(16)}`,
            newValue: `0x${newBits.toString(16)}`
        };
    }

    const formatList = (list: string[], prefix: string): string => {
        if (list.length === 0) return "None";
        const visible = list.slice(0, 4).map(name => `${prefix}${name}`);
        if (list.length > 4) visible.push(`+${list.length - 4} more`);
        return visible.join(", ");
    };

    return {
        oldValue: removed.length > 0 ? formatList(removed, "-") : "Unchanged",
        newValue: added.length > 0 ? formatList(added, "+") : "No additions"
    };
}

function resolveGuildMeta(guildId: string, fallbackName?: string): { guildName: string; guildIconUrl?: string; } {
    const guild = GuildStore?.getGuild?.(guildId);
    const snap = guildSnapshots.get(guildId);
    const guildName = guild?.name || fallbackName || snap?.name || `Server ${guildId}`;
    const iconHash = guild?.icon ?? snap?.icon ?? undefined;
    const guildIconUrl = iconHash
        ? IconUtils?.getGuildIconURL?.({ id: guildId, icon: iconHash, size: 64, canAnimate: false })
        : undefined;
    return { guildName, guildIconUrl };
}

function extractGuildSnapshot(raw: Record<string, unknown>, prev?: GuildSnapshot): GuildSnapshot | null {
    const id = readStr(raw.id);
    if (!id) return null;

    const name = readStr(raw.name) ?? prev?.name ?? `Server ${id}`;
    const icon = "icon" in raw ? (readStr(raw.icon) ?? null) : (prev?.icon ?? null);
    const banner = "banner" in raw ? (readStr(raw.banner) ?? null) : (prev?.banner ?? null);

    let vanityURLCode = prev?.vanityURLCode ?? null;
    if ("vanityURLCode" in raw) vanityURLCode = readStr(raw.vanityURLCode) ?? null;
    else if ("vanity_url_code" in raw) vanityURLCode = readStr(raw.vanity_url_code) ?? null;

    const description = "description" in raw ? (readStr(raw.description) ?? null) : (prev?.description ?? null);

    let verificationLevel = prev?.verificationLevel ?? 0;
    const camelVerif = readNum(raw.verificationLevel);
    const snakeVerif = readNum(raw.verification_level);
    if (camelVerif !== null) verificationLevel = camelVerif;
    else if (snakeVerif !== null) verificationLevel = snakeVerif;

    return { id, name, icon, banner, vanityURLCode, description, verificationLevel };
}

function extractChannelSnapshot(raw: Record<string, unknown>, prev?: ChannelSnapshot): ChannelSnapshot | null {
    const id = readStr(raw.id);
    const guildId = readStr(raw.guild_id) ?? readStr(raw.guildId) ?? prev?.guildId ?? null;
    if (!id || !guildId) return null;

    const name = readStr(raw.name) ?? prev?.name ?? `channel-${id.slice(-4)}`;
    const type = readNum(raw.type) ?? prev?.type ?? 0;

    let topic = prev?.topic ?? "";
    if ("topic" in raw) topic = readStr(raw.topic) ?? "";
    else if ("topic_" in raw) topic = readStr(raw.topic_) ?? "";

    let nsfw = prev?.nsfw ?? false;
    const rawNsfw = readBool(raw.nsfw);
    const rawNsfwUnderscore = readBool(raw.nsfw_);
    if (rawNsfw !== null) nsfw = rawNsfw;
    else if (rawNsfwUnderscore !== null) nsfw = rawNsfwUnderscore;

    let rateLimitPerUser = prev?.rateLimitPerUser ?? 0;
    const camelRate = readNum(raw.rateLimitPerUser);
    const snakeRate = readNum(raw.rate_limit_per_user);
    const underRate = readNum(raw.rateLimitPerUser_);
    if (camelRate !== null) rateLimitPerUser = camelRate;
    else if (snakeRate !== null) rateLimitPerUser = snakeRate;
    else if (underRate !== null) rateLimitPerUser = underRate;

    return { id, guildId, name, type, topic, nsfw, rateLimitPerUser };
}

function extractRoleSnapshot(guildId: string, raw: Record<string, unknown>, prev?: RoleSnapshot): RoleSnapshot | null {
    const id = readStr(raw.id);
    if (!id) return null;

    const name = readStr(raw.name) ?? prev?.name ?? `Role ${id.slice(-4)}`;
    const color = readNum(raw.color) ?? prev?.color ?? 0;
    const rawColorStr = readStr(raw.colorString);
    const colorString = rawColorStr ?? (color > 0 ? colorIntToHex(color) : "");
    const permissions = "permissions" in raw ? toBigIntPerm(raw.permissions) : (prev?.permissions ?? 0n);

    return { id, guildId, name, color, colorString, permissions };
}

function extractEmojiSnapshot(raw: Record<string, unknown>): EmojiSnapshot | null {
    const id = readStr(raw.id);
    if (!id) return null;
    const name = readStr(raw.name) ?? "emoji";
    const animated = Boolean(raw.animated);
    return { id, name, animated };
}

function extractStickerSnapshot(raw: Record<string, unknown>): StickerSnapshot | null {
    const id = readStr(raw.id);
    if (!id) return null;
    const name = readStr(raw.name) ?? "sticker";
    const formatType = readNum(raw.format_type) ?? readNum(raw.formatType) ?? STICKER_FORMAT_PNG;
    const description = readStr(raw.description) ?? "";
    const tags = readStr(raw.tags) ?? "";
    return { id, name, formatType, description, tags };
}

function seedGuildSnapshot(guildId: string) {
    const guild = GuildStore?.getGuild?.(guildId);
    if (guild) {
        guildSnapshots.set(guildId, {
            id: guild.id,
            name: guild.name,
            icon: guild.icon ?? null,
            banner: guild.banner ?? null,
            vanityURLCode: guild.vanityURLCode ?? null,
            description: guild.description ?? null,
            verificationLevel: guild.verificationLevel ?? 0
        });
    }

    const guildChannels = GuildChannelStore?.getChannels?.(guildId);
    if (guildChannels) {
        const buckets = [
            guildChannels.SELECTABLE,
            guildChannels.VOCAL,
            guildChannels[CHANNEL_TYPE_CATEGORY]
        ];
        for (const bucket of buckets) {
            if (!Array.isArray(bucket)) continue;
            for (const item of bucket) {
                if (!isRecord(item)) continue;
                const chObj = isRecord(item.channel) ? item.channel : item;
                const chId = readStr(chObj.id);
                const full = chId ? (ChannelStore?.getChannel?.(chId) ?? chObj) : chObj;
                if (!isRecord(full)) continue;
                const snap = extractChannelSnapshot(full);
                if (snap) channelSnapshots.set(snap.id, snap);
            }
        }
    }

    const rolesMap = new Map<string, RoleSnapshot>();
    const rolesRecord = GuildRoleStore?.getRolesSnapshot?.(guildId);
    if (rolesRecord) {
        for (const role of Object.values(rolesRecord)) {
            if (!isRecord(role)) continue;
            const snap = extractRoleSnapshot(guildId, role);
            if (snap) rolesMap.set(snap.id, snap);
        }
    }
    roleSnapshots.set(guildId, rolesMap);

    const emojisMap = new Map<string, EmojiSnapshot>();
    const guildEmojis = EmojiStore?.getGuildEmoji?.(guildId);
    if (Array.isArray(guildEmojis)) {
        for (const emoji of guildEmojis) {
            if (!isRecord(emoji)) continue;
            const snap = extractEmojiSnapshot(emoji);
            if (snap) emojisMap.set(snap.id, snap);
        }
    }
    emojiSnapshots.set(guildId, emojisMap);

    const stickersMap = new Map<string, StickerSnapshot>();
    const guildStickers = StickersStore?.getStickersByGuildId?.(guildId);
    if (Array.isArray(guildStickers)) {
        for (const sticker of guildStickers) {
            if (!isRecord(sticker)) continue;
            const snap = extractStickerSnapshot(sticker);
            if (snap) stickersMap.set(snap.id, snap);
        }
    }
    stickerSnapshots.set(guildId, stickersMap);
}

function seedAllSnapshots() {
    guildSnapshots.clear();
    channelSnapshots.clear();
    roleSnapshots.clear();
    emojiSnapshots.clear();
    stickerSnapshots.clear();

    const guilds = GuildStore?.getGuildsArray?.();
    if (!Array.isArray(guilds)) return;
    for (const guild of guilds) {
        if (!guild?.id) continue;
        seedGuildSnapshot(guild.id);
    }
}

function purgeGuildSnapshots(guildId: string) {
    guildSnapshots.delete(guildId);
    roleSnapshots.delete(guildId);
    emojiSnapshots.delete(guildId);
    stickerSnapshots.delete(guildId);
    for (const [channelId, ch] of channelSnapshots) {
        if (ch.guildId === guildId) channelSnapshots.delete(channelId);
    }
}

function handleGuildUpdate(rawGuild: unknown) {
    if (!isRecord(rawGuild)) return;
    const guildId = readStr(rawGuild.id);
    if (!guildId) return;

    const prev = guildSnapshots.get(guildId);
    const next = extractGuildSnapshot(rawGuild, prev);
    if (!next) return;
    guildSnapshots.set(guildId, next);

    if (!prev) return;

    const diffs: ChangelogDiffItem[] = [];
    if (prev.name !== next.name) {
        diffs.push({
            field: "name",
            labelEn: "Server Name",
            labelTr: "Sunucu Adı",
            oldValue: prev.name,
            newValue: next.name
        });
    }
    if (prev.icon !== next.icon) {
        diffs.push({
            field: "icon",
            labelEn: "Server Icon",
            labelTr: "Sunucu İkonu",
            oldValue: formatAssetHash(prev.icon),
            newValue: formatAssetHash(next.icon)
        });
    }
    if (prev.banner !== next.banner) {
        diffs.push({
            field: "banner",
            labelEn: "Server Banner",
            labelTr: "Sunucu Afişi",
            oldValue: formatAssetHash(prev.banner),
            newValue: formatAssetHash(next.banner)
        });
    }
    if (prev.vanityURLCode !== next.vanityURLCode) {
        diffs.push({
            field: "vanityURLCode",
            labelEn: "Vanity URL",
            labelTr: "Özel Davet URL",
            oldValue: prev.vanityURLCode ? `discord.gg/${prev.vanityURLCode}` : "None",
            newValue: next.vanityURLCode ? `discord.gg/${next.vanityURLCode}` : "None"
        });
    }
    if ((prev.description ?? "") !== (next.description ?? "")) {
        diffs.push({
            field: "description",
            labelEn: "Description",
            labelTr: "Açıklama",
            oldValue: truncateText(prev.description ?? ""),
            newValue: truncateText(next.description ?? "")
        });
    }
    if (prev.verificationLevel !== next.verificationLevel) {
        diffs.push({
            field: "verificationLevel",
            labelEn: "Verification Level",
            labelTr: "Doğrulama Seviyesi",
            oldValue: formatVerificationLevel(prev.verificationLevel),
            newValue: formatVerificationLevel(next.verificationLevel)
        });
    }

    if (diffs.length === 0) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId, next.name);
    appendChangelogEntry({
        timestamp: Date.now(),
        guildId,
        guildName,
        guildIconUrl,
        category: "server",
        entityKind: "guild",
        action: "updated",
        entityId: guildId,
        entityName: next.name,
        diffs
    });
}

function handleChannelCreate(rawChannel: unknown) {
    if (!isRecord(rawChannel)) return;
    const snap = extractChannelSnapshot(rawChannel);
    if (!snap) return;

    const existed = channelSnapshots.has(snap.id);
    channelSnapshots.set(snap.id, snap);
    if (existed) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(snap.guildId);
    const diffs: ChangelogDiffItem[] = [];
    if (snap.topic.trim()) {
        diffs.push({
            field: "topic",
            labelEn: "Topic",
            labelTr: "Konu",
            oldValue: "None",
            newValue: truncateText(snap.topic)
        });
    }
    if (snap.nsfw) {
        diffs.push({
            field: "nsfw",
            labelEn: "NSFW",
            labelTr: "NSFW",
            oldValue: "Off",
            newValue: "On"
        });
    }
    if (snap.rateLimitPerUser > 0) {
        diffs.push({
            field: "slowmode",
            labelEn: "Slowmode",
            labelTr: "Yavaş Mod",
            oldValue: "Off",
            newValue: formatSlowmode(snap.rateLimitPerUser)
        });
    }

    appendChangelogEntry({
        timestamp: Date.now(),
        guildId: snap.guildId,
        guildName,
        guildIconUrl,
        category: "channels",
        entityKind: "channel",
        action: "added",
        entityId: snap.id,
        entityName: snap.name,
        diffs
    });
}

function handleChannelUpdate(rawChannel: unknown) {
    if (!isRecord(rawChannel)) return;
    const channelId = readStr(rawChannel.id);
    if (!channelId) return;

    const prev = channelSnapshots.get(channelId);
    const next = extractChannelSnapshot(rawChannel, prev);
    if (!next) return;
    channelSnapshots.set(next.id, next);

    if (!prev) return;

    const diffs: ChangelogDiffItem[] = [];
    if (prev.name !== next.name) {
        diffs.push({
            field: "name",
            labelEn: "Channel Name",
            labelTr: "Kanal Adı",
            oldValue: prev.name,
            newValue: next.name
        });
    }
    if (prev.topic !== next.topic) {
        diffs.push({
            field: "topic",
            labelEn: "Topic",
            labelTr: "Konu",
            oldValue: truncateText(prev.topic),
            newValue: truncateText(next.topic)
        });
    }
    if (prev.rateLimitPerUser !== next.rateLimitPerUser) {
        diffs.push({
            field: "slowmode",
            labelEn: "Slowmode",
            labelTr: "Yavaş Mod",
            oldValue: formatSlowmode(prev.rateLimitPerUser),
            newValue: formatSlowmode(next.rateLimitPerUser)
        });
    }
    if (prev.nsfw !== next.nsfw) {
        diffs.push({
            field: "nsfw",
            labelEn: "NSFW",
            labelTr: "NSFW",
            oldValue: prev.nsfw ? "On" : "Off",
            newValue: next.nsfw ? "On" : "Off"
        });
    }

    if (diffs.length === 0) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(next.guildId);
    appendChangelogEntry({
        timestamp: Date.now(),
        guildId: next.guildId,
        guildName,
        guildIconUrl,
        category: "channels",
        entityKind: "channel",
        action: "updated",
        entityId: next.id,
        entityName: next.name,
        diffs
    });
}

function handleChannelDelete(rawChannel: unknown) {
    if (!isRecord(rawChannel)) return;
    const channelId = readStr(rawChannel.id);
    if (!channelId) return;

    const prev = channelSnapshots.get(channelId);
    const snap = extractChannelSnapshot(rawChannel, prev);
    channelSnapshots.delete(channelId);
    if (!snap) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(snap.guildId);
    appendChangelogEntry({
        timestamp: Date.now(),
        guildId: snap.guildId,
        guildName,
        guildIconUrl,
        category: "channels",
        entityKind: "channel",
        action: "removed",
        entityId: snap.id,
        entityName: prev?.name || snap.name,
        diffs: []
    });
}

function handleRoleCreate(guildId: string, rawRole: unknown) {
    if (!guildId || !isRecord(rawRole)) return;
    const snap = extractRoleSnapshot(guildId, rawRole);
    if (!snap) return;

    let guildRoles = roleSnapshots.get(guildId);
    if (!guildRoles) {
        guildRoles = new Map();
        roleSnapshots.set(guildId, guildRoles);
    }
    const existed = guildRoles.has(snap.id);
    guildRoles.set(snap.id, snap);
    if (existed) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId);
    const diffs: ChangelogDiffItem[] = [];
    if (snap.colorString) {
        diffs.push({
            field: "color",
            labelEn: "Color",
            labelTr: "Renk",
            oldValue: "Default",
            newValue: snap.colorString,
            newColor: snap.colorString
        });
    }

    appendChangelogEntry({
        timestamp: Date.now(),
        guildId,
        guildName,
        guildIconUrl,
        category: "roles",
        entityKind: "role",
        action: "added",
        entityId: snap.id,
        entityName: snap.name,
        entityColor: snap.colorString || undefined,
        diffs
    });
}

function handleRoleUpdate(guildId: string, rawRole: unknown) {
    if (!guildId || !isRecord(rawRole)) return;
    const roleId = readStr(rawRole.id);
    if (!roleId) return;

    let guildRoles = roleSnapshots.get(guildId);
    if (!guildRoles) {
        guildRoles = new Map();
        roleSnapshots.set(guildId, guildRoles);
    }

    const prev = guildRoles.get(roleId);
    const next = extractRoleSnapshot(guildId, rawRole, prev);
    if (!next) return;
    guildRoles.set(roleId, next);

    if (!prev) return;

    const diffs: ChangelogDiffItem[] = [];
    if (prev.name !== next.name) {
        diffs.push({
            field: "name",
            labelEn: "Role Name",
            labelTr: "Rol Adı",
            oldValue: prev.name,
            newValue: next.name
        });
    }
    if (prev.color !== next.color) {
        diffs.push({
            field: "color",
            labelEn: "Color",
            labelTr: "Renk",
            oldValue: prev.colorString || "Default",
            newValue: next.colorString || "Default",
            oldColor: prev.colorString || undefined,
            newColor: next.colorString || undefined
        });
    }
    if (prev.permissions !== next.permissions) {
        const permSummary = summarizePermissionDiff(prev.permissions, next.permissions);
        diffs.push({
            field: "permissions",
            labelEn: "Permissions",
            labelTr: "İzinler",
            oldValue: permSummary.oldValue,
            newValue: permSummary.newValue
        });
    }

    if (diffs.length === 0) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId);
    appendChangelogEntry({
        timestamp: Date.now(),
        guildId,
        guildName,
        guildIconUrl,
        category: "roles",
        entityKind: "role",
        action: "updated",
        entityId: next.id,
        entityName: next.name,
        entityColor: next.colorString || undefined,
        diffs
    });
}

function handleRoleDelete(guildId: string, roleId: string) {
    if (!guildId || !roleId) return;
    const guildRoles = roleSnapshots.get(guildId);
    const prev = guildRoles?.get(roleId);
    guildRoles?.delete(roleId);

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId);
    appendChangelogEntry({
        timestamp: Date.now(),
        guildId,
        guildName,
        guildIconUrl,
        category: "roles",
        entityKind: "role",
        action: "removed",
        entityId: roleId,
        entityName: prev?.name || `Role ${roleId.slice(-4)}`,
        entityColor: prev?.colorString || undefined,
        diffs: []
    });
}

function handleEmojisUpdate(guildId: string, rawEmojis: unknown) {
    if (!guildId || !Array.isArray(rawEmojis)) return;

    const prevMap = emojiSnapshots.get(guildId);
    const nextMap = new Map<string, EmojiSnapshot>();
    for (const raw of rawEmojis) {
        if (!isRecord(raw)) continue;
        const snap = extractEmojiSnapshot(raw);
        if (snap) nextMap.set(snap.id, snap);
    }
    emojiSnapshots.set(guildId, nextMap);

    if (!prevMap) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId);
    const now = Date.now();
    const pending: NewServerChangelogEntry[] = [];

    for (const [id, nextEmoji] of nextMap) {
        const prevEmoji = prevMap.get(id);
        const url = buildEmojiCdnUrl(nextEmoji.id, nextEmoji.animated);
        if (!prevEmoji) {
            pending.push({
                timestamp: now,
                guildId,
                guildName,
                guildIconUrl,
                category: "media",
                entityKind: "emoji",
                action: "added",
                entityId: nextEmoji.id,
                entityName: `:${nextEmoji.name}:`,
                diffs: [],
                media: {
                    kind: "emoji",
                    id: nextEmoji.id,
                    name: nextEmoji.name,
                    url,
                    animated: nextEmoji.animated
                }
            });
        } else if (prevEmoji.name !== nextEmoji.name) {
            pending.push({
                timestamp: now,
                guildId,
                guildName,
                guildIconUrl,
                category: "media",
                entityKind: "emoji",
                action: "updated",
                entityId: nextEmoji.id,
                entityName: `:${nextEmoji.name}:`,
                diffs: [
                    {
                        field: "name",
                        labelEn: "Emoji Name",
                        labelTr: "Emoji Adı",
                        oldValue: `:${prevEmoji.name}:`,
                        newValue: `:${nextEmoji.name}:`
                    }
                ],
                media: {
                    kind: "emoji",
                    id: nextEmoji.id,
                    name: nextEmoji.name,
                    url,
                    animated: nextEmoji.animated
                }
            });
        }
    }

    for (const [id, prevEmoji] of prevMap) {
        if (nextMap.has(id)) continue;
        const url = buildEmojiCdnUrl(prevEmoji.id, prevEmoji.animated);
        pending.push({
            timestamp: now,
            guildId,
            guildName,
            guildIconUrl,
            category: "media",
            entityKind: "emoji",
            action: "removed",
            entityId: prevEmoji.id,
            entityName: `:${prevEmoji.name}:`,
            diffs: [],
            media: {
                kind: "emoji",
                id: prevEmoji.id,
                name: prevEmoji.name,
                url,
                animated: prevEmoji.animated
            }
        });
    }

    if (pending.length > 0) appendChangelogEntries(pending);
}

function handleStickersUpdate(guildId: string, rawStickers: unknown) {
    if (!guildId || !Array.isArray(rawStickers)) return;

    const prevMap = stickerSnapshots.get(guildId);
    const nextMap = new Map<string, StickerSnapshot>();
    for (const raw of rawStickers) {
        if (!isRecord(raw)) continue;
        const snap = extractStickerSnapshot(raw);
        if (snap) nextMap.set(snap.id, snap);
    }
    stickerSnapshots.set(guildId, nextMap);

    if (!prevMap) return;

    const { guildName, guildIconUrl } = resolveGuildMeta(guildId);
    const now = Date.now();
    const pending: NewServerChangelogEntry[] = [];

    for (const [id, nextSticker] of nextMap) {
        const prevSticker = prevMap.get(id);
        const url = buildStickerCdnUrl(nextSticker.id, nextSticker.formatType);
        const animated = nextSticker.formatType === STICKER_FORMAT_APNG || nextSticker.formatType === STICKER_FORMAT_GIF;
        if (!prevSticker) {
            pending.push({
                timestamp: now,
                guildId,
                guildName,
                guildIconUrl,
                category: "media",
                entityKind: "sticker",
                action: "added",
                entityId: nextSticker.id,
                entityName: nextSticker.name,
                diffs: [],
                media: {
                    kind: "sticker",
                    id: nextSticker.id,
                    name: nextSticker.name,
                    url,
                    animated,
                    formatType: nextSticker.formatType
                }
            });
        } else {
            const diffs: ChangelogDiffItem[] = [];
            if (prevSticker.name !== nextSticker.name) {
                diffs.push({
                    field: "name",
                    labelEn: "Sticker Name",
                    labelTr: "Çıkartma Adı",
                    oldValue: prevSticker.name,
                    newValue: nextSticker.name
                });
            }
            if (prevSticker.description !== nextSticker.description) {
                diffs.push({
                    field: "description",
                    labelEn: "Description",
                    labelTr: "Açıklama",
                    oldValue: truncateText(prevSticker.description),
                    newValue: truncateText(nextSticker.description)
                });
            }
            if (diffs.length > 0) {
                pending.push({
                    timestamp: now,
                    guildId,
                    guildName,
                    guildIconUrl,
                    category: "media",
                    entityKind: "sticker",
                    action: "updated",
                    entityId: nextSticker.id,
                    entityName: nextSticker.name,
                    diffs,
                    media: {
                        kind: "sticker",
                        id: nextSticker.id,
                        name: nextSticker.name,
                        url,
                        animated,
                        formatType: nextSticker.formatType
                    }
                });
            }
        }
    }

    for (const [id, prevSticker] of prevMap) {
        if (nextMap.has(id)) continue;
        const url = buildStickerCdnUrl(prevSticker.id, prevSticker.formatType);
        const animated = prevSticker.formatType === STICKER_FORMAT_APNG || prevSticker.formatType === STICKER_FORMAT_GIF;
        pending.push({
            timestamp: now,
            guildId,
            guildName,
            guildIconUrl,
            category: "media",
            entityKind: "sticker",
            action: "removed",
            entityId: prevSticker.id,
            entityName: prevSticker.name,
            diffs: [],
            media: {
                kind: "sticker",
                id: prevSticker.id,
                name: prevSticker.name,
                url,
                animated,
                formatType: prevSticker.formatType
            }
        });
    }

    if (pending.length > 0) appendChangelogEntries(pending);
}

export default definePlugin({
    name: "ServerChangelog",
    description: "Tracks live server changes across joined guilds including channels, roles, custom emojis, stickers, and server info with old-to-new diffs and deleted emoji previews in ReportsHub.",
    authors: [EwogDevs.OWog],
    tags: ["Servers", "Utility"],
    enabledByDefault: true,
    dependencies: ["ReportsHub"],

    flux: {
        CONNECTION_OPEN() {
            seedAllSnapshots();
        },

        GUILD_CREATE(payload: { guild?: { id?: string; }; }) {
            const guildId = payload?.guild?.id;
            if (guildId) seedGuildSnapshot(guildId);
        },

        GUILD_DELETE(payload: { guild?: { id?: string; unavailable?: boolean; }; }) {
            const guildId = payload?.guild?.id;
            if (guildId && !payload?.guild?.unavailable) {
                purgeGuildSnapshots(guildId);
            }
        },

        GUILD_UPDATE(payload: { guild?: unknown; }) {
            handleGuildUpdate(payload?.guild);
        },

        CHANNEL_CREATE(payload: { channel?: unknown; }) {
            handleChannelCreate(payload?.channel);
        },

        CHANNEL_UPDATE(payload: { channel?: unknown; }) {
            handleChannelUpdate(payload?.channel);
        },

        CHANNEL_UPDATES(payload: { channels?: unknown[]; }) {
            if (!Array.isArray(payload?.channels)) return;
            for (const ch of payload.channels) {
                handleChannelUpdate(ch);
            }
        },

        CHANNEL_DELETE(payload: { channel?: unknown; }) {
            handleChannelDelete(payload?.channel);
        },

        GUILD_ROLE_CREATE(payload: { guildId?: string; role?: unknown; }) {
            if (payload?.guildId) handleRoleCreate(payload.guildId, payload.role);
        },

        GUILD_ROLE_UPDATE(payload: { guildId?: string; role?: unknown; }) {
            if (payload?.guildId) handleRoleUpdate(payload.guildId, payload.role);
        },

        GUILD_ROLE_DELETE(payload: { guildId?: string; roleId?: string; }) {
            if (payload?.guildId && payload?.roleId) {
                handleRoleDelete(payload.guildId, payload.roleId);
            }
        },

        GUILD_EMOJIS_UPDATE(payload: { guildId?: string; emojis?: unknown; }) {
            if (payload?.guildId) handleEmojisUpdate(payload.guildId, payload.emojis);
        },

        GUILD_STICKERS_UPDATE(payload: { guildId?: string; stickers?: unknown; }) {
            if (payload?.guildId) handleStickersUpdate(payload.guildId, payload.stickers);
        }
    },

    start() {
        void loadServerChangelog();
        seedAllSnapshots();
    },

    stop() {
        guildSnapshots.clear();
        channelSnapshots.clear();
        roleSnapshots.clear();
        emojiSnapshots.clear();
        stickerSnapshots.clear();
        void flushServerChangelog();
        resetServerChangelogLoadState();
    }
});
