import * as DataStore from "@api/DataStore";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { getAwaiting } from "@userplugins/eAwaiting/store";
import { formatVoice, fullDay, useDaily } from "@userplugins/eDaily/store";
import { addReport } from "@userplugins/eInbox";
import { categoryOf, exportReports, type Report, ROUTE } from "@userplugins/eInbox/store";
import { isProtectedTarget } from "@userplugins/eLock/state";
import { useAudit } from "@userplugins/ePrivacyAudit/audit";
import { useReminders } from "@userplugins/eReminder";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { moment, UserStore } from "@webpack/common";

const logger = new Logger("EMorning");

const settings = definePluginSettings({
    hour: {
        type: OptionType.SELECT,
        description: "Sabah özeti en erken saat kaçta hazırlansın? O saatten sonraki ilk açılışta gelir.",
        options: [5, 6, 7, 8, 9, 10].map(h => ({ label: `${String(h).padStart(2, "0")}:00`, value: h, default: h === 7 }))
    }
});

const LAST_KEY = "EMorning_last";

const nameOf = (id: string | undefined) => {
    const user = id ? UserStore.getUser(id) : undefined;
    return user ? user.globalName ?? user.username : "biri";
};

function waited(ms: number) {
    const hours = Math.floor(ms / 3_600_000);
    return hours < 24 ? `${Math.max(1, hours)} sa` : `${Math.floor(hours / 24)} gün`;
}

function buildLines(since: number, entries: Report[]) {
    const reports = entries.filter(r => r.time >= since && !isProtectedTarget(r));
    const lines: string[] = [];

    const mentions = reports.filter(r => categoryOf(r) === "mention");
    if (mentions.length) {
        const count = (tone: string) => mentions.filter(r => r.tone === tone).length;
        const parts = [[count("mention"), "doğrudan"], [count("reply"), "yanıt"], [count("role"), "rol"], [count("everyone"), "@everyone"], [count("keyword"), "kelime"]]
            .filter(([n]) => n)
            .map(([n, label]) => `${n} ${label}`);
        lines.push(`@ ${mentions.length} etiket${parts.length ? `: ${parts.join(", ")}` : ""}`);
    }

    if (isPluginEnabled("EAwaiting")) {
        const awaiting = getAwaiting().filter(item => !isProtectedTarget({ channelId: item.channelId, userId: item.authorId }));
        if (awaiting.length) {
            const list = awaiting.slice(0, 3).map(a => `${nameOf(a.authorId)} (${waited(Date.now() - a.time)})`).join(", ");
            lines.push(`⏳ ${awaiting.length} cevap bekleyen DM: ${list}${awaiting.length > 3 ? "…" : ""}`);
        }
    }

    const dmChanges = reports.filter(r => categoryOf(r) === "dms");
    if (dmChanges.length) lines.push(`✏️ ${dmChanges.length} DM mesajı silindi ya da düzenlendi`);

    const watch = reports.filter(r => categoryOf(r) === "watch");
    if (watch.length) {
        const people = [...new Set(watch.map(r => nameOf(r.userId)))];
        lines.push(`👀 İzleme listesi: ${people.slice(0, 4).join(", ")}${people.length > 4 ? "…" : ""} (${watch.length} olay)`);
    }

    const social = reports.filter(r => ["friends", "servers", "moderation"].includes(categoryOf(r)));
    if (social.length) lines.push(`⚠️ ${social.length} arkadaşlık, sunucu ya da moderasyon olayı`);

    if (isPluginEnabled("EDaily")) {
        const yesterday = useDaily.getState().days[moment().subtract(1, "day").format("YYYY-MM-DD")];
        if (yesterday) {
            const day = fullDay(yesterday);
            lines.push(`📊 Dün: ${formatVoice(day.voice)} seste, ${day.messages} mesaj`);
        }
    }

    if (isPluginEnabled("EReminder")) {
        const today = useReminders.getState().list.filter(r => moment(r.due).isSame(moment(), "day") && !isProtectedTarget({ jump: r.jump, userId: r.authorId })).sort((a, b) => a.due - b.due);
        if (today.length) lines.push(`⏰ Bugün ${today.length} hatırlatıcı: ${today.slice(0, 3).map(r => `${moment(r.due).format("HH:mm")} ${r.author}`).join(", ")}${today.length > 3 ? "…" : ""}`);
    }

    if (isPluginEnabled("EPrivacyAudit")) {
        const audit = useAudit.getState().history.at(-1);
        if (audit) lines.push(`🛡️ Gizlilik puanı: ${audit.score}/100`);
    }

    return lines;
}

let running: Promise<void> | undefined;

async function digestIfDue() {
    if (!UserStore.getCurrentUser() || moment().hour() < settings.store.hour) return;
    const last = await DataStore.get<number>(LAST_KEY);
    if (last && moment(last).isSame(moment(), "day")) return;
    const now = Date.now();
    const lines = buildLines(last ?? now - 24 * 3_600_000, await exportReports());
    await addReport({
        title: "Günaydın, sabah özetin hazır",
        tone: "info",
        text: `**${moment().format("D MMMM dddd")}**`,
        lines: lines.length ? lines : ["Sen yokken sakin geçti. Yeni bir şey yok."],
        category: "digest",
        jump: ROUTE
    });
    await DataStore.set(LAST_KEY, now);
}

function check() {
    running ??= digestIfDue().catch(e => logger.warn("Sabah özeti hazırlanamadı.", e)).finally(() => running = undefined);
    return running;
}

let timer: ReturnType<typeof setInterval> | undefined;
let firstCheck: ReturnType<typeof setTimeout> | undefined;

export default definePlugin({
    name: "EMorning",
    description: "Her sabah ilk açılışta tek bir özet hazırlar: gece gelen etiketler, cevap bekleyen DM'ler, silinen mesajlar, izleme listesi, dünün özeti, bugünün hatırlatıcıları ve gizlilik puanı.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        CONNECTION_OPEN: check
    },

    start() {
        timer = setInterval(check, 10 * 60_000);
        firstCheck = setTimeout(check, 15_000);
    },

    stop() {
        clearInterval(timer);
        clearTimeout(firstCheck);
        timer = firstCheck = undefined;
    }
});
