import "./style.css";

import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { getUserSettingLazy } from "@api/UserSettings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { isTruthy } from "@utils/guards";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import {
    PresenceStore,
    React,
    ReactDOM,
    RestAPI,
    Select,
    showToast,
    TextInput,
    Tooltip,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    UserSettingsProtoStore,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties, FormEvent, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-quickstatus-");
const logger = new Logger("QuickStatusPresets");

const STORAGE_KEY_V1 = "QuickStatusPresets_list_v1";
const STORAGE_KEY_V2 = "QuickStatusPresets_list_v2";
const PANEL_WIDTH = 356;
const VIEWPORT_MARGIN = 12;

const ONLINE_STATUSES = ["online", "idle", "dnd", "invisible"] as const;
type OnlineStatus = typeof ONLINE_STATUSES[number];

interface StatusMeta {
    en: string;
    shortEn: string;
    tr: string;
    shortTr: string;
    icon: string;
    color: string;
    glow: string;
}

const STATUS_META: Record<OnlineStatus, StatusMeta> = {
    online: {
        en: "Online",
        shortEn: "Online",
        tr: "Çevrimiçi",
        shortTr: "Çevrimiçi",
        icon: "🟢",
        color: "#23a55a",
        glow: "rgba(35, 165, 90, 0.75)"
    },
    idle: {
        en: "Idle",
        shortEn: "Idle",
        tr: "Boşta",
        shortTr: "Boşta",
        icon: "🌙",
        color: "#f0b232",
        glow: "rgba(240, 178, 50, 0.75)"
    },
    dnd: {
        en: "Do Not Disturb",
        shortEn: "DND",
        tr: "Rahatsız Etmeyin",
        shortTr: "Rahatsız Etme",
        icon: "⛔",
        color: "#f23f43",
        glow: "rgba(242, 63, 67, 0.75)"
    },
    invisible: {
        en: "Invisible",
        shortEn: "Invisible",
        tr: "Görünmez",
        shortTr: "Görünmez",
        icon: "👻",
        color: "#80848e",
        glow: "rgba(128, 132, 142, 0.55)"
    }
};

interface CustomStatusValue {
    text?: string;
    emojiId?: string;
    emojiName?: string;
    expiresAtMs?: string;
}

interface LiveStatus {
    status: OnlineStatus;
    emoji: string;
    text: string;
}

interface StatusPreset {
    id: string;
    label: string;
    labelTr?: string;
    status: OnlineStatus;
    emoji: string;
    text: string;
    textTr?: string;
    isDefault?: boolean;
}

interface PresetInput {
    label: string;
    status: OnlineStatus;
    emoji: string;
    text: string;
}

const DEFAULT_PRESETS: readonly StatusPreset[] = [
    {
        id: "default-clear",
        label: "Online · Clear Status",
        labelTr: "Çevrimiçi · Durumu Temizle",
        status: "online",
        emoji: "",
        text: "",
        textTr: "",
        isDefault: true
    },
    {
        id: "default-gaming",
        label: "Gaming",
        labelTr: "Oyunda",
        status: "dnd",
        emoji: "🎮",
        text: "In a game",
        textTr: "Oyundayım",
        isDefault: true
    },
    {
        id: "default-coding",
        label: "Working / Coding",
        labelTr: "Çalışıyor / Kodluyor",
        status: "dnd",
        emoji: "💻",
        text: "Focused & coding",
        textTr: "Odaklanmış kodluyor",
        isDefault: true
    },
    {
        id: "default-music",
        label: "Listening to Music",
        labelTr: "Müzik Dinliyor",
        status: "online",
        emoji: "🎧",
        text: "Vibing to music",
        textTr: "Müzik keyfinde",
        isDefault: true
    },
    {
        id: "default-afk",
        label: "Away / AFK",
        labelTr: "Uzakta / AFK",
        status: "idle",
        emoji: "☕",
        text: "Be right back",
        textTr: "Hemen döneceğim",
        isDefault: true
    }
];

const StatusSetting = getUserSettingLazy<OnlineStatus>("status", "status");
const CustomStatusSetting = getUserSettingLazy<CustomStatusValue | undefined>("status", "customStatus");

let pluginRunning = false;
let presetsLoaded = false;
let allPresets: StatusPreset[] = [];
const stateListeners = new Set<() => void>();
let pendingUpdate: Promise<void> = Promise.resolve();

function notifyListeners() {
    for (const listener of stateListeners) listener();
}

function enqueueStatusUpdate<T>(task: () => Promise<T>): Promise<T> {
    const next = pendingUpdate.then(task, task);
    pendingUpdate = next.then(() => undefined, () => undefined);
    return next;
}

function isOnlineStatus(value: unknown): value is OnlineStatus {
    return typeof value === "string" && (ONLINE_STATUSES as readonly string[]).includes(value);
}

function sanitizePresets(raw: unknown): StatusPreset[] {
    if (!Array.isArray(raw)) return [];
    const result: StatusPreset[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
        const label = typeof record.label === "string" ? record.label.trim() : "";
        if (!id || !label || seen.has(id)) continue;
        const status = isOnlineStatus(record.status) ? record.status : "online";
        const emoji = typeof record.emoji === "string" ? record.emoji.trim().slice(0, 16) : "";
        const text = typeof record.text === "string" ? record.text.trim().slice(0, 128) : "";
        const preset: StatusPreset = { id, label: label.slice(0, 48), status, emoji, text };
        if (typeof record.labelTr === "string" && record.labelTr.trim()) {
            preset.labelTr = record.labelTr.trim().slice(0, 48);
        }
        if (typeof record.textTr === "string") {
            preset.textTr = record.textTr.trim().slice(0, 128);
        }
        if (record.isDefault === true) {
            preset.isDefault = true;
        }
        seen.add(id);
        result.push(preset);
    }
    return result;
}

async function loadPresets(): Promise<StatusPreset[]> {
    const rawV2 = await DataStore.get<unknown>(STORAGE_KEY_V2);
    if (rawV2 !== undefined) {
        return sanitizePresets(rawV2);
    }

    const rawV1 = await DataStore.get<unknown>(STORAGE_KEY_V1);
    const legacyCustom = sanitizePresets(rawV1);
    const seeded: StatusPreset[] = DEFAULT_PRESETS.map(preset => ({ ...preset }));
    const seen = new Set(seeded.map(preset => preset.id));

    for (const item of legacyCustom) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            seeded.push(item);
        }
    }

    await DataStore.set(STORAGE_KEY_V2, seeded);
    return seeded;
}

async function getPresetsSnapshot(): Promise<StatusPreset[]> {
    if (pluginRunning && presetsLoaded) {
        return allPresets;
    }
    const loaded = await loadPresets();
    if (pluginRunning) {
        allPresets = loaded;
        presetsLoaded = true;
    }
    return loaded;
}

async function persistPresets(next: StatusPreset[]): Promise<void> {
    await DataStore.set(STORAGE_KEY_V2, next);
    allPresets = next;
    presetsLoaded = true;
    notifyListeners();
}

function readCustomStatusFromProtoStore(): { emoji: string; text: string; } {
    const statusGroup: unknown = UserSettingsProtoStore?.settings?.status;
    if (typeof statusGroup !== "object" || statusGroup === null) {
        return { emoji: "", text: "" };
    }
    const custom: unknown = (statusGroup as Record<string, unknown>).customStatus;
    if (typeof custom !== "object" || custom === null) {
        return { emoji: "", text: "" };
    }
    const record = custom as Record<string, unknown>;
    return {
        emoji: typeof record.emojiName === "string" ? record.emojiName.trim() : "",
        text: typeof record.text === "string" ? record.text.trim() : ""
    };
}

function getCurrentStatus(): OnlineStatus {
    try {
        const settingVal = StatusSetting?.getSetting();
        if (isOnlineStatus(settingVal)) return settingVal;
    } catch (err) {
        logger.debug("Falling back to stores for current status.", err);
    }

    const protoStatus = UserSettingsProtoStore?.settings?.status?.status?.value;
    if (isOnlineStatus(protoStatus)) return protoStatus;

    const me = UserStore?.getCurrentUser()?.id;
    const presence = me ? PresenceStore?.getStatus(me) : undefined;
    return isOnlineStatus(presence) ? presence : "online";
}

function getCurrentCustomStatus(): { emoji: string; text: string; } {
    try {
        const current = CustomStatusSetting?.getSetting();
        return {
            emoji: typeof current?.emojiName === "string" ? current.emojiName.trim() : "",
            text: typeof current?.text === "string" ? current.text.trim() : ""
        };
    } catch (err) {
        logger.debug("Falling back to proto store for custom status.", err);
        return readCustomStatusFromProtoStore();
    }
}

function readLiveStatusKey(): string {
    const status = getCurrentStatus();
    const { emoji, text } = getCurrentCustomStatus();
    return `${status}\0${emoji}\0${text}`;
}

function parseLiveStatusKey(key: string): LiveStatus {
    const [rawStatus = "online", emoji = "", text = ""] = key.split("\0");
    return {
        status: isOnlineStatus(rawStatus) ? rawStatus : "online",
        emoji,
        text
    };
}

function useLiveStatus(): LiveStatus {
    const key = useStateFromStores<string>(
        [UserSettingsProtoStore, PresenceStore, UserStore].filter(isTruthy),
        readLiveStatusKey
    );
    return parseLiveStatusKey(key);
}

function usePresets(): StatusPreset[] {
    const [presets, setPresets] = useState<StatusPreset[]>(() => (presetsLoaded ? [...allPresets] : []));

    useEffect(() => {
        let active = true;
        const sync = () => {
            setPresets(presetsLoaded ? [...allPresets] : []);
        };
        stateListeners.add(sync);

        if (presetsLoaded) {
            sync();
        } else {
            void loadPresets()
                .then(loaded => {
                    if (!active) return;
                    allPresets = loaded;
                    presetsLoaded = true;
                    setPresets([...loaded]);
                })
                .catch(err => logger.warn("Failed to load status presets.", err));
        }

        return () => {
            active = false;
            stateListeners.delete(sync);
        };
    }, []);

    return presets;
}

function getPresetLabel(preset: StatusPreset, lang: EwogLanguage): string {
    return preset.labelTr ? t(preset.label, preset.labelTr, lang) : preset.label;
}

function getPresetText(preset: StatusPreset, lang: EwogLanguage): string {
    return preset.textTr !== undefined ? t(preset.text, preset.textTr, lang) : preset.text;
}

function formatPresetSummary(preset: StatusPreset, lang: EwogLanguage): string {
    const statusText = t(STATUS_META[preset.status].en, STATUS_META[preset.status].tr, lang);
    const customText = getPresetText(preset, lang);
    const body = [preset.emoji, customText].filter(Boolean).join(" ");
    if (!body) {
        return `${statusText} · ${t("No custom status", "Özel durum yok", lang)}`;
    }
    return `${statusText} · ${body}`;
}

function isPresetActive(preset: StatusPreset, live: LiveStatus, lang: EwogLanguage): boolean {
    if (preset.status !== live.status) return false;
    const presetEmoji = preset.emoji.trim();
    const textEn = preset.text.trim();
    const textTr = (preset.textTr ?? preset.text).trim();
    const activeText = getPresetText(preset, lang).trim();
    const textMatches = live.text === activeText || live.text === textEn || live.text === textTr;
    return live.emoji === presetEmoji && textMatches;
}

async function patchStatusViaRest(status: OnlineStatus, custom?: { emoji: string; text: string; }): Promise<void> {
    const body: Record<string, unknown> = { status };
    if (custom !== undefined) {
        const customText = custom.text.trim();
        const customEmoji = custom.emoji.trim();
        body.custom_status = (customText || customEmoji)
            ? { text: customText || null, emoji_name: customEmoji || null }
            : null;
    }
    await RestAPI.patch({
        url: "/users/@me/settings",
        body
    });
}

async function updateStatusAndCustom(status: OnlineStatus, emoji: string, text: string): Promise<void> {
    const customText = text.trim();
    const customEmoji = emoji.trim();
    const hasCustom = Boolean(customText || customEmoji);

    let statusUpdated = false;
    try {
        if (StatusSetting && typeof StatusSetting.updateSetting === "function") {
            await StatusSetting.updateSetting(status);
            statusUpdated = true;
        }
    } catch (err) {
        logger.debug("StatusSetting.updateSetting failed, falling back to RestAPI.", err);
    }

    if (!statusUpdated) {
        await patchStatusViaRest(status, { emoji: customEmoji, text: customText });
        return;
    }

    try {
        if (CustomStatusSetting && typeof CustomStatusSetting.updateSetting === "function") {
            if (!hasCustom) {
                await CustomStatusSetting.updateSetting(undefined);
            } else {
                const payload: CustomStatusValue = {
                    text: customText,
                    expiresAtMs: "0"
                };
                if (customEmoji) {
                    payload.emojiName = customEmoji;
                }
                await CustomStatusSetting.updateSetting(payload);
            }
            return;
        }
    } catch (err) {
        logger.debug("CustomStatusSetting.updateSetting failed, falling back to RestAPI.", err);
    }

    await patchStatusViaRest(status, { emoji: customEmoji, text: customText });
}

async function applyOnlineStatus(status: OnlineStatus, lang: EwogLanguage): Promise<void> {
    await enqueueStatusUpdate(async () => {
        try {
            let updated = false;
            try {
                if (StatusSetting && typeof StatusSetting.updateSetting === "function") {
                    await StatusSetting.updateSetting(status);
                    updated = true;
                }
            } catch (err) {
                logger.debug("StatusSetting.updateSetting failed, falling back to RestAPI.", err);
            }

            if (!updated) {
                await patchStatusViaRest(status);
            }

            notifyListeners();
            const label = t(STATUS_META[status].en, STATUS_META[status].tr, lang);
            showToast({
                text: t(`Status set to ${label}.`, `Durum ${label} olarak ayarlandı.`, lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to update online status.", err);
            showToast({
                text: t("Could not update your online status.", "Çevrimiçi durumun güncellenemedi.", lang),
                variant: "critical"
            });
        }
    });
}

async function clearCustomStatus(lang: EwogLanguage): Promise<void> {
    await enqueueStatusUpdate(async () => {
        try {
            let cleared = false;
            try {
                if (CustomStatusSetting && typeof CustomStatusSetting.updateSetting === "function") {
                    await CustomStatusSetting.updateSetting(undefined);
                    cleared = true;
                }
            } catch (err) {
                logger.debug("CustomStatusSetting.updateSetting failed, falling back to RestAPI.", err);
            }

            if (!cleared) {
                await patchStatusViaRest(getCurrentStatus(), { emoji: "", text: "" });
            }

            notifyListeners();
            showToast({
                text: t("Custom status cleared.", "Özel durum temizlendi.", lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to clear custom status.", err);
            showToast({
                text: t("Could not clear your custom status.", "Özel durumun temizlenemedi.", lang),
                variant: "critical"
            });
        }
    });
}

async function applyPreset(preset: StatusPreset, lang: EwogLanguage): Promise<void> {
    const customText = getPresetText(preset, lang).trim();
    const emoji = preset.emoji.trim();

    await enqueueStatusUpdate(async () => {
        try {
            await updateStatusAndCustom(preset.status, emoji, customText);
            notifyListeners();
            const label = getPresetLabel(preset, lang);
            showToast({
                text: t(`Status set to ${label}.`, `Durum "${label}" olarak ayarlandı.`, lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to apply status preset.", err);
            showToast({
                text: t("Could not update your Discord status.", "Discord durumun güncellenemedi.", lang),
                variant: "critical"
            });
        }
    });
}

async function createPreset(
    input: PresetInput,
    lang: EwogLanguage,
    options?: { silentToast?: boolean; }
): Promise<StatusPreset | null> {
    const trimmedLabel = input.label.trim();
    if (!trimmedLabel) {
        showToast({
            text: t("Enter a name for the preset.", "Ön ayar için bir ad gir.", lang),
            variant: "critical"
        });
        return null;
    }

    const created: StatusPreset = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label: trimmedLabel.slice(0, 48),
        status: input.status,
        emoji: input.emoji.trim().slice(0, 16),
        text: input.text.trim().slice(0, 128)
    };

    try {
        const existing = await getPresetsSnapshot();
        const next = [...existing, created];
        await persistPresets(next);
        if (!options?.silentToast) {
            showToast({
                text: t(`Added preset "${created.label}".`, `"${created.label}" ön ayarı eklendi.`, lang),
                variant: "success"
            });
        }
        return created;
    } catch (err) {
        logger.warn("Failed to save status preset.", err);
        showToast({
            text: t("Could not save preset.", "Ön ayar kaydedilemedi.", lang),
            variant: "critical"
        });
        return null;
    }
}

async function updatePreset(
    presetId: string,
    input: PresetInput,
    lang: EwogLanguage
): Promise<StatusPreset | null> {
    const trimmedLabel = input.label.trim();
    if (!trimmedLabel) {
        showToast({
            text: t("Enter a name for the preset.", "Ön ayar için bir ad gir.", lang),
            variant: "critical"
        });
        return null;
    }

    try {
        const existing = await getPresetsSnapshot();
        let updatedPreset: StatusPreset | null = null;
        const next = existing.map(item => {
            if (item.id !== presetId) return item;
            updatedPreset = {
                id: item.id,
                label: trimmedLabel.slice(0, 48),
                status: input.status,
                emoji: input.emoji.trim().slice(0, 16),
                text: input.text.trim().slice(0, 128),
                ...(item.isDefault ? { isDefault: true } : {})
            };
            return updatedPreset;
        });

        if (!updatedPreset) {
            showToast({
                text: t("Preset could not be found.", "Ön ayar bulunamadı.", lang),
                variant: "critical"
            });
            return null;
        }

        await persistPresets(next);
        const saved: StatusPreset = updatedPreset;
        showToast({
            text: t(`Updated preset "${saved.label}".`, `"${saved.label}" ön ayarı güncellendi.`, lang),
            variant: "success"
        });
        return saved;
    } catch (err) {
        logger.warn("Failed to update status preset.", err);
        showToast({
            text: t("Could not update preset.", "Ön ayar güncellenemedi.", lang),
            variant: "critical"
        });
        return null;
    }
}

async function deletePreset(presetId: string, lang: EwogLanguage): Promise<boolean> {
    try {
        const existing = await getPresetsSnapshot();
        const next = existing.filter(item => item.id !== presetId);
        await persistPresets(next);
        showToast({
            text: t("Preset deleted.", "Ön ayar silindi.", lang),
            variant: "success"
        });
        return true;
    } catch (err) {
        logger.warn("Failed to delete status preset.", err);
        showToast({
            text: t("Could not delete preset.", "Ön ayar silinemedi.", lang),
            variant: "critical"
        });
        return false;
    }
}

async function restoreDefaultPresets(lang: EwogLanguage): Promise<boolean> {
    try {
        const existing = await getPresetsSnapshot();
        const existingIds = new Set(existing.map(item => item.id));
        const missing = DEFAULT_PRESETS.filter(def => !existingIds.has(def.id)).map(def => ({ ...def }));

        if (missing.length === 0) {
            showToast({
                text: t("All default presets are already in your list.", "Tüm varsayılan ön ayarlar zaten listende.", lang)
            });
            return false;
        }

        const next = [...missing, ...existing];
        await persistPresets(next);
        showToast({
            text: missing.length === 1
                ? t("Restored 1 default preset.", "1 varsayılan ön ayar geri yüklendi.", lang)
                : t(`Restored ${missing.length} default presets.`, `${missing.length} varsayılan ön ayar geri yüklendi.`, lang),
            variant: "success"
        });
        return true;
    } catch (err) {
        logger.warn("Failed to restore default status presets.", err);
        showToast({
            text: t("Could not restore default presets.", "Varsayılan ön ayarlar geri yüklenemedi.", lang),
            variant: "critical"
        });
        return false;
    }
}

async function saveCurrentStatusAsPreset(lang: EwogLanguage): Promise<StatusPreset | null> {
    const status = getCurrentStatus();
    const { emoji, text } = getCurrentCustomStatus();
    const statusLabel = t(STATUS_META[status].en, STATUS_META[status].tr, lang);
    const label = text
        ? `${emoji ? `${emoji} ` : ""}${text}`.slice(0, 48)
        : (emoji ? `${emoji} ${statusLabel}` : statusLabel);

    const created = await createPreset({ label, status, emoji, text }, lang, { silentToast: true });
    if (created) {
        showToast({
            text: t(`Saved preset "${created.label}".`, `"${created.label}" ön ayarı kaydedildi.`, lang),
            variant: "success"
        });
    }
    return created;
}

function StatusPillIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2.5" y="6.5" width="19" height="11" rx="5.5" stroke="currentColor" strokeWidth="1.9" />
            <circle cx="8.5" cy="12" r="2.75" fill="currentColor" />
            <path d="M13.5 12h4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
    );
}

function ChevronDownIcon({ size = 12 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="m6 9 6 6 6-6"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function CloseIcon({ size = 14 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function CheckIcon({ size = 14 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="m5 12.5 4.2 4.2L19 7"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function PlusIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
    );
}

function BookmarkSaveIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M6 4.75A1.75 1.75 0 0 1 7.75 3h8.5A1.75 1.75 0 0 1 18 4.75V20l-6-3.75L6 20V4.75Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function EditIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M15.232 5.232a2.5 2.5 0 1 1 3.536 3.536L8.5 19.036 4 20l.964-4.5L15.232 5.232Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function TrashIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M4 7h16M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l.85 11.5a1.5 1.5 0 0 0 1.5 1.5h6.3a1.5 1.5 0 0 0 1.5-1.5L17.5 7"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function RestoreIcon({ size = 12 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M3 12a9 9 0 1 0 2.64-6.36L3 8m0-5v5h5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

interface QuickStatusPopoverProps {
    anchorRect: DOMRect | null;
    onClose: () => void;
}

const QuickStatusPopover = ErrorBoundary.wrap(({ anchorRect, onClose }: QuickStatusPopoverProps) => {
    const lang = useEwogLanguage();
    const live = useLiveStatus();
    const presets = usePresets();

    const [editorOpen, setEditorOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [formLabel, setFormLabel] = useState("");
    const [formStatus, setFormStatus] = useState<OnlineStatus>(live.status);
    const [formEmoji, setFormEmoji] = useState("");
    const [formText, setFormText] = useState("");
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: VIEWPORT_MARGIN });
    const panelRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);

    const updatePosition = useCallback(() => {
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const width = Math.min(PANEL_WIDTH, viewportW - VIEWPORT_MARGIN * 2);
        const height = panelRef.current?.offsetHeight ?? 420;

        let left = viewportW - width - VIEWPORT_MARGIN;
        let top = 46;

        if (anchorRect) {
            left = anchorRect.right - width;
            top = anchorRect.bottom + 8;
        }

        left = Math.max(VIEWPORT_MARGIN, Math.min(left, viewportW - width - VIEWPORT_MARGIN));
        if (top + height > viewportH - VIEWPORT_MARGIN) {
            top = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
        }

        setCoords({ top, left });
    }, [anchorRect]);

    useLayoutEffect(() => {
        updatePosition();
    }, [updatePosition, editorOpen, presets.length]);

    useEffect(() => {
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (target.closest(`.${cl("pill")}`)) return;
            onClose();
        };

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };

        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("resize", updatePosition);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("resize", updatePosition);
        };
    }, [onClose, updatePosition]);

    const closeEditor = () => {
        setEditorOpen(false);
        setEditingId(null);
    };

    const openCreator = () => {
        if (editorOpen && editingId === null) {
            closeEditor();
            return;
        }
        setEditingId(null);
        setFormLabel("");
        setFormStatus(live.status);
        setFormEmoji("");
        setFormText("");
        setEditorOpen(true);
        bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    };

    const openEditorForPreset = (preset: StatusPreset) => {
        setEditingId(preset.id);
        setFormLabel(getPresetLabel(preset, lang));
        setFormStatus(preset.status);
        setFormEmoji(preset.emoji);
        setFormText(getPresetText(preset, lang));
        setEditorOpen(true);
        bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    };

    const handleSubmitForm = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const payload: PresetInput = {
            label: formLabel,
            status: formStatus,
            emoji: formEmoji,
            text: formText
        };

        if (editingId !== null) {
            const updated = await updatePreset(editingId, payload, lang);
            if (!updated) return;
            setFormLabel("");
            setFormEmoji("");
            setFormText("");
            closeEditor();
            return;
        }

        const created = await createPreset(payload, lang, { silentToast: true });
        if (!created) return;

        setFormLabel("");
        setFormEmoji("");
        setFormText("");
        closeEditor();
        await applyPreset(created, lang);
    };

    const handleDeleteCard = async (presetId: string) => {
        const ok = await deletePreset(presetId, lang);
        if (ok && editingId === presetId) {
            closeEditor();
        }
    };

    const hasCustomStatus = Boolean(live.emoji || live.text);
    const hasMissingDefaults = DEFAULT_PRESETS.some(def => !presets.some(item => item.id === def.id));
    const statusMeta = STATUS_META[live.status];
    const panelStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    const renderPresetCard = (preset: StatusPreset) => {
        const active = isPresetActive(preset, live, lang);
        const editing = editorOpen && editingId === preset.id;
        const meta = STATUS_META[preset.status];
        const presetLabel = getPresetLabel(preset, lang);
        const customText = getPresetText(preset, lang);
        const detail = customText || t(meta.en, meta.tr, lang);

        return (
            <div
                key={preset.id}
                className={cl("preset-card", { active, editing })}
                style={{ "--qs-status-color": meta.color } as CSSProperties}
            >
                <button
                    type="button"
                    className={cl("preset-main")}
                    onClick={() => void applyPreset(preset, lang)}
                    aria-pressed={active}
                >
                    <span
                        className={cl("preset-dot")}
                        style={{ backgroundColor: meta.color, boxShadow: `0 0 7px ${meta.glow}` }}
                        aria-hidden="true"
                    />
                    {preset.emoji ? (
                        <span className={cl("preset-emoji")} aria-hidden="true">
                            {preset.emoji}
                        </span>
                    ) : null}
                    <span className={cl("preset-meta")}>
                        <span className={cl("preset-name")}>{presetLabel}</span>
                        <span className={cl("preset-sub")}>{detail}</span>
                    </span>
                    {active ? (
                        <span className={cl("preset-check")} aria-hidden="true">
                            <CheckIcon size={14} />
                        </span>
                    ) : null}
                </button>
                <div className={cl("preset-actions")}>
                    <Tooltip text={t("Edit preset", "Ön ayarı düzenle", lang)} position="top">
                        {tooltipProps => (
                            <button
                                {...tooltipProps}
                                type="button"
                                className={cl("preset-action-btn", "preset-edit", { active: editing })}
                                onClick={event => {
                                    event.stopPropagation();
                                    openEditorForPreset(preset);
                                }}
                                aria-label={t(`Edit ${presetLabel}`, `${presetLabel} ön ayarını düzenle`, lang)}
                            >
                                <EditIcon size={12} />
                            </button>
                        )}
                    </Tooltip>
                    <Tooltip text={t("Delete preset", "Ön ayarı sil", lang)} position="top">
                        {tooltipProps => (
                            <button
                                {...tooltipProps}
                                type="button"
                                className={cl("preset-action-btn", "preset-delete")}
                                onClick={event => {
                                    event.stopPropagation();
                                    void handleDeleteCard(preset.id);
                                }}
                                aria-label={t(`Delete ${presetLabel}`, `${presetLabel} ön ayarını sil`, lang)}
                            >
                                <TrashIcon size={12} />
                            </button>
                        )}
                    </Tooltip>
                </div>
            </div>
        );
    };

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
            className={cl("popover")}
            style={panelStyle}
            role="dialog"
            aria-label={t("Quick Status", "Hızlı Durum", lang)}
        >
            <div className={cl("popover-header")}>
                <div className={cl("title-group")}>
                    <span
                        className={cl("header-dot")}
                        style={{ backgroundColor: statusMeta.color, boxShadow: `0 0 8px ${statusMeta.glow}` }}
                        aria-hidden="true"
                    />
                    <span className={cl("popover-title")}>{t("Quick Status", "Hızlı Durum", lang)}</span>
                </div>
                <button
                    type="button"
                    className={cl("icon-close")}
                    onClick={onClose}
                    aria-label={t("Close", "Kapat", lang)}
                    title={t("Close (Esc)", "Kapat (Esc)", lang)}
                >
                    <CloseIcon size={14} />
                </button>
            </div>

            <div className={cl("status-grid")} role="group" aria-label={t("Online Status", "Çevrimiçi Durumu", lang)}>
                {ONLINE_STATUSES.map(statusKey => {
                    const meta = STATUS_META[statusKey];
                    const active = live.status === statusKey;
                    const fullLabel = t(meta.en, meta.tr, lang);
                    const shortLabel = t(meta.shortEn, meta.shortTr, lang);

                    return (
                        <button
                            key={statusKey}
                            type="button"
                            className={cl("status-btn", { active })}
                            style={{ "--qs-status-color": meta.color } as CSSProperties}
                            onClick={() => void applyOnlineStatus(statusKey, lang)}
                            aria-pressed={active}
                            title={fullLabel}
                        >
                            <span className={cl("status-emoji")} aria-hidden="true">{meta.icon}</span>
                            <span className={cl("status-name")}>{shortLabel}</span>
                        </button>
                    );
                })}
            </div>

            <div className={cl("current-custom", { empty: !hasCustomStatus })}>
                <div className={cl("current-custom-text")}>
                    {hasCustomStatus ? (
                        <>
                            {live.emoji ? <span className={cl("current-emoji")}>{live.emoji}</span> : null}
                            <span className={cl("current-value")}>
                                {live.text || t("Custom emoji active", "Özel emoji aktif", lang)}
                            </span>
                        </>
                    ) : (
                        <span className={cl("current-empty")}>
                            {t("No custom status set", "Özel durum ayarlı değil", lang)}
                        </span>
                    )}
                </div>
                {hasCustomStatus ? (
                    <button
                        type="button"
                        className={cl("clear-custom-btn")}
                        onClick={() => void clearCustomStatus(lang)}
                    >
                        {t("Clear", "Temizle", lang)}
                    </button>
                ) : null}
            </div>

            <div ref={bodyRef} className={cl("popover-body")}>
                {editorOpen ? (
                    <form className={cl("creator")} onSubmit={event => void handleSubmitForm(event)}>
                        <div className={cl("creator-title")}>
                            {editingId !== null
                                ? t("Edit Preset", "Ön Ayarı Düzenle", lang)
                                : t("New Preset", "Yeni Ön Ayar", lang)}
                        </div>
                        <TextInput
                            value={formLabel}
                            onChange={setFormLabel}
                            maxLength={48}
                            autoFocus
                            placeholder={t("Preset name (e.g. Studying)", "Ön ayar adı (örn. Ders çalışıyor)", lang)}
                        />
                        <div className={cl("mini-status-row")} role="group" aria-label={t("Online Status", "Çevrimiçi Durumu", lang)}>
                            {ONLINE_STATUSES.map(statusKey => {
                                const meta = STATUS_META[statusKey];
                                const selected = formStatus === statusKey;
                                return (
                                    <button
                                        key={statusKey}
                                        type="button"
                                        className={cl("mini-status-pill", { active: selected })}
                                        style={{ "--qs-status-color": meta.color } as CSSProperties}
                                        onClick={() => setFormStatus(statusKey)}
                                        aria-pressed={selected}
                                        title={t(meta.en, meta.tr, lang)}
                                    >
                                        <span aria-hidden="true">{meta.icon}</span>
                                        <span>{t(meta.shortEn, meta.shortTr, lang)}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <div className={cl("creator-custom-row")}>
                            <div className={cl("creator-emoji-wrap")}>
                                <TextInput
                                    value={formEmoji}
                                    onChange={setFormEmoji}
                                    maxLength={16}
                                    placeholder="📚"
                                    aria-label={t("Emoji", "Emoji", lang)}
                                />
                            </div>
                            <div className={cl("creator-text-wrap")}>
                                <TextInput
                                    value={formText}
                                    onChange={setFormText}
                                    maxLength={128}
                                    placeholder={t("Custom status text", "Özel durum metni", lang)}
                                    aria-label={t("Custom status text", "Özel durum metni", lang)}
                                />
                            </div>
                        </div>
                        <div className={cl("creator-actions")}>
                            <Button
                                type="button"
                                size="small"
                                variant="secondary"
                                onClick={closeEditor}
                            >
                                {t("Cancel", "İptal", lang)}
                            </Button>
                            <Button type="submit" size="small" variant="primary">
                                {editingId !== null
                                    ? t("Save Changes", "Değişiklikleri Kaydet", lang)
                                    : t("Save & Apply", "Kaydet ve Uygula", lang)}
                            </Button>
                        </div>
                    </form>
                ) : null}

                <div className={cl("group")}>
                    <div className={cl("group-header")}>
                        <span className={cl("group-label")}>
                            {t("Presets", "Ön Ayarlar", lang)}
                        </span>
                        <Tooltip
                            text={t("Restore any deleted default presets without removing your custom ones", "Özel ön ayarlarını silmeden kaldırılan varsayılan ön ayarları geri yükler", lang)}
                            position="top"
                        >
                            {tooltipProps => (
                                <button
                                    {...tooltipProps}
                                    type="button"
                                    className={cl("restore-btn", { highlighted: hasMissingDefaults })}
                                    onClick={() => void restoreDefaultPresets(lang)}
                                >
                                    <RestoreIcon size={11} />
                                    <span>{t("Restore Defaults", "Varsayılanları Geri Yükle", lang)}</span>
                                </button>
                            )}
                        </Tooltip>
                    </div>
                    {presets.length > 0 ? (
                        <div className={cl("preset-list")}>
                            {presets.map(renderPresetCard)}
                        </div>
                    ) : (
                        <div className={cl("empty-presets")}>
                            <span>{t("No presets saved yet.", "Henüz kayıtlı ön ayar yok.", lang)}</span>
                            <button
                                type="button"
                                className={cl("restore-btn", "highlighted")}
                                onClick={() => void restoreDefaultPresets(lang)}
                            >
                                <RestoreIcon size={11} />
                                <span>{t("Restore Defaults", "Varsayılanları Geri Yükle", lang)}</span>
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <div className={cl("popover-footer")}>
                <button
                    type="button"
                    className={cl("footer-btn", "footer-primary", { active: editorOpen && editingId === null })}
                    onClick={openCreator}
                >
                    <PlusIcon size={13} />
                    <span>{t("New Preset", "Yeni Ön Ayar", lang)}</span>
                </button>
                <button
                    type="button"
                    className={cl("footer-btn")}
                    onClick={() => void saveCurrentStatusAsPreset(lang)}
                >
                    <BookmarkSaveIcon size={13} />
                    <span>{t("Save Current Status", "Mevcut Durumu Kaydet", lang)}</span>
                </button>
            </div>
        </div>,
        document.body
    );
}, { noop: true });

function QuickStatusHeaderButtonInner() {
    const lang = useEwogLanguage();
    const live = useLiveStatus();
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);

    const meta = STATUS_META[live.status];
    const fullStatusName = t(meta.en, meta.tr, lang);
    const shortStatusName = t(meta.shortEn, meta.shortTr, lang);
    const customSummary = [live.emoji, live.text].filter(Boolean).join(" ");
    const pillLabel = customSummary || shortStatusName;

    const tooltip = open
        ? null
        : customSummary
            ? `${fullStatusName} · ${customSummary}`
            : t(`Quick Status · ${fullStatusName}`, `Hızlı Durum · ${fullStatusName}`, lang);

    const handleToggle = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = buttonRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(prev => !prev);
    }, []);

    const handleClose = useCallback(() => {
        setOpen(false);
    }, []);

    return (
        <>
            <Tooltip text={tooltip ?? ""} position="bottom" shouldShow={tooltip != null}>
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        ref={buttonRef}
                        type="button"
                        className={cl("pill", { open })}
                        onClick={handleToggle}
                        onContextMenu={handleToggle}
                        aria-expanded={open}
                        aria-haspopup="dialog"
                        aria-label={t(`Quick Status: ${pillLabel}`, `Hızlı Durum: ${pillLabel}`, lang)}
                    >
                        <span
                            className={cl("pill-dot")}
                            style={{ backgroundColor: meta.color, boxShadow: `0 0 7px ${meta.glow}` }}
                            aria-hidden="true"
                        />
                        <span className={cl("pill-label")}>{pillLabel}</span>
                        <span className={cl("pill-chevron", { open })} aria-hidden="true">
                            <ChevronDownIcon size={11} />
                        </span>
                    </button>
                )}
            </Tooltip>
            {open ? <QuickStatusPopover anchorRect={anchorRect} onClose={handleClose} /> : null}
        </>
    );
}

const QuickStatusHeaderButton = ErrorBoundary.wrap(QuickStatusHeaderButtonInner, { noop: true });

function SettingsPanelInner() {
    const lang = useEwogLanguage();
    const live = useLiveStatus();
    const presets = usePresets();

    const [editingId, setEditingId] = useState<string | null>(null);
    const [label, setLabel] = useState("");
    const [status, setStatus] = useState<OnlineStatus>("online");
    const [emoji, setEmoji] = useState("");
    const [text, setText] = useState("");

    const statusOptions = ONLINE_STATUSES.map(value => ({
        value,
        label: t(STATUS_META[value].en, STATUS_META[value].tr, lang)
    }));

    const resetForm = () => {
        setEditingId(null);
        setLabel("");
        setStatus("online");
        setEmoji("");
        setText("");
    };

    const startEditing = (preset: StatusPreset) => {
        setEditingId(preset.id);
        setLabel(getPresetLabel(preset, lang));
        setStatus(preset.status);
        setEmoji(preset.emoji);
        setText(getPresetText(preset, lang));
    };

    async function handleSavePreset() {
        if (editingId !== null) {
            const updated = await updatePreset(editingId, { label, status, emoji, text }, lang);
            if (updated) resetForm();
            return;
        }
        const created = await createPreset({ label, status, emoji, text }, lang);
        if (created) resetForm();
    }

    async function handleDeletePreset(presetId: string) {
        const ok = await deletePreset(presetId, lang);
        if (ok && editingId === presetId) {
            resetForm();
        }
    }

    const editingPreset = editingId !== null ? presets.find(item => item.id === editingId) : undefined;

    return (
        <div className={cl("panel")}>
            <div className={cl("section")}>
                <div className={cl("section-header")}>
                    <div>
                        <div className={cl("heading")}>
                            {t("Status Presets", "Durum Ön Ayarları", lang)}
                        </div>
                        <div className={cl("hint")}>
                            {t("Edit, delete, or add any preset. Click the status pill in the top header bar to switch in one click.", "Tüm ön ayarları düzenleyebilir, silebilir veya yenilerini ekleyebilirsin. Tek tıkla geçiş için üst çubuktaki durum kapsülüne tıkla.", lang)}
                        </div>
                    </div>
                    <div className={cl("section-actions")}>
                        <Button size="small" variant="secondary" onClick={() => void restoreDefaultPresets(lang)}>
                            {t("Restore Defaults", "Varsayılanları Geri Yükle", lang)}
                        </Button>
                        <Button size="small" variant="secondary" onClick={() => void saveCurrentStatusAsPreset(lang)}>
                            {t("Save Current Status", "Mevcut Durumu Kaydet", lang)}
                        </Button>
                    </div>
                </div>

                {presets.length > 0 ? (
                    <div className={cl("list")}>
                        {presets.map(preset => {
                            const active = isPresetActive(preset, live, lang);
                            const editing = editingId === preset.id;
                            const presetLabel = getPresetLabel(preset, lang);
                            return (
                                <div key={preset.id} className={cl("row", { active, editing })}>
                                    <div className={cl("row-info")}>
                                        <span
                                            className={cl("badge-dot")}
                                            style={{ backgroundColor: STATUS_META[preset.status].color }}
                                        />
                                        <div className={cl("row-text")}>
                                            <span className={cl("row-label")}>{presetLabel}</span>
                                            <span className={cl("row-detail")}>{formatPresetSummary(preset, lang)}</span>
                                        </div>
                                    </div>
                                    <div className={cl("row-actions")}>
                                        <Button
                                            size="small"
                                            variant={active ? "primary" : "secondary"}
                                            onClick={() => void applyPreset(preset, lang)}
                                        >
                                            {active ? t("Active", "Aktif", lang) : t("Apply", "Uygula", lang)}
                                        </Button>
                                        <Tooltip text={t("Edit preset", "Ön ayarı düzenle", lang)} position="top">
                                            {tooltipProps => (
                                                <button
                                                    {...tooltipProps}
                                                    type="button"
                                                    className={cl("row-icon-btn", "preset-edit", { active: editing })}
                                                    onClick={() => startEditing(preset)}
                                                    aria-label={t(`Edit ${presetLabel}`, `${presetLabel} ön ayarını düzenle`, lang)}
                                                >
                                                    <EditIcon size={14} />
                                                </button>
                                            )}
                                        </Tooltip>
                                        <Tooltip text={t("Delete preset", "Ön ayarı sil", lang)} position="top">
                                            {tooltipProps => (
                                                <button
                                                    {...tooltipProps}
                                                    type="button"
                                                    className={cl("row-icon-btn", "preset-delete")}
                                                    onClick={() => void handleDeletePreset(preset.id)}
                                                    aria-label={t(`Delete ${presetLabel}`, `${presetLabel} ön ayarını sil`, lang)}
                                                >
                                                    <TrashIcon size={14} />
                                                </button>
                                            )}
                                        </Tooltip>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className={cl("hint")}>
                        {t("No presets yet. Create one below or click Restore Defaults.", "Henüz ön ayar yok. Aşağıdan oluşturabilir veya Varsayılanları Geri Yükle düğmesini kullanabilirsin.", lang)}
                    </div>
                )}
            </div>

            <div className={cl("section")}>
                <div className={cl("heading")}>
                    {editingPreset
                        ? t(`Edit Preset · ${getPresetLabel(editingPreset, lang)}`, `Ön Ayarı Düzenle · ${getPresetLabel(editingPreset, lang)}`, lang)
                        : t("Add New Preset", "Yeni Ön Ayar Ekle", lang)}
                </div>

                <div className={cl("form")}>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Preset Name", "Ön Ayar Adı", lang)}</span>
                        <TextInput
                            value={label}
                            onChange={setLabel}
                            maxLength={48}
                            placeholder={t("e.g. Studying", "örn. Ders çalışıyor", lang)}
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Online Status", "Çevrimiçi Durumu", lang)}</span>
                        <Select
                            options={statusOptions}
                            isSelected={value => value === status}
                            select={value => {
                                if (isOnlineStatus(value)) setStatus(value);
                            }}
                            serialize={value => String(value)}
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Emoji (optional)", "Emoji (isteğe bağlı)", lang)}</span>
                        <TextInput
                            value={emoji}
                            onChange={setEmoji}
                            maxLength={16}
                            placeholder="📚"
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Custom Status Text", "Özel Durum Metni", lang)}</span>
                        <TextInput
                            value={text}
                            onChange={setText}
                            maxLength={128}
                            placeholder={t("Leave empty to clear", "Temizlemek için boş bırak", lang)}
                        />
                    </div>
                </div>

                <div className={cl("form-actions")}>
                    {editingId !== null ? (
                        <Button size="small" variant="secondary" onClick={resetForm}>
                            {t("Cancel", "İptal", lang)}
                        </Button>
                    ) : null}
                    <Button size="small" variant="primary" onClick={() => void handleSavePreset()}>
                        {editingId !== null
                            ? t("Save Changes", "Değişiklikleri Kaydet", lang)
                            : t("Add Preset", "Ön Ayar Ekle", lang)}
                    </Button>
                </div>
            </div>
        </div>
    );
}

const SettingsPanel = ErrorBoundary.wrap(SettingsPanelInner, { noop: true });

export default definePlugin({
    name: "QuickStatusPresets",
    description: "Adds a live status pill and quick switcher popover in the header bar to change Discord online and custom status presets in one click.",
    authors: [EwogDevs.OWog],
    tags: ["Customisation", "Shortcuts", "Utility"],
    dependencies: ["HeaderBarAPI", "UserSettingsAPI"],
    enabledByDefault: true,
    settingsAboutComponent: SettingsPanel,

    headerBarButton: {
        icon: StatusPillIcon,
        render: () => <QuickStatusHeaderButton />,
        priority: 10
    },

    async start() {
        pluginRunning = true;
        try {
            const loaded = await loadPresets();
            if (pluginRunning) {
                allPresets = loaded;
                presetsLoaded = true;
                notifyListeners();
            }
        } catch (err) {
            logger.warn("Failed to load status presets.", err);
        }
    },

    stop() {
        pluginRunning = false;
        presetsLoaded = false;
        allPresets = [];
        notifyListeners();
    }
});
