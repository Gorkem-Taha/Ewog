import "./style.css";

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
        description: "Lite Mod'un ne zaman devreye gireceğini belirle.",
        options: [
            {
                label: "Her Zaman Aktif (En Düşük Kaynak Kullanımı)",
                value: "always",
                default: true,
            },
            { label: "Yalnızca Oyun Açıkken Otomatik Aktif", value: "game-only" },
            { label: "Yalnızca Üst Çubuktan Elle Açılınca", value: "manual" },
        ],
    },
    showHeaderButton: {
        type: OptionType.BOOLEAN,
        description: "Üst çubukta tek tıkla Lite / Oyun Modu aç-kapa butonu göster.",
        default: true,
    },
    gameToast: {
        type: OptionType.BOOLEAN,
        description: "Oyun algılanınca Lite Mod açılıp kapandığında kısa bildirim göster.",
        default: true,
    },
    disableAnimations: {
        type: OptionType.BOOLEAN,
        description: "Tüm CSS animasyonlarını ve geçiş efektlerini kapat.",
        default: true,
    },
    disableBlurAndShadows: {
        type: OptionType.BOOLEAN,
        description: "Tüm bulanıklık (backdrop-filter/blur) ve gölge efektlerini kapat.",
        default: true,
    },
    disableAnimatedAssets: {
        type: OptionType.BOOLEAN,
        description:
            "Hareketli profil efektlerini, çerçeveleri, afişleri ve rozet parlamalarını kapat.",
        default: true,
    },
    disableRoleStyles: {
        type: OptionType.BOOLEAN,
        description: "Discord'un gelişmiş/gradyan rol renk stillerini ve isim plakalarını kapat.",
        default: true,
    },
    disableGifAndEmojiEffects: {
        type: OptionType.BOOLEAN,
        description: "GIF, çıkartma ve tepki hover/animasyon efektlerini sadeleştir.",
        default: true,
    },
    pauseBackgroundMedia: {
        type: OptionType.BOOLEAN,
        description: "EArkaPlan video/özel duvar kağıdını duraklat ve gizle.",
        default: true,
    },
    simplifyLayout: {
        type: OptionType.BOOLEAN,
        description: "Sohbet, üye listesi ve kenar çubuğunu sadeleştir (düşük GPU/DOM yükü).",
        default: true,
    },
    sleepOnBlur: {
        type: OptionType.BOOLEAN,
        description:
            "Pencere arka plana veya simge durumuna alındığında animasyonları ve arka plan medyasını otomatik uyut.",
        default: true,
    },
    smoothScrollIsolation: {
        type: OptionType.BOOLEAN,
        description:
            "Mesaj listesini tarayıcı katmanında izole et (144 FPS akıcı kaydırma ve düşük bellek).",
        default: true,
    },
    noMessageFade: {
        type: OptionType.BOOLEAN,
        description: "Yeni ve silinen mesajlardaki yavaş solma geçişlerini kaldır.",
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
            return visible.name || "Oyun";
        }
        const running = RunningGameStore?.getRunningGames?.();
        if (Array.isArray(running) && running.length > 0) {
            const candidate =
                running.find(g => !g.hidden && !g.isLauncher) ??
                running.find(g => !g.isLauncher);
            if (candidate) return candidate.name || "Oyun";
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
            showToast({ text: `Lite Mod aktif (Oyun: ${nextGame})`, variant: "success" });
        } else if (!nowActive) {
            showToast({ text: "Oyun kapandı — Lite Mod kapatıldı", variant: "default" });
        }
    }
}

function toggleManualLiteMode() {
    const nextActive = !isLiteActive();
    const autoActive = getAutoActiveState();
    manualOverride = nextActive === autoActive ? null : nextActive;

    syncDomAndBroadcast();

    showToast({
        text: nextActive ? "Lite Mod: Aktif" : "Lite Mod: Kapalı",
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
            <Menu.MenuGroup label="ELiteMod · Performans">
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-toggle-active"
                    label={
                        activeGameName
                            ? `Lite Mod Aktif (Oyun: ${activeGameName})`
                            : "Lite Mod Aktif"
                    }
                    checked={active}
                    action={toggleManualLiteMode}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-game-only"
                    label="Sadece Oyundayken Otomatik"
                    checked={mode === "game-only"}
                    action={() => {
                        const nextMode: ActivationMode =
                            mode === "game-only" ? "always" : "game-only";
                        setActivationMode(nextMode);
                        showToast({
                            text:
                                nextMode === "game-only"
                                    ? "Lite Mod: Yalnızca oyun açıkken otomatik"
                                    : "Lite Mod: Her zaman aktif",
                            variant: "success",
                        });
                    }}
                />
            </Menu.MenuGroup>

            <Menu.MenuSeparator />

            <Menu.MenuGroup label="Kaynak Tüketen Efektleri Kapat">
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-anim"
                    label="Animasyonlar"
                    checked={Boolean(s.disableAnimations)}
                    action={() => {
                        s.disableAnimations = !s.disableAnimations;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-blur"
                    label="Bulanıklık ve Gölgeler"
                    checked={Boolean(s.disableBlurAndShadows)}
                    action={() => {
                        s.disableBlurAndShadows = !s.disableBlurAndShadows;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-roles"
                    label="Discord Renk/Rol Stilleri"
                    checked={Boolean(s.disableRoleStyles)}
                    action={() => {
                        s.disableRoleStyles = !s.disableRoleStyles;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-assets"
                    label="Hareketli Avatarlar"
                    checked={Boolean(s.disableAnimatedAssets)}
                    action={() => {
                        s.disableAnimatedAssets = !s.disableAnimatedAssets;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-gif"
                    label="GIF ve Tepki Efektleri"
                    checked={Boolean(s.disableGifAndEmojiEffects)}
                    action={() => {
                        s.disableGifAndEmojiEffects = !s.disableGifAndEmojiEffects;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-bg"
                    label="Arka Plan Videosu"
                    checked={Boolean(s.pauseBackgroundMedia)}
                    action={() => {
                        s.pauseBackgroundMedia = !s.pauseBackgroundMedia;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-simple"
                    label="Sadeleştirilmiş Arayüz"
                    checked={Boolean(s.simplifyLayout)}
                    action={() => {
                        s.simplifyLayout = !s.simplifyLayout;
                    }}
                />
            </Menu.MenuGroup>

            <Menu.MenuSeparator />

            <Menu.MenuGroup label="Akıllı Performans">
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-sleep"
                    label="Arka Planda Otomatik Uyut"
                    checked={Boolean(s.sleepOnBlur)}
                    action={() => {
                        s.sleepOnBlur = !s.sleepOnBlur;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-scroll"
                    label="Akıcı Kaydırma İzolasyonu"
                    checked={Boolean(s.smoothScrollIsolation)}
                    action={() => {
                        s.smoothScrollIsolation = !s.smoothScrollIsolation;
                    }}
                />
                <Menu.MenuCheckboxItem
                    id="vc-elitemod-no-fade"
                    label="Mesaj Solma Geçişini Kaldır"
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

function buildTooltip(): string {
    const active = isLiteActive();
    const mode = getActivationMode();

    if (active) {
        if (activeGameName) return `Lite Mod: Aktif (Oyun: ${activeGameName})`;
        if (manualOverride === true) return "Lite Mod: Aktif (Elle)";
        return "Lite Mod: Aktif";
    }

    if (mode === "game-only") return "Lite Mod: Kapalı (Oyun bekleniyor)";
    return "Lite Mod: Kapalı";
}

function LiteModHeaderButton() {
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
    const tooltip = buildTooltip();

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
    name: "ELiteMod",
    description:
        "Düşük donanımlı bilgisayarlar ve oyun sırası için Discord'un animasyon, bulanıklık, gölge, hareketli avatar, rol stili ve arka plan video gibi kaynak tüketen tüm efektlerini tek tek veya oyundayken otomatik kapatır.",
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
            "plugins.ELiteMod.activationMode",
            onActivationModeSettingChange,
        );
        for (const key of SETTINGS_KEYS) {
            if (key === "activationMode") continue;
            SettingsStore.addChangeListener(`plugins.ELiteMod.${key}`, onFeatureSettingChange);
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
            "plugins.ELiteMod.activationMode",
            onActivationModeSettingChange,
        );
        for (const key of SETTINGS_KEYS) {
            if (key === "activationMode") continue;
            SettingsStore.removeChangeListener(`plugins.ELiteMod.${key}`, onFeatureSettingChange);
        }

        clearAllDomAttrs();
        broadcastLiteState(false, false);
        notifyListeners();
    },
});
