import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { createRoot } from "@webpack/common";
import type { Root } from "react-dom/client";

import { resetAudioSpectrumBus } from "./bus";
import {
    type CaptureMode,
    type ColorMode,
    VisualizerOverlay,
    type VisualStyle
} from "./VisualizerOverlay";

const cl = classNameFactory("ewog-av-");
const PORTAL_ELEMENT_ID = "ewog-av-root";

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return typeof EwogNative !== "undefined"
        ? (EwogNative.pluginHelpers?.AudioVisualizer as PluginNative<typeof import("./native")> | undefined)
        : undefined;
}

const settings = definePluginSettings({
    active: {
        type: OptionType.BOOLEAN,
        description: "Enable live audio-reactive visualizer animations.",
        default: true
    },
    captureMode: {
        type: OptionType.SELECT,
        description: "Choose how AudioVisualizer acquires audio spectrum data.",
        options: [
            { label: "Auto (System Audio + Rhythmic Fallback)", value: "auto", default: true },
            { label: "System Audio Only", value: "system" },
            { label: "Rhythmic Simulation (Zero Capture)", value: "rhythmic" }
        ]
    },
    visualStyle: {
        type: OptionType.SELECT,
        description: "Visual style for window edge and dock audio animations.",
        options: [
            { label: "Wave + Edge Glow", value: "wave", default: true },
            { label: "Equalizer Bars", value: "bars" },
            { label: "Ambient Edge Halo", value: "ambient" }
        ]
    },
    colorMode: {
        type: OptionType.SELECT,
        description: "Color palette used for audio-reactive glow and waves.",
        options: [
            { label: "Theme Accent", value: "theme", default: true },
            { label: "Aurora Gradient", value: "aurora" },
            { label: "Spectrum Rainbow", value: "rainbow" }
        ]
    },
    sensitivity: {
        type: OptionType.SLIDER,
        description: "Audio reactivity multiplier.",
        markers: [0.5, 0.8, 1.0, 1.2, 1.6, 2.0, 2.5],
        default: 1.2,
        stickToMarkers: false
    },
    intensity: {
        type: OptionType.SLIDER,
        description: "Visual brightness and opacity strength (%).",
        markers: [20, 40, 60, 80, 100],
        default: 65,
        stickToMarkers: false
    },
    showEdgeGlow: {
        type: OptionType.BOOLEAN,
        description: "Animate reactive waves and glow along the app window edges.",
        default: true
    },
    showDockWaves: {
        type: OptionType.BOOLEAN,
        description: "Show bass glow and waves around the bottom Server Dock.",
        default: true
    },
    showPlayerBars: {
        type: OptionType.BOOLEAN,
        description: "Show spectrum waves along the MusicControls player card.",
        default: true
    },
    syncAuroraShader: {
        type: OptionType.BOOLEAN,
        description: "Sync bass energy with CustomBackground's WebGL Aurora shader.",
        default: true
    },
    pauseInGames: {
        type: OptionType.BOOLEAN,
        description: "Automatically pause audio capture and animations while a game is running or LiteMode is active.",
        default: true
    }
});

let portalContainer: HTMLDivElement | null = null;
let portalRoot: Root | null = null;

function normalizeCaptureMode(value: unknown): CaptureMode {
    if (value === "system" || value === "rhythmic") return value;
    return "auto";
}

function normalizeVisualStyle(value: unknown): VisualStyle {
    if (value === "bars" || value === "ambient") return value;
    return "wave";
}

function normalizeColorMode(value: unknown): ColorMode {
    if (value === "aurora" || value === "rainbow") return value;
    return "theme";
}

function WaveformIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2.5" y="9.5" width="2.4" height="5" rx="1.2" fill="currentColor" opacity="0.72" />
            <rect x="6.7" y="6" width="2.4" height="12" rx="1.2" fill="currentColor" opacity="0.88" />
            <rect x="10.8" y="3.5" width="2.4" height="17" rx="1.2" fill="currentColor" />
            <rect x="14.9" y="7" width="2.4" height="10" rx="1.2" fill="currentColor" opacity="0.88" />
            <rect x="19.1" y="10" width="2.4" height="4" rx="1.2" fill="currentColor" opacity="0.72" />
        </svg>
    );
}

function HeaderButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const { active } = settings.use(["active"]);
    return (
        <span className={cl("icon-wrap")}>
            <WaveformIcon width={width} height={height} />
            {active && <span className={cl("dot")} />}
        </span>
    );
}

function AudioVisualizerHeaderButton() {
    const lang = useEwogLanguage();
    const { active } = settings.use(["active"]);

    const tooltip = active
        ? t("AudioVisualizer: On (Click to pause)", "Ses Görselleştirici: Açık (Duraklatmak için tıkla)", lang)
        : t("AudioVisualizer: Off (Click to enable)", "Ses Görselleştirici: Kapalı (Açmak için tıkla)", lang);

    return (
        <HeaderBarButton
            icon={HeaderButtonIcon}
            tooltip={tooltip}
            aria-label={tooltip}
            selected={active}
            className={classes(cl("header-btn"), active && cl("on"))}
            onClick={() => {
                settings.store.active = !settings.store.active;
            }}
        />
    );
}

function AudioVisualizerRoot() {
    const state = settings.use([
        "active",
        "captureMode",
        "visualStyle",
        "colorMode",
        "sensitivity",
        "intensity",
        "showEdgeGlow",
        "showDockWaves",
        "showPlayerBars",
        "syncAuroraShader",
        "pauseInGames"
    ]);

    return (
        <VisualizerOverlay
            config={{
                active: Boolean(state.active),
                captureMode: normalizeCaptureMode(state.captureMode),
                visualStyle: normalizeVisualStyle(state.visualStyle),
                colorMode: normalizeColorMode(state.colorMode),
                sensitivity: typeof state.sensitivity === "number" ? state.sensitivity : 1.2,
                intensity: typeof state.intensity === "number" ? state.intensity : 65,
                showEdgeGlow: Boolean(state.showEdgeGlow),
                showDockWaves: Boolean(state.showDockWaves),
                showPlayerBars: Boolean(state.showPlayerBars),
                syncAuroraShader: Boolean(state.syncAuroraShader),
                pauseInGames: Boolean(state.pauseInGames)
            }}
        />
    );
}

export default definePlugin({
    name: "AudioVisualizer",
    description: "Cross-platform real-time audio spectrum visualizer with window edge waves, Server Dock glow, MusicControls spectrum bars, and WebGL Aurora shader sync.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Appearance"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: WaveformIcon,
        render: () => <AudioVisualizerHeaderButton />
    },

    start() {
        document.getElementById(PORTAL_ELEMENT_ID)?.remove();
        portalContainer = document.createElement("div");
        portalContainer.id = PORTAL_ELEMENT_ID;
        portalContainer.setAttribute("aria-hidden", "true");
        document.body.appendChild(portalContainer);

        portalRoot = createRoot(portalContainer);
        portalRoot.render(
            <ErrorBoundary noop>
                <AudioVisualizerRoot />
            </ErrorBoundary>
        );
    },

    stop() {
        portalRoot?.unmount();
        portalRoot = null;
        portalContainer?.remove();
        portalContainer = null;

        resetAudioSpectrumBus();
        void getNative()?.stopAudioCapture?.().catch(() => {});
    }
});
