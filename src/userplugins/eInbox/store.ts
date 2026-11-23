import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { allowNotification } from "@userplugins/eBildirimKurallari/rules";
import { dayKey } from "@userplugins/eDaily/store";
import { isHiddenTarget, isLocked, isProtectedTarget, settings as lockSettings } from "@userplugins/eLock/state";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { NavigationRouter, SnowflakeUtils, zustandCreate } from "@webpack/common";

export const ROUTE = "/ewog-raporlar";
export const OFFLINE_MENTION_LINE = "Discord kapalıyken geldi.";

export const CATEGORIES = {
    mention: { name: "Etiketler ve kelimeler", icon: "@", color: "#5865f2" },
    friends: { name: "Arkadaşlık", icon: "👥", color: "#00a884" },
    watch: { name: "İzleme listesi", icon: "👀", color: "#9b59b6" },
    profiles: { name: "Profil değişiklikleri", icon: "🪪", color: "#1abc9c" },
    servers: { name: "Sunucular ve gruplar", icon: "🏠", color: "#e67e22" },
    moderation: { name: "Susturma ve zaman aşımı", icon: "🔇", color: "#ed4245" },
    reminder: { name: "Hatırlatıcılar", icon: "⏰", color: "#f1c40f" },
    focus: { name: "Odak oturumları", icon: "🎯", color: "#3498db" },
    privacy: { name: "Gizlilik", icon: "🛡️", color: "#16a085" },
    dms: { name: "DM değişiklikleri", icon: "✏️", color: "#e91e63" },
    followup: { name: "Cevap takibi", icon: "↪", color: "#d16539" },
    userSummary: { name: "Kullanıcı özetleri", icon: "◎", color: "#8566a2" },
    digest: { name: "Sabah özetleri", icon: "☀️", color: "#f39c12" },
    other: { name: "Diğer", icon: "E", color: "#9214c4" }
} as const;

export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as Category[];

export const TONES = {
    mention: "#3ba55d",
    role: "#ed4245",
    everyone: "#f0b232",
    reply: "#00a8fc",
    keyword: "#a970ff",
    danger: "#ed4245",
    warning: "#f0b232",
    success: "#3ba55d",
    info: "#00a8fc",
    neutral: "#949ba4"
} as const;

export type Tone = keyof typeof TONES;

export interface ReportMember {
    id: string;
    name: string;
    avatarUrl?: string;
    detail?: string;
}

export interface Report {
    id: string;
    time: number;
    occurredAt?: number;
    title?: string;
    tone?: Tone;
    text: string;
    lines?: string[];
    members?: ReportMember[];
    starred?: boolean;
    category?: Category;
    userId?: string;
    guildId?: string;
    channelId?: string;
    messageId?: string;
    roleIds?: string[];
    avatarUrl?: string;
    jump?: string;
    deletedDm?: { text: string; sentAt: number; attachments: number; };
}

export type NewReport = Omit<Report, "id" | "time">;

type LastSeen = Partial<Record<Category, number>>;

interface InboxState {
    reports: Report[];
    lastSeen: LastSeen;
}

interface InboxHook {
    <T>(selector: (state: InboxState) => T): T;
    getState(): InboxState;
    setState(partial: Partial<InboxState>): void;
}

export const REPORTS_KEY = "EInbox_reports";
const LAST_SEEN_KEY = "EInbox_lastSeen";
const MIGRATED_KEY = "migrated";
const reportStore = proxyLazy(() => DataStore.createStore("EInboxArchive", "reports"));
const reportKey = (id: string) => `report:${id}`;
export const reportTime = (report: Report) => report.occurredAt ?? report.time;
const sortReports = (reports: Report[]) => reports.sort((a, b) => reportTime(a) - reportTime(b) || a.id.localeCompare(b.id));

export const settings = definePluginSettings({
    notify: {
        type: OptionType.BOOLEAN,
        description: "Yeni rapor gelince masaüstü bildirimi göster.",
        default: true
    }
});

export const useInbox: InboxHook = proxyLazy(() => zustandCreate(() => ({ reports: [], lastSeen: {} })));

export const categoryOf = (report: Report): Category => report.category ?? "other";

export const isUnread = (report: Report, lastSeen: LastSeen) => report.time > (lastSeen[categoryOf(report)] ?? 0);

function guessCategory(text: string): Category {
    if (text.includes("etiketledi")) return "mention";
    if (text.includes("arkadaş")) return "friends";
    if (text.includes("grubundan") || text.includes("sunucusundan")) return "servers";
    if (text.includes("sustur") || text.includes("sağırlaştır") || text.includes("zaman aşımı")) return "moderation";
    return "other";
}

function normalizeReport(report: Report): Report {
    const category = report.category && Object.hasOwn(CATEGORIES, report.category) ? report.category : guessCategory(report.text);
    if (category === "mention" && report.occurredAt === undefined && report.lines?.includes(OFFLINE_MENTION_LINE)) {
        const id = /^\/channels\/(@me|\d+)\/\d+\/(\d{15,20})$/.exec(report.jump ?? "")?.[2];
        if (id) {
            const occurredAt = SnowflakeUtils.extractTimestamp(id);
            if (Number.isFinite(occurredAt) && occurredAt <= report.time) return { ...report, category, occurredAt };
        }
    }
    return report.category === category ? report : { ...report, category };
}

let loadingInbox: Promise<void> | undefined;
let pendingReports = Promise.resolve();

export function loadInbox() {
    return loadingInbox ??= readInbox().catch(error => {
        loadingInbox = undefined;
        throw error;
    });
}

async function readInbox() {
    if (!await DataStore.get<boolean>(MIGRATED_KEY, reportStore)) {
        const legacy = await DataStore.get<Report[]>(REPORTS_KEY) ?? [];
        await DataStore.setMany([
            ...legacy.map(report => [reportKey(report.id), normalizeReport(report)] as [string, Report]),
            [MIGRATED_KEY, true]
        ], reportStore);
    }

    const [records, lastSeen] = await Promise.all([
        DataStore.entries<string, Report>(reportStore),
        DataStore.get<LastSeen | number>(LAST_SEEN_KEY)
    ]);
    useInbox.setState({
        reports: sortReports(records.filter(([key]) => key.startsWith("report:")).map(([, report]) => normalizeReport(report))),
        lastSeen: typeof lastSeen === "number" ? Object.fromEntries(CATEGORY_KEYS.map(c => [c, lastSeen])) : lastSeen ?? {}
    });
}

function queueReports(change: (reports: Report[]) => Promise<Report[]>) {
    const operation = pendingReports.then(async () => {
        await loadInbox();
        const reports = await change(useInbox.getState().reports);
        useInbox.setState({ reports });
        return reports;
    });
    pendingReports = operation.then(() => {}, () => {});
    return operation;
}

export async function exportReports() {
    await loadInbox();
    await pendingReports;
    return useInbox.getState().reports;
}

export function importReports(incoming: Report[]) {
    return queueReports(async reports => {
        const known = new Set(reports.map(report => report.id));
        const added: Report[] = [];
        for (const report of incoming) {
            if (known.has(report.id)) continue;
            added.push(normalizeReport(report));
            known.add(report.id);
        }
        if (!added.length) return reports;
        await DataStore.setMany(added.map(report => [reportKey(report.id), report]), reportStore);
        return sortReports([...reports, ...added]);
    });
}

export function updateReportLabels(updates: ReadonlyMap<string, Pick<Report, "title" | "tone" | "roleIds">>) {
    if (!updates.size) return;
    return queueReports(async reports => {
        const changed: [string, Report][] = [];
        const next = reports.map(report => {
            const patch = updates.get(report.id);
            if (!patch) return report;
            const updated = { ...report, ...patch };
            changed.push([reportKey(report.id), updated]);
            return updated;
        });
        if (!changed.length) return reports;
        await DataStore.setMany(changed, reportStore);
        return next;
    });
}

export function jumpTo(path: string) {
    NavigationRouter.transitionTo(path);
}

export async function addReport(report: NewReport, { silent = false } = {}) {
    const saved = { ...report, id: crypto.randomUUID(), time: Date.now() };
    await queueReports(async reports => {
        await DataStore.set(reportKey(saved.id), saved, reportStore);
        const latest = reports.at(-1);
        const next = [...reports, saved];
        return latest && reportTime(latest) > reportTime(saved) ? sortReports(next) : next;
    });

    if (silent || !settings.store.notify || isProtectedTarget(report) || !allowNotification(report)) return;
    const { jump } = report;
    const hideContent = isLocked() && lockSettings.store.sanitizeNotifications;
    const { title, text, lines = [], members = [] } = report;
    const body = [
        text.replaceAll("**", ""),
        ...lines,
        members.length ? `Seste ${members.length} kişi: ${members.slice(0, 6).map(m => m.name).join(", ")}${members.length > 6 ? "…" : ""}` : ""
    ].filter(Boolean).join("\n");
    showNotification({
        title: hideContent ? "Ewog" : title ? `${CATEGORIES[report.category ?? "other"].icon} ${title}` : `Ewog · ${CATEGORIES[report.category ?? "other"].name}`,
        body: hideContent ? "Yeni bir rapor var." : body,
        icon: hideContent ? undefined : report.avatarUrl,
        color: report.tone && !hideContent ? TONES[report.tone] : undefined,
        onClick: () => jumpTo(jump ?? ROUTE)
    });
}

export function toggleStar(id: string) {
    return queueReports(async reports => {
        const report = reports.find(entry => entry.id === id);
        if (!report) return reports;
        const updated = { ...report, starred: !report.starred };
        await DataStore.set(reportKey(id), updated, reportStore);
        return reports.map(entry => entry === report ? updated : entry);
    });
}

export function deleteReport(id: string) {
    return queueReports(async reports => {
        await DataStore.del(reportKey(id), reportStore);
        return reports.filter(report => report.id !== id);
    });
}

export function clearReports(category: Category | null, date = "") {
    return queueReports(async reports => {
        const removed = new Set(reports.filter(report => !report.starred && !isHiddenTarget(report) &&
            (category === null || categoryOf(report) === category) &&
            (!date || dayKey(reportTime(report)).startsWith(date))).map(report => report.id));
        await DataStore.delMany([...removed].map(reportKey), reportStore);
        return reports.filter(report => !removed.has(report.id));
    });
}

export async function markSeen(categories: Category[]) {
    await loadInbox();
    const now = Date.now();
    const lastSeen = { ...useInbox.getState().lastSeen, ...Object.fromEntries(categories.map(c => [c, now])) };
    useInbox.setState({ lastSeen });
    return DataStore.set(LAST_SEEN_KEY, lastSeen);
}
