import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel, isHiddenGuild, isHiddenUser } from "@userplugins/privacyLock/state";
import { ROUTE } from "@userplugins/reportsHub/store";
import { requestInboxView } from "@userplugins/reportsHub/viewMeta";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, Menu, NavigationRouter, React } from "@webpack/common";

export { ChatAnalyticsView } from "./ChatAnalyticsView";

function openInChatAnalytics(channelId: string) {
    requestInboxView("chatAnalytics", channelId);
    NavigationRouter.transitionTo(ROUTE);
}

function isAnalyzableChannel(channel: Channel | undefined): channel is Channel {
    if (!channel) return false;
    return channel.type !== ChannelType.GUILD_CATEGORY
        && channel.type !== ChannelType.GUILD_FORUM
        && channel.type !== ChannelType.GUILD_MEDIA
        && channel.type !== ChannelType.GUILD_DIRECTORY;
}

function buildMenuItem(channelId: string) {
    return (
        <Menu.MenuItem
            id="vc-chanalytics-open"
            label={t("Analyze Chat", "Sohbet Analitiğinde Aç")}
            action={() => openInChatAnalytics(channelId)}
        />
    );
}

function isConcealedChannel(channel: Channel): boolean {
    if (isHiddenChannel(channel.id) || isHiddenGuild(channel.guild_id)) return true;
    if (channel.type === ChannelType.DM) {
        const recipientId = channel.getRecipientId();
        if (recipientId && isHiddenUser(recipientId)) return true;
    } else if (channel.type === ChannelType.GROUP_DM) {
        if ((channel.recipients ?? []).some(uid => isHiddenUser(uid))) return true;
    }
    return false;
}

const channelContextMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!isAnalyzableChannel(channel) || isConcealedChannel(channel)) return;
    children.push(buildMenuItem(channel.id));
};

const userContextMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    if (user && isHiddenUser(user.id)) return;
    if (channel && isHiddenGuild(channel.guild_id)) return;
    const dmId = channel?.isDM() ? channel.id : (user ? ChannelStore.getDMFromUserId(user.id) : undefined);
    if (!dmId || isHiddenChannel(dmId)) return;
    const dmChannel = channel?.isDM() ? channel : ChannelStore.getBasicChannel(dmId);
    if (dmChannel && isConcealedChannel(dmChannel)) return;
    children.push(buildMenuItem(dmId));
};

export default definePlugin({
    name: "ChatAnalytics",
    description: "Analyze message history of any DM, group chat, or server channel locally inside ReportsHub with participant breakdowns, reply speed analysis, 24-hour and weekday activity charts, top emojis, and top words.",
    tags: ["Chat", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    contextMenus: {
        "channel-context": channelContextMenu,
        "gdm-context": channelContextMenu,
        "user-context": userContextMenu
    },

    start() {},

    stop() {}
});
