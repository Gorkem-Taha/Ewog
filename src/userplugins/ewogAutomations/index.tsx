import "./style.css";

import { t } from "@api/EwogI18n";
import { isPluginEnabled, plugins, startDependenciesRecursive, startPlugin, stopPlugin } from "@api/PluginManager";
import { Settings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import { addReport } from "@userplugins/reportsHub/store";
import { getWatchedUserIds } from "@userplugins/watchlistAlerts";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { type Plugin } from "@utils/types";
import {
    ApplicationStreamingStore,
    ChannelStore,
    RestAPI,
    RunningGameStore,
    SelectedChannelStore,
    showToast,
    UserStore,
    VoiceStateStore
} from "@webpack/common";

import {
    type ActionConfig,
    type AutomationRule,
    getRules,
    loadRules,
    type OnlineStatus,
    recordRuleExecution,
    registerRuleExecutor,
    type TriggerKind
} from "./store";

export { AutomationsView } from "./AutomationsView";

const logger = new Logger("EwogAutomations", "#ec4899");

interface CustomStatusValue {
    text?: string;
    emojiId?: string;
    emojiName?: string;
    expiresAtMs?: string;
}

interface RawVoiceState {
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    selfStream?: boolean;
}

interface StreamPayload {
    streamKey?: string;
}

const StatusSetting = getUserSettingLazy<OnlineStatus>("status", "status");
const CustomStatusSetting = getUserSettingLazy<CustomStatusValue | undefined>("status", "customStatus");

let pluginRunning = false;
let scheduleIntervalId: number | undefined;
let prevGames = new Set<string>();
let prevMyVoiceChannelId: string | null = null;
let prevStreaming = false;
const watchedVoiceChannels = new Map<string, string | null>();
const lastScheduledDateByRule = new Map<string, string>();
let pendingStatusUpdate: Promise<void> = Promise.resolve();

function enqueueStatusUpdate(task: () => Promise<void>): Promise<void> {
    const next = pendingStatusUpdate.then(task, task);
    pendingStatusUpdate = next.then(() => undefined, () => undefined);
    return next;
}

function getCurrentUserId(): string | null {
    return UserStore.getCurrentUser()?.id ?? null;
}

function getRunningGameNames(): string[] {
    const names = new Set<string>();
    const visible = RunningGameStore.getVisibleGame();
    if (visible && !visible.isLauncher && visible.name) {
        names.add(visible.name);
    }
    const running = RunningGameStore.getRunningGames();
    if (Array.isArray(running)) {
        for (const game of running) {
            if (!game.isLauncher && game.name) {
                names.add(game.name);
            }
        }
    }
    return [...names];
}

function detectMyVoiceChannelId(): string | null {
    const selected = SelectedChannelStore.getVoiceChannelId();
    if (selected) return selected;
    const me = getCurrentUserId();
    if (!me) return null;
    return VoiceStateStore.getVoiceStateForUser(me)?.channelId ?? null;
}

function detectMyStreaming(): boolean {
    if (ApplicationStreamingStore.getCurrentUserActiveStream()) return true;
    const me = getCurrentUserId();
    if (!me) return false;
    return Boolean(VoiceStateStore.getVoiceStateForUser(me)?.selfStream);
}

function seedWatchedVoiceBaseline(): void {
    watchedVoiceChannels.clear();
    const trackedIds = new Set<string>(getWatchedUserIds());
    for (const rule of getRules()) {
        if (rule.trigger.kind === "watchlist_voice") {
            const uid = rule.trigger.targetUserId?.trim();
            if (uid) trackedIds.add(uid);
        }
    }
    for (const uid of trackedIds) {
        watchedVoiceChannels.set(uid, VoiceStateStore.getVoiceStateForUser(uid)?.channelId ?? null);
    }
}

function seedStateBaseline(): void {
    prevGames = new Set(getRunningGameNames());
    prevMyVoiceChannelId = detectMyVoiceChannelId();
    prevStreaming = detectMyStreaming();
    seedWatchedVoiceBaseline();
}

function applyLiteMode(value: "on" | "off"): void {
    const litePlugin = plugins.LiteMode as Plugin | undefined;
    const liteSettings = Settings.plugins.LiteMode;
    if (!liteSettings) return;

    const wantEnabled = value === "on";
    if (wantEnabled) {
        if (litePlugin && !isPluginEnabled("LiteMode")) {
            startDependenciesRecursive(litePlugin);
        }
        if (litePlugin && !litePlugin.started) {
            startPlugin(litePlugin);
        }
        liteSettings.enabled = true;
    } else {
        if (litePlugin && litePlugin.started) {
            stopPlugin(litePlugin);
        }
        liteSettings.enabled = false;
    }
}

function applyReportsNotify(value: "on" | "off"): void {
    const reportsSettings = Settings.plugins.ReportsHub;
    if (!reportsSettings) return;
    reportsSettings.notify = value === "on";
}

function applyThemePalette(paletteId: string): void {
    const themeSettings = Settings.plugins.ThemePalette;
    if (!themeSettings) return;
    themeSettings.palette = paletteId;
}

async function applyDiscordStatus(status: OnlineStatus): Promise<void> {
    await enqueueStatusUpdate(async () => {
        try {
            if (StatusSetting && typeof StatusSetting.updateSetting === "function") {
                await StatusSetting.updateSetting(status);
                return;
            }
        } catch (err) {
            logger.debug("StatusSetting.updateSetting failed, falling back to RestAPI.", err);
        }

        await RestAPI.patch({
            url: "/users/@me/settings",
            body: { status }
        });
    });
}

async function applyCustomStatus(text: string, emoji?: string): Promise<void> {
    const trimmedText = text.trim();
    const trimmedEmoji = emoji?.trim() ?? "";

    await enqueueStatusUpdate(async () => {
        try {
            if (CustomStatusSetting && typeof CustomStatusSetting.updateSetting === "function") {
                if (!trimmedText) {
                    await CustomStatusSetting.updateSetting(undefined);
                } else {
                    const payload: CustomStatusValue = {
                        text: trimmedText,
                        expiresAtMs: "0"
                    };
                    if (trimmedEmoji) {
                        payload.emojiName = trimmedEmoji;
                    }
                    await CustomStatusSetting.updateSetting(payload);
                }
                return;
            }
        } catch (err) {
            logger.debug("CustomStatusSetting.updateSetting failed, falling back to RestAPI.", err);
        }

        await RestAPI.patch({
            url: "/users/@me/settings",
            body: {
                custom_status: trimmedText
                    ? { text: trimmedText, emoji_name: trimmedEmoji || null }
                    : null
            }
        });
    });
}

async function executeAction(action: ActionConfig, rule: AutomationRule): Promise<void> {
    switch (action.kind) {
        case "set_lite_mode":
            applyLiteMode(action.value);
            return;
        case "set_reports_notify":
            applyReportsNotify(action.value);
            return;
        case "set_discord_status":
            await applyDiscordStatus(action.value);
            return;
        case "set_custom_status":
            await applyCustomStatus(action.text, action.emoji);
            return;
        case "set_theme_palette":
            applyThemePalette(action.paletteId);
            return;
        case "show_toast": {
            const msg = action.message.trim();
            if (msg) {
                showToast({ text: msg, variant: "success" });
            }
            return;
        }
        case "log_report": {
            const title = action.title.trim() || rule.name;
            const text = action.message.trim() || rule.name;
            await addReport({
                title,
                text,
                category: "other",
                tone: "info"
            });
            return;
        }
    }
}

async function executeRule(rule: AutomationRule, detail: string, isTest: boolean): Promise<boolean> {
    try {
        for (const action of rule.actions) {
            await executeAction(action, rule);
        }
        await recordRuleExecution(rule, detail, isTest, true);
        return true;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`Rule "${rule.name}" failed: ${message}`);
        await recordRuleExecution(rule, detail, isTest, false, message);
        return false;
    }
}

function getEnabledRulesByKind(kind: TriggerKind): AutomationRule[] {
    return getRules().filter(rule => rule.enabled && rule.trigger.kind === kind);
}

function fireSimpleTrigger(kind: TriggerKind, detail: string): void {
    const rules = getEnabledRulesByKind(kind);
    for (const rule of rules) {
        void executeRule(rule, detail, false);
    }
}

function handleRunningGamesChange(): void {
    if (!pluginRunning) return;

    const nextGames = getRunningGameNames();
    const nextSet = new Set(nextGames);
    const newlyStarted = nextGames.filter(name => !prevGames.has(name));
    const hadGames = prevGames.size > 0;
    const hasGames = nextSet.size > 0;

    prevGames = nextSet;

    if (newlyStarted.length > 0) {
        const startRules = getEnabledRulesByKind("game_start");
        for (const rule of startRules) {
            if (rule.trigger.kind !== "game_start") continue;
            const filter = rule.trigger.gameFilter?.trim().toLowerCase() ?? "";
            if (!filter) {
                if (!hadGames) {
                    void executeRule(rule, t(`Started: ${newlyStarted[0]}`, `Başladı: ${newlyStarted[0]}`), false);
                }
            } else {
                const matched = newlyStarted.find(name => name.toLowerCase().includes(filter));
                if (matched) {
                    void executeRule(rule, t(`Started: ${matched}`, `Başladı: ${matched}`), false);
                }
            }
        }
    }

    if (hadGames && !hasGames) {
        fireSimpleTrigger("game_stop", t("All games closed", "Tüm oyunlar kapandı"));
    }
}

function syncMyVoiceState(nextChannelId: string | null): void {
    if (!pluginRunning) return;
    const normalized = nextChannelId || null;
    if (normalized === prevMyVoiceChannelId) return;

    const wasInVoice = prevMyVoiceChannelId !== null;
    const nowInVoice = normalized !== null;
    prevMyVoiceChannelId = normalized;

    if (!wasInVoice && nowInVoice) {
        const channel = ChannelStore.getChannel(normalized);
        const detail = channel?.name
            ? t(`Joined #${channel.name}`, `#${channel.name} kanalına girildi`)
            : t("Joined voice channel", "Ses kanalına girildi");
        fireSimpleTrigger("voice_join", detail);
    } else if (wasInVoice && !nowInVoice) {
        fireSimpleTrigger("voice_leave", t("Left voice channel", "Ses kanalından çıkıldı"));
    }
}

function syncMyStreamState(nextStreaming: boolean): void {
    if (!pluginRunning) return;
    if (nextStreaming === prevStreaming) return;

    prevStreaming = nextStreaming;
    if (nextStreaming) {
        fireSimpleTrigger("stream_start", t("Screen share started", "Ekran paylaşımı başladı"));
    } else {
        fireSimpleTrigger("stream_stop", t("Screen share stopped", "Ekran paylaşımı durdu"));
    }
}

function isMyStreamKey(streamKey: string | undefined): boolean {
    if (!streamKey) return false;
    const me = getCurrentUserId();
    if (!me) return false;
    return streamKey.endsWith(`:${me}`);
}

function handleVoiceStateUpdates(voiceStates: RawVoiceState[]): void {
    if (!pluginRunning || !Array.isArray(voiceStates) || voiceStates.length === 0) return;

    const me = getCurrentUserId();
    const watchlistRules = getEnabledRulesByKind("watchlist_voice");
    const watchedSet = watchlistRules.length > 0 ? new Set(getWatchedUserIds()) : null;

    for (const state of voiceStates) {
        const nextChannelId = state.channelId || null;

        if (me && state.userId === me) {
            syncMyVoiceState(nextChannelId);
            if (typeof state.selfStream === "boolean") {
                syncMyStreamState(state.selfStream);
            }
            continue;
        }

        const prevChannelId = watchedVoiceChannels.get(state.userId) ?? null;
        watchedVoiceChannels.set(state.userId, nextChannelId);

        if (!nextChannelId || prevChannelId !== null || watchlistRules.length === 0) {
            continue;
        }

        const user = UserStore.getUser(state.userId);
        const displayName = user ? (user.globalName ?? user.username) : state.userId;
        const channel = ChannelStore.getChannel(nextChannelId);
        const detail = channel?.name
            ? t(`${displayName} joined #${channel.name}`, `${displayName} #${channel.name} kanalına girdi`)
            : t(`${displayName} joined voice`, `${displayName} sese girdi`);

        for (const rule of watchlistRules) {
            if (rule.trigger.kind !== "watchlist_voice") continue;
            const targetId = rule.trigger.targetUserId?.trim() ?? "";
            const matched = targetId
                ? state.userId === targetId
                : Boolean(watchedSet?.has(state.userId));
            if (matched) {
                void executeRule(rule, detail, false);
            }
        }
    }
}

function checkScheduledRules(): void {
    if (!pluginRunning) return;

    const scheduleRules = getEnabledRulesByKind("schedule_time");
    if (scheduleRules.length === 0) return;

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const currentTime = `${hh}:${mm}`;
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    for (const rule of scheduleRules) {
        if (rule.trigger.kind !== "schedule_time") continue;
        if (rule.trigger.time !== currentTime) continue;
        if (lastScheduledDateByRule.get(rule.id) === todayKey) continue;

        lastScheduledDateByRule.set(rule.id, todayKey);
        void executeRule(
            rule,
            t(`Scheduled at ${currentTime}`, `${currentTime} zamanlaması`),
            false
        );
    }
}

export default definePlugin({
    name: "EwogAutomations",
    description: "Visual local If-This-Then-That automation engine that connects Ewog plugins (Gaming Mode combo, Night Quiet Mode, Voice triggers, and Watchlist alerts).",
    tags: ["Utility", "Shortcuts"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub", "UserSettingsAPI"],
    enabledByDefault: true,

    flux: {
        RUNNING_GAMES_CHANGE() {
            handleRunningGamesChange();
        },
        VOICE_CHANNEL_SELECT({ channelId }: { channelId?: string | null; }) {
            syncMyVoiceState(channelId ?? null);
        },
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[]; }) {
            handleVoiceStateUpdates(voiceStates);
        },
        STREAM_CREATE(payload: StreamPayload) {
            if (isMyStreamKey(payload.streamKey) || detectMyStreaming()) {
                syncMyStreamState(true);
            }
        },
        STREAM_DELETE(payload: StreamPayload) {
            if (isMyStreamKey(payload.streamKey)) {
                syncMyStreamState(false);
            } else {
                syncMyStreamState(detectMyStreaming());
            }
        },
        CONNECTION_OPEN() {
            seedStateBaseline();
        }
    },

    start() {
        pluginRunning = true;
        registerRuleExecutor(executeRule);

        void loadRules()
            .then(() => {
                if (!pluginRunning) return;
                seedStateBaseline();
                checkScheduledRules();
            })
            .catch(err => {
                logger.error("Failed to load automation rules.", err);
            });

        scheduleIntervalId = window.setInterval(checkScheduledRules, 30_000);
    },

    stop() {
        pluginRunning = false;
        registerRuleExecutor(null);

        if (scheduleIntervalId !== undefined) {
            window.clearInterval(scheduleIntervalId);
            scheduleIntervalId = undefined;
        }

        prevGames = new Set<string>();
        prevMyVoiceChannelId = null;
        prevStreaming = false;
        watchedVoiceChannels.clear();
        lastScheduledDateByRule.clear();
    }
});
