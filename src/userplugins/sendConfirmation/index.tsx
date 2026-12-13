import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { addMessagePreSendListener, type MessageSendListener, removeMessagePreSendListener } from "@api/MessageEvents";
import { definePluginSettings } from "@api/Settings";
import type { Channel, RenderModalProps, User } from "@ewog/discord-types";
import { isHiddenTarget } from "@userplugins/privacyLock/state";
import { bypass, bypassKey } from "@userplugins/undoSend/state";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, closeModal, GuildStore, Menu, Modal, openModal, PermissionsBits, PermissionStore, UserStore } from "@webpack/common";

const settings = definePluginSettings({
    channels: {
        type: OptionType.CUSTOM,
        description: "Conversations that always require confirmation before sending.",
        default: [] as string[]
    },
    bulkMentions: {
        type: OptionType.BOOLEAN,
        description: "Ask for confirmation before sending server messages containing bulk mentions.",
        default: true
    },
    similarChannels: {
        type: OptionType.BOOLEAN,
        description: "Ask for confirmation when another accessible server has a channel with the same name.",
        default: false
    }
});

function label(channel: Channel) {
    if (channel.guild_id) return `${GuildStore.getGuild(channel.guild_id)?.name ?? t("Server", "Sunucu")} › #${channel.name}`;
    return channel.name || channel.rawRecipients.map(user => UserStore.getUser(user.id)?.username ?? user.username).join(", ") || t("Direct message", "Özel mesaj");
}

function sameNameElsewhere(channel: Channel) {
    const locale = getEwogLanguage() === "tr" ? "tr" : "en";
    const name = channel.name.toLocaleLowerCase(locale);
    return Object.keys(GuildStore.getGuilds()).some(guildId => guildId !== channel.guild_id &&
        Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId) ?? {}).some(other =>
            other.type === channel.type && other.name.toLocaleLowerCase(locale) === name &&
            !isHiddenTarget({ guildId, channelId: other.id }) && PermissionStore.can(PermissionsBits.VIEW_CHANNEL, other)
        ));
}

let modalKey: string | undefined;

function SendConfirmModal({
    destination,
    reasons,
    forwarded,
    onApprove,
    ...props
}: RenderModalProps & {
    destination: string;
    reasons: string[];
    forwarded?: string;
    onApprove(): void;
}) {
    const lang = useEwogLanguage();
    return (
        <Modal
            {...props}
            role="alertdialog"
            title={t("Confirm message destination", "Gönderim hedefini kontrol et", lang)}
            subtitle={destination}
            actions={[
                { text: t("Back to draft", "Taslağa dön", lang), variant: "secondary", onClick: props.onClose },
                { text: t("Send", "Gönder", lang), variant: "primary", onClick: () => { onApprove(); props.onClose(); } }
            ]}
        >
            <ul>
                {reasons.map(reason => <li key={reason}>{reason}</li>)}
                {forwarded ? <li>{t(`Additional destination: ${forwarded}`, `Ek hedef: ${forwarded}`, lang)}</li> : null}
            </ul>
        </Modal>
    );
}

function approve(destination: string, reasons: string[], forwarded?: string) {
    if (modalKey) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
        modalKey = openModal(props => (
            <SendConfirmModal
                {...props}
                destination={destination}
                reasons={reasons}
                forwarded={forwarded}
                onApprove={() => resolve(true)}
            />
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
        reasons.push(t("Send confirmation is enabled for a selected chat.", "Seçtiğin bir sohbet için gönderim onayı açık."));
    }
    const plain = message.content.replace(/```[\s\S]*?```|`[^`]*`/g, "");
    if ((channel.guild_id || forwarded?.guild_id) && settings.store.bulkMentions && /(^|[^\\\p{L}\p{N}_])@(everyone|here)\b/u.test(plain) &&
        (!options.allowedMentions || options.allowedMentions.parse?.includes("everyone"))) {
        reasons.push(t("Message mentions @everyone or @here.", "Mesaj @everyone veya @here içeriyor."));
    }
    if (channel.guild_id && settings.store.similarChannels && sameNameElsewhere(channel)) {
        reasons.push(t("Another server has a channel with the same name.", "Başka bir sunucuda aynı adlı bir kanal var."));
    }
    if (!reasons.length) return;
    if (options.uploads?.length) {
        reasons.push(options.uploads.length === 1
            ? t("1 attachment will be sent.", "1 ek dosya gönderilecek.")
            : t(`${options.uploads.length} attachments will be sent.`, `${options.uploads.length} ek dosya gönderilecek.`));
    } else if (props?.hasAttachments) {
        reasons.push(t("Message includes attachments.", "Mesaj ek dosya içeriyor."));
    }
    if (!await approve(label(channel), reasons, forwarded && label(forwarded))) return { cancel: true };
};

function toggleMenu(channel: Channel | undefined) {
    if (!channel) return null;
    const ids = settings.store.channels;
    const enabled = ids.includes(channel.id);
    return <Menu.MenuItem
        id="vc-egonderim-toggle"
        label={enabled
            ? t("Disable send confirmation", "Gönderim onayını kaldır")
            : t("Require send confirmation", "Gönderim onayı iste")}
        action={() => settings.store.channels = enabled
            ? settings.store.channels.filter(id => id !== channel.id)
            : [...new Set([...settings.store.channels, channel.id])]}
    />;
}

export default definePlugin({
    name: "SendConfirmation",
    description: "Display the target destination and ask for confirmation before sending messages to selected chats or messages containing bulk mentions.",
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
