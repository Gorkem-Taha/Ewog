import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { FriendsManagerView } from "./FriendsManagerView";

export default definePlugin({
    name: "FriendsManager",
    description: "Adds a searchable, sortable Friends Manager dashboard to ReportsHub with friendship duration, mutual servers, live voice status, pending/blocked tabs, and 1-click Watchlist/VIP controls.",
    tags: ["Friends", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    start() {},

    stop() {}
});
