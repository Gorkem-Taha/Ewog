import { addMessagePreSendListener, type MessageSendListener, removeMessagePreSendListener } from "@api/MessageEvents";
import { definePluginSettings } from "@api/Settings";
import type { Channel, User } from "@ewog/discord-types";
import { isHiddenTarget } from "@userplugins/eLock/state";
import { bypass, bypassKey } from "@userplugins/eUndo/state";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, closeModal, GuildStore, Menu, Modal, openModal, PermissionsBits, PermissionStore, UserStore } from "@webpack/common";

const settings = definePluginSettings({
    channels: { type: OptionType.CUSTOM, description: "Her gönderimde onay istenecek sohbetler.", default: [] as string[] },
    bulkMentions: { type: OptionType.BOOLEAN, description: "Toplu etiket içeren sunucu mesajlarında onay iste.", default: true },
    similarChannels: { type: OptionType.BOOLEAN, description: "Başka bir sunucuda aynı adlı, erişebildiğin bir kanal varsa onay iste.", default: false }
});

function label(channel: Channel) {
    if (channel.guild_id) return `${GuildStore.getGuild(channel.guild_id)?.name ?? "Sunucu"} › #${channel.name}`;
    return channel.name || channel.rawRecipients.map(user => UserStore.getUser(user.id)?.username ?? user.username).join(", ") || "Özel mesaj";
}

function sameNameElsewhere(channel: Channel) {
    const name = channel.name.toLocaleLowerCase("tr");
    return Object.keys(GuildStore.getGuilds()).some(guildId => guildId !== channel.guild_id &&
        Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId) ?? {}).some(other =>
            other.type === channel.type && other.name.toLocaleLowerCase("tr") === name &&
            !isHiddenTarget({ guildId, channelId: other.id }) && PermissionStore.can(PermissionsBits.VIEW_CHANNEL, other)
        ));
}

let modalKey: string | undefined;

function approve(destination: string, reasons: string[], forwarded?: string) {
    if (modalKey) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
        modalKey = openModal(props => (
            <Modal {...props} role="alertdialog" title="Gönderim hedefini kontrol et" subtitle={destination} actions={[
                { text: "Taslağa dön", variant: "secondary", onClick: props.onClose },
                { text: "Gönder", variant: "primary", onClick: () => { resolve(true); props.onClose(); } }
            ]}>
                <ul>
                    {reasons.map(reason => <li key={reason}>{reason}</li>)}
                    {forwarded ? <li>Ek hedef: {forwarded}</li> : null}
                </ul>
            </Modal>
        ), { onCloseCallback: () => {
            modalKey = undefined;
            resolve(false);
        } });
    });
}

const confirmSend: MessageSendListener = async (channelId, message, options, props) => {
    if (bypass.has(bypassKey(channelId, message.content))) return;
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return;
    const forwarded = options.alsoForwardToChannelId ? ChannelStore.getChannel(options.alsoForwardToChannelId) : undefined;
    const reasons: string[] = [];
    if (settings.store.channels.includes(channelId) || (forwarded && settings.store.channels.includes(forwarded.id))) {
        reasons.push("Seçtiğin bir sohbet için gönderim onayı açık.");
    }
    const plain = message.content.replace(/```[\s\S]*?```|`[^`]*`/g, "");
    if ((channel.guild_id || forwarded?.guild_id) && settings.store.bulkMentions && /(^|[^\\\p{L}\p{N}_])@(everyone|here)\b/u.test(plain) &&
        (!options.allowedMentions || options.allowedMentions.parse?.includes("everyone"))) {
        reasons.push("Mesaj @everyone veya @here içeriyor.");
    }
    if (channel.guild_id && settings.store.similarChannels && sameNameElsewhere(channel)) {
        reasons.push("Başka bir sunucuda aynı adlı bir kanal var.");
    }
    if (!reasons.length) return;
    if (options.uploads?.length) reasons.push(`${options.uploads.length} ek dosya gönderilecek.`);
    else if (props?.hasAttachments) reasons.push("Mesaj ek dosya içeriyor.");
    if (!await approve(label(channel), reasons, forwarded && label(forwarded))) return { cancel: true };
};

function toggleMenu(channel: Channel | undefined) {
    if (!channel) return null;
    const ids = settings.store.channels;
    const enabled = ids.includes(channel.id);
    return <Menu.MenuItem id="vc-egonderim-toggle" label={enabled ? "Gönderim onayını kaldır" : "Gönderim onayı iste"}
        action={() => settings.store.channels = enabled
            ? settings.store.channels.filter(id => id !== channel.id)
            : [...new Set([...settings.store.channels, channel.id])]} />;
}

export default definePlugin({
    name: "EGonderim",
    description: "Seçtiğin sohbetlerde ve toplu etiketli mesajlarda gerçek gönderim hedefini gösterip onay ister.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["MessageEventsAPI"],
    settings,
    contextMenus: {
        "channel-context"(children, { channel }: { channel: Channel; }) {
            children.push(toggleMenu(channel));
        },
        "gdm-context"(children, { channel }: { channel: Channel; }) {
            children.push(toggleMenu(channel));
        },
        "user-context"(children, { channel, user }: { channel?: Channel; user?: User; }) {
            const id = user && ChannelStore.getDMFromUserId(user.id);
            children.push(toggleMenu(channel?.isDM() ? channel : id ? ChannelStore.getChannel(id) : undefined));
        }
    },
    start() {
        addMessagePreSendListener(confirmSend, true);
    },
    stop() {
        removeMessagePreSendListener(confirmSend);
        if (modalKey) closeModal(modalKey);
    }
});
