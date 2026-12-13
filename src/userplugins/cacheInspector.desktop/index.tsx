import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { resetCacheInspectorState } from "./CacheView";

export { CacheView } from "./CacheView";

export default definePlugin({
    name: "CacheInspector",
    description: "Inspects IndexedDB plugin storage and local disk folders (captures, albums, wallpapers, Chromium cache) inside ReportsHub with visual charts and safe 1-click cleanup.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    start() {
        resetCacheInspectorState();
    },

    stop() {
        resetCacheInspectorState();
    }
});
