import "./style.css";

import { addReport } from "@userplugins/eInbox";
import { ROUTE } from "@userplugins/eInbox/store";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { moment, UserStore } from "@webpack/common";

import { loadHistory, runAudit, useAudit } from "./audit";

let timer: ReturnType<typeof setInterval> | undefined;
let checking: Promise<void> | undefined;

function auditIfDue() {
    return checking ??= checkAndReport().finally(() => checking = undefined);
}

async function checkAndReport() {
    if (!UserStore.getCurrentUser()) return;
    const last = useAudit.getState().history.at(-1);
    if (last && moment(last.time).isSame(moment(), "day")) return;

    const isFirst = !last;
    const audit = await runAudit();
    const count = (level: string) => audit.findings.filter(f => f.level === level).length;
    const fresh = audit.findings.filter(f => f.title.startsWith("Yeni "));
    const parts = [`Puan **${audit.score}/100**`, `${count("risk")} risk`, `${count("warn")} uyarı`, `${count("info")} bilgi`];
    const news = fresh.length ? ` Yeni: ${fresh.map(f => f.detail.split(".")[0]).join("; ")}.` : "";
    const failed = audit.failed.length ? ` Alınamayanlar: ${audit.failed.join(", ")}.` : "";

    await addReport(
        { text: `${isFirst ? "İlk" : "Günlük"} gizlilik denetimi tamamlandı. ${parts.join(", ")}.${news}${failed}`, category: "privacy", jump: ROUTE },
        { silent: !count("risk") && !fresh.length }
    );
}

export default definePlugin({
    name: "EPrivacyAudit",
    description: "Hesabının gizlilik durumunu günde bir kez denetler: açık oturumlar, yetkili uygulamalar, bağlı hesaplar, DM ve arkadaşlık ayarları. Sonuçları EInbox'taki Gizlilik denetimi bölümüne kaydeder.",
    tags: ["Privacy", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],

    flux: {
        CONNECTION_OPEN: auditIfDue
    },

    async start() {
        await loadHistory();
        timer = setInterval(auditIfDue, 60 * 60_000);
        await auditIfDue();
    },

    stop() {
        clearInterval(timer);
        timer = undefined;
    }
});
