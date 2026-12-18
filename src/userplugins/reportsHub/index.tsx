import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import type { User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { Menu, showToast, UserStore } from "@webpack/common";

import { renderInboxLink, renderInboxPage } from "./InboxPage";
import { clearStartupSummaryTimer, getUserNotifyOverride, loadInbox, markStartupConnected, ROUTE, settings, setUserNotifyOverride } from "./store";

export { addReport, type Category, jumpTo, type NewReport, type ReportMember, ROUTE, type Tone } from "./store";

const userNotifyContextMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id === UserStore.getCurrentUser()?.id) return;
    const current = getUserNotifyOverride(user.id);
    children.push(
        <Menu.MenuItem id="vc-einbox-user-notify" label={t("Ewog Notifications", "Ewog Bildirimleri")}>
            <Menu.MenuRadioItem
                id="vc-einbox-user-notify-default"
                group="vc-einbox-user-notify-group"
                label={t("Default (follow category)", "Varsayılan (kategoriye göre)")}
                checked={current === "default"}
                action={() => {
                    setUserNotifyOverride(user.id, "default");
                    showToast({ text: t("Reset to default notification rule.", "Varsayılan bildirim kuralına sıfırlandı."), variant: "default" });
                }}
            />
            <Menu.MenuRadioItem
                id="vc-einbox-user-notify-always"
                group="vc-einbox-user-notify-group"
                label={t("Always Notify (VIP)", "Her zaman bildir (VIP)")}
                checked={current === "always"}
                action={() => {
                    setUserNotifyOverride(user.id, "always");
                    showToast({ text: t("Set to Always Notify (VIP).", "Her zaman bildir (VIP) olarak ayarlandı."), variant: "success" });
                }}
            />
            <Menu.MenuRadioItem
                id="vc-einbox-user-notify-muted"
                group="vc-einbox-user-notify-group"
                label={t("Mute Notifications", "Bildirimleri sessize al")}
                checked={current === "muted"}
                action={() => {
                    setUserNotifyOverride(user.id, "muted");
                    showToast({ text: t("Ewog notifications muted for this user.", "Bu kişi için Ewog bildirimleri sessize alındı."), variant: "default" });
                }}
            />
        </Menu.MenuItem>
    );
};

let cleanupSidebar: (() => void) | undefined;

function syncSidebar() {
    notifySurfaceClassesChanged("sidebar");
}

export default definePlugin({
    name: "ReportsHub",
    description: "Store reports from Ewog plugins locally and browse them as categorized feeds in the Reports Hub.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    settings,

    contextMenus: {
        "user-context": userNotifyContextMenu
    },

    patches: [
        {
            find: 'tutorialId:"direct-messages"',
            replacement: [
                {
                    match: /(?=\(0,\i\.jsx\)\(\i,\{\},"section-divider-top"\))/,
                    replace: "$self.renderInboxLink(),"
                },
                {
                    match: /(?<=\[)(?=\i\.\i\.FAMILY_CENTER,\i\.\i\.QUEST_HOME,)/,
                    replace: `"${ROUTE}",`
                }
            ]
        },
        {
            find: /\.MESSAGE_REQUESTS,\i\.\i\.COLLECTIBLES_SHOP,/,
            all: true,
            replacement: {
                match: /(?=\i\.\i\.MESSAGE_REQUESTS,\i\.\i\.COLLECTIBLES_SHOP,)/,
                replace: `"${ROUTE}",`
            }
        },
        {
            find: "MESSAGE_REQUESTS,render:",
            replacement: {
                match: /\(0,(\i)\.jsx\)\((\i\.\i),\{path:\i\.\i\.MESSAGE_REQUESTS,render:/,
                replace: `(0,$1.jsx)($2,{path:"${ROUTE}",render:$self.renderInboxPage,disableTrack:!0}),$&`
            }
        }
    ],

    flux: {
        CHANNEL_SELECT: syncSidebar,
        CONNECTION_OPEN: markStartupConnected
    },

    start() {
        markStartupConnected();
        cleanupSidebar = addSurfacePropsProvider("sidebar", () => ({
            "data-einbox-hide-sidebar": location.pathname === ROUTE ? "true" : undefined
        }));
        window.addEventListener("popstate", syncSidebar);
        window.navigation?.addEventListener("currententrychange", syncSidebar);
        syncSidebar();
        return loadInbox();
    },

    stop() {
        clearStartupSummaryTimer();
        window.removeEventListener("popstate", syncSidebar);
        window.navigation?.removeEventListener("currententrychange", syncSidebar);
        cleanupSidebar?.();
        cleanupSidebar = undefined;
    },

    renderInboxLink,
    renderInboxPage
});
