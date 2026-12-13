import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { type PaletteId, PALETTES } from "@userplugins/themePalette";
import { proxyLazy } from "@utils/lazy";
import { UserStore, zustandCreate } from "@webpack/common";

export const STORAGE_KEY = "EwogAutomations_rules_v1";
export const MAX_ACTIONS_PER_RULE = 5;
export const MAX_RECENT_RUNS = 40;

export const TRIGGER_KINDS = [
    "game_start",
    "game_stop",
    "voice_join",
    "voice_leave",
    "stream_start",
    "stream_stop",
    "watchlist_voice",
    "schedule_time"
] as const;

export type TriggerKind = typeof TRIGGER_KINDS[number];

export type TriggerConfig =
    | { kind: "game_start"; gameFilter?: string; }
    | { kind: "game_stop"; }
    | { kind: "voice_join"; }
    | { kind: "voice_leave"; }
    | { kind: "stream_start"; }
    | { kind: "stream_stop"; }
    | { kind: "watchlist_voice"; targetUserId?: string; }
    | { kind: "schedule_time"; time: string; };

export const ONLINE_STATUSES = ["online", "idle", "dnd", "invisible"] as const;
export type OnlineStatus = typeof ONLINE_STATUSES[number];

export const ACTION_KINDS = [
    "set_lite_mode",
    "set_reports_notify",
    "set_discord_status",
    "set_custom_status",
    "set_theme_palette",
    "show_toast",
    "log_report"
] as const;

export type ActionKind = typeof ACTION_KINDS[number];

export type ActionConfig =
    | { kind: "set_lite_mode"; value: "on" | "off"; }
    | { kind: "set_reports_notify"; value: "on" | "off"; }
    | { kind: "set_discord_status"; value: OnlineStatus; }
    | { kind: "set_custom_status"; text: string; emoji?: string; }
    | { kind: "set_theme_palette"; paletteId: PaletteId; }
    | { kind: "show_toast"; message: string; }
    | { kind: "log_report"; title: string; message: string; };

export interface AutomationRule {
    id: string;
    name: string;
    enabled: boolean;
    trigger: TriggerConfig;
    actions: ActionConfig[];
    runCount: number;
    lastRunAt: number | null;
}

export interface AutomationRunLog {
    id: string;
    ruleId: string;
    ruleName: string;
    triggerKind: TriggerKind;
    detail: string;
    timestamp: number;
    isTest: boolean;
    ok: boolean;
    error?: string;
}

export interface TriggerMeta {
    icon: string;
    labelEn: string;
    labelTr: string;
}

export interface ActionMeta {
    icon: string;
    labelEn: string;
    labelTr: string;
}

export const TRIGGER_META: Record<TriggerKind, TriggerMeta> = {
    game_start: { icon: "🎮", labelEn: "Game Starts", labelTr: "Oyun Başladığında" },
    game_stop: { icon: "🏁", labelEn: "All Games Close", labelTr: "Tüm Oyunlar Kapandığında" },
    voice_join: { icon: "🎙️", labelEn: "You Join Voice", labelTr: "Sese Girdiğinde" },
    voice_leave: { icon: "🔇", labelEn: "You Leave Voice", labelTr: "Sesten Çıktığında" },
    stream_start: { icon: "📺", labelEn: "Screen Share Starts", labelTr: "Ekran Paylaşımı Başladığında" },
    stream_stop: { icon: "⏹️", labelEn: "Screen Share Stops", labelTr: "Ekran Paylaşımı Durduğunda" },
    watchlist_voice: { icon: "👀", labelEn: "Watched User Joins Voice", labelTr: "İzlenen Kullanıcı Sese Girdiğinde" },
    schedule_time: { icon: "🕒", labelEn: "Daily at Time", labelTr: "Her Gün Belirli Saatte" }
};

export const ACTION_META: Record<ActionKind, ActionMeta> = {
    set_lite_mode: { icon: "⚡", labelEn: "Set LiteMode", labelTr: "LiteMode Ayarla" },
    set_reports_notify: { icon: "🔔", labelEn: "ReportsHub Notifications", labelTr: "ReportsHub Bildirimleri" },
    set_discord_status: { icon: "🟢", labelEn: "Set Discord Status", labelTr: "Discord Durumunu Ayarla" },
    set_custom_status: { icon: "💬", labelEn: "Set Custom Status", labelTr: "Özel Durum Ayarla" },
    set_theme_palette: { icon: "🎨", labelEn: "Set Theme Palette", labelTr: "Tema Paletini Değiştir" },
    show_toast: { icon: "✨", labelEn: "Show Toast", labelTr: "Kısa Bildirim Göster" },
    log_report: { icon: "📝", labelEn: "Log to ReportsHub", labelTr: "ReportsHub'a Kaydet" }
};

export const STATUS_LABELS: Record<OnlineStatus, { en: string; tr: string; icon: string; }> = {
    online: { en: "Online", tr: "Çevrimiçi", icon: "🟢" },
    idle: { en: "Idle", tr: "Boşta", icon: "🌙" },
    dnd: { en: "Do Not Disturb", tr: "Rahatsız Etmeyin", icon: "⛔" },
    invisible: { en: "Invisible", tr: "Görünmez", icon: "👻" }
};

export interface StarterTemplate {
    id: string;
    icon: string;
    nameEn: string;
    nameTr: string;
    descriptionEn: string;
    descriptionTr: string;
    trigger: TriggerConfig;
    actions: readonly ActionConfig[];
    actionsTr?: readonly ActionConfig[];
}

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
    {
        id: "tpl-gaming-mode",
        icon: "🎮",
        nameEn: "Gaming Mode Combo",
        nameTr: "Oyun Modu Kombosu",
        descriptionEn: "Mute ReportsHub alerts, switch to Do Not Disturb, and set a gaming custom status when a game starts.",
        descriptionTr: "Oyun açıldığında ReportsHub bildirimlerini susturur, Rahatsız Etmeyin'e geçer ve özel oyun durumu ayarlar.",
        trigger: { kind: "game_start", gameFilter: "" },
        actions: [
            { kind: "set_reports_notify", value: "off" },
            { kind: "set_discord_status", value: "dnd" },
            { kind: "set_custom_status", emoji: "🎮", text: "In a game" }
        ],
        actionsTr: [
            { kind: "set_reports_notify", value: "off" },
            { kind: "set_discord_status", value: "dnd" },
            { kind: "set_custom_status", emoji: "🎮", text: "Oyundayım" }
        ]
    },
    {
        id: "tpl-after-gaming",
        icon: "🔄",
        nameEn: "After Gaming Restore",
        nameTr: "Oyun Sonrası Geri Yükle",
        descriptionEn: "Re-enable ReportsHub notifications, return to Online, and clear your custom status when all games close.",
        descriptionTr: "Tüm oyunlar kapandığında ReportsHub bildirimlerini açar, Çevrimiçi'ye döner ve özel durumu temizler.",
        trigger: { kind: "game_stop" },
        actions: [
            { kind: "set_reports_notify", value: "on" },
            { kind: "set_discord_status", value: "online" },
            { kind: "set_custom_status", emoji: "", text: "" }
        ]
    },
    {
        id: "tpl-night-quiet",
        icon: "🌙",
        nameEn: "Night Quiet Mode (23:00)",
        nameTr: "Gece Sessiz Modu (23:00)",
        descriptionEn: "Mute ReportsHub notifications every night at 23:00 and show a brief confirmation toast.",
        descriptionTr: "Her gece 23:00'te ReportsHub bildirimlerini susturur ve kısa bir onay bildirimi gösterir.",
        trigger: { kind: "schedule_time", time: "23:00" },
        actions: [
            { kind: "set_reports_notify", value: "off" },
            { kind: "show_toast", message: "Night Quiet Mode enabled" }
        ],
        actionsTr: [
            { kind: "set_reports_notify", value: "off" },
            { kind: "show_toast", message: "Gece Sessiz Modu etkinleştirildi" }
        ]
    }
];

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeString(value: string): boolean {
    return TIME_RE.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isOnlineStatus(value: unknown): value is OnlineStatus {
    return typeof value === "string" && (ONLINE_STATUSES as readonly string[]).includes(value);
}

function isValidPaletteId(value: unknown): value is PaletteId {
    return typeof value === "string" && PALETTES.some(p => p.id === value);
}

export function createDefaultTrigger(kind: TriggerKind): TriggerConfig {
    switch (kind) {
        case "game_start":
            return { kind: "game_start", gameFilter: "" };
        case "watchlist_voice":
            return { kind: "watchlist_voice", targetUserId: "" };
        case "schedule_time":
            return { kind: "schedule_time", time: "23:00" };
        default:
            return { kind };
    }
}

export function createDefaultAction(kind: ActionKind): ActionConfig {
    switch (kind) {
        case "set_lite_mode":
            return { kind: "set_lite_mode", value: "on" };
        case "set_reports_notify":
            return { kind: "set_reports_notify", value: "off" };
        case "set_discord_status":
            return { kind: "set_discord_status", value: "dnd" };
        case "set_custom_status":
            return { kind: "set_custom_status", emoji: "🎮", text: "" };
        case "set_theme_palette":
            return { kind: "set_theme_palette", paletteId: "purple-neon" };
        case "show_toast":
            return { kind: "show_toast", message: "" };
        case "log_report":
            return { kind: "log_report", title: "Automation", message: "" };
    }
}

function sanitizeTrigger(raw: unknown): TriggerConfig | null {
    if (!isRecord(raw) || typeof raw.kind !== "string") return null;
    switch (raw.kind) {
        case "game_start":
            return {
                kind: "game_start",
                gameFilter: typeof raw.gameFilter === "string" ? raw.gameFilter.trim().slice(0, 80) : ""
            };
        case "game_stop":
        case "voice_join":
        case "voice_leave":
        case "stream_start":
        case "stream_stop":
            return { kind: raw.kind };
        case "watchlist_voice":
            return {
                kind: "watchlist_voice",
                targetUserId: typeof raw.targetUserId === "string" ? raw.targetUserId.trim().slice(0, 24) : ""
            };
        case "schedule_time": {
            const rawTime = typeof raw.time === "string" ? raw.time.trim() : "23:00";
            return {
                kind: "schedule_time",
                time: isValidTimeString(rawTime) ? rawTime : "23:00"
            };
        }
        default:
            return null;
    }
}

function sanitizeAction(raw: unknown): ActionConfig | null {
    if (!isRecord(raw) || typeof raw.kind !== "string") return null;
    switch (raw.kind) {
        case "set_lite_mode":
            return { kind: "set_lite_mode", value: raw.value === "off" ? "off" : "on" };
        case "set_reports_notify":
            return { kind: "set_reports_notify", value: raw.value === "off" ? "off" : "on" };
        case "set_discord_status":
            return {
                kind: "set_discord_status",
                value: isOnlineStatus(raw.value) ? raw.value : "online"
            };
        case "set_custom_status":
            return {
                kind: "set_custom_status",
                text: typeof raw.text === "string" ? raw.text.trim().slice(0, 128) : "",
                emoji: typeof raw.emoji === "string" ? raw.emoji.trim().slice(0, 16) : ""
            };
        case "set_theme_palette":
            return {
                kind: "set_theme_palette",
                paletteId: isValidPaletteId(raw.paletteId) ? raw.paletteId : "default"
            };
        case "show_toast":
            return {
                kind: "show_toast",
                message: typeof raw.message === "string" ? raw.message.trim().slice(0, 180) : ""
            };
        case "log_report":
            return {
                kind: "log_report",
                title: typeof raw.title === "string" ? raw.title.trim().slice(0, 80) : "",
                message: typeof raw.message === "string" ? raw.message.trim().slice(0, 300) : ""
            };
        default:
            return null;
    }
}

function sanitizeRules(raw: unknown): AutomationRule[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: AutomationRule[] = [];

    for (const item of raw) {
        if (!isRecord(item)) continue;
        const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim().slice(0, 80) : "";
        if (!id || !name || seen.has(id)) continue;

        const trigger = sanitizeTrigger(item.trigger);
        if (!trigger) continue;

        const rawActions = Array.isArray(item.actions) ? item.actions : [];
        const actions: ActionConfig[] = [];
        for (const candidate of rawActions) {
            const parsed = sanitizeAction(candidate);
            if (parsed) actions.push(parsed);
            if (actions.length >= MAX_ACTIONS_PER_RULE) break;
        }
        if (actions.length === 0) continue;

        const runCount = typeof item.runCount === "number" && Number.isFinite(item.runCount) && item.runCount >= 0
            ? Math.floor(item.runCount)
            : 0;
        const lastRunAt = typeof item.lastRunAt === "number" && Number.isFinite(item.lastRunAt)
            ? item.lastRunAt
            : null;

        seen.add(id);
        out.push({
            id,
            name,
            enabled: Boolean(item.enabled),
            trigger,
            actions,
            runCount,
            lastRunAt
        });
    }

    return out;
}

export function formatTriggerLabel(trigger: TriggerConfig, lang?: EwogLanguage): string {
    const meta = TRIGGER_META[trigger.kind];
    const base = t(meta.labelEn, meta.labelTr, lang);

    if (trigger.kind === "game_start") {
        const filter = trigger.gameFilter?.trim();
        return filter
            ? `${meta.icon} ${base}: ${filter}`
            : `${meta.icon} ${t("Any Game Starts", "Herhangi Bir Oyun Başladığında", lang)}`;
    }

    if (trigger.kind === "schedule_time") {
        return `${meta.icon} ${t(`Daily at ${trigger.time}`, `Her gün ${trigger.time}`, lang)}`;
    }

    if (trigger.kind === "watchlist_voice") {
        const uid = trigger.targetUserId?.trim();
        if (!uid) return `${meta.icon} ${base}`;
        const user = UserStore?.getUser?.(uid);
        const targetLabel = user ? (user.globalName ?? user.username) : uid;
        return `${meta.icon} ${t(`${targetLabel} Joins Voice`, `${targetLabel} Sese Girdiğinde`, lang)}`;
    }

    return `${meta.icon} ${base}`;
}

export function formatActionLabel(action: ActionConfig, lang?: EwogLanguage): string {
    switch (action.kind) {
        case "set_lite_mode":
            return action.value === "on"
                ? `⚡ ${t("LiteMode On", "LiteMode Aç", lang)}`
                : `⚡ ${t("LiteMode Off", "LiteMode Kapat", lang)}`;
        case "set_reports_notify":
            return action.value === "on"
                ? `🔔 ${t("Unmute ReportsHub Alerts", "ReportsHub Bildirimlerini Aç", lang)}`
                : `🔕 ${t("Mute ReportsHub Alerts", "ReportsHub Bildirimlerini Sustur", lang)}`;
        case "set_discord_status": {
            const meta = STATUS_LABELS[action.value];
            return `${meta.icon} ${t(`Status: ${meta.en}`, `Durum: ${meta.tr}`, lang)}`;
        }
        case "set_custom_status": {
            const body = [action.emoji?.trim(), action.text.trim()].filter(Boolean).join(" ");
            if (!body) return `💬 ${t("Clear Custom Status", "Özel Durumu Temizle", lang)}`;
            return `💬 ${body}`;
        }
        case "set_theme_palette": {
            const palette = PALETTES.find(p => p.id === action.paletteId) ?? PALETTES[0];
            return `🎨 ${t(palette.name, palette.nameTr, lang)}`;
        }
        case "show_toast":
            return `✨ ${t("Toast", "Bildirim", lang)}: "${action.message || "..."}"`;
        case "log_report":
            return `📝 ${t("Report", "Rapor", lang)}: ${action.title || t("Automation", "Otomasyon", lang)}`;
    }
}

interface AutomationsState {
    rules: AutomationRule[];
    recentRuns: AutomationRunLog[];
    loaded: boolean;
}

interface AutomationsStoreHook {
    <T>(selector: (state: AutomationsState) => T): T;
    getState(): AutomationsState;
    setState(partial: Partial<AutomationsState>): void;
}

export const useAutomations: AutomationsStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        rules: [],
        recentRuns: [],
        loaded: false
    }))
);

let loadingPromise: Promise<AutomationRule[]> | undefined;
let writeQueue: Promise<void> = Promise.resolve();

function queueWrite(nextRules: AutomationRule[]): Promise<void> {
    const task = writeQueue.then(() => DataStore.set(STORAGE_KEY, nextRules));
    writeQueue = task.then(() => undefined, () => undefined);
    return task;
}

export function loadRules(): Promise<AutomationRule[]> {
    if (useAutomations.getState().loaded) {
        return Promise.resolve(useAutomations.getState().rules);
    }
    return loadingPromise ??= DataStore.get<unknown>(STORAGE_KEY)
        .then(raw => {
            const rules = sanitizeRules(raw);
            useAutomations.setState({ rules, loaded: true });
            return rules;
        })
        .catch(err => {
            loadingPromise = undefined;
            throw err;
        });
}

export function getRules(): AutomationRule[] {
    return useAutomations.getState().rules;
}

export async function saveRule(rule: AutomationRule): Promise<AutomationRule> {
    await loadRules();
    const current = useAutomations.getState().rules;
    const exists = current.some(r => r.id === rule.id);
    const next = exists
        ? current.map(r => (r.id === rule.id ? rule : r))
        : [rule, ...current];
    useAutomations.setState({ rules: next });
    await queueWrite(next);
    return rule;
}

export async function toggleRule(id: string, enabled: boolean): Promise<void> {
    await loadRules();
    const current = useAutomations.getState().rules;
    const next = current.map(r => (r.id === id ? { ...r, enabled } : r));
    useAutomations.setState({ rules: next });
    await queueWrite(next);
}

export async function deleteRule(id: string): Promise<void> {
    await loadRules();
    const current = useAutomations.getState().rules;
    const next = current.filter(r => r.id !== id);
    useAutomations.setState({ rules: next });
    await queueWrite(next);
}

export async function addRuleFromTemplate(template: StarterTemplate, lang: EwogLanguage): Promise<AutomationRule> {
    const actionsSource = lang === "tr" && template.actionsTr ? template.actionsTr : template.actions;
    const rule: AutomationRule = {
        id: crypto.randomUUID(),
        name: t(template.nameEn, template.nameTr, lang),
        enabled: true,
        trigger: { ...template.trigger },
        actions: actionsSource.map(a => ({ ...a })),
        runCount: 0,
        lastRunAt: null
    };
    return saveRule(rule);
}

export async function recordRuleExecution(
    rule: AutomationRule,
    detail: string,
    isTest: boolean,
    ok: boolean,
    error?: string
): Promise<void> {
    const now = Date.now();
    const entry: AutomationRunLog = {
        id: crypto.randomUUID(),
        ruleId: rule.id,
        ruleName: rule.name,
        triggerKind: rule.trigger.kind,
        detail,
        timestamp: now,
        isTest,
        ok,
        error
    };

    const state = useAutomations.getState();
    const nextRuns = [entry, ...state.recentRuns].slice(0, MAX_RECENT_RUNS);

    if (ok) {
        const nextRules = state.rules.map(r =>
            r.id === rule.id
                ? { ...r, runCount: r.runCount + 1, lastRunAt: now }
                : r
        );
        useAutomations.setState({ rules: nextRules, recentRuns: nextRuns });
        await queueWrite(nextRules);
    } else {
        useAutomations.setState({ recentRuns: nextRuns });
    }
}

export function clearRecentRuns(): void {
    useAutomations.setState({ recentRuns: [] });
}

export type RuleExecutor = (rule: AutomationRule, detail: string, isTest: boolean) => Promise<boolean>;

let registeredExecutor: RuleExecutor | null = null;

export function registerRuleExecutor(executor: RuleExecutor | null): void {
    registeredExecutor = executor;
}

export async function testRunRule(rule: AutomationRule, lang: EwogLanguage): Promise<boolean> {
    if (!registeredExecutor) return false;
    const detail = t("Manual test run", "Elle test çalıştırması", lang);
    return registeredExecutor(rule, detail, true);
}
