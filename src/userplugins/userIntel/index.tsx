import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import ErrorBoundary from "@components/ErrorBoundary";
import type { User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { Menu, openModal, React } from "@webpack/common";

import { UserIntelModal } from "./UserIntelModal";

const SafeUserIntelModal = ErrorBoundary.wrap(UserIntelModal);

export function openUserIntelModal(userId: string) {
    openModal(props => <SafeUserIntelModal {...props} userId={userId} />);
}

const userContextMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user) return;
    children.push(
        <Menu.MenuItem
            id="vc-userintel-inspect"
            label={t("Inspect User Details", "Detaylı İncele")}
            action={() => openUserIntelModal(user.id)}
        />
    );
};

export default definePlugin({
    name: "UserIntel",
    description: "Right-click any user to open a detailed inspection modal with live profile badges, mutual servers and roles, voice/activity status, and local history.",
    tags: ["Friends", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    contextMenus: {
        "user-context": userContextMenu
    },

    start() {},

    stop() {}
});
