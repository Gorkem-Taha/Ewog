import "./style.css";

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { addReport } from "@userplugins/eInbox";
import { ROUTE } from "@userplugins/eInbox/store";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { Constants, moment, RestAPI, UserStore } from "@webpack/common";

import { loadHistory, runAudit, useAudit } from "./audit";

const logger = new Logger("EPrivacyAudit");

const settings = definePluginSettings({
    sessionAlarm: {
        type: OptionType.BOOLEAN,
        description: "Hesabına yeni bir cihazdan giriş yapılınca en geç 30 dakika içinde haber ver.",
        default: true
    }
});

const KNOWN_SESSIONS_KEY = "EPrivacyAudit_knownSessions";

interface RawSession {
    id_hash: string;
    client_info?: { os?: string; platform?: string; location?: string; };
}

async function checkSessions() {
    if (!settings.store.sessionAlarm || !UserStore.getCurrentUser()) return;
    let sessions: RawSession[];
    try {
        sessions = (await RestAPI.get({ url: Constants.Endpoints.AUTH_SESSIONS })).body.user_sessions ?? [];
    } catch (e) {
        logger.warn("Oturumlar alınamadı.", e);
        return;
    }

    const known = await DataStore.get<string[]>(KNOWN_SESSIONS_KEY);
    await DataStore.set(KNOWN_SESSIONS_KEY, sessions.map(s => s.id_hash));
    if (!known) return;

    for (const s of sessions.filter(s => !known.includes(s.id_hash))) {
        const where = [s.client_info?.os, s.client_info?.platform, s.client_info?.location].filter(Boolean).join(" · ") || "bilinmeyen cihaz";
        await addReport({
            title: "Yeni bir cihazdan giriş yapıldı",
            tone: "danger",
            text: `**${where}**`,
            lines: ["Sen değilsen hemen şifreni değiştir ve Ayarlar > Cihazlar bölümünden bu oturumu kapat."],
            category: "privacy",
            jump: ROUTE
        });
    }
}

let timer: ReturnType<typeof setInterval> | undefined;
let sessionTimer: ReturnType<typeof setInterval> | undefined;
let checking: Promise<void> | undefined;

function auditIfDue() {
    return checking ??= checkAndReport().catch(e => logger.warn("Günlük denetim yapılamadı.", e)).finally(() => checking = undefined);
}

async function checkAndReport() {
    if (!UserStore.getCurrentUser()) return;
    const last = useAudit.getState().history.at(-1);
    if (last && moment(last.time).isSame(moment(), "day")) return;

    const isFirst = !last;
    const audit = await runAudit();
    const count = (level: string) => audit.findings.filter(f => f.level === level).length;
    const fresh = audit.findings.filter(f => f.title.startsWith("Yeni "));
    const lines = [
        `⛔ ${count("risk")} risk · ⚠️ ${count("warn")} uyarı · ℹ️ ${count("info")} bilgi`,
        ...fresh.map(f => `Yeni: ${f.detail.split(".")[0]}`),
        ...audit.failed.length ? [`Alınamayanlar: ${audit.failed.join(", ")}`] : []
    ];
    const tone = audit.score >= 80 ? "success" : audit.score >= 50 ? "warning" : "danger";

    await addReport(
        { title: `${isFirst ? "İlk" : "Günlük"} gizlilik denetimi`, tone, text: `Puan **${audit.score}/100**`, lines, category: "privacy", jump: ROUTE },
        { silent: !count("risk") && !fresh.length }
    );
}

export default definePlugin({
    name: "EPrivacyAudit",
    description: "Hesabına yeni bir cihazdan girilince hemen haber verir ve gizlilik durumunu günde bir kez denetler: açık oturumlar, yetkili uygulamalar, bağlı hesaplar, DM ve arkadaşlık ayarları. Sonuçları EInbox'taki Gizlilik denetimi bölümüne kaydeder.",
    tags: ["Privacy", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        CONNECTION_OPEN: auditIfDue
    },

    async start() {
        await loadHistory();
        timer = setInterval(auditIfDue, 60 * 60_000);
        sessionTimer = setInterval(checkSessions, 30 * 60_000);
        void checkSessions();
        await auditIfDue();
    },

    stop() {
        clearInterval(timer);
        clearInterval(sessionTimer);
        timer = sessionTimer = undefined;
    }
});
