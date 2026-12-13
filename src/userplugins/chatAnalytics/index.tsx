import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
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

const channelContextMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!isAnalyzableChannel(channel)) return;
    children.push(buildMenuItem(channel.id));
};

const userContextMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dmId = channel?.isDM() ? channel.id : (user ? ChannelStore.getDMFromUserId(user.id) : undefined);
    if (!dmId) return;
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
