import "./style.css";

import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { renderInboxLink, renderInboxPage } from "./InboxPage";
import { loadInbox, ROUTE, settings } from "./store";

export { addReport, type Category, type NewReport, type ReportMember, type Tone } from "./store";

let cleanupSidebar: (() => void) | undefined;

function syncSidebar() {
    notifySurfaceClassesChanged("sidebar");
}

export default definePlugin({
    name: "EInbox",
    description: "Ewog eklentilerinin raporlarını yerelde saklar ve Ewog Raporları sayfasında kategorilere ayrılmış sohbetler olarak gösterir.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    settings,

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
        CHANNEL_SELECT: syncSidebar
    },

    start() {
        cleanupSidebar = addSurfacePropsProvider("sidebar", () => ({
            "data-einbox-hide-sidebar": location.pathname === ROUTE ? "true" : undefined
        }));
        window.addEventListener("popstate", syncSidebar);
        window.navigation?.addEventListener("currententrychange", syncSidebar);
        syncSidebar();
        return loadInbox();
    },

    stop() {
        window.removeEventListener("popstate", syncSidebar);
        window.navigation?.removeEventListener("currententrychange", syncSidebar);
        cleanupSidebar?.();
        cleanupSidebar = undefined;
    },

    renderInboxLink,
    renderInboxPage
});
