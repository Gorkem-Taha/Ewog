import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings, SettingsStore } from "@api/Settings";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import {
    ContextMenuApi,
    Menu,
    RunningGameStore,
    showToast,
    useEffect,
    useState,
} from "@webpack/common";
import type { CSSProperties, MouseEvent } from "react";

import { isWindowSleeping, subscribeWindowSleep } from "./runtimeHub";

const cl = classNameFactory("vc-elitemod-");

type ActivationMode = "always" | "game-only" | "manual";

const DOM_ATTRS = {
    active: "data-elitemod-active",
    noAnim: "data-elitemod-no-anim",
    noBlur: "data-elitemod-no-blur",
    noAssets: "data-elitemod-no-assets",
    noRoles: "data-elitemod-no-roles",
    noGif: "data-elitemod-no-gif",
    noBg: "data-elitemod-no-bg",
    simple: "data-elitemod-simple",
    sleep: "data-elitemod-sleep",
    scroll: "data-elitemod-scroll",
    noFade: "data-elitemod-no-fade",
} as const;

const ALL_DOM_ATTRS = Object.values(DOM_ATTRS);

const SETTINGS_KEYS = [
    "activationMode",
    "showHeaderButton",
    "gameToast",
    "disableAnimations",
    "disableBlurAndShadows",
    "disableAnimatedAssets",
    "disableRoleStyles",
    "disableGifAndEmojiEffects",
    "pauseBackgroundMedia",
    "simplifyLayout",
    "sleepOnBlur",
    "smoothScrollIsolation",
    "noMessageFade",
] as const;

const settings = definePluginSettings({
    activationMode: {
        type: OptionType.SELECT,
        description: "Choose when LiteMode activates automatically.",
        options: [
            {
                label: "Always Active (Lowest Resource Usage)",
                value: "always",
                default: true,
            },
            { label: "Auto-Enable While Playing a Game", value: "game-only" },
            { label: "Manual Toggle Only from Header Bar", value: "manual" },
        ],
    },
    showHeaderButton: {
        type: OptionType.BOOLEAN,
        description: "Show a one-click LiteMode toggle button in the header bar.",
        default: true,
    },
    gameToast: {
        type: OptionType.BOOLEAN,
        description: "Show a brief toast when a game starts or closes and toggles LiteMode.",
        default: true,
    },
    disableAnimations: {
        type: OptionType.BOOLEAN,
        description: "Disable all CSS animations and transition effects.",
        default: true,
    },
    disableBlurAndShadows: {
        type: OptionType.BOOLEAN,
        description: "Disable all backdrop blur and drop-shadow effects.",
        default: true,
    },
    disableAnimatedAssets: {
        type: OptionType.BOOLEAN,
        description:
            "Disable animated profile effects, avatar decorations, banners, and badge glows.",
        default: true,
    },
    disableRoleStyles: {
        type: OptionType.BOOLEAN,
        description: "Disable Discord's enhanced and gradient role styles and nameplates.",
        default: true,
    },
    disableGifAndEmojiEffects: {
        type: OptionType.BOOLEAN,
        description: "Simplify GIF, sticker, and reaction hover and animation effects.",
        default: true,
    },
    pauseBackgroundMedia: {
        type: OptionType.BOOLEAN,
        description: "Pause and hide CustomBackground video and custom wallpaper.",
        default: true,
    },
    simplifyLayout: {
        type: OptionType.BOOLEAN,
        description: "Simplify chat, member list, and sidebar visuals to reduce GPU and DOM load.",
        default: true,
    },
    sleepOnBlur: {
        type: OptionType.BOOLEAN,
        description:
            "Automatically pause animations and background media when the window is unfocused or minimized.",
        default: true,
    },
    smoothScrollIsolation: {
        type: OptionType.BOOLEAN,
        description:
            "Isolate the message list into its own compositor layer for smoother scrolling on high-refresh-rate displays and lower memory use.",
        default: true,
    },
    noMessageFade: {
        type: OptionType.BOOLEAN,
        description: "Remove slow fade transitions on new and deleted messages.",
        default: true,
    },
});

let pluginRunning = false;
let manualOverride: boolean | null = null;
let activeGameName: string | null = null;
let windowSleeping = false;
let unsubscribeSleep: (() => void) | null = null;
let lastBroadcastActive: boolean | null = null;
let lastBroadcastPauseBg: boolean | null = null;

const stateListeners = new Set<() => void>();

function notifyListeners() {
    for (const listener of stateListeners) listener();
}

function getActivationMode(): ActivationMode {
    const raw = settings.store.activationMode;
    if (raw === "game-only" || raw === "manual") return raw;
    return "always";
}

function detectRunningGame(): string | null {
    try {
        const visible = RunningGameStore?.getVisibleGame?.();
        if (visible && !visible.isLauncher) {
            return visible.name || t("Game", "Oyun");
        }
        const running = RunningGameStore?.getRunningGames?.();
        if (Array.isArray(running) && running.length > 0) {
            const candidate =
                running.find(g => !g.hidden && !g.isLauncher) ??
                running.find(g => !g.isLauncher);
            if (candidate) return candidate.name || t("Game", "Oyun");
        }
    } catch {
        // RunningGameStore not hydrated yet
    }
    return null;
}

function getAutoActiveState(): boolean {
    const mode = getActivationMode();
    if (mode === "always") return true;
    if (mode === "game-only") return activeGameName !== null;
    return false;
}

function isLiteActive(): boolean {
    if (!pluginRunning) return false;
    if (manualOverride !== null) return manualOverride;
    return getAutoActiveState();
}

function isAutoGameActive(): boolean {
    return (
        isLiteActive() &&
        getActivationMode() === "game-only" &&
        activeGameName !== null &&
        manualOverride === null
    );
}

function isSleepActive(): boolean {
    return pluginRunning && Boolean(settings.store.sleepOnBlur) && windowSleeping;
}

export function isLiteBackgroundPaused(): boolean {
    return (isLiteActive() || isSleepActive()) && Boolean(settings.store.pauseBackgroundMedia);
}

function setOrRemoveAttr(root: HTMLElement, name: string, enabled: boolean) {
    if (enabled) {
        if (root.getAttribute(name) !== "true") root.setAttribute(name, "true");
    } else if (root.hasAttribute(name)) {
        root.removeAttribute(name);
    }
}

function clearAllDomAttrs() {
    const root = document.documentElement;
    if (!root) return;
    for (const attr of ALL_DOM_ATTRS) {
        root.removeAttribute(attr);
    }
}

function broadcastLiteState(active: boolean, pauseBackground: boolean) {
    if (lastBroadcastActive === active && lastBroadcastPauseBg === pauseBackground) return;
    lastBroadcastActive = active;
    lastBroadcastPauseBg = pauseBackground;

    window.dispatchEvent(
        new CustomEvent("ewog:litemod-changed", {
            detail: {
                active,
                pauseBackground,
            },
        }),
    );
}

function syncDomAndBroadcast() {
    const root = document.documentElement;

    if (!pluginRunning || !root) {
        clearAllDomAttrs();
        broadcastLiteState(false, false);
        notifyListeners();
        return;
    }

    const active = isLiteActive();
    const sleeping = isSleepActive();
    const s = settings.store;
    const pauseBackground = (active || sleeping) && Boolean(s.pauseBackgroundMedia);

    setOrRemoveAttr(root, DOM_ATTRS.active, active);
    setOrRemoveAttr(root, DOM_ATTRS.noAnim, active && Boolean(s.disableAnimations));
    setOrRemoveAttr(root, DOM_ATTRS.noBlur, active && Boolean(s.disableBlurAndShadows));
    setOrRemoveAttr(root, DOM_ATTRS.noAssets, active && Boolean(s.disableAnimatedAssets));
    setOrRemoveAttr(root, DOM_ATTRS.noRoles, active && Boolean(s.disableRoleStyles));
    setOrRemoveAttr(root, DOM_ATTRS.noGif, active && Boolean(s.disableGifAndEmojiEffects));
    setOrRemoveAttr(root, DOM_ATTRS.noBg, active && Boolean(s.pauseBackgroundMedia));
    setOrRemoveAttr(root, DOM_ATTRS.simple, active && Boolean(s.simplifyLayout));
    setOrRemoveAttr(root, DOM_ATTRS.sleep, sleeping);
    setOrRemoveAttr(root, DOM_ATTRS.scroll, Boolean(s.smoothScrollIsolation));
    setOrRemoveAttr(root, DOM_ATTRS.noFade, Boolean(s.noMessageFade));

    broadcastLiteState(active, pauseBackground);
    notifyListeners();
}

function handleWindowSleepChange(sleeping: boolean) {
    if (!pluginRunning) return;
    windowSleeping = sleeping;
    syncDomAndBroadcast();
}

function handleRunningGamesChange() {
    if (!pluginRunning) return;

    const prevGame = activeGameName;
    const nextGame = detectRunningGame();
    const wasActive = isLiteActive();

    if (prevGame === nextGame) return;

    activeGameName = nextGame;

    const mode = getActivationMode();
    if (mode === "game-only") {
        // Clear any previous manual override whenever a game session starts or ends
        const prevRunning = prevGame !== null;
        const nextRunning = nextGame !== null;
        if (prevRunning !== nextRunning) {
            manualOverride = null;
        }
    }

    const nowActive = isLiteActive();
    syncDomAndBroadcast();

    if (mode === "game-only" && settings.store.gameToast && wasActive !== nowActive) {
        if (nowActive && nextGame) {
            showToast({
                text: t(`LiteMode enabled (Game: ${nextGame})`, `Lite Mod aktif (Oyun: ${nextGame})`),
                variant: "success"
            });
        } else if (!nowActive) {
            showToast({
                text: t("Game closed. LiteMode disabled.", "Oyun kapandı. Lite Mod kapatıldı."),
                variant: "default"
            });
        }
    }
}

function toggleManualLiteMode() {
    const nextActive = !isLiteActive();
    const autoActive = getAutoActiveState();
    manualOverride = nextActive === autoActive ? null : nextActive;

    syncDomAndBroadcast();

    showToast({
        text: nextActive
            ? t("LiteMode: On", "Lite Mod: Aktif")
            : t("LiteMode: Off", "Lite Mod: Kapalı"),
        variant: nextActive ? "success" : "default",
    });
}

function setActivationMode(mode: ActivationMode) {
    manualOverride = null;
    if (settings.store.activationMode !== mode) {
        settings.store.activationMode = mode;
    }
    syncDomAndBroadcast();
}

function onActivationModeSettingChange() {
    if (!pluginRunning) return;
    manualOverride = null;
    syncDomAndBroadcast();
}

function onFeatureSettingChange() {
    if (!pluginRunning) return;
    syncDomAndBroadcast();
}

function LiteModIcon({ width = 18, height = 18 }: { width?: number; height?: number }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M13.2 2.5L4.5 13.6H11.4L10.3 21.5L19.5 10.2H12.6L13.2 2.5Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="currentColor"
                fillOpacity="0.18"
            />
        </svg>
    );
}

function LiteModButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number }) {
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    const active = isLiteActive();
    const gameMode = isAutoGameActive();
    const style = {
        "--elitemod-dot-color": gameMode ? "#f59e0b" : "#22c55e",
    } as CSSProperties;

    return (
        <span className={cl("icon-wrap")} style={style}>
            <LiteModIcon width={width} height={height} />
            {active && <span className={cl("dot")} />}
        </span>
    );
}

function LiteModQuickMenu() {
    const lang = useEwogLanguage();
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    const active = isLiteActive();
    const mode = getActivationMode();
    const s = settings.store;

    return (
        <Menu.Menu navId="vc-elitemod-menu" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuGroup label={t("LiteMode · Performance", "LiteMode · Performans", lang)}>
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-toggle-active"
                    label={
                        activeGameName
                            ? t(`LiteMode Active (Game: ${activeGameName})`, `Lite Mod Aktif (Oyun: ${activeGameName})`, lang)
                            : t("LiteMode Active", "Lite Mod Aktif", lang)
                    }
                    checked={active}
                    action={toggleManualLiteMode}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-game-only"
                    label={t("Auto-Enable While Gaming Only", "Sadece Oyundayken Otomatik", lang)}
                    checked={mode === "game-only"}
                    action={() => {
                        const nextMode: ActivationMode =
                            mode === "game-only" ? "always" : "game-only";
                        setActivationMode(nextMode);
                        showToast({
                            text:
                                nextMode === "game-only"
                                    ? t("LiteMode: Auto-enable while playing games", "Lite Mod: Yalnızca oyun açıkken otomatik", lang)
                                    : t("LiteMode: Always active", "Lite Mod: Her zaman aktif", lang),
                            variant: "success",
                        });
                    }}
                />
            </Menu.MenuGroup>

            <Menu.MenuSeparator />

            <Menu.MenuGroup label={t("Disable Heavy Visual Effects", "Kaynak Tüketen Efektleri Kapat", lang)}>
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-anim"
                    label={t("Animations", "Animasyonlar", lang)}
                    checked={Boolean(s.disableAnimations)}
                    action={() => {
                        s.disableAnimations = !s.disableAnimations;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-blur"
                    label={t("Blur and Shadows", "Bulanıklık ve Gölgeler", lang)}
                    checked={Boolean(s.disableBlurAndShadows)}
                    action={() => {
                        s.disableBlurAndShadows = !s.disableBlurAndShadows;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-roles"
                    label={t("Discord Role Styles", "Discord Renk/Rol Stilleri", lang)}
                    checked={Boolean(s.disableRoleStyles)}
                    action={() => {
                        s.disableRoleStyles = !s.disableRoleStyles;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-assets"
                    label={t("Animated Avatars & Profile Effects", "Hareketli Avatarlar", lang)}
                    checked={Boolean(s.disableAnimatedAssets)}
                    action={() => {
                        s.disableAnimatedAssets = !s.disableAnimatedAssets;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-gif"
                    label={t("GIF and Reaction Effects", "GIF ve Tepki Efektleri", lang)}
                    checked={Boolean(s.disableGifAndEmojiEffects)}
                    action={() => {
                        s.disableGifAndEmojiEffects = !s.disableGifAndEmojiEffects;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-bg"
                    label={t("Background Video", "Arka Plan Videosu", lang)}
                    checked={Boolean(s.pauseBackgroundMedia)}
                    action={() => {
                        s.pauseBackgroundMedia = !s.pauseBackgroundMedia;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-simple"
                    label={t("Simplified Interface", "Sadeleştirilmiş Arayüz", lang)}
                    checked={Boolean(s.simplifyLayout)}
                    action={() => {
                        s.simplifyLayout = !s.simplifyLayout;
                    }}
                />
            </Menu.MenuGroup>

            <Menu.MenuSeparator />

            <Menu.MenuGroup label={t("Smart Performance", "Akıllı Performans", lang)}>
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-sleep"
                    label={t("Auto-Sleep in Background", "Arka Planda Otomatik Uyut", lang)}
                    checked={Boolean(s.sleepOnBlur)}
                    action={() => {
                        s.sleepOnBlur = !s.sleepOnBlur;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-scroll"
                    label={t("Smooth Scroll Isolation", "Akıcı Kaydırma İzolasyonu", lang)}
                    checked={Boolean(s.smoothScrollIsolation)}
                    action={() => {
                        s.smoothScrollIsolation = !s.smoothScrollIsolation;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-fade"
                    label={t("Remove Message Fade Transitions", "Mesaj Solma Geçişini Kaldır", lang)}
                    checked={Boolean(s.noMessageFade)}
                    action={() => {
                        s.noMessageFade = !s.noMessageFade;
                    }}
                />
            </Menu.MenuGroup>
        </Menu.Menu>
    );
}

function openLiteModMenu(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    ContextMenuApi.openContextMenu(e, () => <LiteModQuickMenu />);
}

function buildTooltip(lang: EwogLanguage): string {
    const active = isLiteActive();
    const mode = getActivationMode();

    if (active) {
        if (activeGameName) return t(`LiteMode: On (Game: ${activeGameName})`, `Lite Mod: Aktif (Oyun: ${activeGameName})`, lang);
        if (manualOverride === true) return t("LiteMode: On (Manual)", "Lite Mod: Aktif (Elle)", lang);
        return t("LiteMode: On", "Lite Mod: Aktif", lang);
    }

    if (mode === "game-only") return t("LiteMode: Off (Waiting for game)", "Lite Mod: Kapalı (Oyun bekleniyor)", lang);
    return t("LiteMode: Off", "Lite Mod: Kapalı", lang);
}

function LiteModHeaderButton() {
    const lang = useEwogLanguage();
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    if (!settings.store.showHeaderButton) return null;

    const active = isLiteActive();
    const gameMode = isAutoGameActive();
    const tooltip = buildTooltip(lang);

    return (
        <HeaderBarButton
            icon={LiteModButtonIcon}
            tooltip={tooltip}
            aria-label={tooltip}
            selected={active}
            className={classes(cl("header-btn"), active && cl("on"), gameMode && cl("game"))}
            onClick={toggleManualLiteMode}
            onContextMenu={openLiteModMenu}
        />
    );
}

export default definePlugin({
    name: "LiteMode",
    description:
        "Reduces CPU and GPU load for low-end hardware and gaming by disabling animations, blur, shadows, animated avatars, role styles, and background video manually or automatically while in a game.",
    authors: [EwogDevs.OWog],
    tags: ["Appearance", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: false,
    settings,

    headerBarButton: {
        icon: LiteModIcon,
        render: () => <LiteModHeaderButton />,
    },

    flux: {
        RUNNING_GAMES_CHANGE() {
            handleRunningGamesChange();
        },
        CONNECTION_OPEN() {
            handleRunningGamesChange();
        },
    },

    start() {
        pluginRunning = true;
        manualOverride = null;
        activeGameName = detectRunningGame();
        windowSleeping = isWindowSleeping();
        lastBroadcastActive = null;
        lastBroadcastPauseBg = null;

        unsubscribeSleep = subscribeWindowSleep(handleWindowSleepChange);
        RunningGameStore?.addChangeListener?.(handleRunningGamesChange);
        SettingsStore.addChangeListener(
            "plugins.LiteMode.activationMode",
            onActivationModeSettingChange,
        );
        for (const key of SETTINGS_KEYS) {
            if (key === "activationMode") continue;
            SettingsStore.addChangeListener(`plugins.LiteMode.${key}`, onFeatureSettingChange);
        }

        syncDomAndBroadcast();
    },

    stop() {
        pluginRunning = false;
        manualOverride = null;
        activeGameName = null;
        windowSleeping = false;

        if (unsubscribeSleep) {
            unsubscribeSleep();
            unsubscribeSleep = null;
        }
        RunningGameStore?.removeChangeListener?.(handleRunningGamesChange);
        SettingsStore.removeChangeListener(
            "plugins.LiteMode.activationMode",
            onActivationModeSettingChange,
        );
        for (const key of SETTINGS_KEYS) {
            if (key === "activationMode") continue;
            SettingsStore.removeChangeListener(`plugins.LiteMode.${key}`, onFeatureSettingChange);
        }

        clearAllDomAttrs();
        broadcastLiteState(false, false);
        notifyListeners();
    },
});
