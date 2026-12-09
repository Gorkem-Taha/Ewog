import "./style.css";

import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export { PerfView } from "./PerfView";

export default definePlugin({
    name: "EPerformans",
    description: "Her Ewog eklentisinin CPU, GPU, bellek ve ağ/IPC kaynak tüketimini gösterir; canlı FPS/RAM ölçümü, tek tıkla eklenti ayarları açma ve aç/kapat kontrolü sunar.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Developers"],
    dependencies: ["EInbox"],
    enabledByDefault: true
});
