import "./style.css";

import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RenderModalProps } from "@ewog/discord-types";
import { isLocked } from "@userplugins/privacyLock/state";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { type IconProps, OptionType, type PluginNative } from "@utils/types";
import { Modal, openModal, showToast, useEffect, useState } from "@webpack/common";

import {
    executeKeybindAction,
    formatAcceleratorLabel,
    isGlobalSafeAccelerator,
    KEYBIND_ACTIONS,
    type KeybindActionDef,
    type KeybindActionId,
    type KeybindMap,
    keyboardEventToAccelerator
} from "./actions";
import type { GlobalKeybindStatus } from "./native";

const logger = new Logger("QuickKeybinds");
const Native = (EwogNative?.pluginHelpers?.QuickKeybinds as PluginNative<typeof import("./native")> | undefined);

const TRIGGER_DEDUP_MS = 160;
const MODAL_KEY = "ewog-quick-keybinds-modal";

let activePlugin = false;
let triggerLoopGen = 0;
let syncSeq = 0;
let recordingAction: KeybindActionId | null = null;
let globalStatuses: Record<string, GlobalKeybindStatus> = {};
const statusListeners = new Set<() => void>();
const lastTriggeredAt = new Map<string, number>();

function notifyStatusListeners() {
    for (const listener of statusListeners) listener();
}

function useGlobalStatuses(): Record<string, GlobalKeybindStatus> {
    const [snapshot, setSnapshot] = useState(globalStatuses);
    useEffect(() => {
        const listener = () => setSnapshot({ ...globalStatuses });
        statusListeners.add(listener);
        setSnapshot({ ...globalStatuses });
        return () => { statusListeners.delete(listener); };
    }, []);
    return snapshot;
}

function parseKeybindsJson(raw: string | undefined): KeybindMap {
    if (!raw || typeof raw !== "string") return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
        const clean: KeybindMap = {};
        for (const def of KEYBIND_ACTIONS) {
            const entry = (parsed as Record<string, unknown>)[def.id];
            if (!entry || typeof entry !== "object") continue;
            const accel = typeof (entry as { accelerator?: unknown; }).accelerator === "string"
                ? (entry as { accelerator: string; }).accelerator.trim()
                : "";
            const isGlobal = Boolean((entry as { global?: unknown; }).global);
            if (accel) {
                clean[def.id] = { accelerator: accel, global: isGlobal };
            }
        }
        return clean;
    } catch {
        return {};
    }
}

function serializeKeybinds(map: KeybindMap): string {
    return JSON.stringify(map);
}

const settings = definePluginSettings({
    enableGlobalShortcuts: {
        type: OptionType.BOOLEAN,
        description: "Register global shortcuts with the OS so keybinds work even while gaming or when Discord is minimized.",
        default: true,
        onChange: () => {
            void syncNativeKeybinds();
        }
    },
    showFeedbackToast: {
        type: OptionType.BOOLEAN,
        description: "Show a brief status toast when a keybind triggers (mute, deafen, camera, etc.).",
        default: true
    },
    bindingsJson: {
        type: OptionType.STRING,
        description: "Serialized keybind map (managed via the interactive editor below).",
        default: "{}",
        hidden: true,
        onChange: () => {
            void syncNativeKeybinds();
        }
    },
    editor: {
        type: OptionType.COMPONENT,
        component: () => <KeybindsPanel />
    }
});

function getCurrentBindings(): KeybindMap {
    return parseKeybindsJson(settings.store.bindingsJson);
}

function saveBindings(next: KeybindMap) {
    settings.store.bindingsJson = serializeKeybinds(next);
    void syncNativeKeybinds();
}

async function syncNativeKeybinds() {
    const seq = ++syncSeq;
    if (!activePlugin || !Native?.syncGlobalKeybinds) {
        globalStatuses = {};
        notifyStatusListeners();
        return;
    }

    if (recordingAction !== null || !settings.store.enableGlobalShortcuts) {
        try {
            await Native.syncGlobalKeybinds([]);
        } catch (err) {
            logger.warn("Failed clearing global shortcuts", err);
        }
        if (seq !== syncSeq) return;
        globalStatuses = {};
        notifyStatusListeners();
        return;
    }

    const bindings = getCurrentBindings();
    const entries: Array<{ actionId: string; accelerator: string; }> = [];
    for (const def of KEYBIND_ACTIONS) {
        const item = bindings[def.id];
        if (item?.accelerator && item.global) {
            entries.push({ actionId: def.id, accelerator: item.accelerator });
        }
    }

    try {
        const res = await Native.syncGlobalKeybinds(entries);
        if (seq !== syncSeq) return;
        globalStatuses = res?.results ?? {};
    } catch (err) {
        if (seq !== syncSeq) return;
        logger.warn("Failed syncing global shortcuts", err);
        globalStatuses = {};
    }
    notifyStatusListeners();
}

function fireAction(actionId: KeybindActionId) {
    if (recordingAction || isLocked()) return;
    const now = Date.now();
    const prev = lastTriggeredAt.get(actionId) ?? 0;
    if (now - prev < TRIGGER_DEDUP_MS) return;
    lastTriggeredAt.set(actionId, now);

    try {
        executeKeybindAction(actionId, settings.store.showFeedbackToast, getEwogLanguage());
    } catch (err) {
        logger.error(`Failed running keybind action "${actionId}"`, err);
    }
}

async function runGlobalTriggerLoop() {
    if (!Native?.waitNextTrigger) return;
    const gen = ++triggerLoopGen;
    while (activePlugin && gen === triggerLoopGen) {
        try {
            const actionId = await Native.waitNextTrigger();
            if (!activePlugin || gen !== triggerLoopGen) break;
            if (!actionId) continue;
            if (KEYBIND_ACTIONS.some(def => def.id === actionId)) {
                fireAction(actionId as KeybindActionId);
            }
        } catch (err) {
            if (!activePlugin || gen !== triggerLoopGen) break;
            logger.warn("Global keybind listener error", err);
            await new Promise(r => setTimeout(r, 1000));
        }
    }
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'));
}

function handleRendererKeydown(event: KeyboardEvent) {
    if (!activePlugin || recordingAction || isLocked() || event.repeat || event.isComposing) return;
    if (event.getModifierState?.("AltGraph")) return;

    const accel = keyboardEventToAccelerator(event);
    if (!accel) return;

    const bindings = getCurrentBindings();
    const lowerAccel = accel.toLowerCase();

    for (const def of KEYBIND_ACTIONS) {
        const item = bindings[def.id];
        if (!item?.accelerator) continue;
        if (item.accelerator.toLowerCase() !== lowerAccel) continue;

        // When typing inside a chat/input box, skip bare keys without Ctrl/Alt/Super or Function keys
        if (isEditableTarget(event.target) && !event.ctrlKey && !event.altKey && !event.metaKey && !isGlobalSafeAccelerator(accel)) {
            continue;
        }

        // If OS global shortcut is already registered for this binding, still allow deduplicated fallback
        event.preventDefault();
        event.stopPropagation();
        fireAction(def.id);
        return;
    }
}

function KeyboardIcon({ height = 18, width = 18, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            className={className}
            aria-hidden="true"
        >
            <rect x="2.5" y="5.5" width="19" height="13" rx="2.75" stroke="currentColor" strokeWidth="1.8" />
            <path d="M6 9.5h1.5M10 9.5h1.5M14 9.5h1.5M18 9.5h.5M6 12.75h1.5M10 12.75h1.5M14 12.75h1.5M18 12.75h.5M7.5 15.75h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
    );
}

function KeybindsPanel() {
    const lang = useEwogLanguage();
    const { bindingsJson, enableGlobalShortcuts, showFeedbackToast } = settings.use([
        "bindingsJson",
        "enableGlobalShortcuts",
        "showFeedbackToast"
    ]);
    const statuses = useGlobalStatuses();
    const [recording, setRecording] = useState<KeybindActionId | null>(null);

    const bindings = parseKeybindsJson(bindingsJson);

    useEffect(() => {
        recordingAction = recording;
        if (recording !== null) {
            ++syncSeq;
            void Native?.syncGlobalKeybinds?.([]).catch(() => {});
        }
        return () => {
            if (recordingAction === recording) recordingAction = null;
            if (recording !== null) {
                void syncNativeKeybinds();
            }
        };
    }, [recording]);

    useEffect(() => {
        if (!recording) return;

        const onKeyDown = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopPropagation();

            if (event.getModifierState?.("AltGraph")) return;

            if (event.code === "Escape") {
                setRecording(null);
                return;
            }

            const accel = keyboardEventToAccelerator(event);
            if (!accel) return;

            const current = getCurrentBindings();
            const def = KEYBIND_ACTIONS.find(a => a.id === recording);
            const prevGlobal = current[recording]?.global ?? (def?.defaultGlobal ?? true);
            const canGlobal = isGlobalSafeAccelerator(accel);

            // Prevent accidental duplicate assignment by clearing the same accelerator from another action
            for (const key of Object.keys(current) as KeybindActionId[]) {
                if (key !== recording && current[key]?.accelerator.toLowerCase() === accel.toLowerCase()) {
                    delete current[key];
                }
            }

            current[recording] = {
                accelerator: accel,
                global: prevGlobal && canGlobal
            };
            saveBindings(current);
            setRecording(null);

            showToast({
                text: t(
                    `Keybind set: ${formatAcceleratorLabel(accel)}`,
                    `Kısayol atandı: ${formatAcceleratorLabel(accel)}`,
                    lang
                ),
                variant: "success"
            });
        };

        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [recording, lang]);

    const toggleScope = (def: KeybindActionDef) => {
        const current = getCurrentBindings();
        const item = current[def.id];
        if (!item?.accelerator) return;
        const nextGlobal = !item.global;
        if (nextGlobal && !isGlobalSafeAccelerator(item.accelerator)) {
            showToast({
                text: t(
                    "Global shortcuts need Ctrl, Alt, or Win/Meta (not Shift alone) or a Function key (F1–F24).",
                    "Global kısayollar için Ctrl, Alt veya Win/Meta (tek başına Shift hariç) ya da F1–F24 tuşu gerekir.",
                    lang
                ),
                variant: "default"
            });
            return;
        }
        current[def.id] = { ...item, global: nextGlobal };
        saveBindings(current);
    };

    const clearOne = (id: KeybindActionId) => {
        const current = getCurrentBindings();
        if (!current[id]) return;
        delete current[id];
        saveBindings(current);
    };

    const clearAll = () => {
        setRecording(null);
        saveBindings({});
        showToast({
            text: t("All custom keybinds cleared.", "Tüm özel kısayollar temizlendi.", lang),
            variant: "default"
        });
    };

    const renderGroup = (title: string, items: readonly KeybindActionDef[]) => (
        <>
            <div className="ewog-kb-section-title">{title}</div>
            <div className="ewog-kb-list">
                {items.map(def => {
                    const item = bindings[def.id];
                    const isRec = recording === def.id;
                    const status = statuses[def.id];
                    const hasGlobalConflict = Boolean(
                        enableGlobalShortcuts &&
                        item?.global &&
                        status &&
                        !status.registered
                    );
                    const isGlobalActive = Boolean(
                        enableGlobalShortcuts &&
                        item?.global &&
                        status?.registered
                    );

                    return (
                        <div key={def.id} className={`ewog-kb-row${isRec ? " ewog-kb-recording" : ""}`}>
                            <div className="ewog-kb-info">
                                <span className="ewog-kb-label">{lang === "tr" ? def.labelTr : def.labelEn}</span>
                                <span className="ewog-kb-desc">{lang === "tr" ? def.descTr : def.descEn}</span>
                                {hasGlobalConflict ? (
                                    <span className="ewog-kb-warn">
                                        {t(
                                            `Global shortcut unavailable (${status.reason ?? "in use"}). In-app shortcut still works.`,
                                            `Global kısayol kaydedilemedi (${status.reason ?? "başka uygulama kullanıyor"}). Uygulama içi kısayol çalışmaya devam eder.`,
                                            lang
                                        )}
                                    </span>
                                ) : null}
                            </div>

                            <div className="ewog-kb-controls">
                                <button
                                    type="button"
                                    className={`ewog-kb-pill${!item?.accelerator && !isRec ? " ewog-kb-unbound" : ""}${isRec ? " ewog-kb-pill-recording" : ""}`}
                                    onClick={() => setRecording(isRec ? null : def.id)}
                                    title={t("Click to assign a shortcut (Esc to cancel)", "Kısayol atamak için tıkla (iptal için Esc)", lang)}
                                >
                                    {isRec
                                        ? t("Press keys… (Esc)", "Tuşlara bas… (Esc)", lang)
                                        : item?.accelerator
                                            ? formatAcceleratorLabel(item.accelerator)
                                            : t("Assign Key", "Tuş Ata", lang)}
                                </button>

                                {item?.accelerator ? (
                                    <>
                                        <button
                                            type="button"
                                            className={`ewog-kb-scope-btn${isGlobalActive ? " ewog-kb-global-on" : hasGlobalConflict ? " ewog-kb-global-err" : ""}`}
                                            style={!enableGlobalShortcuts && item.global ? { opacity: 0.65 } : undefined}
                                            onClick={() => toggleScope(def)}
                                            title={
                                                !enableGlobalShortcuts && item.global
                                                    ? t("Global shortcuts are disabled in settings — running In-App only (click to switch to In-App)", "Genel global kısayollar ayarlardan kapalı — yalnızca uygulama içi çalışıyor (Uyg. İçi yapmak için tıkla)", lang)
                                                    : item.global
                                                        ? t("Global: works outside Discord (click to switch to In-App only)", "Global: oyunlarda/arka planda çalışır (sadece uygulama içi için tıkla)", lang)
                                                        : t("In-App only: works when Discord is focused (click to enable Global)", "Sadece Discord odaklıyken çalışır (Global yapmak için tıkla)", lang)
                                            }
                                        >
                                            {enableGlobalShortcuts && item.global
                                                ? t("Global", "Global", lang)
                                                : t("In-App", "Uyg. İçi", lang)}
                                        </button>

                                        <button
                                            type="button"
                                            className="ewog-kb-icon-btn"
                                            onClick={() => executeKeybindAction(def.id, showFeedbackToast, lang)}
                                            title={t("Test action now", "Eylemi şimdi test et", lang)}
                                        >
                                            {t("Test", "Dene", lang)}
                                        </button>

                                        <button
                                            type="button"
                                            className="ewog-kb-icon-btn ewog-kb-danger"
                                            onClick={() => clearOne(def.id)}
                                            aria-label={t("Remove shortcut", "Kısayolu kaldır", lang)}
                                            title={t("Remove shortcut", "Kısayolu kaldır", lang)}
                                        >
                                            ×
                                        </button>
                                    </>
                                ) : null}
                            </div>
                        </div>
                    );
                })}
            </div>
        </>
    );

    const voiceActions = KEYBIND_ACTIONS.filter(a => a.category === "voice");
    const ewogActions = KEYBIND_ACTIONS.filter(a => a.category === "ewog");
    const assignedCount = Object.keys(bindings).length;

    return (
        <div className="ewog-kb-root">
            <div className="ewog-kb-banner">
                <div className="ewog-kb-banner-top">
                    <span className="ewog-kb-banner-title">
                        {t(
                            `Custom Keybinds (${assignedCount} assigned)`,
                            `Özel Kısayollar (${assignedCount} atandı)`,
                            lang
                        )}
                    </span>
                    {assignedCount > 0 ? (
                        <Button size="small" variant="dangerSecondary" onClick={clearAll}>
                            {t("Clear All", "Tümünü Temizle", lang)}
                        </Button>
                    ) : null}
                </div>
                <span className="ewog-kb-banner-desc">
                    {t(
                        "Click any button below and press your desired key combination (e.g. Ctrl+Shift+M, Alt+D, F8). Global shortcuts work even while gaming on Windows & Linux X11; In-App shortcuts work whenever Discord is focused.",
                        "Aşağıdan bir eyleme tıklayıp istediğin tuş kombinasyonuna bas (ör. Ctrl+Shift+M, Alt+D, F8). Global kısayollar Windows ve Linux X11'de oyundayken bile çalışır; Uygulama İçi kısayollar Discord odaklıyken çalışır.",
                        lang
                    )}
                </span>
            </div>

            {renderGroup(t("Voice & Camera", "Ses ve Kamera", lang), voiceActions)}
            {renderGroup(t("Ewog & Navigation", "Ewog ve Gezinme", lang), ewogActions)}
        </div>
    );
}

function KeybindsModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const lang = useEwogLanguage();
    return (
        <Modal
            transitionState={modalProps.transitionState}
            onClose={modalProps.onClose}
            size="md"
            title={t("Quick Keybinds", "Hızlı Kısayol Atama", lang)}
            subtitle={t(
                "Assign global or in-app keyboard shortcuts for voice, camera, and Ewog tools.",
                "Ses, kamera ve Ewog araçları için global veya uygulama içi kısayollar ata.",
                lang
            )}
            actions={[
                {
                    text: t("Done", "Tamam", lang),
                    variant: "primary",
                    onClick: modalProps.onClose
                }
            ]}
        >
            <KeybindsPanel />
        </Modal>
    );
}

export function openQuickKeybindsModal() {
    openModal(modalProps => <KeybindsModal modalProps={modalProps} />, { modalKey: MODAL_KEY });
}

const KeybindsHeaderButton = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    return (
        <HeaderBarButton
            icon={KeyboardIcon}
            tooltip={t("Quick Keybinds (Mute / Deafen / Camera)", "Hızlı Kısayollar (Sustur / Sağırlaştır / Kamera)", lang)}
            onClick={openQuickKeybindsModal}
        />
    );
}, { noop: true });

export default definePlugin({
    name: "QuickKeybinds",
    description: "Assign custom global or in-app keyboard shortcuts for self-mute, deafen, camera toggle, voice disconnect, Push-to-Talk, Krisp noise suppression, Stream Privacy blur, and Ewog panels.",
    tags: ["Voice", "Shortcuts", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: KeyboardIcon,
        render: () => <KeybindsHeaderButton />,
        priority: 45
    },

    start() {
        activePlugin = true;
        window.addEventListener("keydown", handleRendererKeydown, true);
        void syncNativeKeybinds();
        void runGlobalTriggerLoop();
    },

    stop() {
        activePlugin = false;
        triggerLoopGen++;
        syncSeq++;
        recordingAction = null;
        window.removeEventListener("keydown", handleRendererKeydown, true);
        globalStatuses = {};
        notifyStatusListeners();
        if (Native?.clearGlobalKeybinds) {
            void Native.clearGlobalKeybinds().catch(() => {});
        }
    }
});
