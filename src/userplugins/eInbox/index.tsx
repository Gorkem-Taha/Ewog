import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { renderInboxLink } from "./InboxModal";
import { loadInbox, settings } from "./store";

export { addReport, type NewReport } from "./store";

export default definePlugin({
    name: "EInbox",
    description: "Ewog eklentilerinin raporlarını yerelde saklar ve DM listesindeki Ewog Raporları bağlantısında sohbet gibi gösterir.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    settings,

    patches: [
        {
            find: 'tutorialId:"direct-messages"',
            replacement: {
                match: /(?=\(0,\i\.jsx\)\(\i,\{\},"section-divider-top"\))/,
                replace: "$self.renderInboxLink(),"
            }
        }
    ],

    start: loadInbox,

    renderInboxLink
});
