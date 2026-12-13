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

const STORAGE_KEY = "QuickStatusPresets_list_v1";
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
let customPresets: StatusPreset[] = [];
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

function sanitizeCustomPresets(raw: unknown): StatusPreset[] {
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
        seen.add(id);
        result.push({ id, label: label.slice(0, 48), status, emoji, text });
    }
    return result;
}

async function loadCustomPresets(): Promise<StatusPreset[]> {
    const raw = await DataStore.get<unknown>(STORAGE_KEY);
    return sanitizeCustomPresets(raw);
}

async function persistCustomPresets(next: StatusPreset[]): Promise<void> {
    await DataStore.set(STORAGE_KEY, next);
    if (pluginRunning) {
        customPresets = next;
    }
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

function useCustomPresets(): StatusPreset[] {
    const [presets, setPresets] = useState<StatusPreset[]>(() => (pluginRunning ? [...customPresets] : []));

    useEffect(() => {
        const sync = () => {
            setPresets(pluginRunning ? [...customPresets] : []);
        };
        stateListeners.add(sync);
        sync();
        return () => {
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

async function createCustomPreset(
    input: { label: string; status: OnlineStatus; emoji: string; text: string; },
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
        const existing = pluginRunning ? customPresets : await loadCustomPresets();
        const next = [...existing, created];
        await persistCustomPresets(next);
        if (!options?.silentToast) {
            showToast({
                text: t(`Added preset "${created.label}".`, `"${created.label}" ön ayarı eklendi.`, lang),
                variant: "success"
            });
        }
        return created;
    } catch (err) {
        logger.warn("Failed to save custom status preset.", err);
        showToast({
            text: t("Could not save preset.", "Ön ayar kaydedilemedi.", lang),
            variant: "critical"
        });
        return null;
    }
}

async function deleteCustomPreset(presetId: string, lang: EwogLanguage): Promise<boolean> {
    try {
        const existing = pluginRunning ? customPresets : await loadCustomPresets();
        const next = existing.filter(item => item.id !== presetId);
        await persistCustomPresets(next);
        showToast({
            text: t("Custom preset deleted.", "Özel ön ayar silindi.", lang),
            variant: "success"
        });
        return true;
    } catch (err) {
        logger.warn("Failed to delete custom status preset.", err);
        showToast({
            text: t("Could not delete preset.", "Ön ayar silinemedi.", lang),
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

    const created = await createCustomPreset({ label, status, emoji, text }, lang, { silentToast: true });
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

interface QuickStatusPopoverProps {
    anchorRect: DOMRect | null;
    onClose: () => void;
}

const QuickStatusPopover = ErrorBoundary.wrap(({ anchorRect, onClose }: QuickStatusPopoverProps) => {
    const lang = useEwogLanguage();
    const live = useLiveStatus();
    const savedPresets = useCustomPresets();

    const [showCreator, setShowCreator] = useState(false);
    const [newLabel, setNewLabel] = useState("");
    const [newStatus, setNewStatus] = useState<OnlineStatus>(live.status);
    const [newEmoji, setNewEmoji] = useState("");
    const [newText, setNewText] = useState("");
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: VIEWPORT_MARGIN });
    const panelRef = useRef<HTMLDivElement>(null);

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
    }, [updatePosition, showCreator, savedPresets.length]);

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

    const openCreator = () => {
        if (!showCreator) {
            setNewStatus(live.status);
        }
        setShowCreator(prev => !prev);
    };

    const handleCreateAndApply = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const created = await createCustomPreset(
            {
                label: newLabel,
                status: newStatus,
                emoji: newEmoji,
                text: newText
            },
            lang,
            { silentToast: true }
        );
        if (!created) return;

        setNewLabel("");
        setNewEmoji("");
        setNewText("");
        setShowCreator(false);
        await applyPreset(created, lang);
    };

    const hasCustomStatus = Boolean(live.emoji || live.text);
    const statusMeta = STATUS_META[live.status];
    const panelStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    const renderPresetCard = (preset: StatusPreset, removable: boolean) => {
        const active = isPresetActive(preset, live, lang);
        const meta = STATUS_META[preset.status];
        const customText = getPresetText(preset, lang);
        const detail = customText || t(meta.en, meta.tr, lang);

        return (
            <div
                key={preset.id}
                className={cl("preset-card", { active })}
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
                        <span className={cl("preset-name")}>{getPresetLabel(preset, lang)}</span>
                        <span className={cl("preset-sub")}>{detail}</span>
                    </span>
                    {active ? (
                        <span className={cl("preset-check")} aria-hidden="true">
                            <CheckIcon size={14} />
                        </span>
                    ) : null}
                </button>
                {removable ? (
                    <button
                        type="button"
                        className={cl("preset-delete")}
                        onClick={event => {
                            event.stopPropagation();
                            void deleteCustomPreset(preset.id, lang);
                        }}
                        aria-label={t(`Delete ${preset.label}`, `${preset.label} ön ayarını sil`, lang)}
                        title={t("Delete preset", "Ön ayarı sil", lang)}
                    >
                        <CloseIcon size={12} />
                    </button>
                ) : null}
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

            <div className={cl("popover-body")}>
                {showCreator ? (
                    <form className={cl("creator")} onSubmit={event => void handleCreateAndApply(event)}>
                        <div className={cl("creator-title")}>
                            {t("New Preset", "Yeni Ön Ayar", lang)}
                        </div>
                        <TextInput
                            value={newLabel}
                            onChange={setNewLabel}
                            maxLength={48}
                            autoFocus
                            placeholder={t("Preset name (e.g. Studying)", "Ön ayar adı (örn. Ders çalışıyor)", lang)}
                        />
                        <div className={cl("mini-status-row")} role="group" aria-label={t("Online Status", "Çevrimiçi Durumu", lang)}>
                            {ONLINE_STATUSES.map(statusKey => {
                                const meta = STATUS_META[statusKey];
                                const selected = newStatus === statusKey;
                                return (
                                    <button
                                        key={statusKey}
                                        type="button"
                                        className={cl("mini-status-pill", { active: selected })}
                                        style={{ "--qs-status-color": meta.color } as CSSProperties}
                                        onClick={() => setNewStatus(statusKey)}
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
                                    value={newEmoji}
                                    onChange={setNewEmoji}
                                    maxLength={16}
                                    placeholder="📚"
                                    aria-label={t("Emoji", "Emoji", lang)}
                                />
                            </div>
                            <div className={cl("creator-text-wrap")}>
                                <TextInput
                                    value={newText}
                                    onChange={setNewText}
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
                                onClick={() => setShowCreator(false)}
                            >
                                {t("Cancel", "İptal", lang)}
                            </Button>
                            <Button type="submit" size="small" variant="primary">
                                {t("Save & Apply", "Kaydet ve Uygula", lang)}
                            </Button>
                        </div>
                    </form>
                ) : null}

                <div className={cl("group")}>
                    <div className={cl("group-label")}>
                        {t("Presets", "Ön Ayarlar", lang)}
                    </div>
                    <div className={cl("preset-list")}>
                        {DEFAULT_PRESETS.map(preset => renderPresetCard(preset, false))}
                    </div>
                </div>

                {savedPresets.length > 0 ? (
                    <div className={cl("group")}>
                        <div className={cl("group-label")}>
                            {t("Custom Presets", "Özel Ön Ayarlar", lang)}
                        </div>
                        <div className={cl("preset-list")}>
                            {savedPresets.map(preset => renderPresetCard(preset, true))}
                        </div>
                    </div>
                ) : null}
            </div>

            <div className={cl("popover-footer")}>
                <button
                    type="button"
                    className={cl("footer-btn", "footer-primary", { active: showCreator })}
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
    const [savedPresets, setSavedPresets] = useState<StatusPreset[]>(() => (pluginRunning ? [...customPresets] : []));
    const [label, setLabel] = useState("");
    const [status, setStatus] = useState<OnlineStatus>("online");
    const [emoji, setEmoji] = useState("");
    const [text, setText] = useState("");

    useEffect(() => {
        let active = true;
        const sync = () => {
            if (pluginRunning) setSavedPresets([...customPresets]);
        };
        stateListeners.add(sync);

        void loadCustomPresets()
            .then(list => {
                if (!active) return;
                if (pluginRunning) customPresets = list;
                setSavedPresets(list);
            })
            .catch(err => logger.warn("Failed to load custom status presets.", err));

        return () => {
            active = false;
            stateListeners.delete(sync);
        };
    }, []);

    const statusOptions = ONLINE_STATUSES.map(value => ({
        value,
        label: t(STATUS_META[value].en, STATUS_META[value].tr, lang)
    }));

    async function handleAddPreset() {
        const created = await createCustomPreset({ label, status, emoji, text }, lang);
        if (!created) return;
        setSavedPresets(prev => (prev.some(item => item.id === created.id) ? prev : [...prev, created]));
        setLabel("");
        setEmoji("");
        setText("");
    }

    async function handleDeletePreset(presetId: string) {
        const ok = await deleteCustomPreset(presetId, lang);
        if (ok) {
            setSavedPresets(prev => prev.filter(item => item.id !== presetId));
        }
    }

    async function handleSaveCurrent() {
        const created = await saveCurrentStatusAsPreset(lang);
        if (created) {
            setSavedPresets(prev => (prev.some(item => item.id === created.id) ? prev : [...prev, created]));
        }
    }

    return (
        <div className={cl("panel")}>
            <div className={cl("section")}>
                <div className={cl("section-header")}>
                    <div>
                        <div className={cl("heading")}>
                            {t("Built-in Presets", "Yerleşik Ön Ayarlar", lang)}
                        </div>
                        <div className={cl("hint")}>
                            {t("Click the status pill in the top header bar to switch statuses or create presets in one click.", "Tek tıkla durum değiştirmek veya ön ayar oluşturmak için üst çubuktaki durum kapsülüne tıkla.", lang)}
                        </div>
                    </div>
                    <Button size="small" variant="secondary" onClick={() => void handleSaveCurrent()}>
                        {t("Save Current Status", "Mevcut Durumu Kaydet", lang)}
                    </Button>
                </div>

                <div className={cl("list")}>
                    {DEFAULT_PRESETS.map(preset => {
                        const active = isPresetActive(preset, live, lang);
                        return (
                            <div key={preset.id} className={cl("row", { active })}>
                                <div className={cl("row-info")}>
                                    <span
                                        className={cl("badge-dot")}
                                        style={{ backgroundColor: STATUS_META[preset.status].color }}
                                    />
                                    <div className={cl("row-text")}>
                                        <span className={cl("row-label")}>{getPresetLabel(preset, lang)}</span>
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
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div className={cl("section")}>
                <div className={cl("heading")}>
                    {t("Custom Presets", "Özel Ön Ayarlar", lang)}
                </div>

                {savedPresets.length > 0 ? (
                    <div className={cl("list")}>
                        {savedPresets.map(preset => {
                            const active = isPresetActive(preset, live, lang);
                            return (
                                <div key={preset.id} className={cl("row", { active })}>
                                    <div className={cl("row-info")}>
                                        <span
                                            className={cl("badge-dot")}
                                            style={{ backgroundColor: STATUS_META[preset.status].color }}
                                        />
                                        <div className={cl("row-text")}>
                                            <span className={cl("row-label")}>{preset.label}</span>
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
                                        <Button size="small" variant="dangerSecondary" onClick={() => void handleDeletePreset(preset.id)}>
                                            {t("Delete", "Sil", lang)}
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className={cl("hint")}>
                        {t("No custom presets yet. Create one below or right from the header bar popover.", "Henüz özel ön ayar yok. Aşağıdan veya üst çubuktaki açılır karttan hemen oluşturabilirsin.", lang)}
                    </div>
                )}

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
                    <Button size="small" variant="primary" onClick={() => void handleAddPreset()}>
                        {t("Add Preset", "Ön Ayar Ekle", lang)}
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
            const loaded = await loadCustomPresets();
            if (pluginRunning) {
                customPresets = loaded;
                notifyListeners();
            }
        } catch (err) {
            logger.warn("Failed to load custom status presets.", err);
        }
    },

    stop() {
        pluginRunning = false;
        customPresets = [];
        notifyListeners();
    }
});
