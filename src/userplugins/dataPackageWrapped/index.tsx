import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { WrappedView } from "./WrappedView";

export default definePlugin({
    name: "DataPackageWrapped",
    description: "Parses your Discord Data Package locally from a ZIP archive or extracted folder to generate a private, offline Discord Wrapped dashboard inside ReportsHub.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    start() {},

    stop() {}
});
