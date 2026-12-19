import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { createRoot, ReactDOM, useEffect, useRef, useState } from "@webpack/common";
import type { CSSProperties, MouseEvent as ReactMouseEvent, RefObject } from "react";
import type { Root } from "react-dom/client";

import { type AudioFocusSource, audioSpectrumBus, resetAudioSpectrumBus } from "./bus";
import {
    type AudioFocusMode,
    type CaptureMode,
    type ColorMode,
    DEFAULT_CUSTOM_PRIMARY,
    DEFAULT_CUSTOM_SECONDARY,
    type FrameRateOption,
    normalizeFrameRate,
    normalizeHexColor,
    VisualizerOverlay,
    type VisualStyle
} from "./VisualizerOverlay";

const cl = classNameFactory("ewog-av-");
const PORTAL_ELEMENT_ID = "ewog-av-root";
const POPOVER_WIDTH = 286;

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
    audioFocus: {
        type: OptionType.SELECT,
        description: "Smart Focus isolates playing music/media (excluding Discord voice on Linux) and automatically switches to voice speakers when no music is playing.",
        options: [
            { label: "Smart Focus (Music → Voice)", value: "smart", default: true },
            { label: "Music / Media Only", value: "music" },
            { label: "All System Audio", value: "all" }
        ]
    },
    visualStyle: {
        type: OptionType.SELECT,
        description: "Animation style for window edges, dock, and player card.",
        options: [
            { label: "Wave + Edge Glow", value: "wave", default: true },
            { label: "Pixel LED + Peak Caps", value: "pixel" },
            { label: "Slim Equalizer Bars", value: "bars" },
            { label: "Neon Pulse + Sparks", value: "pulse" },
            { label: "Ambient Edge Halo", value: "ambient" }
        ]
    },
    colorMode: {
        type: OptionType.SELECT,
        description: "Color palette used for audio-reactive animations.",
        options: [
            { label: "Theme Accent", value: "theme", default: true },
            { label: "Match Background / Wallpaper", value: "background" },
            { label: "Custom Colors", value: "custom" },
            { label: "Aurora Gradient", value: "aurora" },
            { label: "Cyber Neon", value: "cyber" },
            { label: "Ember Glow", value: "ember" },
            { label: "Matrix Green", value: "matrix" },
            { label: "Spectrum Rainbow", value: "rainbow" }
        ]
    },
    frameRate: {
        type: OptionType.SELECT,
        description: "Target animation frame rate. Lower FPS reduces CPU and GPU usage.",
        options: [
            { label: "20 FPS (Eco)", value: 20 },
            { label: "24 FPS (Balanced)", value: 24, default: true },
            { label: "30 FPS (Smooth)", value: 30 }
        ]
    },
    customColorPrimary: {
        type: OptionType.STRING,
        description: "Primary custom hex color (used when Color Mode is set to Custom Colors).",
        default: DEFAULT_CUSTOM_PRIMARY
    },
    customColorSecondary: {
        type: OptionType.STRING,
        description: "Secondary custom hex color (used when Color Mode is set to Custom Colors).",
        default: DEFAULT_CUSTOM_SECONDARY
    },
    sizeScale: {
        type: OptionType.SLIDER,
        description: "Animation size and wave reach (%). Lower for a sleeker, smaller footprint.",
        markers: [25, 50, 75, 100, 125, 150, 180],
        default: 75,
        stickToMarkers: false
    },
    edgeSpread: {
        type: OptionType.SLIDER,
        description: "Ambient edge glow spread (%). Set to 0% for crisp animations with zero hazy glow wash.",
        markers: [0, 20, 35, 50, 75, 100],
        default: 35,
        stickToMarkers: false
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
    },
    pauseOnStream: {
        type: OptionType.BOOLEAN,
        description: "Automatically pause audio capture and animations while streaming or watching a live stream.",
        default: true
    }
});

let portalContainer: HTMLDivElement | null = null;
let portalRoot: Root | null = null;

function normalizeCaptureMode(value: unknown): CaptureMode {
    if (value === "system" || value === "rhythmic") return value;
    return "auto";
}

function normalizeAudioFocus(value: unknown): AudioFocusMode {
    if (value === "music" || value === "all") return value;
    return "smart";
}

function normalizeVisualStyle(value: unknown): VisualStyle {
    if (value === "pixel" || value === "bars" || value === "pulse" || value === "ambient") return value;
    return "wave";
}

function normalizeColorMode(value: unknown): ColorMode {
    if (
        value === "background" ||
        value === "custom" ||
        value === "aurora" ||
        value === "cyber" ||
        value === "ember" ||
        value === "matrix" ||
        value === "rainbow"
    ) {
        return value;
    }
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

function StyleGlyph({ style }: { style: VisualStyle; }) {
    switch (style) {
        case "wave":
            return (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                        d="M1.5 10.5C3.2 10.5 3.8 5 5.6 5C7.4 5 8 11 9.8 11C11.6 11 12.2 6.5 14.5 6.5"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case "pixel":
            return (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="2" y="10" width="2.5" height="2.5" fill="currentColor" />
                    <rect x="2" y="6.5" width="2.5" height="2.5" fill="currentColor" opacity="0.75" />
                    <rect x="6.7" y="10" width="2.5" height="2.5" fill="currentColor" />
                    <rect x="6.7" y="6.5" width="2.5" height="2.5" fill="currentColor" />
                    <rect x="6.7" y="3" width="2.5" height="2.5" fill="currentColor" opacity="0.85" />
                    <rect x="11.4" y="10" width="2.5" height="2.5" fill="currentColor" />
                    <rect x="11.4" y="5" width="2.5" height="2.5" fill="currentColor" opacity="0.6" />
                </svg>
            );
        case "bars":
            return (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="2" y="7" width="2.2" height="6" rx="1.1" fill="currentColor" opacity="0.75" />
                    <rect x="6.9" y="3" width="2.2" height="10" rx="1.1" fill="currentColor" />
                    <rect x="11.8" y="5.5" width="2.2" height="7.5" rx="1.1" fill="currentColor" opacity="0.85" />
                </svg>
            );
        case "pulse":
            return (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="3" stroke="currentColor" strokeWidth="1.5" opacity="0.8" />
                    <circle cx="8" cy="8" r="2.1" fill="currentColor" />
                </svg>
            );
        case "ambient":
            return (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.2 2" opacity="0.7" />
                    <circle cx="8" cy="8" r="2.6" fill="currentColor" opacity="0.9" />
                </svg>
            );
    }
}

const STYLE_ITEMS: ReadonlyArray<{ id: VisualStyle; en: string; tr: string; }> = [
    { id: "wave", en: "Wave", tr: "Dalga" },
    { id: "pixel", en: "Pixel", tr: "Piksel" },
    { id: "bars", en: "Bars", tr: "Çubuk" },
    { id: "pulse", en: "Pulse", tr: "Nabız" },
    { id: "ambient", en: "Halo", tr: "Ambi" }
];

const FOCUS_ITEMS: ReadonlyArray<{ id: AudioFocusMode; en: string; tr: string; }> = [
    { id: "smart", en: "Smart", tr: "Akıllı" },
    { id: "music", en: "Music Only", tr: "Sadece Müzik" },
    { id: "all", en: "All Audio", tr: "Tüm Sesler" }
];

const FPS_ITEMS: ReadonlyArray<{ id: FrameRateOption; en: string; tr: string; }> = [
    { id: 20, en: "20 FPS (Eco)", tr: "20 FPS (Eko)" },
    { id: 24, en: "24 FPS (Balanced)", tr: "24 FPS (Dengeli)" },
    { id: 30, en: "30 FPS (Smooth)", tr: "30 FPS (Akıcı)" }
];

const PALETTE_ITEMS: ReadonlyArray<{ id: ColorMode; en: string; tr: string; swatch: string; }> = [
    { id: "theme", en: "Theme", tr: "Tema", swatch: "linear-gradient(135deg, var(--ewog-accent, #9214c4), var(--brand-500, #5865f2))" },
    { id: "background", en: "Wallpaper", tr: "Arka Plan", swatch: "linear-gradient(135deg, var(--etemapaleti-swatch, var(--ewog-accent, #a855f7)), #38bdf8, #f472b6)" },
    { id: "custom", en: "Custom", tr: "Özel", swatch: "" },
    { id: "aurora", en: "Aurora", tr: "Aurora", swatch: "linear-gradient(135deg, #8b5cf6, #38bdf8, #ec4899)" },
    { id: "cyber", en: "Cyber", tr: "Siber", swatch: "linear-gradient(135deg, #f43f5e, #a855f7, #06b6d4)" },
    { id: "ember", en: "Ember", tr: "Kor", swatch: "linear-gradient(135deg, #f59e0b, #f97316, #ef4444)" },
    { id: "matrix", en: "Matrix", tr: "Matrix", swatch: "linear-gradient(135deg, #4ade80, #10b981, #14b8a6)" },
    { id: "rainbow", en: "Rainbow", tr: "Gökkuşağı", swatch: "conic-gradient(from 0deg, #ef4444, #f59e0b, #22c55e, #38bdf8, #a855f7, #ec4899, #ef4444)" }
];

function HeaderButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const { active } = settings.use(["active"]);
    return (
        <span className={cl("icon-wrap")}>
            <WaveformIcon width={width} height={height} />
            {active && <span className={cl("dot")} />}
        </span>
    );
}

interface PopoverCoords {
    top: number;
    left: number;
}

function AudioVisualizerPopover({
    anchorRef,
    coords,
    onClose
}: {
    anchorRef: RefObject<HTMLDivElement | null>;
    coords: PopoverCoords;
    onClose: () => void;
}) {
    const lang = useEwogLanguage();
    const panelRef = useRef<HTMLDivElement>(null);

    const state = settings.use([
        "active",
        "audioFocus",
        "visualStyle",
        "colorMode",
        "frameRate",
        "customColorPrimary",
        "customColorSecondary",
        "sizeScale",
        "edgeSpread",
        "sensitivity",
        "intensity",
        "showEdgeGlow",
        "showDockWaves",
        "showPlayerBars",
        "syncAuroraShader"
    ]);

    const active = Boolean(state.active);
    const audioFocus = normalizeAudioFocus(state.audioFocus);
    const visualStyle = normalizeVisualStyle(state.visualStyle);
    const colorMode = normalizeColorMode(state.colorMode);
    const frameRate = normalizeFrameRate(state.frameRate);
    const primaryHex = normalizeHexColor(state.customColorPrimary, DEFAULT_CUSTOM_PRIMARY);
    const secondaryHex = normalizeHexColor(state.customColorSecondary, DEFAULT_CUSTOM_SECONDARY);
    const sizeScale = typeof state.sizeScale === "number" ? Math.round(state.sizeScale) : 75;
    const edgeSpread = typeof state.edgeSpread === "number" ? Math.round(state.edgeSpread) : 35;
    const intensity = typeof state.intensity === "number" ? Math.round(state.intensity) : 65;
    const sensitivity = typeof state.sensitivity === "number" ? state.sensitivity : 1.2;

    const [liveFocus, setLiveFocus] = useState<{ source: AudioFocusSource; label: string; }>(() => ({
        source: audioSpectrumBus.focusSource,
        label: audioSpectrumBus.focusLabel
    }));

    useEffect(() => {
        const sync = () => {
            setLiveFocus(prev => {
                if (prev.source === audioSpectrumBus.focusSource && prev.label === audioSpectrumBus.focusLabel) {
                    return prev;
                }
                return {
                    source: audioSpectrumBus.focusSource,
                    label: audioSpectrumBus.focusLabel
                };
            });
        };
        sync();
        const timer = window.setInterval(sync, 600);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        const onMouseDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (anchorRef.current?.contains(target)) return;
            onClose();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("mousedown", onMouseDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("mousedown", onMouseDown, true);
            document.removeEventListener("keydown", onKeyDown, true);
        };
    }, [anchorRef, onClose]);

    const panelStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: `${POPOVER_WIDTH}px`
    };

    const customSwatch = `linear-gradient(135deg, ${primaryHex}, ${secondaryHex})`;

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
            className={cl("popover")}
            style={panelStyle}
            role="dialog"
            aria-label={t("Audio Visualizer Controls", "Ses Görselleştirici Kontrolleri", lang)}
            onMouseDown={e => e.stopPropagation()}
        >
            <div className={cl("pop-header")}>
                <div className={cl("pop-title-group")}>
                    <span className={cl("pop-title-icon")}>
                        <WaveformIcon width={15} height={15} />
                    </span>
                    <span className={cl("pop-title")}>
                        {t("Audio Visualizer", "Ses Görselleştirici", lang)}
                    </span>
                </div>
                <button
                    type="button"
                    className={classes(cl("power-pill"), active && cl("power-on"))}
                    onClick={() => {
                        settings.store.active = !active;
                    }}
                    aria-pressed={active}
                >
                    <span className={cl("power-dot")} />
                    <span>{active ? t("On", "Açık", lang) : t("Off", "Kapalı", lang)}</span>
                </button>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("pop-label-row")}>
                    <span className={cl("pop-label")}>
                        {t("Audio Focus", "Ses Odağı", lang)}
                    </span>
                    <span className={classes(cl("focus-badge"), liveFocus.source === "music" && cl("focus-music"), liveFocus.source === "voice" && cl("focus-voice"))}>
                        <span className={cl("focus-dot")} />
                        <span>
                            {!active
                                ? t("Paused", "Duraklatıldı", lang)
                                : liveFocus.source === "music"
                                    ? (liveFocus.label || t("Music", "Müzik", lang))
                                    : liveFocus.source === "voice"
                                        ? t("Voice", "Sesli Sohbet", lang)
                                        : liveFocus.source === "system"
                                            ? t("All Audio", "Tüm Ses", lang)
                                            : liveFocus.source === "rhythmic"
                                                ? t("Rhythmic", "Ritmik", lang)
                                                : t("Standby", "Beklemede", lang)}
                        </span>
                    </span>
                </div>
                <div className={cl("focus-grid")}>
                    {FOCUS_ITEMS.map(item => {
                        const selected = audioFocus === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={classes(cl("surface-chip"), selected && cl("selected"))}
                                onClick={() => {
                                    settings.store.audioFocus = item.id;
                                }}
                                aria-pressed={selected}
                            >
                                {t(item.en, item.tr, lang)}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("pop-label")}>
                    {t("Animation Style", "Animasyon Stili", lang)}
                </div>
                <div className={cl("style-grid")}>
                    {STYLE_ITEMS.map(item => {
                        const selected = visualStyle === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={classes(cl("style-chip"), selected && cl("selected"))}
                                onClick={() => {
                                    settings.store.visualStyle = item.id;
                                    if (!active) settings.store.active = true;
                                }}
                                aria-pressed={selected}
                            >
                                <StyleGlyph style={item.id} />
                                <span>{t(item.en, item.tr, lang)}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("pop-label")}>
                    {t("Color Palette", "Renk Paleti", lang)}
                </div>
                <div className={cl("palette-grid")}>
                    {PALETTE_ITEMS.map(item => {
                        const selected = colorMode === item.id;
                        const bg = item.id === "custom" ? customSwatch : item.swatch;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={classes(cl("palette-chip"), selected && cl("selected"))}
                                onClick={() => {
                                    settings.store.colorMode = item.id;
                                }}
                                aria-pressed={selected}
                                title={t(item.en, item.tr, lang)}
                            >
                                <span className={cl("swatch")} style={{ background: bg }} />
                                <span className={cl("palette-name")}>{t(item.en, item.tr, lang)}</span>
                            </button>
                        );
                    })}
                </div>

                <div className={cl("custom-colors")}>
                    <label className={cl("color-picker-pill")}>
                        <input
                            type="color"
                            className={cl("color-input")}
                            value={primaryHex}
                            onChange={e => {
                                settings.store.customColorPrimary = normalizeHexColor(e.target.value, DEFAULT_CUSTOM_PRIMARY);
                                settings.store.colorMode = "custom";
                            }}
                        />
                        <span className={cl("color-dot")} style={{ backgroundColor: primaryHex }} />
                        <span className={cl("color-meta")}>
                            <span className={cl("color-caption")}>{t("Color 1", "Renk 1", lang)}</span>
                            <span className={cl("color-hex")}>{primaryHex.toUpperCase()}</span>
                        </span>
                    </label>

                    <button
                        type="button"
                        className={cl("swap-btn")}
                        title={t("Swap colors", "Renkleri değiştir", lang)}
                        aria-label={t("Swap colors", "Renkleri değiştir", lang)}
                        onClick={() => {
                            settings.store.customColorPrimary = secondaryHex;
                            settings.store.customColorSecondary = primaryHex;
                            settings.store.colorMode = "custom";
                        }}
                    >
                        ⇄
                    </button>

                    <label className={cl("color-picker-pill")}>
                        <input
                            type="color"
                            className={cl("color-input")}
                            value={secondaryHex}
                            onChange={e => {
                                settings.store.customColorSecondary = normalizeHexColor(e.target.value, DEFAULT_CUSTOM_SECONDARY);
                                settings.store.colorMode = "custom";
                            }}
                        />
                        <span className={cl("color-dot")} style={{ backgroundColor: secondaryHex }} />
                        <span className={cl("color-meta")}>
                            <span className={cl("color-caption")}>{t("Color 2", "Renk 2", lang)}</span>
                            <span className={cl("color-hex")}>{secondaryHex.toUpperCase()}</span>
                        </span>
                    </label>
                </div>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("slider-row")}>
                    <div className={cl("slider-head")}>
                        <span>{t("Size / Footprint", "Boyut / Alan", lang)}</span>
                        <span className={cl("slider-val")}>{sizeScale}%</span>
                    </div>
                    <input
                        type="range"
                        className={cl("range")}
                        min={25}
                        max={180}
                        step={5}
                        value={sizeScale}
                        onChange={e => {
                            settings.store.sizeScale = Number(e.target.value);
                        }}
                    />
                </div>

                <div className={cl("slider-row")}>
                    <div className={cl("slider-head")}>
                        <span>{t("Edge Glow Spread", "Kenar Parıltı Yayılımı", lang)}</span>
                        <span className={cl("slider-val")}>{edgeSpread}%</span>
                    </div>
                    <input
                        type="range"
                        className={cl("range")}
                        min={0}
                        max={100}
                        step={5}
                        value={edgeSpread}
                        onChange={e => {
                            settings.store.edgeSpread = Number(e.target.value);
                        }}
                    />
                </div>

                <div className={cl("slider-row")}>
                    <div className={cl("slider-head")}>
                        <span>{t("Brightness", "Parlaklık", lang)}</span>
                        <span className={cl("slider-val")}>{intensity}%</span>
                    </div>
                    <input
                        type="range"
                        className={cl("range")}
                        min={20}
                        max={100}
                        step={5}
                        value={intensity}
                        onChange={e => {
                            settings.store.intensity = Number(e.target.value);
                        }}
                    />
                </div>

                <div className={cl("slider-row")}>
                    <div className={cl("slider-head")}>
                        <span>{t("Sensitivity", "Hassasiyet", lang)}</span>
                        <span className={cl("slider-val")}>{sensitivity.toFixed(1)}x</span>
                    </div>
                    <input
                        type="range"
                        className={cl("range")}
                        min={0.5}
                        max={2.5}
                        step={0.1}
                        value={sensitivity}
                        onChange={e => {
                            settings.store.sensitivity = Number(e.target.value);
                        }}
                    />
                </div>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("pop-label-row")}>
                    <span className={cl("pop-label")}>
                        {t("Frame Rate", "Kare Hızı", lang)}
                    </span>
                    <span className={cl("fps-mode-tag")}>
                        {frameRate === 20
                            ? t("Eco", "Eko", lang)
                            : frameRate === 30
                                ? t("Smooth", "Akıcı", lang)
                                : t("Balanced", "Dengeli", lang)}
                    </span>
                </div>
                <div className={cl("fps-grid")}>
                    {FPS_ITEMS.map(item => {
                        const selected = frameRate === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={classes(cl("surface-chip"), selected && cl("selected"))}
                                onClick={() => {
                                    settings.store.frameRate = item.id;
                                }}
                                aria-pressed={selected}
                                title={t(item.en, item.tr, lang)}
                            >
                                {item.id} FPS
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className={cl("pop-section")}>
                <div className={cl("pop-label")}>
                    {t("Active Surfaces", "Görünüm Alanları", lang)}
                </div>
                <div className={cl("surface-grid")}>
                    <button
                        type="button"
                        className={classes(cl("surface-chip"), state.showEdgeGlow && cl("selected"))}
                        onClick={() => {
                            settings.store.showEdgeGlow = !state.showEdgeGlow;
                        }}
                        aria-pressed={Boolean(state.showEdgeGlow)}
                    >
                        {t("Edges", "Kenarlar", lang)}
                    </button>
                    <button
                        type="button"
                        className={classes(cl("surface-chip"), state.showDockWaves && cl("selected"))}
                        onClick={() => {
                            settings.store.showDockWaves = !state.showDockWaves;
                        }}
                        aria-pressed={Boolean(state.showDockWaves)}
                    >
                        {t("Dock", "Alt Dock", lang)}
                    </button>
                    <button
                        type="button"
                        className={classes(cl("surface-chip"), state.showPlayerBars && cl("selected"))}
                        onClick={() => {
                            settings.store.showPlayerBars = !state.showPlayerBars;
                        }}
                        aria-pressed={Boolean(state.showPlayerBars)}
                    >
                        {t("Music", "Müzik", lang)}
                    </button>
                    <button
                        type="button"
                        className={classes(cl("surface-chip"), state.syncAuroraShader && cl("selected"))}
                        onClick={() => {
                            settings.store.syncAuroraShader = !state.syncAuroraShader;
                        }}
                        aria-pressed={Boolean(state.syncAuroraShader)}
                    >
                        {t("Aurora", "Aurora", lang)}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}

function AudioVisualizerHeaderButton() {
    const lang = useEwogLanguage();
    const { active } = settings.use(["active"]);
    const buttonRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<PopoverCoords>({ top: 44, left: 16 });

    const computeCoords = (el: HTMLElement | null): PopoverCoords => {
        if (!el) return { top: 44, left: Math.max(12, window.innerWidth - POPOVER_WIDTH - 12) };
        const rect = el.getBoundingClientRect();
        const rawLeft = rect.right - POPOVER_WIDTH;
        const clampedLeft = Math.max(12, Math.min(window.innerWidth - POPOVER_WIDTH - 12, rawLeft));
        const clampedTop = Math.max(32, Math.min(window.innerHeight - 540, rect.bottom + 8));
        return { top: Math.round(clampedTop), left: Math.round(clampedLeft) };
    };

    const handleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
        if (e.shiftKey) {
            settings.store.active = !settings.store.active;
            return;
        }
        if (!open) {
            setCoords(computeCoords(e.currentTarget));
        }
        setOpen(prev => !prev);
    };

    const tooltip = active
        ? t(
            "AudioVisualizer: On (Click to customize • Shift+Click to pause)",
            "Ses Görselleştirici: Açık (Özelleştir • Shift+Tık duraklat)",
            lang
        )
        : t(
            "AudioVisualizer: Off (Click to customize • Shift+Click to enable)",
            "Ses Görselleştirici: Kapalı (Özelleştir • Shift+Tık aç)",
            lang
        );

    return (
        <>
            <HeaderBarButton
                ref={buttonRef}
                icon={HeaderButtonIcon}
                tooltip={open ? null : tooltip}
                aria-label={tooltip}
                selected={open || active}
                className={classes(cl("header-btn"), active && cl("on"), open && cl("pop-open"))}
                onClick={handleClick}
            />
            {open && (
                <ErrorBoundary noop>
                    <AudioVisualizerPopover
                        anchorRef={buttonRef}
                        coords={coords}
                        onClose={() => setOpen(false)}
                    />
                </ErrorBoundary>
            )}
        </>
    );
}

function AudioVisualizerRoot() {
    const state = settings.use([
        "active",
        "captureMode",
        "audioFocus",
        "visualStyle",
        "colorMode",
        "frameRate",
        "customColorPrimary",
        "customColorSecondary",
        "sizeScale",
        "edgeSpread",
        "sensitivity",
        "intensity",
        "showEdgeGlow",
        "showDockWaves",
        "showPlayerBars",
        "syncAuroraShader",
        "pauseInGames",
        "pauseOnStream"
    ]);

    return (
        <VisualizerOverlay
            config={{
                active: Boolean(state.active),
                captureMode: normalizeCaptureMode(state.captureMode),
                audioFocus: normalizeAudioFocus(state.audioFocus),
                visualStyle: normalizeVisualStyle(state.visualStyle),
                colorMode: normalizeColorMode(state.colorMode),
                frameRate: normalizeFrameRate(state.frameRate),
                customColorPrimary: normalizeHexColor(state.customColorPrimary, DEFAULT_CUSTOM_PRIMARY),
                customColorSecondary: normalizeHexColor(state.customColorSecondary, DEFAULT_CUSTOM_SECONDARY),
                sizeScale: typeof state.sizeScale === "number" ? state.sizeScale : 75,
                edgeSpread: typeof state.edgeSpread === "number" ? state.edgeSpread : 35,
                sensitivity: typeof state.sensitivity === "number" ? state.sensitivity : 1.2,
                intensity: typeof state.intensity === "number" ? state.intensity : 65,
                showEdgeGlow: Boolean(state.showEdgeGlow),
                showDockWaves: Boolean(state.showDockWaves),
                showPlayerBars: Boolean(state.showPlayerBars),
                syncAuroraShader: Boolean(state.syncAuroraShader),
                pauseInGames: Boolean(state.pauseInGames),
                pauseOnStream: Boolean(state.pauseOnStream)
            }}
        />
    );
}

export default definePlugin({
    name: "AudioVisualizer",
    description: "Cross-platform real-time audio spectrum visualizer with compact Wave, Pixel LED, Bars, Pulse, and Ambient styles, custom color palettes, and live quick customization.",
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
