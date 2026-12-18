import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { parseJump } from "@userplugins/reportsHub/actions";
import { addReport, exportReports, OFFLINE_MENTION_LINE, type Report, type Tone, updateReportLabels } from "@userplugins/reportsHub/store";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, Constants, GuildMemberStore, GuildRoleStore, GuildStore, RelationshipStore, RestAPI, SnowflakeUtils, UserStore, UserUtils } from "@webpack/common";

const settings = definePluginSettings({
    roles: {
        type: OptionType.BOOLEAN,
        description: "Report mentions targeting roles you belong to.",
        default: true
    },
    everyone: {
        type: OptionType.BOOLEAN,
        description: "Report @everyone and @here mentions.",
        default: false
    },
    keywords: {
        type: OptionType.STRING,
        description: "Keywords to watch in servers and group chats, one per line.",
        multiline: true,
        default: ""
    }
});

interface RawMessage {
    id: string;
    channel_id: string;
    guild_id?: string;
    content: string;
    author: { id: string; bot?: boolean; };
    mentions?: { id: string; }[];
    mention_roles?: string[];
    mention_everyone?: boolean;
    referenced_message?: { author: { id: string; }; } | null;
}

type Reason =
    | { kind: "direct" | "reply"; }
    | { kind: "role"; role?: string; }
    | { kind: "unknown"; }
    | { kind: "everyone"; label: string; }
    | { kind: "keyword"; keyword: string; };

const TONE_OF: Record<Reason["kind"], Tone> = { direct: "mention", reply: "reply", role: "role", everyone: "everyone", keyword: "keyword", unknown: "neutral" };

const LAST_ID_KEY = "EMention_lastId";
const logger = new Logger("MentionTracker");

function mentionReason(message: RawMessage, guildId: string | undefined, me: string, offline = false): Reason | null {
    if (message.content.includes(`<@${me}>`) || message.content.includes(`<@!${me}>`)) return { kind: "direct" };
    if (message.mentions?.some(user => user.id === me)) return { kind: message.referenced_message?.author.id === me ? "reply" : "direct" };
    const roles = settings.store.roles ? message.mention_roles ?? [] : [];
    if (guildId && roles.length) {
        const myRoles = GuildMemberStore.getMember(guildId, me)?.roles;
        const roleId = roles.find(role => myRoles?.includes(role));
        if (roleId) return { kind: "role", role: GuildRoleStore.getRole(guildId, roleId)?.name };
    }
    if (settings.store.everyone && message.mention_everyone) return { kind: "everyone", label: message.content.includes("@here") ? "@here" : "@everyone" };
    if (offline && roles.length) {
        const role = guildId && roles.length === 1 ? GuildRoleStore.getRole(guildId, roles[0])?.name : undefined;
        return { kind: "role", role };
    }
    return offline ? { kind: "unknown" } : null;
}

export function snippet(content: string) {
    const text = content
        .replace(/<@!?(\d+)>/g, (_, id: string) => `@${UserStore.getUser(id)?.username ?? t("user", "kullanıcı")}`)
        .replace(/<@&\d+>/g, t("@role", "@rol"))
        .replace(/<#(\d+)>/g, (_, id: string) => `#${ChannelStore.getChannel(id)?.name ?? t("channel", "kanal")}`)
        .replace(/<a?:(\w+):\d+>/g, ":$1:")
        .replace(/\s+/g, " ")
        .trim();
    if (!text) return t("(attachment)", "(ek dosya)");
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

function saveLastId(id: string) {
    return DataStore.update<string>(LAST_ID_KEY, last => !last || BigInt(id) > BigInt(last) ? id : last);
}

const lower = (text: string) => text.toLocaleLowerCase("tr");

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
let cachedKeywordsRaw = "";
let cachedKeywords: { raw: string; lower: string; }[] = [];

function parsedKeywords() {
    const raw = settings.store.keywords;
    if (raw !== cachedKeywordsRaw) {
        cachedKeywordsRaw = raw;
        cachedKeywords = raw.split("\n").map(k => k.trim()).filter(Boolean).map(k => ({ raw: k, lower: lower(k) }));
    }
    return cachedKeywords;
}

function findKeyword(content: string) {
    const keywords = parsedKeywords();
    if (!keywords.length || !content) return undefined;
    const text = lower(content);
    for (const { raw, lower: word } of keywords) {
        let index = text.indexOf(word);
        while (index !== -1) {
            const before = text[index - 1] ?? " ";
            const after = text[index + word.length] ?? " ";
            if (!WORD_CHAR_RE.test(before) && !WORD_CHAR_RE.test(after)) return raw;
            index = text.indexOf(word, index + 1);
        }
    }
    return undefined;
}

function titleFor(name: string, reason: Reason) {
    switch (reason.kind) {
        case "direct": return t(`${name} mentioned you`, `${name} seni etiketledi`);
        case "reply": return t(`${name} replied to your message`, `${name} mesajını yanıtladı`);
        case "role": return reason.role
            ? t(`${name} mentioned @${reason.role}`, `${name} @${reason.role} rolünü etiketledi`)
            : t(`${name} mentioned a role`, `${name} bir rolü etiketledi`);
        case "unknown": return t(`${name} sent a mention`, `${name} bir etiket bildirimi gönderdi`);
        case "everyone": return t(`${name} used ${reason.label}`, `${name} ${reason.label} etiketi attı`);
        case "keyword": return t(`${name} wrote "${reason.keyword}"`, `${name} "${reason.keyword}" yazdı`);
    }
}

async function report(message: RawMessage, offline: boolean, reason: Reason) {
    const channel = ChannelStore.getChannel(message.channel_id);
    const guildId = message.guild_id ?? channel?.guild_id ?? undefined;
    const user = await UserUtils.getUser(message.author.id).catch(() => null);
    const name = user ? user.globalName ?? user.username : t("Unknown user", "Bilinmeyen kullanıcı");

    const where = guildId
        ? `**${GuildStore.getGuild(guildId)?.name ?? t("a server", "bir sunucu")}** › **#${channel?.name ?? t("channel", "kanal")}**`
        : channel?.type === ChannelType.GROUP_DM
            ? t(`**${channel.name || "group"}** group`, `**${channel.name || "grup"}** grubu`)
            : t("Direct message", "Özel mesaj");

    await addReport({
        title: titleFor(name, reason),
        tone: TONE_OF[reason.kind],
        text: where,
        lines: [`“${snippet(message.content)}”`, ...offline ? [OFFLINE_MENTION_LINE] : []],
        category: "mention",
        occurredAt: offline ? SnowflakeUtils.extractTimestamp(message.id) : undefined,
        userId: message.author.id,
        roleIds: message.mention_roles?.length ? message.mention_roles : undefined,
        avatarUrl: user?.getAvatarURL(undefined, 64, false),
        jump: `/channels/${guildId ?? "@me"}/${message.channel_id}/${message.id}`
    }, { offline });
    if (reason.kind !== "keyword") await saveLastId(message.id);
}

function sourceGuild(message: RawMessage) {
    return message.guild_id ?? ChannelStore.getChannel(message.channel_id)?.guild_id ?? undefined;
}

const messageKey = (channelId: string, messageId: string) => `${channelId}/${messageId}`;

async function repairOfflineRoles(messages: RawMessage[], me: string, saved?: Report[]) {
    if (!settings.store.roles) return;
    const candidates = new Map(messages.filter(message => message.mention_roles?.length)
        .map(message => [messageKey(message.channel_id, message.id), message]));
    if (!candidates.size) return;
    const updates = new Map<string, Pick<Report, "title" | "tone" | "roleIds">>();
    for (const entry of saved ?? await exportReports()) {
        if (entry.category !== "mention" || entry.tone !== "mention" || !entry.lines?.includes(OFFLINE_MENTION_LINE)) continue;
        const target = parseJump(entry.jump);
        const message = target && candidates.get(messageKey(target.channelId, target.messageId));
        if (!message || entry.userId !== message.author.id) continue;
        const reason = mentionReason(message, sourceGuild(message), me, true);
        if (reason?.kind !== "role") continue;
        const user = UserStore.getUser(message.author.id);
        const name = user?.globalName ?? user?.username ?? entry.title?.replace(/ (?:seni etiketledi|mentioned you)$/, "") ?? t("Unknown user", "Bilinmeyen kullanıcı");
        updates.set(entry.id, { title: titleFor(name, reason), tone: "role", roleIds: message.mention_roles });
    }
    await updateReportLabels(updates);
}

let pendingCatchUp: Promise<void> | undefined;

function catchUpOnce() {
    return pendingCatchUp ??= catchUp().catch(error => logger.warn("Could not fetch past mentions.", error)).finally(() => pendingCatchUp = undefined);
}

async function catchUp() {
    const me = UserStore.getCurrentUser()?.id;
    if (!me) return;
    const last = await DataStore.get<string>(LAST_ID_KEY);
    const { body } = await RestAPI.get({
        url: Constants.Endpoints.MENTIONS,
        query: { limit: 25, roles: settings.store.roles, everyone: settings.store.everyone }
    });
    const messages = (body as RawMessage[]).filter(message => message.author.id !== me && !RelationshipStore.isBlocked(message.author.id));
    if (!messages.length) return;

    const saved = await exportReports();
    await repairOfflineRoles(messages, me, saved);
    const reported = new Set(saved.filter(entry => entry.category === "mention" && entry.tone !== "keyword").flatMap(entry => {
        const target = parseJump(entry.jump);
        return target ? [messageKey(target.channelId, target.messageId)] : [];
    }));
    if (!last) {
        await saveLastId(messages[0].id);
        return;
    }

    for (const message of messages.toReversed()) {
        if (BigInt(message.id) <= BigInt(last)) continue;
        if (reported.has(messageKey(message.channel_id, message.id))) continue;
        const reason = mentionReason(message, sourceGuild(message), me, true);
        if (reason) await report(message, true, reason);
    }
    await saveLastId(messages[0].id);
}

export default definePlugin({
    name: "MentionTracker",
    description: "Reports messages that mention you or contain watched keywords to ReportsHub with one-click jump to the original message.",
    tags: ["Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    settings,

    flux: {
        CONNECTION_OPEN: catchUpOnce,
        async LOAD_MESSAGES_SUCCESS({ messages }: { messages: RawMessage[]; }) {
            const me = UserStore.getCurrentUser()?.id;
            if (me) await repairOfflineRoles(messages, me);
        },
        async MESSAGE_CREATE({ message, guildId, optimistic }: { message: RawMessage; guildId?: string; optimistic: boolean; }) {
            const me = UserStore.getCurrentUser()?.id;
            if (!me || optimistic || message.author.id === me) return;
            if (RelationshipStore.isBlocked(message.author.id)) return;
            const mayMention = Boolean(message.mentions?.length || message.mention_roles?.length || message.mention_everyone || message.content.includes("<@"));
            if (mayMention) {
                const reason = mentionReason(message, message.guild_id ?? guildId ?? sourceGuild(message), me);
                if (reason) return report(message, false, reason);
            }

            if (message.author.bot || !parsedKeywords().length) return;
            const channel = ChannelStore.getChannel(message.channel_id);
            if (channel?.type === ChannelType.DM) return;
            const keyword = findKeyword(message.content);
            if (keyword) await report(message, false, { kind: "keyword", keyword });
        }
    },

    start() {
        if (UserStore.getCurrentUser()) catchUpOnce();
    }
});
