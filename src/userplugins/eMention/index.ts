import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, Constants, GuildMemberStore, GuildStore, RelationshipStore, RestAPI, UserStore, UserUtils } from "@webpack/common";

const settings = definePluginSettings({
    roles: {
        type: OptionType.BOOLEAN,
        description: "Sahip olduğun rollerin etiketlenmesini de raporla.",
        default: true
    },
    everyone: {
        type: OptionType.BOOLEAN,
        description: "@everyone ve @here etiketlerini de raporla.",
        default: false
    },
    keywords: {
        type: OptionType.STRING,
        description: "Sunucularda ve gruplarda geçtiğinde raporlanacak kelimeler. Her satıra bir kelime yaz.",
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
}

const LAST_ID_KEY = "EMention_lastId";

function mentionsMe(message: RawMessage, guildId: string | undefined) {
    const me = UserStore.getCurrentUser().id;
    if (message.mentions?.some(u => u.id === me)) return true;
    if (settings.store.everyone && message.mention_everyone) return true;
    if (!settings.store.roles || !guildId || !message.mention_roles?.length) return false;
    const myRoles = GuildMemberStore.getMember(guildId, me)?.roles ?? [];
    return message.mention_roles.some(role => myRoles.includes(role));
}

export function snippet(content: string) {
    const text = content
        .replace(/<@!?(\d+)>/g, (_, id: string) => `@${UserStore.getUser(id)?.username ?? "kullanıcı"}`)
        .replace(/<@&\d+>/g, "@rol")
        .replace(/<#(\d+)>/g, (_, id: string) => `#${ChannelStore.getChannel(id)?.name ?? "kanal"}`)
        .replace(/<a?:(\w+):\d+>/g, ":$1:")
        .replace(/\s+/g, " ")
        .trim();
    if (!text) return "(ek dosya)";
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

async function saveLastId(id: string) {
    const last = await DataStore.get<string>(LAST_ID_KEY);
    if (!last || BigInt(id) > BigInt(last)) await DataStore.set(LAST_ID_KEY, id);
}

const lower = (text: string) => text.toLocaleLowerCase("tr");

function findKeyword(content: string) {
    const text = lower(content);
    return settings.store.keywords.split("\n").map(k => k.trim()).find(keyword => {
        if (!keyword) return false;
        const word = lower(keyword);
        let index = text.indexOf(word);
        while (index !== -1) {
            const before = text[index - 1] ?? " ";
            const after = text[index + word.length] ?? " ";
            if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
            index = text.indexOf(word, index + 1);
        }
        return false;
    });
}

async function report(message: RawMessage, offline: boolean, keyword?: string) {
    const channel = ChannelStore.getChannel(message.channel_id);
    const guildId = message.guild_id ?? channel?.guild_id ?? undefined;
    const user = await UserUtils.getUser(message.author.id).catch(() => null);
    const who = user ? `**${user.globalName ?? user.username}** (@${user.username})` : "**Bilinmeyen kullanıcı**";

    const where = guildId
        ? `**${GuildStore.getGuild(guildId)?.name ?? "bir sunucu"}** › **#${channel?.name ?? "kanal"}** kanalında`
        : channel?.type === ChannelType.GROUP_DM
            ? `**${channel.name || "grup"}** grubunda`
            : "özel mesajda";

    await addReport({
        text: keyword
            ? `${who} ${where} **${keyword}** kelimesini yazdı: “${snippet(message.content)}”`
            : `${who} seni ${where} etiketledi: “${snippet(message.content)}”${offline ? " (Discord kapalıyken)" : ""}`,
        category: "mention",
        userId: message.author.id,
        avatarUrl: user?.getAvatarURL(undefined, 64, false),
        jump: `/channels/${guildId ?? "@me"}/${message.channel_id}/${message.id}`
    });
    if (!keyword) await saveLastId(message.id);
}

let pendingCatchUp: Promise<void> | undefined;

function catchUpOnce() {
    return pendingCatchUp ??= catchUp().finally(() => pendingCatchUp = undefined);
}

async function catchUp() {
    const last = await DataStore.get<string>(LAST_ID_KEY);
    const { body } = await RestAPI.get({
        url: Constants.Endpoints.MENTIONS,
        query: { limit: 25, roles: settings.store.roles, everyone: settings.store.everyone }
    });
    const messages = body as RawMessage[];
    if (!messages.length) return;
    if (!last) {
        await saveLastId(messages[0].id);
        return;
    }

    const me = UserStore.getCurrentUser().id;
    for (const message of messages.toReversed()) {
        if (BigInt(message.id) <= BigInt(last)) continue;
        if (message.author.id === me || RelationshipStore.isBlocked(message.author.id)) continue;
        await report(message, true);
    }
}

export default definePlugin({
    name: "EMention",
    description: "Seni etiketleyen ve belirlediğin kelimeleri içeren mesajları EInbox'a raporlar. Rapora tıklayınca doğrudan o mesaja gider.",
    tags: ["Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        CONNECTION_OPEN: catchUpOnce,
        async MESSAGE_CREATE({ message, guildId, optimistic }: { message: RawMessage; guildId?: string; optimistic: boolean; }) {
            if (optimistic || message.author.id === UserStore.getCurrentUser().id) return;
            if (RelationshipStore.isBlocked(message.author.id)) return;
            if (mentionsMe(message, message.guild_id ?? guildId)) return report(message, false);

            const channel = ChannelStore.getChannel(message.channel_id);
            if (message.author.bot || !settings.store.keywords || channel?.type === ChannelType.DM) return;
            const keyword = findKeyword(message.content);
            if (keyword) await report(message, false, keyword);
        }
    },

    start() {
        if (UserStore.getCurrentUser()) catchUpOnce();
    }
});
