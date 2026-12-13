import "./style.css";

import * as DataStore from "@api/DataStore";
import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { PlainSettings, Settings } from "@api/Settings";
import { Button } from "@components/Button";
import { DAYS_KEY } from "@userplugins/dailySummary/store";
import { ARCHIVE_KEY } from "@userplugins/metadataGuard/store";
import { exportHistoryData, readHistory, restoreHistory } from "@userplugins/reportsHub/historyBackup";
import { REPORTS_KEY } from "@userplugins/reportsHub/store";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { isObject } from "@utils/misc";
import definePlugin from "@utils/types";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, lodash, moment, showToast } from "@webpack/common";

import { exportWorkflows, prepareWorkflows } from "./workflows";

const logger = new Logger("SettingsBackup");

const PLUGINS = [
    "ReportsHub", "MentionTracker", "ModerationRadar", "VoiceTimer", "FocusMode", "ProfileHistory", "DailySummary",
    "WatchlistAlerts", "TurkishTextFixer", "SettingsBackup", "MessageTemplates", "MetadataGuard", "SendConfirmation",
    "UnifiedSearch", "NotificationRules", "UserNotes", "PermissionPreview", "AutoBackup", "UserSummary",
    "ServerDock", "DirectMessageUI", "UsernameDisplay", "ActivityIcons", "StreamViewers", "ActivityToggle",
    "VoiceIndicators", "HeaderBarUI", "ChatInputUI", "ChannelListUI", "MemberListUI", "CommandSpotlight", "ThemePalette", "MusicControls",
    "VoiceVolumeMemory", "CustomBackground", "VoiceFriendsTracker", "TimestampBuilder", "ScreenRecorder", "RoleChanges",
    "PlatformIndicators", "MessageLogger", "EnhancedRoleStyles", "ServerBots", "VoiceActivityLog", "LiteMode", "PerformanceMonitor", "AutoUpdater", "HiddenChannels", "MediaSaver", "ClientBoost",
    "MessageBookmarks", "MessageReminders", "QuickTranslate", "ImageZoom", "BiggerStreamPreview", "CustomSounds", "QuickStatusPresets", "FriendsSince", "AccountGuard", "VoiceFollow", "VoiceSlotWatcher", "UserIntel", "FriendsManager", "VoiceNetLab", "EwogAutomations", "LocalAI", "ModCommandCenter", "VoiceAudioDSP", "CacheInspector",
    "AffinityRadar", "DataPackageWrapped", "ServerPulse", "ChatAnalytics", "ServerChangelog", "VoiceSessionStats", "NitroBoostTracker", "ActivityHistory"
];
const STRIPPED_PLUGIN_FIELDS: Record<string, readonly string[]> = {
    AutoUpdater: ["githubToken", "repo"],
    LocalAI: ["apiKey", "endpointUrl"]
};

const isHistoryKey = (key: IDBValidKey) => key === REPORTS_KEY || key === DAYS_KEY || key === ARCHIVE_KEY;
const ownsKey = (key: IDBValidKey) => typeof key === "string" && PLUGINS.some(name => key.startsWith(`${name}_`));

function sanitizePluginSettings(name: string, value: Record<string, unknown>): Record<string, unknown> {
    const copy = lodash.cloneDeep(value);
    const stripped = STRIPPED_PLUGIN_FIELDS[name];
    if (stripped) {
        for (const field of stripped) {
            delete copy[field];
        }
    }
    return copy;
}

interface Backup {
    app: "ewog-backup";
    version: 1;
    createdAt: number;
    settings: Record<string, unknown>;
    data: Record<string, unknown>;
    workflows?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value);

function isBackup(value: unknown): value is Backup {
    return isRecord(value) && value.app === "ewog-backup" && value.version === 1 && isRecord(value.settings) && isRecord(value.data);
}

export async function createBackup() {
    const keys = (await DataStore.keys()).filter(key => ownsKey(key) && !isHistoryKey(key));
    const values = await DataStore.getMany(keys);
    const [history, workflows] = await Promise.all([exportHistoryData(), exportWorkflows()]);
    const sanitizedSettings: Record<string, unknown> = {};
    for (const name of PLUGINS) {
        const pluginSettings = PlainSettings.plugins[name];
        if (isRecord(pluginSettings)) {
            sanitizedSettings[name] = sanitizePluginSettings(name, pluginSettings);
        }
    }
    return {
        app: "ewog-backup",
        version: 1,
        createdAt: Date.now(),
        settings: sanitizedSettings,
        data: { ...Object.fromEntries(keys.map((key, i) => [String(key), values[i]])), ...history },
        workflows
    } satisfies Backup;
}

async function exportBackup() {
    const backup = await createBackup();
    const { data: history } = backup;
    saveFile(new File([JSON.stringify(backup)], `ewog-backup-${moment().format("YYYY-MM-DD-HHmm")}.json`, { type: "application/json" }));
    showToast({
        text: t(
            `Backed up ${history[REPORTS_KEY].length} reports, ${Object.keys(history[DAYS_KEY]).length} daily records, and plugin data.`,
            `${history[REPORTS_KEY].length} rapor, ${Object.keys(history[DAYS_KEY]).length} günlük kayıt ve eklenti verileri yedeklendi.`
        ),
        variant: "success"
    });
}

async function restore(backup: Backup) {
    const history = readHistory(backup.data);
    const restoreWorkflows = prepareWorkflows(backup.workflows);
    const entries = Object.entries(backup.data).filter(([key]) => ownsKey(key) && !isHistoryKey(key));
    await restoreHistory(history);
    await restoreWorkflows();
    await DataStore.setMany(entries);
    for (const [name, value] of Object.entries(backup.settings)) {
        if (PLUGINS.includes(name) && isRecord(value)) {
            Settings.plugins[name] = { ...Settings.plugins[name], ...sanitizePluginSettings(name, value) };
        }
    }
    location.reload();
}

async function importBackup() {
    const file = await chooseFile("application/json");
    if (!file) return;

    let backup: unknown;
    try {
        backup = JSON.parse(await file.text());
    } catch (e) {
        logger.warn("Failed to parse backup file.", e);
    }
    confirmRestoreBackup(backup);
}

export function confirmRestoreBackup(backup: unknown) {
    if (!isBackup(backup)) {
        showToast({ text: t("This file is not a valid Ewog backup.", "Bu dosya bir Ewog yedeği değil."), variant: "critical" });
        return;
    }

    const valid = backup;
    const formattedDate = moment(valid.createdAt).locale(getEwogLanguage() === "tr" ? "tr" : "en").format("D MMMM YYYY HH:mm");
    Alerts.show({
        title: t("Restore backup?", "Yedek geri yüklensin mi?"),
        body: t(
            `The backup from ${formattedDate} will be restored. Reports, daily statistics, and workflow records will be merged with existing data. Other plugin data and settings will be restored, and Ewog will reload.`,
            `${formattedDate} tarihli yedek yüklenecek. Raporlar, günlük istatistikler ve iş akışı kayıtları mevcut verilerle birleştirilir. Yedekteki diğer veriler ve ayarlar geri yüklenir, ardından Ewog yenilenir.`
        ),
        confirmText: t("Restore", "Geri yükle"),
        cancelText: t("Cancel", "Vazgeç"),
        onConfirm: () => restore(valid).catch(error => {
            logger.warn("Failed to restore backup.", error);
            showToast({ text: t("Failed to restore backup.", "Yedek geri yüklenemedi."), variant: "critical" });
        })
    });
}

function BackupPanel() {
    const lang = useEwogLanguage();
    return (
        <div className="vc-ebackup-buttons">
            <Button onClick={() => exportBackup().catch(error => {
                logger.warn("Failed to export backup.", error);
                showToast({ text: t("Failed to create backup.", "Yedek alınamadı.", lang), variant: "critical" });
            })}>{t("Create Backup", "Yedek al", lang)}</Button>
            <Button variant="secondary" onClick={importBackup}>{t("Restore from Backup", "Yedekten geri yükle", lang)}</Button>
        </div>
    );
}

export default definePlugin({
    name: "SettingsBackup",
    description: "Back up and restore Ewog plugin reports, statistics, and settings in a single file.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    settingsAboutComponent: BackupPanel
});
