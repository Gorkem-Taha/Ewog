import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { isProtocolText, isRevealedMessage } from "@userplugins/eEncrypt/crypto";
import { addReport } from "@userplugins/eInbox";
import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, FluxDispatcher, MessageStore, moment, SnowflakeUtils, UserStore } from "@webpack/common";

const settings = definePluginSettings({
    deleted: { type: OptionType.BOOLEAN, description: "DM'de silinen mesajları raporla ve tam metnini arşivle.", default: true },
    edited: { type: OptionType.BOOLEAN, description: "DM'de düzenlenen mesajları eski ve yeni haliyle raporla.", default: true },
    groups: { type: OptionType.BOOLEAN, description: "Grup sohbetlerini de takip et.", default: true }
});

interface Cached {
    channelId: string;
    authorId: string;
    content: string;
    attachments: number;
}

interface RawMessage {
    id: string;
    channel_id: string;
    content?: string;
    author?: { id: string; };
    attachments?: unknown[];
}

interface FluxAction {
    type: string;
    id?: string;
    channelId?: string;
    message?: RawMessage;
}

const CACHE_LIMIT = 3000;
const cache = new Map<string, Cached>();

function tracked(channelId: string) {
    const type = ChannelStore.getChannel(channelId)?.type;
    return type === ChannelType.DM || (settings.store.groups && type === ChannelType.GROUP_DM);
}

function remember(message: RawMessage) {
    if (!message.author || message.author.id === UserStore.getCurrentUser()?.id || !tracked(message.channel_id)) return;
    cache.delete(message.id);
    cache.set(message.id, { channelId: message.channel_id, authorId: message.author.id, content: message.content ?? "", attachments: message.attachments?.length ?? 0 });
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

function lookup(channelId: string, messageId: string): Cached | undefined {
    const stored = MessageStore.getMessage(channelId, messageId);
    if (stored) return { channelId, authorId: stored.author.id, content: stored.content, attachments: stored.attachments.length };
    return cache.get(messageId);
}

function placeOf(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    return channel?.type === ChannelType.GROUP_DM ? `**${channel.name || "grup"}** grubu` : "Özel mesaj";
}

const quote = (text: string) => `“${snippet(text)}”`;
function reportChange(kind: "deleted" | "edited", messageId: string, before: Cached, after?: string) {
    const user = UserStore.getUser(before.authorId);
    const name = user ? user.globalName ?? user.username : "Bilinmeyen kullanıcı";
    const files = before.attachments ? [`${before.attachments} ek dosya vardı.`] : [];
    const deletedDm = kind === "deleted"
        ? { text: before.content, sentAt: SnowflakeUtils.extractTimestamp(messageId), attachments: before.attachments }
        : undefined;

    void addReport({
        title: kind === "deleted" ? `${name} bir mesajını sildi` : `${name} mesajını düzenledi`,
        tone: kind === "deleted" ? "warning" : "info",
        text: placeOf(before.channelId),
        lines: deletedDm
            ? [before.content ? quote(before.content) : "(metin yoktu)", ...files, `Gönderildi: ${moment(deletedDm.sentAt).format("D MMMM HH:mm")} · Silindi: ${moment().format("HH:mm")}`]
            : [`Önce: ${quote(before.content)}`, `Sonra: ${quote(after ?? "")}`],
        category: "dms",
        userId: before.authorId,
        channelId: before.channelId,
        messageId,
        deletedDm,
        avatarUrl: user?.getAvatarURL(undefined, 64, false),
        jump: kind === "deleted" ? `/channels/@me/${before.channelId}` : `/channels/@me/${before.channelId}/${messageId}`
    });
}

function canReport(messageId: string, before: Cached) {
    return before.authorId !== UserStore.getCurrentUser().id && !isRevealedMessage(messageId) && !isProtocolText(before.content);
}

function interceptor(action: FluxAction) {
    if (action.type === "MESSAGE_DELETE" && settings.store.deleted && action.id && action.channelId && tracked(action.channelId)) {
        const before = lookup(action.channelId, action.id);
        if (before && canReport(action.id, before)) reportChange("deleted", action.id, before);
        cache.delete(action.id);
    } else if (action.type === "MESSAGE_UPDATE" && settings.store.edited && action.message?.content !== undefined && tracked(action.message.channel_id)) {
        const { id, channel_id, content } = action.message;
        const before = lookup(channel_id, id);
        if (before && canReport(id, before) && before.content !== content && !isProtocolText(content)) {
            reportChange("edited", id, before, content);
        }
        if (before) cache.set(id, { ...before, content });
    }
    return false;
}

export default definePlugin({
    name: "EDmChanges",
    description: "Biri DM'de sana yazdığı bir mesajı silince ya da düzenleyince EInbox'a raporlar: silinen metin, eski ve yeni hali.",
    tags: ["Chat", "Privacy"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (!optimistic) remember(message);
        },
        LOAD_MESSAGES_SUCCESS({ messages }: { messages: RawMessage[]; }) {
            messages.forEach(remember);
        }
    },

    start() {
        FluxDispatcher.addInterceptor(interceptor);
    },

    stop() {
        const interceptors = FluxDispatcher._interceptors ?? [];
        const index = interceptors.indexOf(interceptor);
        if (index !== -1) interceptors.splice(index, 1);
        cache.clear();
    }
});
