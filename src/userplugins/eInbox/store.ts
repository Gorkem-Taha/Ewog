import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { isHiddenTarget, isLocked, settings as lockSettings } from "@userplugins/eLock/state";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { NavigationRouter, zustandCreate } from "@webpack/common";

export const ROUTE = "/ewog-raporlar";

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
    title?: string;
    tone?: Tone;
    text: string;
    lines?: string[];
    members?: ReportMember[];
    starred?: boolean;
    category?: Category;
    userId?: string;
    avatarUrl?: string;
    jump?: string;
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

const REPORTS_KEY = "EInbox_reports";
const LAST_SEEN_KEY = "EInbox_lastSeen";
const MAX_REPORTS = 1000;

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

function saveReports(all: Report[]) {
    const keep = new Set(all.filter(r => !r.starred).slice(-MAX_REPORTS));
    const reports = all.filter(r => r.starred || keep.has(r));
    useInbox.setState({ reports });
    return DataStore.set(REPORTS_KEY, reports);
}

function guessCategory(text: string): Category {
    if (text.includes("etiketledi")) return "mention";
    if (text.includes("arkadaş")) return "friends";
    if (text.includes("grubundan") || text.includes("sunucusundan")) return "servers";
    if (text.includes("sustur") || text.includes("sağırlaştır") || text.includes("zaman aşımı")) return "moderation";
    return "other";
}

let loadingInbox: Promise<void> | undefined;

export function loadInbox() {
    return loadingInbox ??= readInbox().finally(() => { loadingInbox = undefined; });
}

async function readInbox() {
    const [reports, lastSeen] = await DataStore.getMany([REPORTS_KEY, LAST_SEEN_KEY]);
    const lastTimeByText = new Map<string, number>();
    useInbox.setState({
        reports: (reports as Report[] | undefined)
            ?.filter(r => {
                const previous = lastTimeByText.get(r.text);
                lastTimeByText.set(r.text, r.time);
                return previous === undefined || r.time - previous >= 10_000;
            })
            .slice(-MAX_REPORTS)
            .map(r => r.category ? r : { ...r, category: guessCategory(r.text) }) ?? [],
        lastSeen: typeof lastSeen === "number" ? Object.fromEntries(CATEGORY_KEYS.map(c => [c, lastSeen])) : lastSeen ?? {}
    });
}

export function jumpTo(path: string) {
    NavigationRouter.transitionTo(path);
}

export async function addReport(report: NewReport, { silent = false } = {}) {
    if (loadingInbox) await loadingInbox;
    const time = Date.now();
    const id = `${time}-${Math.random().toString(36).slice(2, 8)}`;
    await saveReports([...useInbox.getState().reports, { ...report, id, time }]);

    if (silent || !settings.store.notify || isHiddenTarget(report)) return;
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
    return saveReports(useInbox.getState().reports.map(r => r.id === id ? { ...r, starred: !r.starred } : r));
}

export function deleteReport(id: string) {
    return saveReports(useInbox.getState().reports.filter(r => r.id !== id));
}

export function clearReports(category: Category | null) {
    return saveReports(useInbox.getState().reports.filter(r => r.starred || (category !== null && categoryOf(r) !== category)));
}

export function markSeen(categories: Category[]) {
    const now = Date.now();
    const lastSeen = { ...useInbox.getState().lastSeen, ...Object.fromEntries(categories.map(c => [c, now])) };
    useInbox.setState({ lastSeen });
    return DataStore.set(LAST_SEEN_KEY, lastSeen);
}
