import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { AffinityRadarView } from "./AffinityRadarView";

export default definePlugin({
    name: "AffinityRadar",
    description: "Visualizes Discord user, server, and channel affinity scores in ReportsHub with top-25 rankings, non-friend radar, and zero-affinity friend detection.",
    tags: ["Utility", "Friends"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    start() {},

    stop() {}
});
