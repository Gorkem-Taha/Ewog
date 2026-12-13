import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { PerfView } from "./PerfView";

export default definePlugin({
    name: "PerformanceMonitor",
    description: "Displays CPU, GPU, memory, and network/IPC resource usage for every Ewog plugin, with live FPS and RAM telemetry, quick settings access, and toggle controls.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Developers"],
    dependencies: ["ReportsHub"],
    enabledByDefault: true
});
