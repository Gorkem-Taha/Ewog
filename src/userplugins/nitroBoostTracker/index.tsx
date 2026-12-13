import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { NitroBoostTrackerView } from "./NitroBoostTrackerView";

export default definePlugin({
    name: "NitroBoostTracker",
    description: "Tracks your Nitro subscriptions, active server boosts, badge milestones, transfer cooldowns, gift inventory, and payment spend in ReportsHub.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    start() {},

    stop() {}
});
