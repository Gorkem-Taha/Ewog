import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { dayKey } from "@userplugins/dailySummary/store";
import { allowNotification } from "@userplugins/notificationRules/rules";
import { isHiddenTarget, isLocked, isProtectedTarget, settings as lockSettings } from "@userplugins/privacyLock/state";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import {
    ApplicationStreamingStore,
    NavigationRouter,
    PresenceStore,
    RunningGameStore,
    SnowflakeUtils,
    UserStore,
    zustandCreate
} from "@webpack/common";

export const ROUTE = "/ewog-raporlar";
export const OFFLINE_MENTION_LINE = "Received while Discord was closed.";
const LEGACY_OFFLINE_MENTION_LINE = "Discord kapalıyken geldi.";

export const CATEGORIES = {
    mention: { name: "Mentions & Keywords", nameTr: "Etiketler ve kelimeler", icon: "@", color: "#5865f2" },
    friends: { name: "Friends", nameTr: "Arkadaşlık", icon: "👥", color: "#00a884" },
    watch: { name: "Watchlist", nameTr: "İzleme listesi", icon: "👀", color: "#9b59b6" },
    profiles: { name: "Profile Changes", nameTr: "Profil değişiklikleri", icon: "🪪", color: "#1abc9c" },
    roles: { name: "Role Changes", nameTr: "Rol değişimleri", icon: "🏷️", color: "#2ecc71" },
    moderation: { name: "Mutes & Timeouts", nameTr: "Susturma ve zaman aşımı", icon: "🔇", color: "#ed4245" },
    focus: { name: "Focus Sessions", nameTr: "Odak oturumları", icon: "🎯", color: "#3498db" },
    userSummary: { name: "User Summaries", nameTr: "Kullanıcı özetleri", icon: "◎", color: "#8566a2" },
    other: { name: "Other", nameTr: "Diğer", icon: "E", color: "#9214c4" }
} as const;

export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as Category[];

export function getCategoryName(category: Category, lang?: EwogLanguage): string {
    const entry = CATEGORIES[category];
    return t(entry.name, entry.nameTr, lang);
}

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
    previewImageUrl?: string;
    previousImageUrl?: string;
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

export const REPORTS_KEY = "EInbox_reports";
const LAST_SEEN_KEY = "EInbox_lastSeen";
const MIGRATED_KEY = "migrated";
const MAX_REPORTS = 1000;
const reportStore = proxyLazy(() => DataStore.createStore("EInboxArchive", "reports"));
const reportKey = (id: string) => `report:${id}`;
export const reportTime = (report: Report) => report.occurredAt ?? report.time;
const sortReports = (reports: Report[]) => reports.sort((a, b) => reportTime(a) - reportTime(b) || a.id.localeCompare(b.id));

function trimReports(reports: Report[]): { kept: Report[]; evictedIds: string[]; } {
    if (reports.length <= MAX_REPORTS) return { kept: reports, evictedIds: [] };
    let excess = reports.length - MAX_REPORTS;
    const evictedIds: string[] = [];
    const kept: Report[] = [];
    for (const report of reports) {
        if (excess > 0 && !report.starred) {
            evictedIds.push(report.id);
            excess--;
        } else {
            kept.push(report);
        }
    }
    if (excess > 0) {
        const extra = kept.splice(0, excess);
        for (const report of extra) evictedIds.push(report.id);
    }
    return { kept, evictedIds };
}

export type UserNotifyOverride = "always" | "muted";
export type CategoryNotifyMap = Partial<Record<Category, boolean>>;
export type UserNotifyOverrideMap = Record<string, UserNotifyOverride>;

export const DEFAULT_CATEGORY_NOTIFY: Record<Category, boolean> = {
    mention: true,
    friends: true,
    watch: true,
    profiles: true,
    roles: true,
    moderation: true,
    focus: true,
    userSummary: false,
    other: true
};

export const settings = definePluginSettings({
    notify: {
        type: OptionType.BOOLEAN,
        description: "Show desktop notifications for new Ewog Reports (reports are always saved even when off).",
        default: true
    },
    suppressStartupBurst: {
        type: OptionType.BOOLEAN,
        description: "Suppress individual accumulated startup popups when Discord opens (reports are still saved to Ewog Reports).",
        default: true
    },
    showStartupSummary: {
        type: OptionType.BOOLEAN,
        description: "Show one compact summary notification after startup if reports accumulated while Discord was closed.",
        default: true
    },
    muteWhileGaming: {
        type: OptionType.BOOLEAN,
        description: "Silence desktop notifications automatically while you are playing a game.",
        default: false
    },
    vipBypassGameMute: {
        type: OptionType.BOOLEAN,
        description: "Allow users set to Always Notify (VIP) to still notify while gaming.",
        default: true
    },
    muteWhenDnd: {
        type: OptionType.BOOLEAN,
        description: "Silence desktop notifications while your Discord status is Do Not Disturb.",
        default: false
    },
    muteWhileStreaming: {
        type: OptionType.BOOLEAN,
        description: "Silence desktop notifications while you are sharing your screen.",
        default: true
    },
    quietHoursEnabled: {
        type: OptionType.BOOLEAN,
        description: "Silence desktop notifications automatically during quiet hours.",
        default: false
    },
    quietStart: {
        type: OptionType.SELECT,
        description: "Quiet hours start hour.",
        options: Array.from({ length: 24 }, (_, hour) => ({
            label: `${String(hour).padStart(2, "0")}:00`,
            value: hour,
            default: hour === 23
        }))
    },
    quietEnd: {
        type: OptionType.SELECT,
        description: "Quiet hours end hour.",
        options: Array.from({ length: 24 }, (_, hour) => ({
            label: `${String(hour).padStart(2, "0")}:00`,
            value: hour,
            default: hour === 8
        }))
    },
    categoryNotify: {
        type: OptionType.CUSTOM,
        description: "Per-category desktop notification toggles.",
        default: { ...DEFAULT_CATEGORY_NOTIFY } as CategoryNotifyMap
    },
    userOverrides: {
        type: OptionType.CUSTOM,
        description: "Per-user desktop notification overrides (always notify or mute).",
        default: {} as UserNotifyOverrideMap
    }
});

export function isCategoryNotifyEnabled(category: Category): boolean {
    const map = settings.store.categoryNotify;
    if (map && typeof map[category] === "boolean") return map[category];
    return DEFAULT_CATEGORY_NOTIFY[category] ?? true;
}

export function setCategoryNotify(category: Category, enabled: boolean): void {
    settings.store.categoryNotify = {
        ...DEFAULT_CATEGORY_NOTIFY,
        ...(settings.store.categoryNotify ?? {}),
        [category]: enabled
    };
}

export function setAllCategoriesNotify(enabled: boolean): void {
    const next: CategoryNotifyMap = {};
    for (const key of CATEGORY_KEYS) next[key] = enabled;
    settings.store.categoryNotify = next;
}

export function getUserNotifyOverride(userId: string): UserNotifyOverride | "default" {
    const val = settings.store.userOverrides?.[userId];
    return val === "always" || val === "muted" ? val : "default";
}

export function setUserNotifyOverride(userId: string, mode: UserNotifyOverride | "default"): void {
    const current = { ...(settings.store.userOverrides ?? {}) };
    if (mode === "default") {
        delete current[userId];
    } else {
        current[userId] = mode;
    }
    settings.store.userOverrides = current;
}

export function isCurrentlyGaming(): boolean {
    try {
        if (RunningGameStore?.getVisibleGame?.()) return true;
        const games = RunningGameStore?.getRunningGames?.();
        return Array.isArray(games) && games.length > 0;
    } catch {
        return false;
    }
}

export function isCurrentlyStreaming(): boolean {
    try {
        return Boolean(ApplicationStreamingStore?.getCurrentUserActiveStream?.());
    } catch {
        return false;
    }
}

export function isCurrentlyDnd(): boolean {
    try {
        const me = UserStore?.getCurrentUser?.()?.id;
        if (!me) return false;
        return PresenceStore?.getStatus?.(me) === "dnd";
    } catch {
        return false;
    }
}

export function isCurrentlyInQuietHours(now = new Date()): boolean {
    if (!settings.store.quietHoursEnabled) return false;
    const start = Number(settings.store.quietStart ?? 23);
    const end = Number(settings.store.quietEnd ?? 8);
    if (start === end) return false;
    const hour = now.getHours();
    return start < end ? (hour >= start && hour < end) : (hour >= start || hour < end);
}

export function shouldSendReportNotification(report: NewReport, catKey: Category): boolean {
    if (!settings.store.notify) return false;
    if (isProtectedTarget(report)) return false;

    const userMode = report.userId ? getUserNotifyOverride(report.userId) : "default";
    if (userMode === "muted") return false;

    if (settings.store.muteWhileStreaming && isCurrentlyStreaming()) return false;

    if (userMode === "always") {
        if (settings.store.muteWhileGaming && isCurrentlyGaming() && !settings.store.vipBypassGameMute) {
            return false;
        }
        return true;
    }

    if (!isCategoryNotifyEnabled(catKey)) return false;
    if (settings.store.muteWhileGaming && isCurrentlyGaming()) return false;
    if (settings.store.muteWhenDnd && isCurrentlyDnd()) return false;
    if (isCurrentlyInQuietHours()) return false;
    if (!allowNotification(report)) return false;

    return true;
}

export const useInbox: InboxHook = proxyLazy(() => zustandCreate(() => ({ reports: [], lastSeen: {} })));

export const categoryOf = (report: Report): Category => report.category && Object.hasOwn(CATEGORIES, report.category) ? report.category : "other";

export const isUnread = (report: Report, lastSeen: LastSeen) => report.time > (lastSeen[categoryOf(report)] ?? 0);

function guessCategory(text: string): Category {
    const lower = text.toLowerCase();
    if (lower.includes("etiketledi") || lower.includes("mentioned")) return "mention";
    if (lower.includes("arkadaş") || lower.includes("friend")) return "friends";
    if (lower.includes("sustur") || lower.includes("sağırlaştır") || lower.includes("zaman aşımı") ||
        lower.includes("muted") || lower.includes("deafened") || lower.includes("timed out")) return "moderation";
    return "other";
}

function normalizeReport(report: Report): Report {
    const category = report.category && Object.hasOwn(CATEGORIES, report.category) ? report.category : guessCategory(report.text);
    const hasOfflineLine = report.lines?.includes(OFFLINE_MENTION_LINE) || report.lines?.includes(LEGACY_OFFLINE_MENTION_LINE);
    if (category === "mention" && report.occurredAt === undefined && hasOfflineLine) {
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
    const loaded = sortReports(records.filter(([key]) => key.startsWith("report:")).map(([, report]) => normalizeReport(report)));
    const { kept, evictedIds } = trimReports(loaded);
    if (evictedIds.length) void DataStore.delMany(evictedIds.map(reportKey), reportStore).catch(() => {});
    useInbox.setState({
        reports: kept,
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
        const existing = new Set(reports.map(report => report.id));
        const known = new Set(existing);
        const added: Report[] = [];
        for (const report of incoming) {
            if (known.has(report.id)) continue;
            added.push(normalizeReport(report));
            known.add(report.id);
        }
        if (!added.length) return reports;
        const { kept, evictedIds } = trimReports(sortReports([...reports, ...added]));
        const evictedSet = new Set(evictedIds);
        const toWrite = added.filter(report => !evictedSet.has(report.id));
        const toDelete = evictedIds.filter(id => existing.has(id));
        if (toWrite.length) await DataStore.setMany(toWrite.map(report => [reportKey(report.id), report]), reportStore);
        if (toDelete.length) await DataStore.delMany(toDelete.map(reportKey), reportStore);
        return kept;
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

const STARTUP_GRACE_MS = 15_000;
const STARTUP_SUMMARY_DEBOUNCE_MS = 3_500;

let startupWindowUntil = Date.now() + STARTUP_GRACE_MS;
let startupSummaryTimer: ReturnType<typeof setTimeout> | undefined;
const startupSuppressedCounts = new Map<Category, number>();

export function markStartupConnected() {
    startupWindowUntil = Date.now() + STARTUP_GRACE_MS;
}

export function clearStartupSummaryTimer() {
    if (startupSummaryTimer) {
        clearTimeout(startupSummaryTimer);
        startupSummaryTimer = undefined;
    }
    startupSuppressedCounts.clear();
}

function flushStartupSummary() {
    startupSummaryTimer = undefined;
    const entries = [...startupSuppressedCounts.entries()].sort((a, b) => b[1] - a[1]);
    startupSuppressedCounts.clear();
    if (!entries.length || !settings.store.notify || !settings.store.showStartupSummary) return;

    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    if (total === 0) return;

    const hideContent = isLocked() && lockSettings.store.sanitizeNotifications;
    const breakdown = entries
        .slice(0, 4)
        .map(([cat, count]) => `${getCategoryName(cat)} · ${count}`)
        .join(", ");
    const more = entries.length > 4 ? ` (+${entries.length - 4})` : "";

    showNotification({
        title: hideContent
            ? "Ewog"
            : t(
                total === 1 ? "Ewog · 1 accumulated report" : `Ewog · ${total} accumulated reports`,
                `Ewog · ${total} birikmiş rapor`
            ),
        body: hideContent
            ? t("Open Ewog Reports to review accumulated activity.", "Biriken raporları görmek için Ewog Raporları'nı aç.")
            : `${breakdown}${more}`,
        onClick: () => jumpTo(ROUTE)
    });
}

function queueStartupSummary(catKey: Category) {
    startupSuppressedCounts.set(catKey, (startupSuppressedCounts.get(catKey) ?? 0) + 1);
    if (startupSummaryTimer) clearTimeout(startupSummaryTimer);
    startupSummaryTimer = setTimeout(flushStartupSummary, STARTUP_SUMMARY_DEBOUNCE_MS);
}

export async function addReport(report: NewReport, { silent = false, offline = false } = {}) {
    const saved = { ...report, id: crypto.randomUUID(), time: Date.now() };
    await queueReports(async reports => {
        await DataStore.set(reportKey(saved.id), saved, reportStore);
        const latest = reports.at(-1);
        const next = [...reports, saved];
        const sorted = latest && reportTime(latest) > reportTime(saved) ? sortReports(next) : next;
        const { kept, evictedIds } = trimReports(sorted);
        if (evictedIds.length) await DataStore.delMany(evictedIds.map(reportKey), reportStore);
        return kept;
    });

    const catKey = categoryOf(saved);
    if (silent || !shouldSendReportNotification(report, catKey)) return;

    if (settings.store.suppressStartupBurst && (offline || Date.now() < startupWindowUntil)) {
        queueStartupSummary(catKey);
        return;
    }

    const { jump } = report;
    const hideContent = isLocked() && lockSettings.store.sanitizeNotifications;
    const { title, text, lines = [], members = [] } = report;
    const body = [
        text.replaceAll("**", ""),
        ...lines,
        members.length
            ? t(
                `${members.length} in voice: ${members.slice(0, 6).map(m => m.name).join(", ")}${members.length > 6 ? "…" : ""}`,
                `Seste ${members.length} kişi: ${members.slice(0, 6).map(m => m.name).join(", ")}${members.length > 6 ? "…" : ""}`
            )
            : ""
    ].filter(Boolean).join("\n");
    const cat = CATEGORIES[catKey];
    showNotification({
        title: hideContent ? "Ewog" : title ? `${cat.icon} ${title}` : `Ewog · ${getCategoryName(catKey)}`,
        body: hideContent ? t("You have a new report.", "Yeni bir rapor var.") : body,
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
