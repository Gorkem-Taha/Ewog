import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import type { Guild } from "@ewog/discord-types";
import { isHiddenGuild } from "@userplugins/privacyLock/state";
import { ROUTE } from "@userplugins/reportsHub/store";
import { requestInboxView } from "@userplugins/reportsHub/viewMeta";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { Menu, NavigationRouter, React } from "@webpack/common";

export { ServerPulseView } from "./ServerPulseView";

const guildContextMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild || isHiddenGuild(guild.id)) return;
    children.push(
        <Menu.MenuItem
            id="vc-serverpulse-open"
            label={t("Open in Server Pulse", "Sunucu Nabzında Aç")}
            action={() => {
                requestInboxView("serverPulse", guild.id);
                NavigationRouter.transitionTo(ROUTE);
            }}
        />
    );
};

export default definePlugin({
    name: "ServerPulse",
    description: "Live server pulse analytics and global game lobby finder inside ReportsHub showing online and platform breakdowns, boost status, top played games, active voice channels, and friends playing right now.",
    tags: ["Servers", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    contextMenus: {
        "guild-context": guildContextMenu
    },

    start() {},

    stop() {}
});
