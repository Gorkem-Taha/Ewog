import { isLiteBackgroundPaused } from "@userplugins/liteMode";
import { SpotifyStore } from "@userplugins/musicControls.desktop/spotifyStore";
import { getChameleonSwatch } from "@userplugins/themePalette";
import type { PluginNative } from "@utils/types";
import { ApplicationStreamingStore, RunningGameStore, useEffect, useRef, useState } from "@webpack/common";

import { audioSpectrumBus, BAND_COUNT, resetAudioSpectrumBus } from "./bus";
import type { AudioFocusMode, NativeAudioFrame } from "./native";

export type { AudioFocusMode };
export type CaptureMode = "auto" | "system" | "rhythmic";
export type VisualStyle = "wave" | "pixel" | "bars" | "pulse" | "ambient";
export type ColorMode = "theme" | "background" | "custom" | "aurora" | "cyber" | "ember" | "matrix" | "rainbow";
export type FrameRateOption = 20 | 24 | 30;

export const DEFAULT_CUSTOM_PRIMARY = "#a855f7";
export const DEFAULT_CUSTOM_SECONDARY = "#38bdf8";

export interface VisualizerConfig {
    active: boolean;
    captureMode: CaptureMode;
    audioFocus: AudioFocusMode;
    visualStyle: VisualStyle;
    colorMode: ColorMode;
    frameRate: FrameRateOption;
    customColorPrimary: string;
    customColorSecondary: string;
    sizeScale: number;
    edgeSpread: number;
    sensitivity: number;
    intensity: number;
    showEdgeGlow: boolean;
    showDockWaves: boolean;
    showPlayerBars: boolean;
    syncAuroraShader: boolean;
    pauseInGames: boolean;
    pauseOnStream: boolean;
}

type Rgb = readonly [number, number, number];

interface PaletteTriad {
    primary: Rgb;
    secondary: Rgb;
    tertiary: Rgb;
}

interface RectBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
    radius: number;
}

interface SparkParticle {
    active: boolean;
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    maxLife: number;
    size: number;
    colorT: number;
}

interface LayoutCache {
    dock: RectBox | null;
    player: RectBox | null;
    theme: PaletteTriad;
    bgTarget: PaletteTriad;
    bgCurrent: PaletteTriad;
    musicPlaying: boolean;
    lastRectAt: number;
    lastBgSampleAt: number;
    lastMusicAt: number;
}

const MAX_DPR = 1;
const RECT_REFRESH_MS = 1500;
const BG_SAMPLE_MS = 1800;
const BG_SAMPLE_SIZE = 24;
const MUSIC_CHECK_MS = 450;
const SILENCE_EPSILON = 0.008;
const SILENCE_SLEEP_AFTER_MS = 800;
const SILENCE_POLL_MS = 200;
const MAX_SPARKS = 24;
const MAX_BATCH_SLOTS = 256;

// Reusable scratch buffers for batched peak caps & reflections (zero per-frame allocations)
const scratchPeakPos = new Float32Array(MAX_BATCH_SLOTS);
const scratchPeakVal = new Float32Array(MAX_BATCH_SLOTS);
const scratchReflPos = new Float32Array(MAX_BATCH_SLOTS);
const scratchReflVal = new Float32Array(MAX_BATCH_SLOTS);

export function normalizeFrameRate(value: unknown): FrameRateOption {
    const num = Number(value);
    if (num === 20 || num === 30) return num;
    return 24;
}

function getFrameIntervalMs(fps: FrameRateOption): number {
    if (fps === 20) return 49;
    if (fps === 24) return 41;
    return 32;
}

const AURORA_BG_PALETTES: Readonly<Record<string, PaletteTriad>> = {
    owog: {
        primary: [168, 85, 247],
        secondary: [236, 72, 153],
        tertiary: [99, 102, 241]
    },
    northern: {
        primary: [46, 214, 150],
        secondary: [51, 184, 245],
        tertiary: [138, 92, 240]
    },
    ocean: {
        primary: [46, 173, 250],
        secondary: [20, 189, 173],
        tertiary: [56, 92, 224]
    },
    sunset: {
        primary: [250, 133, 56],
        secondary: [242, 61, 107],
        tertiary: [173, 61, 194]
    }
};

const DEFAULT_ACCENT: Rgb = [146, 20, 196]; // #9214c4
const DEFAULT_CUSTOM_PRIMARY_RGB: Rgb = [168, 85, 247]; // #a855f7
const DEFAULT_CUSTOM_SECONDARY_RGB: Rgb = [56, 189, 248]; // #38bdf8

const PRESET_PALETTES: Readonly<Record<"aurora" | "cyber" | "ember" | "matrix", readonly [Rgb, Rgb, Rgb]>> = {
    aurora: [
        [139, 92, 246], // #8b5cf6
        [56, 189, 248], // #38bdf8
        [236, 72, 153] // #ec4899
    ],
    cyber: [
        [244, 63, 94], // #f43f5e
        [168, 85, 247], // #a855f7
        [6, 182, 212] // #06b6d4
    ],
    ember: [
        [245, 158, 11], // #f59e0b
        [249, 115, 22], // #f97316
        [239, 68, 68] // #ef4444
    ],
    matrix: [
        [74, 222, 128], // #4ade80
        [16, 185, 129], // #10b981
        [20, 184, 166] // #14b8a6
    ]
};

const WIN_FFT_SIZE = 512;
const WIN_BIN_COUNT = WIN_FFT_SIZE >> 1; // 256
const WIN_BAND_EDGES = new Float32Array(BAND_COUNT + 1);

(() => {
    const minBin = 1;
    const maxBin = WIN_BIN_COUNT - 1;
    const ratio = maxBin / minBin;
    for (let i = 0; i <= BAND_COUNT; i++) {
        WIN_BAND_EDGES[i] = minBin * Math.pow(ratio, i / BAND_COUNT);
    }
})();

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return typeof EwogNative !== "undefined"
        ? (EwogNative.pluginHelpers?.AudioVisualizer as PluginNative<typeof import("./native")> | undefined)
        : undefined;
}

export function normalizeHexColor(raw: unknown, fallback: string): string {
    if (typeof raw !== "string") return fallback;
    const trimmed = raw.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
        const r = trimmed[1];
        const g = trimmed[2];
        const b = trimmed[3];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
}

function clamp01(value: number): number {
    if (value <= 0) return 0;
    if (value >= 1) return 1;
    return value;
}

function sampleSpectrum(arr: Float32Array, normPos: number): number {
    const pos = clamp01(normPos) * (BAND_COUNT - 1);
    const lo = Math.floor(pos);
    const hi = lo + 1 < BAND_COUNT ? lo + 1 : lo;
    const frac = pos - lo;
    return arr[lo] + (arr[hi] - arr[lo]) * frac;
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
    return [
        Math.round(lerp(a[0], b[0], t)),
        Math.round(lerp(a[1], b[1], t)),
        Math.round(lerp(a[2], b[2], t))
    ];
}

function brightenRgb(rgb: Rgb, factor: number): Rgb {
    return [
        Math.min(255, Math.round(rgb[0] + (255 - rgb[0]) * factor)),
        Math.min(255, Math.round(rgb[1] + (255 - rgb[1]) * factor)),
        Math.min(255, Math.round(rgb[2] + (255 - rgb[2]) * factor))
    ];
}

function detectRunningGame(): boolean {
    try {
        const visible = RunningGameStore?.getVisibleGame?.();
        if (visible && !visible.isLauncher) return true;
        const running = RunningGameStore?.getRunningGames?.();
        if (Array.isArray(running) && running.length > 0) {
            return running.some(g => !g.isLauncher);
        }
    } catch {
        // Store may not be hydrated yet
    }
    return false;
}

function checkMusicPlaying(): boolean {
    try {
        if (SpotifyStore?.isPlaying) return true;
    } catch {
        // SpotifyStore may be unavailable
    }
    const mkWrap = document.querySelector(".ewog-mk-wrap");
    if (!mkWrap) return false;
    return mkWrap.querySelector(".ewog-mk-dot.is-playing") !== null;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
    const hue = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c * 0.5;
    let r = 0;
    let g = 0;
    let b = 0;

    if (hue < 60) {
        r = c;
        g = x;
    } else if (hue < 120) {
        r = x;
        g = c;
    } else if (hue < 180) {
        g = c;
        b = x;
    } else if (hue < 240) {
        g = x;
        b = c;
    } else if (hue < 300) {
        r = x;
        b = c;
    } else {
        r = c;
        b = x;
    }

    return [
        Math.round((r + m) * 255),
        Math.round((g + m) * 255),
        Math.round((b + m) * 255)
    ];
}

function rgbToHsl(rgb: Rgb): [number, number, number] {
    const r = rgb[0] / 255;
    const g = rgb[1] / 255;
    const b = rgb[2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const l = (max + min) * 0.5;
    if (delta === 0) return [0, 0, l];
    const s = delta / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (max === r) {
        h = ((g - b) / delta) % 6;
    } else if (max === g) {
        h = (b - r) / delta + 2;
    } else {
        h = (r - g) / delta + 4;
    }
    return [((h * 60) + 360) % 360, s, l];
}

function parseCssColor(raw: string): Rgb | null {
    const value = raw.trim();
    if (!value) return null;

    if (value.startsWith("#")) {
        const hex = value.slice(1);
        if (hex.length === 3 || hex.length === 4) {
            const r = parseInt(hex[0] + hex[0], 16);
            const g = parseInt(hex[1] + hex[1], 16);
            const b = parseInt(hex[2] + hex[2], 16);
            if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
        } else if (hex.length === 6 || hex.length === 8) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
        }
        return null;
    }

    const rgbMatch = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (rgbMatch) {
        const r = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1]))));
        const g = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2]))));
        const b = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3]))));
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }

    return null;
}

function buildThemePalette(primary: Rgb): PaletteTriad {
    const [h, s, l] = rgbToHsl(primary);
    const sat = Math.max(0.55, Math.min(0.95, s || 0.75));
    const lit = Math.max(0.46, Math.min(0.66, l));
    return {
        primary,
        secondary: hslToRgb(h + 34, sat, Math.min(0.68, lit + 0.08)),
        tertiary: hslToRgb(h - 28, sat, Math.min(0.72, lit + 0.12))
    };
}

function buildCustomPalette(primaryHex: string, secondaryHex: string): PaletteTriad {
    const primary = parseCssColor(primaryHex) ?? DEFAULT_CUSTOM_PRIMARY_RGB;
    const tertiary = parseCssColor(secondaryHex) ?? DEFAULT_CUSTOM_SECONDARY_RGB;
    const secondary = mixRgb(primary, tertiary, 0.5);
    return { primary, secondary, tertiary };
}

function readThemePalette(): PaletteTriad {
    try {
        const style = getComputedStyle(document.documentElement);
        const accent =
            parseCssColor(style.getPropertyValue("--ewog-accent")) ??
            parseCssColor(style.getPropertyValue("--main-color")) ??
            DEFAULT_ACCENT;
        return buildThemePalette(accent);
    } catch {
        return buildThemePalette(DEFAULT_ACCENT);
    }
}

function liftBackgroundRgb(rgb: Rgb): Rgb {
    const [h, s, l] = rgbToHsl(rgb);
    if (s < 0.08) {
        // Low-saturation / neutral background: softly lift luminance so it remains visible
        const neutralLit = Math.max(0.5, Math.min(0.76, l + 0.34));
        return hslToRgb(h, Math.max(0.14, s), neutralLit);
    }
    const sat = Math.max(0.42, Math.min(0.92, s * 1.15));
    const lit = Math.max(0.46, Math.min(0.68, l < 0.35 ? l + 0.24 : l));
    return hslToRgb(h, sat, lit);
}

function extractMediaPalette(
    mediaEl: HTMLImageElement | HTMLVideoElement,
    sampleCtx: CanvasRenderingContext2D | null
): PaletteTriad | null {
    if (!sampleCtx) return null;
    if (mediaEl instanceof HTMLImageElement) {
        if (!mediaEl.complete || mediaEl.naturalWidth <= 0 || mediaEl.naturalHeight <= 0) return null;
    } else if (mediaEl.readyState < 2 || mediaEl.videoWidth <= 0 || mediaEl.videoHeight <= 0) {
        return null;
    }

    let data: Uint8ClampedArray;
    try {
        sampleCtx.clearRect(0, 0, BG_SAMPLE_SIZE, BG_SAMPLE_SIZE);
        sampleCtx.drawImage(mediaEl, 0, 0, BG_SAMPLE_SIZE, BG_SAMPLE_SIZE);
        ({ data } = sampleCtx.getImageData(0, 0, BG_SAMPLE_SIZE, BG_SAMPLE_SIZE));
    } catch {
        // Cross-origin image/video without CORS headers taints the canvas
        return null;
    }

    const BUCKETS = 12;
    const weights = new Float64Array(BUCKETS);
    const sumR = new Float64Array(BUCKETS);
    const sumG = new Float64Array(BUCKETS);
    const sumB = new Float64Array(BUCKETS);
    let avgR = 0;
    let avgG = 0;
    let avgB = 0;
    let count = 0;

    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        avgR += r;
        avgG += g;
        avgB += b;
        count++;

        const [h, s, l] = rgbToHsl([r, g, b]);
        if (s < 0.14 || l < 0.06 || l > 0.94) continue;
        const weight = s * (1 - Math.abs(l - 0.5) * 1.35);
        if (weight <= 0.06) continue;

        const idx = Math.floor(h / (360 / BUCKETS)) % BUCKETS;
        weights[idx] += weight;
        sumR[idx] += r * weight;
        sumG[idx] += g * weight;
        sumB[idx] += b * weight;
    }

    const ranked: number[] = [];
    for (let b = 0; b < BUCKETS; b++) {
        if (weights[b] > 0) ranked.push(b);
    }
    ranked.sort((a, b) => weights[b] - weights[a]);

    if (ranked.length === 0) {
        if (count === 0) return null;
        return buildThemePalette(liftBackgroundRgb([
            Math.round(avgR / count),
            Math.round(avgG / count),
            Math.round(avgB / count)
        ]));
    }

    const bucketToRgb = (b: number): Rgb =>
        liftBackgroundRgb([
            Math.round(sumR[b] / weights[b]),
            Math.round(sumG[b] / weights[b]),
            Math.round(sumB[b] / weights[b])
        ]);

    const primaryBucket = ranked[0];
    const primary = bucketToRgb(primaryBucket);

    // Pick a secondary bucket at least 2 hue steps away if strong enough
    let secondaryBucket = -1;
    for (let i = 1; i < ranked.length; i++) {
        const cand = ranked[i];
        const dist = Math.min(
            Math.abs(cand - primaryBucket),
            BUCKETS - Math.abs(cand - primaryBucket)
        );
        if (dist >= 2 && weights[cand] >= weights[primaryBucket] * 0.18) {
            secondaryBucket = cand;
            break;
        }
    }

    if (secondaryBucket < 0) {
        return buildThemePalette(primary);
    }

    const tertiary = bucketToRgb(secondaryBucket);
    const secondary = mixRgb(primary, tertiary, 0.5);
    return { primary, secondary, tertiary };
}

function readBackgroundPalette(sampleCtx: CanvasRenderingContext2D | null, fallbackTheme: PaletteTriad): PaletteTriad {
    // 1. Sample active CustomBackground layer directly (image, video, or Aurora shader)
    const bgLayer = document.getElementById("vc-earkaplan-layer");
    if (bgLayer) {
        const mediaEl = bgLayer.querySelector("video, img");
        if (mediaEl instanceof HTMLVideoElement || mediaEl instanceof HTMLImageElement) {
            const extracted = extractMediaPalette(mediaEl, sampleCtx);
            if (extracted) return extracted;
        }

        if (bgLayer.querySelector(".vc-earkaplan-aurora")) {
            try {
                const raw = localStorage.getItem("ewog_earkaplan_config");
                const parsed = raw ? (JSON.parse(raw) as { auroraPreset?: string; }) : null;
                const preset = parsed?.auroraPreset;
                if (preset && AURORA_BG_PALETTES[preset]) {
                    return AURORA_BG_PALETTES[preset];
                }
            } catch {
                // Ignore invalid storage payload
            }
            return AURORA_BG_PALETTES.owog;
        }
    }

    // 2. Fallback to ThemePalette's Chameleon wallpaper swatch if available
    try {
        const chameleon = parseCssColor(getChameleonSwatch());
        if (chameleon) return buildThemePalette(liftBackgroundRgb(chameleon));
    } catch {
        // Ignore if ThemePalette is unavailable
    }

    // 3. Fallback to computed Discord/theme background color lifted into a luminous triad
    try {
        const rootStyle = getComputedStyle(document.documentElement);
        const bodyStyle = getComputedStyle(document.body);
        const bgColor =
            parseCssColor(rootStyle.getPropertyValue("--background-primary")) ??
            parseCssColor(rootStyle.getPropertyValue("--background-base-lower")) ??
            parseCssColor(bodyStyle.backgroundColor);
        if (bgColor) {
            const [, sat] = rgbToHsl(bgColor);
            if (sat >= 0.12) {
                return buildThemePalette(liftBackgroundRgb(bgColor));
            }
            // Neutral dark Discord background: softly blend lifted surface with theme accent
            const blended = mixRgb(liftBackgroundRgb(bgColor), fallbackTheme.primary, 0.45);
            return buildThemePalette(blended);
        }
    } catch {
        // Ignore style lookup errors
    }

    return fallbackTheme;
}

function lerpTriadInPlace(current: PaletteTriad, target: PaletteTriad, factor: number): PaletteTriad {
    return {
        primary: mixRgb(current.primary, target.primary, factor),
        secondary: mixRgb(current.secondary, target.secondary, factor),
        tertiary: mixRgb(current.tertiary, target.tertiary, factor)
    };
}

function queryVisibleRect(selector: string, fallbackRadius: number): RectBox | null {
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;

    // Skip auto-hidden ServerDock while it is tucked off-screen
    if (selector === ".vc-edock-dock") {
        const wrap = el.closest(".vc-edock-wrap");
        if (wrap?.classList.contains("vc-edock-autohide") && !wrap.classList.contains("vc-edock-revealed")) {
            return null;
        }
    }

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.width < 16 || rect.height < 12) return null;
    if (rect.right < 0 || rect.left > vw || rect.bottom < 0 || rect.top > vh - 2) return null;

    let radius = fallbackRadius;
    try {
        const parsed = parseFloat(getComputedStyle(el).borderRadius);
        if (Number.isFinite(parsed) && parsed >= 0) radius = parsed;
    } catch {
        // Use fallback radius
    }

    return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        radius
    };
}

function sampleTriad(t: number, stops: readonly [Rgb, Rgb, Rgb], phase: number, drift = 0.08): Rgb {
    const shifted = (clamp01(t) + Math.sin(phase * 0.42) * drift + 1) % 1;
    const scaled = shifted * 2;
    if (scaled < 1) {
        return mixRgb(stops[0], stops[1], scaled);
    }
    return mixRgb(stops[1], stops[2], scaled - 1);
}

function sampleColor(
    t: number,
    mode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number
): Rgb {
    const u = clamp01(t);

    if (mode === "rainbow") {
        const hue = (u * 300 + phase * 42) % 360;
        return hslToRgb(hue, 0.88, 0.6);
    }

    if (mode === "aurora" || mode === "cyber" || mode === "ember" || mode === "matrix") {
        return sampleTriad(u, PRESET_PALETTES[mode], phase, 0.1);
    }

    if (mode === "background") {
        const shifted = clamp01(u + Math.sin(phase * 0.35) * 0.05);
        if (shifted < 0.5) {
            return mixRgb(bg.primary, bg.secondary, shifted * 2);
        }
        return mixRgb(bg.secondary, bg.tertiary, (shifted - 0.5) * 2);
    }

    if (mode === "custom") {
        const shifted = clamp01(u + Math.sin(phase * 0.35) * 0.05);
        if (shifted < 0.5) {
            return mixRgb(custom.primary, custom.secondary, shifted * 2);
        }
        return mixRgb(custom.secondary, custom.tertiary, (shifted - 0.5) * 2);
    }

    // Theme mode: blend primary -> secondary -> tertiary
    if (u < 0.5) {
        return mixRgb(theme.primary, theme.secondary, u * 2);
    }
    return mixRgb(theme.secondary, theme.tertiary, (u - 0.5) * 2);
}

function rgba(rgb: Rgb, alpha: number): string {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp01(alpha).toFixed(3)})`;
}

function createMirroredGradient(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alpha: number,
    brighten = 0
): CanvasGradient {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    const cOuter = sampleColor(1, colorMode, theme, bg, custom, phase);
    const cMid = sampleColor(0.5, colorMode, theme, bg, custom, phase);
    const cCenter = sampleColor(0, colorMode, theme, bg, custom, phase);
    const sOuter = rgba(brighten > 0 ? brightenRgb(cOuter, brighten) : cOuter, alpha);
    const sMid = rgba(brighten > 0 ? brightenRgb(cMid, brighten) : cMid, alpha);
    const sCenter = rgba(brighten > 0 ? brightenRgb(cCenter, brighten) : cCenter, alpha);
    grad.addColorStop(0, sOuter);
    grad.addColorStop(0.25, sMid);
    grad.addColorStop(0.5, sCenter);
    grad.addColorStop(0.75, sMid);
    grad.addColorStop(1, sOuter);
    return grad;
}

function createLinearColorGradient(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alpha: number,
    brighten = 0,
    tEnd = 1
): CanvasGradient {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    for (let i = 0; i <= 4; i++) {
        const stop = i * 0.25;
        const rgb = sampleColor(stop * tEnd, colorMode, theme, bg, custom, phase);
        grad.addColorStop(stop, rgba(brighten > 0 ? brightenRgb(rgb, brighten) : rgb, alpha));
    }
    return grad;
}

function createCornerGradient(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    cornerSpan: number,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alpha: number
): CanvasGradient {
    const grad = ctx.createLinearGradient(0, vh, vw, vh);
    const cStart = rgba(sampleColor(0, colorMode, theme, bg, custom, phase), alpha);
    const cEnd = rgba(sampleColor(0.65, colorMode, theme, bg, custom, phase), alpha);
    const leftStop = Math.min(0.49, clamp01((8 + cornerSpan) / Math.max(1, vw)));
    const rightStop = Math.max(0.51, clamp01((vw - 8 - cornerSpan) / Math.max(1, vw)));
    grad.addColorStop(0, cStart);
    grad.addColorStop(leftStop, cEnd);
    grad.addColorStop(rightStop, cEnd);
    grad.addColorStop(1, cStart);
    return grad;
}

function appendRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
) {
    const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    if (typeof ctx.roundRect === "function") {
        ctx.roundRect(x, y, w, h, radius);
        return;
    }
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
}

function roundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
) {
    ctx.beginPath();
    appendRoundedRect(ctx, x, y, w, h, r);
}

function fillRhythmicTarget(out: Float32Array, timeSec: number, playing: boolean) {
    if (!playing) {
        out.fill(0);
        return;
    }

    const beatPos = (timeSec * 2.04) % 1;
    const halfBeatPos = (timeSec * 4.08) % 1;
    const kick = Math.exp(-beatPos * 7.5);
    const offKick = Math.exp(-((beatPos + 0.5) % 1) * 9.5) * 0.55;
    const snare = Math.exp(-((timeSec * 1.02 + 0.5) % 1) * 10.0) * 0.72;
    const hihat = Math.exp(-halfBeatPos * 14.0) * 0.42;
    const phraseMod = 0.72 + 0.28 * Math.sin(timeSec * 0.55);

    for (let i = 0; i < BAND_COUNT; i++) {
        const norm = i / (BAND_COUNT - 1);
        const bassWeight = Math.max(0, 1 - norm * 3.2);
        const midWeight = Math.exp(-Math.pow((norm - 0.44) / 0.24, 2));
        const highWeight = Math.max(0, (norm - 0.45) * 1.75);

        const wave1 = 0.5 + 0.5 * Math.sin(timeSec * (3.1 + i * 0.27) + i * 0.65);
        const wave2 = 0.5 + 0.5 * Math.cos(timeSec * (5.2 - i * 0.14) + i * 1.12);

        const value =
            bassWeight * (0.28 + kick * 0.58 + offKick * 0.24) +
            midWeight * (0.16 + snare * 0.48 + wave1 * 0.34) +
            highWeight * (0.08 + hihat * 0.44 + wave2 * 0.28);

        out[i] = clamp01(value * phraseMod);
    }
}

function applySoftKneeSensitivity(raw: number, sensitivity: number): number {
    const scaled = raw * sensitivity;
    if (scaled <= 0) return 0;
    if (scaled <= 0.84) return scaled;
    return clamp01(0.84 + 0.16 * Math.tanh((scaled - 0.84) / 0.36));
}

function createSparkPool(): SparkParticle[] {
    const pool: SparkParticle[] = [];
    for (let i = 0; i < MAX_SPARKS; i++) {
        pool.push({
            active: false,
            x: 0,
            y: 0,
            vx: 0,
            vy: 0,
            life: 0,
            maxLife: 1,
            size: 2,
            colorT: 0.5
        });
    }
    return pool;
}

function spawnSpark(
    pool: SparkParticle[],
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    colorT: number,
    maxLife: number
) {
    for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        if (!p.active) {
            p.active = true;
            p.x = x;
            p.y = y;
            p.vx = vx;
            p.vy = vy;
            p.life = 0;
            p.maxLife = maxLife;
            p.size = size;
            p.colorT = colorT;
            return;
        }
    }
}

function updateAndDrawSparks(
    ctx: CanvasRenderingContext2D,
    pool: SparkParticle[],
    vw: number,
    vh: number,
    dock: RectBox | null,
    showEdgeGlow: boolean,
    showDockWaves: boolean,
    bass: number,
    bassDelta: number,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alphaScale: number,
    sizeScale: number
) {
    // Emit subtle micro-sparks on bass hits without cluttering the screen
    if (bassDelta > 0.045 || (bass > 0.42 && Math.random() < 0.28)) {
        const speedMul = 0.65 + sizeScale * 0.45;
        if (showEdgeGlow) {
            const fromRight = Math.random() > 0.5;
            const sy = vh * (0.14 + Math.random() * 0.72);
            const vx = (fromRight ? -1 : 1) * (0.45 + Math.random() * 0.9) * speedMul;
            const vy = (Math.random() - 0.5) * 0.55;
            spawnSpark(
                pool,
                fromRight ? vw - 3 : 3,
                sy,
                vx,
                vy,
                (1.5 + Math.random() * 1.4) * Math.min(1.3, sizeScale),
                1 - sy / Math.max(1, vh),
                20 + Math.random() * 16
            );
        }

        if (showDockWaves && dock && Math.random() < 0.65) {
            const sx = dock.left + 12 + Math.random() * Math.max(12, dock.width - 24);
            spawnSpark(
                pool,
                sx,
                dock.top - 1,
                (Math.random() - 0.5) * 0.45,
                -(0.45 + Math.random() * 0.75) * speedMul,
                (1.4 + Math.random() * 1.2) * Math.min(1.25, sizeScale),
                Math.abs((sx - dock.left) / Math.max(1, dock.width) * 2 - 1),
                16 + Math.random() * 14
            );
        }
    }

    for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        if (!p.active) continue;

        p.life += 1;
        if (p.life >= p.maxLife) {
            p.active = false;
            continue;
        }

        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.95;
        p.vy *= 0.95;

        const progress = p.life / p.maxLife;
        const fade = Math.sin(progress * Math.PI);
        const col = sampleColor(p.colorT, colorMode, theme, bg, custom, phase);
        const coreCol = brightenRgb(col, 0.45);
        const a = clamp01(fade * 0.85 * alphaScale);

        ctx.fillStyle = rgba(col, a * 0.42);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 2.1, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = rgba(coreCol, a);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
    }
}

function drawEdgeGlow(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    bars: Float32Array,
    peaks: Float32Array,
    bass: number,
    mid: number,
    treble: number,
    energy: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alphaScale: number,
    sizeScale: number,
    spreadScale: number
) {
    const cBass = sampleColor(0.12, colorMode, theme, bg, custom, phase);
    const cMid = sampleColor(0.5, colorMode, theme, bg, custom, phase);
    const cTreble = sampleColor(0.88, colorMode, theme, bg, custom, phase);

    // 1. Sleek, user-controllable AmbiLight border wash (0% spread = zero hazy wash on non-ambient styles)
    const isAmbient = style === "ambient";
    const drawWash = isAmbient || spreadScale > 0.01;
    if (drawWash) {
        const effSpread = isAmbient ? Math.max(0.28, spreadScale * 1.45) : spreadScale * 1.35;
        const washMul = isAmbient ? 1.0 : style === "pulse" ? 0.58 : 0.48;
        const sideDepth = (isAmbient ? 14 + bass * 38 + energy * 12 : 5 + bass * 20 + energy * 8) * sizeScale * effSpread;
        const tbDepth = (isAmbient ? 11 + (bass * 0.6 + treble * 0.4) * 28 : 4 + (bass * 0.5 + treble * 0.5) * 15) * sizeScale * effSpread;
        const spreadAlphaMul = isAmbient ? 1 : Math.min(1, 0.35 + spreadScale * 0.85);
        const baseAlpha = clamp01((0.1 + bass * 0.28 + energy * 0.1) * alphaScale * washMul * spreadAlphaMul);

        // Left edge wash
        const leftGrad = ctx.createLinearGradient(0, 0, sideDepth, 0);
        leftGrad.addColorStop(0, rgba(cBass, baseAlpha));
        leftGrad.addColorStop(0.45, rgba(cMid, baseAlpha * 0.32));
        leftGrad.addColorStop(1, rgba(cBass, 0));
        ctx.fillStyle = leftGrad;
        ctx.fillRect(0, 0, sideDepth, vh);

        // Right edge wash
        const rightGrad = ctx.createLinearGradient(vw, 0, vw - sideDepth, 0);
        rightGrad.addColorStop(0, rgba(cTreble, baseAlpha));
        rightGrad.addColorStop(0.45, rgba(cMid, baseAlpha * 0.32));
        rightGrad.addColorStop(1, rgba(cTreble, 0));
        ctx.fillStyle = rightGrad;
        ctx.fillRect(vw - sideDepth, 0, sideDepth, vh);

        // Top edge wash
        const topAlpha = clamp01((0.07 + treble * 0.22 + mid * 0.1) * alphaScale * washMul * spreadAlphaMul);
        const topGrad = ctx.createLinearGradient(0, 0, 0, tbDepth);
        topGrad.addColorStop(0, rgba(cTreble, topAlpha));
        topGrad.addColorStop(0.48, rgba(cMid, topAlpha * 0.26));
        topGrad.addColorStop(1, rgba(cTreble, 0));
        ctx.fillStyle = topGrad;
        ctx.fillRect(0, 0, vw, tbDepth);

        // Bottom edge wash
        const botAlpha = clamp01((0.09 + bass * 0.26 + mid * 0.08) * alphaScale * washMul * spreadAlphaMul);
        const botGrad = ctx.createLinearGradient(0, vh, 0, vh - tbDepth);
        botGrad.addColorStop(0, rgba(cBass, botAlpha));
        botGrad.addColorStop(0.45, rgba(cMid, botAlpha * 0.28));
        botGrad.addColorStop(1, rgba(cBass, 0));
        ctx.fillStyle = botGrad;
        ctx.fillRect(0, vh - tbDepth, vw, tbDepth);
    }

    if (isAmbient) {
        // Refined compact corner bass blooms scaled by both size & spread
        const effSpread = Math.max(0.3, spreadScale * 1.4);
        const cornerRadius = Math.min(vw, vh) * (0.09 + bass * 0.07) * sizeScale * effSpread;
        const cornerAlpha = clamp01((0.12 + bass * 0.24) * alphaScale);
        const corners: ReadonlyArray<[number, number, Rgb]> = [
            [0, vh, cBass],
            [vw, vh, cMid],
            [0, 0, cMid],
            [vw, 0, cTreble]
        ];
        for (const [cx, cy, col] of corners) {
            const rad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cornerRadius);
            rad.addColorStop(0, rgba(col, cornerAlpha));
            rad.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = rad;
            ctx.fillRect(
                Math.max(0, cx - cornerRadius),
                Math.max(0, cy - cornerRadius),
                cornerRadius * 2,
                cornerRadius * 2
            );
        }
        return;
    }

    if (style === "pulse") {
        // Ultra-sleek neon breathing border trace along all 4 window edges
        const thickness = (1.4 + bass * 2.1 + energy * 0.8) * Math.max(0.75, Math.min(1.5, sizeScale));
        const glowAlpha = clamp01((0.42 + bass * 0.48) * alphaScale);

        const vertGrad = ctx.createLinearGradient(0, 0, 0, vh);
        vertGrad.addColorStop(0, rgba(cTreble, glowAlpha * 0.78));
        vertGrad.addColorStop(0.5, rgba(cMid, glowAlpha));
        vertGrad.addColorStop(1, rgba(cBass, glowAlpha));

        const horizGrad = ctx.createLinearGradient(0, 0, vw, 0);
        horizGrad.addColorStop(0, rgba(cBass, glowAlpha * 0.82));
        horizGrad.addColorStop(0.5, rgba(cMid, glowAlpha));
        horizGrad.addColorStop(1, rgba(cTreble, glowAlpha * 0.82));

        // Left & right glowing strips
        ctx.fillStyle = vertGrad;
        ctx.fillRect(0, 0, thickness, vh);
        ctx.fillRect(vw - thickness, 0, thickness, vh);

        // Top & bottom glowing strips
        ctx.fillStyle = horizGrad;
        ctx.fillRect(0, 0, vw, thickness * 0.85);
        ctx.fillRect(0, vh - thickness, vw, thickness);

        // Subtle traveling energy nodes along left & right edges
        const travelY = ((phase * 0.24) % 1) * vh;
        const nodeLen = (48 + bass * 56) * sizeScale;
        const drawNode = (x: number, y: number, col: Rgb) => {
            const nGrad = ctx.createLinearGradient(x, y - nodeLen, x, y + nodeLen);
            nGrad.addColorStop(0, rgba(col, 0));
            nGrad.addColorStop(0.5, rgba(brightenRgb(col, 0.35), clamp01(0.9 * alphaScale)));
            nGrad.addColorStop(1, rgba(col, 0));
            ctx.fillStyle = nGrad;
            ctx.fillRect(x, y - nodeLen, thickness * 1.45, nodeLen * 2);
        };
        drawNode(0, travelY, cBass);
        drawNode(vw - thickness * 1.45, vh - travelY, cTreble);
        return;
    }

    if (style === "wave") {
        // Compact sleek bezier frequency wave ribbons along left & right edges
        const maxReach = Math.min(28, Math.max(10, vw * 0.019)) * sizeScale * (0.65 + alphaScale * 0.4);
        const padY = vh * 0.08;
        const usableH = vh - padY * 2;
        const stepY = usableH / (BAND_COUNT - 1);

        const drawSideRibbon = (isRight: boolean) => {
            const edgeX = isRight ? vw : 0;
            const dir = isRight ? -1 : 1;

            const fillGrad = ctx.createLinearGradient(edgeX, padY, edgeX, vh - padY);
            fillGrad.addColorStop(0, rgba(cTreble, 0.26 * alphaScale));
            fillGrad.addColorStop(0.5, rgba(cMid, 0.34 * alphaScale));
            fillGrad.addColorStop(1, rgba(cBass, 0.4 * alphaScale));

            const strokeGrad = ctx.createLinearGradient(edgeX, padY, edgeX, vh - padY);
            strokeGrad.addColorStop(0, rgba(brightenRgb(cTreble, 0.2), 0.82 * alphaScale));
            strokeGrad.addColorStop(0.5, rgba(brightenRgb(cMid, 0.2), 0.9 * alphaScale));
            strokeGrad.addColorStop(1, rgba(brightenRgb(cBass, 0.2), 0.94 * alphaScale));

            ctx.beginPath();
            ctx.moveTo(edgeX, padY);

            let prevX = edgeX;
            let prevY = padY;
            for (let i = 0; i < BAND_COUNT; i++) {
                const bandIdx = BAND_COUNT - 1 - i;
                const y = padY + i * stepY;
                const edgeTaper = Math.sin((i / (BAND_COUNT - 1)) * Math.PI);
                const amp = (1.5 + bars[bandIdx] * maxReach) * (0.24 + 0.76 * edgeTaper);
                const x = edgeX + dir * amp;

                if (i === 0) {
                    ctx.lineTo(x, y);
                } else {
                    const midX = (prevX + x) * 0.5;
                    const midY = (prevY + y) * 0.5;
                    ctx.quadraticCurveTo(prevX, prevY, midX, midY);
                }
                prevX = x;
                prevY = y;
            }
            ctx.lineTo(prevX, prevY);
            ctx.lineTo(edgeX, vh - padY);
            ctx.closePath();

            ctx.fillStyle = fillGrad;
            ctx.fill();

            ctx.lineWidth = 1.45;
            ctx.strokeStyle = strokeGrad;
            ctx.stroke();
        };

        drawSideRibbon(false);
        drawSideRibbon(true);

        // Compact top & bottom horizontal edge shimmer ribbons
        const drawHorizontalShimmer = (isBottom: boolean) => {
            const edgeY = isBottom ? vh : 0;
            const dir = isBottom ? -1 : 1;
            const reach = (isBottom ? 7.5 : 5.5) * sizeScale * (0.6 + alphaScale * 0.45);
            const padX = vw * 0.14;
            const usableW = vw - padX * 2;
            const segCount = 24;
            const stepX = usableW / (segCount - 1);

            ctx.beginPath();
            ctx.moveTo(padX, edgeY);
            let prevX = padX;
            let prevY = edgeY;

            for (let i = 0; i < segCount; i++) {
                const distCenter = Math.abs((i / (segCount - 1)) * 2 - 1);
                const bandIdx = Math.min(BAND_COUNT - 1, Math.floor(distCenter * (BAND_COUNT - 1)));
                const x = padX + i * stepX;
                const taper = Math.sin((i / (segCount - 1)) * Math.PI);
                const boost = isBottom ? bars[bandIdx] * 0.8 + bass * 0.3 : bars[bandIdx] * 0.65 + treble * 0.3;
                const y = edgeY + dir * (0.8 + boost * reach) * taper;

                if (i === 0) {
                    ctx.lineTo(x, y);
                } else {
                    ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
                }
                prevX = x;
                prevY = y;
            }
            ctx.lineTo(prevX, prevY);
            ctx.lineTo(vw - padX, edgeY);
            ctx.closePath();

            const hGrad = ctx.createLinearGradient(padX, edgeY, vw - padX, edgeY);
            hGrad.addColorStop(0, rgba(cTreble, 0.05 * alphaScale));
            hGrad.addColorStop(0.5, rgba(isBottom ? cBass : cMid, 0.28 * alphaScale));
            hGrad.addColorStop(1, rgba(cTreble, 0.05 * alphaScale));
            ctx.fillStyle = hGrad;
            ctx.fill();
        };

        drawHorizontalShimmer(false);
        drawHorizontalShimmer(true);
        return;
    }

    if (style === "pixel") {
        // Dense Retro LED Pixel Matrix + Falling Peak-Hold Pixel Caps along left & right edges (batched)
        const padY = Math.max(22, vh * 0.045);
        const usableH = Math.max(80, vh - padY * 2);
        const cellH = Math.max(3, Math.round(4 * Math.max(0.8, Math.min(1.25, sizeScale))));
        const rowGap = 2;
        const rowStep = cellH + rowGap;
        const rowCount = Math.max(28, Math.min(180, Math.floor(usableH / rowStep)));
        const spanH = rowCount * rowStep - rowGap;
        const startY = padY + (usableH - spanH) * 0.5;
        const endY = startY + spanH;

        const cellW = Math.max(3, Math.round(4 * Math.max(0.75, Math.min(1.35, sizeScale))));
        const cellGap = 2;
        const cellStep = cellW + cellGap;
        const maxCells = Math.max(3, Math.min(10, Math.round(6.4 * sizeScale)));

        let hasBody = false;
        let peakCount = 0;

        ctx.beginPath();
        for (let i = 0; i < rowCount; i++) {
            const normY = rowCount > 1 ? i / (rowCount - 1) : 0.5;
            const distFromMid = Math.abs(normY * 2 - 1);
            const edgeTaper = 0.28 + 0.72 * Math.sin(normY * Math.PI);
            const val = sampleSpectrum(bars, distFromMid) * edgeTaper;
            const peak = sampleSpectrum(peaks, distFromMid) * edgeTaper;
            const litCells = val >= 0.018 ? Math.max(1, Math.min(maxCells, Math.round(val * maxCells))) : 0;
            const peakCell = peak >= 0.055 ? Math.min(maxCells - 1, Math.floor(peak * maxCells)) : -1;

            if (litCells === 0 && peakCell < 0) continue;

            const y = Math.round(startY + i * rowStep);

            if (litCells > 0) {
                hasBody = true;
                for (let c = 0; c < litCells; c++) {
                    const lx = 2 + c * cellStep;
                    const rx = vw - 2 - (c + 1) * cellStep + cellGap;
                    ctx.rect(lx, y, cellW, cellH);
                    ctx.rect(rx, y, cellW, cellH);
                }
            }

            if (peakCell >= litCells && peakCount < MAX_BATCH_SLOTS) {
                scratchPeakPos[peakCount] = y;
                scratchPeakVal[peakCount] = peakCell;
                peakCount++;
            }
        }

        if (hasBody) {
            ctx.fillStyle = createMirroredGradient(
                ctx,
                0,
                startY,
                0,
                endY,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.54 + energy * 0.28) * alphaScale),
                0.08
            );
            ctx.fill();
        }

        if (peakCount > 0) {
            ctx.beginPath();
            for (let p = 0; p < peakCount; p++) {
                const y = scratchPeakPos[p];
                const peakCell = scratchPeakVal[p];
                const lx = 2 + peakCell * cellStep;
                const rx = vw - 2 - (peakCell + 1) * cellStep + cellGap;
                ctx.rect(lx, y, cellW, cellH);
                ctx.rect(rx, y, cellW, cellH);
            }
            ctx.fillStyle = createMirroredGradient(
                ctx,
                0,
                startY,
                0,
                endY,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.9 * alphaScale),
                0.48
            );
            ctx.fill();
        }

        // Dense micro pixel corner accents along bottom left & right (batched)
        const cornerCols = 12;
        const pxSize = Math.max(3, Math.round(3.5 * Math.max(0.8, Math.min(1.25, sizeScale))));
        const pxGap = 2;
        const pxStep = pxSize + pxGap;
        const cornerMaxCells = Math.max(2, Math.min(6, Math.round(4.2 * sizeScale)));
        let hasCorners = false;

        ctx.beginPath();
        for (let i = 0; i < cornerCols; i++) {
            const norm = i / (cornerCols - 1);
            const val = sampleSpectrum(bars, norm * 0.55) * (1 - norm * 0.45);
            const lit = val >= 0.025 ? Math.max(1, Math.min(cornerMaxCells, Math.round(val * cornerMaxCells))) : 0;
            if (lit === 0) continue;
            hasCorners = true;
            const lx = 8 + i * pxStep;
            const rx = vw - 8 - (i + 1) * pxStep + pxGap;
            for (let c = 0; c < lit; c++) {
                const py = vh - 3 - (c + 1) * pxStep + pxGap;
                ctx.rect(lx, py, pxSize, pxSize);
                ctx.rect(rx, py, pxSize, pxSize);
            }
        }
        if (hasCorners) {
            ctx.fillStyle = createCornerGradient(
                ctx,
                vw,
                vh,
                cornerCols * pxStep,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.46 + bass * 0.28) * alphaScale)
            );
            ctx.fill();
        }
        return;
    }

    // "bars" style: dense, sleek symmetrical equalizer bars + peak caps along left & right edges (batched)
    const padY = Math.max(22, vh * 0.045);
    const usableH = Math.max(80, vh - padY * 2);
    const barThick = Math.max(2.4, Math.round(3.4 * Math.max(0.8, Math.min(1.25, sizeScale)) * 2) / 2);
    const barGap = 2.5;
    const barStep = barThick + barGap;
    const barCount = Math.max(30, Math.min(180, Math.floor(usableH / barStep)));
    const spanH = barCount * barStep - barGap;
    const startY = padY + (usableH - spanH) * 0.5;
    const endY = startY + spanH;
    const maxLen = Math.min(28, Math.max(11, vw * 0.019)) * sizeScale * (0.65 + alphaScale * 0.4);
    const barRadius = barThick * 0.5;

    let hasBody = false;
    let peakCount = 0;

    ctx.beginPath();
    for (let i = 0; i < barCount; i++) {
        const normY = barCount > 1 ? i / (barCount - 1) : 0.5;
        const distFromMid = Math.abs(normY * 2 - 1);
        const edgeTaper = 0.28 + 0.72 * Math.sin(normY * Math.PI);
        const val = sampleSpectrum(bars, distFromMid) * edgeTaper;
        const peak = sampleSpectrum(peaks, distFromMid) * edgeTaper;
        if (val < 0.014 && peak < 0.045) continue;

        const y = startY + i * barStep;

        if (val >= 0.014) {
            hasBody = true;
            const len = 2 + val * maxLen;
            appendRoundedRect(ctx, 2, y, len, barThick, barRadius);
            appendRoundedRect(ctx, vw - 2 - len, y, len, barThick, barRadius);
        }

        if (peak > val + 0.04 && peakCount < MAX_BATCH_SLOTS) {
            scratchPeakPos[peakCount] = y;
            scratchPeakVal[peakCount] = 2 + peak * maxLen;
            peakCount++;
        }
    }

    if (hasBody) {
        ctx.fillStyle = createMirroredGradient(
            ctx,
            0,
            startY,
            0,
            endY,
            colorMode,
            theme,
            bg,
            custom,
            phase,
            clamp01((0.52 + energy * 0.34) * alphaScale)
        );
        ctx.fill();
    }

    if (peakCount > 0) {
        ctx.beginPath();
        for (let p = 0; p < peakCount; p++) {
            const y = scratchPeakPos[p];
            const peakOffset = scratchPeakVal[p];
            appendRoundedRect(ctx, 2 + peakOffset + 1.5, y, 2.2, barThick, 1.1);
            appendRoundedRect(ctx, vw - 2 - peakOffset - 3.7, y, 2.2, barThick, 1.1);
        }
        ctx.fillStyle = createMirroredGradient(
            ctx,
            0,
            startY,
            0,
            endY,
            colorMode,
            theme,
            bg,
            custom,
            phase,
            clamp01(0.86 * alphaScale),
            0.45
        );
        ctx.fill();
    }

    // Dense bottom-corner micro equalizer accents (batched)
    const cornerCount = 12;
    const cornerBarW = 3;
    const cornerGap = 2;
    const cornerStep = cornerBarW + cornerGap;
    const cornerMaxH = 13 * sizeScale * (0.65 + alphaScale * 0.4);
    let hasCorners = false;

    ctx.beginPath();
    for (let i = 0; i < cornerCount; i++) {
        const norm = i / (cornerCount - 1);
        const val = sampleSpectrum(bars, norm * 0.55) * (1 - norm * 0.45);
        if (val < 0.02) continue;
        hasCorners = true;
        const h = 2 + val * cornerMaxH;
        const offset = 8 + i * cornerStep;
        appendRoundedRect(ctx, offset, vh - h - 2, cornerBarW, h, 1.5);
        appendRoundedRect(ctx, vw - offset - cornerBarW, vh - h - 2, cornerBarW, h, 1.5);
    }
    if (hasCorners) {
        ctx.fillStyle = createCornerGradient(
            ctx,
            vw,
            vh,
            cornerCount * cornerStep,
            colorMode,
            theme,
            bg,
            custom,
            phase,
            clamp01((0.42 + bass * 0.3) * alphaScale)
        );
        ctx.fill();
    }
}

function drawDockWaves(
    ctx: CanvasRenderingContext2D,
    dock: RectBox,
    bars: Float32Array,
    peaks: Float32Array,
    bass: number,
    energy: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alphaScale: number,
    sizeScale: number,
    spreadScale: number
) {
    const cx = dock.left + dock.width * 0.5;
    const cBass = sampleColor(0.15, colorMode, theme, bg, custom, phase);
    const cMid = sampleColor(0.5, colorMode, theme, bg, custom, phase);
    const cHigh = sampleColor(0.85, colorMode, theme, bg, custom, phase);

    // 1. User-controllable elliptical halo glow beneath & behind the Server Dock
    if (style === "ambient" || spreadScale > 0.01) {
        const effSpread = style === "ambient" ? Math.max(0.35, spreadScale * 1.4) : spreadScale * 1.35;
        const haloRx = dock.width * 0.51 + (10 + bass * 13) * sizeScale * effSpread;
        const haloRy = dock.height * 0.48 + (7 + bass * 9) * sizeScale * effSpread;
        const haloCy = dock.bottom - dock.height * 0.28;
        const haloOpacity = style === "ambient" ? 1 : Math.min(1, 0.3 + spreadScale * 0.9);

        ctx.save();
        ctx.translate(cx, haloCy);
        ctx.scale(1, haloRy / Math.max(1, haloRx));
        const haloGrad = ctx.createRadialGradient(0, 0, haloRx * 0.12, 0, 0, haloRx);
        haloGrad.addColorStop(0, rgba(cBass, clamp01((0.2 + bass * 0.3) * alphaScale * haloOpacity)));
        haloGrad.addColorStop(0.55, rgba(cMid, clamp01((0.1 + energy * 0.16) * alphaScale * haloOpacity)));
        haloGrad.addColorStop(1, rgba(cHigh, 0));
        ctx.fillStyle = haloGrad;
        ctx.beginPath();
        ctx.arc(0, 0, haloRx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // Crisp glowing rim outline around the dock container
    const rimGrad = ctx.createLinearGradient(dock.left, dock.top, dock.right, dock.top);
    rimGrad.addColorStop(0, rgba(cHigh, clamp01((0.22 + energy * 0.36) * alphaScale)));
    rimGrad.addColorStop(0.5, rgba(cBass, clamp01((0.36 + bass * 0.48) * alphaScale)));
    rimGrad.addColorStop(1, rgba(cHigh, clamp01((0.22 + energy * 0.36) * alphaScale)));

    roundedRectPath(
        ctx,
        dock.left - 1,
        dock.top - 1,
        dock.width + 2,
        dock.height + 2,
        dock.radius + 1
    );
    ctx.lineWidth = (style === "pulse" ? 1.5 + bass * 1.6 : 1.15 + bass * 0.9) * Math.max(0.8, Math.min(1.4, sizeScale));
    ctx.strokeStyle = rimGrad;
    ctx.stroke();

    if (style === "ambient") return;

    const innerPad = Math.min(18, dock.width * 0.08);
    const spanLeft = dock.left + innerPad;
    const spanW = Math.max(24, dock.width - innerPad * 2);

    if (style === "pulse") {
        // Sleek breathing glowing laser bar along top & bottom dock edges
        const pulseSpan = spanW * (0.42 + bass * 0.52);
        const startX = cx - pulseSpan * 0.5;
        const lineGrad = ctx.createLinearGradient(startX, dock.top, startX + pulseSpan, dock.top);
        lineGrad.addColorStop(0, rgba(cHigh, 0));
        lineGrad.addColorStop(0.5, rgba(brightenRgb(cBass, 0.4), clamp01((0.65 + bass * 0.35) * alphaScale)));
        lineGrad.addColorStop(1, rgba(cHigh, 0));

        ctx.fillStyle = lineGrad;
        const h = (1.6 + bass * 1.6) * Math.min(1.4, sizeScale);
        ctx.fillRect(startX, dock.top - h - 0.5, pulseSpan, h);
        ctx.fillRect(startX + pulseSpan * 0.12, dock.bottom + 0.5, pulseSpan * 0.76, h * 0.75);
        return;
    }

    if (style === "pixel") {
        // Dense retro LED pixel equalizer columns tightly hugging the full dock width (batched)
        const pxW = 4;
        const colGap = 2;
        const colStep = pxW + colGap;
        const totalCols = Math.max(16, Math.min(120, Math.floor(spanW / colStep)));
        const usedW = totalCols * colStep - colGap;
        const startX = spanLeft + (spanW - usedW) * 0.5;
        const endX = startX + usedW;
        const pxH = Math.max(2, Math.round(2.8 * Math.max(0.75, Math.min(1.3, sizeScale))));
        const pxGap = 1.6;
        const pxStepY = pxH + pxGap;
        const maxCells = Math.max(2, Math.min(8, Math.round(4.8 * sizeScale)));

        let hasBody = false;
        let peakCount = 0;
        let reflCount = 0;

        ctx.beginPath();
        for (let i = 0; i < totalCols; i++) {
            const norm = totalCols > 1 ? i / (totalCols - 1) : 0.5;
            const distCenter = Math.abs(norm * 2 - 1);
            const taper = 0.35 + 0.65 * Math.sin(norm * Math.PI);
            const val = sampleSpectrum(bars, distCenter) * taper;
            const peak = sampleSpectrum(peaks, distCenter) * taper;
            const lit = val >= 0.018 ? Math.max(1, Math.min(maxCells, Math.round(val * maxCells))) : 0;
            const peakIdx = peak >= 0.055 ? Math.min(maxCells - 1, Math.floor(peak * maxCells)) : -1;
            if (lit === 0 && peakIdx < 0) continue;

            const x = Math.round(startX + i * colStep);

            if (lit > 0) {
                hasBody = true;
                for (let c = 0; c < lit; c++) {
                    const y = Math.round(dock.top - 2 - (c + 1) * pxStepY + pxGap);
                    ctx.rect(x, y, pxW, pxH);
                }
                if (reflCount < MAX_BATCH_SLOTS) {
                    scratchReflPos[reflCount] = x;
                    scratchReflVal[reflCount] = Math.max(1, Math.min(2, Math.floor(lit * 0.4)));
                    reflCount++;
                }
            }

            if (peakIdx >= lit && peakCount < MAX_BATCH_SLOTS) {
                scratchPeakPos[peakCount] = x;
                scratchPeakVal[peakCount] = peakIdx;
                peakCount++;
            }
        }

        if (hasBody) {
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.top,
                endX,
                dock.top,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.56 + energy * 0.28) * alphaScale),
                0.08
            );
            ctx.fill();
        }

        if (peakCount > 0) {
            ctx.beginPath();
            for (let p = 0; p < peakCount; p++) {
                const x = scratchPeakPos[p];
                const peakIdx = scratchPeakVal[p];
                const py = Math.round(dock.top - 2 - (peakIdx + 1) * pxStepY + pxGap);
                ctx.rect(x, py, pxW, pxH);
            }
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.top,
                endX,
                dock.top,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.9 * alphaScale),
                0.5
            );
            ctx.fill();
        }

        if (reflCount > 0) {
            ctx.beginPath();
            for (let r = 0; r < reflCount; r++) {
                const x = scratchReflPos[r];
                const cells = scratchReflVal[r];
                for (let c = 0; c < cells; c++) {
                    const by = Math.round(dock.bottom + 2 + c * pxStepY);
                    ctx.rect(x, by, pxW, pxH);
                }
            }
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.bottom,
                endX,
                dock.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.24 * alphaScale)
            );
            ctx.fill();
        }
        return;
    }

    if (style === "bars") {
        const barW = 3;
        const barGap = 2;
        const barStep = barW + barGap;
        const totalBars = Math.max(18, Math.min(140, Math.floor(spanW / barStep)));
        const usedW = totalBars * barStep - barGap;
        const startX = spanLeft + (spanW - usedW) * 0.5;
        const endX = startX + usedW;
        const maxRise = 12.5 * sizeScale * (0.65 + alphaScale * 0.4);
        const barRadius = barW * 0.5;

        let hasBody = false;
        let peakCount = 0;
        let reflCount = 0;

        ctx.beginPath();
        for (let i = 0; i < totalBars; i++) {
            const norm = totalBars > 1 ? i / (totalBars - 1) : 0.5;
            const distCenter = Math.abs(norm * 2 - 1);
            const taper = 0.35 + 0.65 * Math.sin(norm * Math.PI);
            const val = sampleSpectrum(bars, distCenter) * taper;
            const peak = sampleSpectrum(peaks, distCenter) * taper;
            if (val < 0.016 && peak < 0.045) continue;

            const x = startX + i * barStep;

            if (val >= 0.016) {
                hasBody = true;
                const h = 1.8 + val * maxRise;
                appendRoundedRect(ctx, x, dock.top - h - 1, barW, h, barRadius);

                if (reflCount < MAX_BATCH_SLOTS) {
                    scratchReflPos[reflCount] = x;
                    scratchReflVal[reflCount] = Math.max(1.5, h * 0.36);
                    reflCount++;
                }
            }

            if (peak > val + 0.05 && peakCount < MAX_BATCH_SLOTS) {
                scratchPeakPos[peakCount] = x;
                scratchPeakVal[peakCount] = dock.top - (1.8 + peak * maxRise) - 3;
                peakCount++;
            }
        }

        if (hasBody) {
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.top,
                endX,
                dock.top,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.56 + energy * 0.34) * alphaScale)
            );
            ctx.fill();
        }

        if (reflCount > 0) {
            ctx.beginPath();
            for (let r = 0; r < reflCount; r++) {
                appendRoundedRect(ctx, scratchReflPos[r], dock.bottom + 1, barW, scratchReflVal[r], barRadius);
            }
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.bottom,
                endX,
                dock.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.32 + energy * 0.18) * alphaScale)
            );
            ctx.fill();
        }

        if (peakCount > 0) {
            ctx.beginPath();
            for (let p = 0; p < peakCount; p++) {
                appendRoundedRect(ctx, scratchPeakPos[p], scratchPeakVal[p], barW, 1.8, 0.9);
            }
            ctx.fillStyle = createMirroredGradient(
                ctx,
                startX,
                dock.top,
                endX,
                dock.top,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.86 * alphaScale),
                0.45
            );
            ctx.fill();
        }
        return;
    }

    // "wave" style: compact sleek symmetrical wave arc hugging top & bottom dock edges
    const points = 25;
    const stepX = spanW / (points - 1);
    const maxArc = 12 * sizeScale * (0.65 + alphaScale * 0.4);

    const drawDockArc = (baseY: number, dir: -1 | 1, scale: number, opacityMul: number) => {
        ctx.beginPath();
        ctx.moveTo(spanLeft, baseY);

        let prevX = spanLeft;
        let prevY = baseY;
        for (let i = 0; i < points; i++) {
            const norm = i / (points - 1);
            const distCenter = Math.abs(norm * 2 - 1);
            const bandIdx = Math.min(BAND_COUNT - 1, Math.floor(distCenter * (BAND_COUNT - 1)));
            const taper = Math.sin(norm * Math.PI);
            const val = bars[bandIdx];
            const x = spanLeft + i * stepX;
            const y = baseY + dir * (1 + val * maxArc * scale) * taper;

            if (i === 0) {
                ctx.lineTo(x, y);
            } else {
                ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
            }
            prevX = x;
            prevY = y;
        }
        ctx.lineTo(prevX, prevY);
        ctx.lineTo(spanLeft + spanW, baseY);
        ctx.closePath();

        const grad = ctx.createLinearGradient(spanLeft, baseY, spanLeft + spanW, baseY);
        grad.addColorStop(0, rgba(cHigh, 0.12 * alphaScale * opacityMul));
        grad.addColorStop(0.5, rgba(cBass, 0.4 * alphaScale * opacityMul));
        grad.addColorStop(1, rgba(cHigh, 0.12 * alphaScale * opacityMul));
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = 1.3;
        ctx.strokeStyle = rimGrad;
        ctx.stroke();
    };

    drawDockArc(dock.top, -1, 1, 1);
    drawDockArc(dock.bottom, 1, 0.38, 0.65);
}

function drawPlayerCardSpectrum(
    ctx: CanvasRenderingContext2D,
    player: RectBox,
    bars: Float32Array,
    peaks: Float32Array,
    bass: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: PaletteTriad,
    bg: PaletteTriad,
    custom: PaletteTriad,
    phase: number,
    alphaScale: number,
    sizeScale: number,
    spreadScale: number
) {
    ctx.save();
    roundedRectPath(ctx, player.left, player.top, player.width, player.height, player.radius);
    ctx.clip();

    const maxH = Math.max(6, Math.min(player.height * 0.26, 23 * sizeScale));
    const cBass = sampleColor(0.14, colorMode, theme, bg, custom, phase);
    const cMid = sampleColor(0.52, colorMode, theme, bg, custom, phase);
    const cHigh = sampleColor(0.86, colorMode, theme, bg, custom, phase);

    // Subtle bottom bass wash inside the card (respects spreadScale)
    if (style === "ambient" || spreadScale > 0.01) {
        const washOpacity = style === "ambient" ? 1 : Math.min(1, 0.35 + spreadScale * 0.85);
        const washH = maxH * (0.75 + spreadScale * 0.55);
        const washGrad = ctx.createLinearGradient(0, player.bottom, 0, player.bottom - washH);
        washGrad.addColorStop(0, rgba(cBass, clamp01((0.1 + bass * 0.16) * alphaScale * washOpacity)));
        washGrad.addColorStop(1, rgba(cBass, 0));
        ctx.fillStyle = washGrad;
        ctx.fillRect(player.left, player.bottom - washH, player.width, washH);
    }

    if (style === "ambient") {
        ctx.restore();
        return;
    }

    if (style === "pulse") {
        const barW = player.width * (0.28 + bass * 0.68);
        const startX = player.left + (player.width - barW) * 0.5;
        const pGrad = ctx.createLinearGradient(startX, player.bottom, startX + barW, player.bottom);
        pGrad.addColorStop(0, rgba(cBass, 0));
        pGrad.addColorStop(0.5, rgba(brightenRgb(cMid, 0.3), clamp01((0.55 + bass * 0.35) * alphaScale)));
        pGrad.addColorStop(1, rgba(cHigh, 0));
        ctx.fillStyle = pGrad;
        ctx.fillRect(startX, player.bottom - 2.4, barW, 2.4);
        ctx.restore();
        return;
    }

    if (style === "pixel") {
        const padX = 5;
        const availW = Math.max(20, player.width - padX * 2);
        const pxW = 3.5;
        const colGap = 2;
        const colStep = pxW + colGap;
        const colCount = Math.max(18, Math.min(80, Math.floor(availW / colStep)));
        const usedW = colCount * colStep - colGap;
        const startX = player.left + padX + (availW - usedW) * 0.5;
        const endX = startX + usedW;
        const pxH = 2.5;
        const pxGap = 1.5;
        const pxStepY = pxH + pxGap;
        const maxCells = Math.max(2, Math.min(8, Math.floor(maxH / pxStepY)));

        let hasBody = false;
        let peakCount = 0;

        ctx.beginPath();
        for (let i = 0; i < colCount; i++) {
            const norm = colCount > 1 ? i / (colCount - 1) : 0;
            const val = sampleSpectrum(bars, norm);
            const peak = sampleSpectrum(peaks, norm);
            const lit = val >= 0.02 ? Math.max(1, Math.min(maxCells, Math.round(val * maxCells))) : 0;
            const peakIdx = peak >= 0.055 ? Math.min(maxCells - 1, Math.floor(peak * maxCells)) : -1;
            if (lit === 0 && peakIdx < 0) continue;

            const x = Math.round(startX + i * colStep);

            if (lit > 0) {
                hasBody = true;
                for (let c = 0; c < lit; c++) {
                    const y = Math.round(player.bottom - 1 - (c + 1) * pxStepY + pxGap);
                    ctx.rect(x, y, pxW, pxH);
                }
            }

            if (peakIdx >= lit && peakCount < MAX_BATCH_SLOTS) {
                scratchPeakPos[peakCount] = x;
                scratchPeakVal[peakCount] = peakIdx;
                peakCount++;
            }
        }

        if (hasBody) {
            ctx.fillStyle = createLinearColorGradient(
                ctx,
                startX,
                player.bottom,
                endX,
                player.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.38 * alphaScale)
            );
            ctx.fill();
        }

        if (peakCount > 0) {
            ctx.beginPath();
            for (let p = 0; p < peakCount; p++) {
                const x = scratchPeakPos[p];
                const py = Math.round(player.bottom - 1 - (scratchPeakVal[p] + 1) * pxStepY + pxGap);
                ctx.rect(x, py, pxW, pxH);
            }
            ctx.fillStyle = createLinearColorGradient(
                ctx,
                startX,
                player.bottom,
                endX,
                player.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.68 * alphaScale),
                0.45
            );
            ctx.fill();
        }
        ctx.restore();
        return;
    }

    if (style === "bars") {
        const padX = 5;
        const availW = Math.max(20, player.width - padX * 2);
        const barW = 2.6;
        const barGap = 1.8;
        const barStep = barW + barGap;
        const barCount = Math.max(20, Math.min(90, Math.floor(availW / barStep)));
        const usedW = barCount * barStep - barGap;
        const startX = player.left + padX + (availW - usedW) * 0.5;
        const endX = startX + usedW;

        let hasBody = false;
        let peakCount = 0;

        ctx.beginPath();
        for (let i = 0; i < barCount; i++) {
            const norm = barCount > 1 ? i / (barCount - 1) : 0;
            const val = sampleSpectrum(bars, norm);
            const peak = sampleSpectrum(peaks, norm);
            if (val < 0.018 && peak < 0.045) continue;

            const x = startX + i * barStep;

            if (val >= 0.018) {
                hasBody = true;
                const h = 1.5 + val * maxH;
                appendRoundedRect(ctx, x, player.bottom - h, barW, h + 2, 1.3);
            }

            if (peak > val + 0.05 && peakCount < MAX_BATCH_SLOTS) {
                scratchPeakPos[peakCount] = x;
                scratchPeakVal[peakCount] = player.bottom - (1.5 + peak * maxH) - 2;
                peakCount++;
            }
        }

        if (hasBody) {
            ctx.fillStyle = createLinearColorGradient(
                ctx,
                startX,
                player.bottom,
                endX,
                player.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01((0.28 + bass * 0.18) * alphaScale)
            );
            ctx.fill();
        }

        if (peakCount > 0) {
            ctx.beginPath();
            for (let p = 0; p < peakCount; p++) {
                appendRoundedRect(ctx, scratchPeakPos[p], scratchPeakVal[p], barW, 1.5, 0.75);
            }
            ctx.fillStyle = createLinearColorGradient(
                ctx,
                startX,
                player.bottom,
                endX,
                player.bottom,
                colorMode,
                theme,
                bg,
                custom,
                phase,
                clamp01(0.64 * alphaScale),
                0.4
            );
            ctx.fill();
        }
    } else {
        // Sleek low-profile translucent spectrum wave clipped along the bottom of the card
        const stepX = player.width / (BAND_COUNT - 1);
        ctx.beginPath();
        ctx.moveTo(player.left, player.bottom);

        let prevX = player.left;
        let prevY = player.bottom;
        for (let i = 0; i < BAND_COUNT; i++) {
            const x = player.left + i * stepX;
            const y = player.bottom - (1.5 + bars[i] * maxH);
            if (i === 0) {
                ctx.lineTo(x, y);
            } else {
                ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
            }
            prevX = x;
            prevY = y;
        }
        ctx.lineTo(prevX, prevY);
        ctx.lineTo(player.right, player.bottom);
        ctx.closePath();

        const waveGrad = ctx.createLinearGradient(player.left, player.bottom, player.right, player.bottom);
        waveGrad.addColorStop(0, rgba(cBass, 0.24 * alphaScale));
        waveGrad.addColorStop(0.5, rgba(cMid, 0.22 * alphaScale));
        waveGrad.addColorStop(1, rgba(cHigh, 0.2 * alphaScale));
        ctx.fillStyle = waveGrad;
        ctx.fill();

        ctx.lineWidth = 1.15;
        ctx.strokeStyle = rgba(cMid, 0.4 * alphaScale);
        ctx.stroke();
    }

    ctx.restore();
}

export function VisualizerOverlay({ config }: { config: VisualizerConfig; }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const configRef = useRef<VisualizerConfig>(config);
    configRef.current = config;

    const [docHidden, setDocHidden] = useState<boolean>(() => document.hidden);
    const [litePaused, setLitePaused] = useState<boolean>(() => isLiteBackgroundPaused());
    const [gameRunning, setGameRunning] = useState<boolean>(() => detectRunningGame());
    const [streamActive, setStreamActive] = useState<boolean>(() =>
        Boolean(
            ApplicationStreamingStore?.getCurrentUserActiveStream?.()
            || (ApplicationStreamingStore?.getAllActiveStreams?.()?.length ?? 0) > 0
        )
    );

    useEffect(() => {
        const onVisibility = () => setDocHidden(document.hidden);
        const onLiteChange = () => setLitePaused(isLiteBackgroundPaused());
        const onGameChange = () => setGameRunning(detectRunningGame());
        const onStreamChange = () =>
            setStreamActive(
                Boolean(
                    ApplicationStreamingStore?.getCurrentUserActiveStream?.()
                    || (ApplicationStreamingStore?.getAllActiveStreams?.()?.length ?? 0) > 0
                )
            );

        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("ewog:litemod-changed", onLiteChange);
        RunningGameStore?.addChangeListener?.(onGameChange);
        ApplicationStreamingStore?.addChangeListener?.(onStreamChange);

        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("ewog:litemod-changed", onLiteChange);
            RunningGameStore?.removeChangeListener?.(onGameChange);
            ApplicationStreamingStore?.removeChangeListener?.(onStreamChange);
        };
    }, []);

    const shouldRun =
        config.active &&
        !docHidden &&
        !litePaused &&
        !(config.pauseInGames && gameRunning) &&
        !(config.pauseOnStream && streamActive);

    useEffect(() => {
        if (!shouldRun || config.captureMode === "rhythmic") return;
        void getNative()?.setAudioFocus?.(config.audioFocus).catch(() => {});
    }, [shouldRun, config.captureMode, config.audioFocus]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!shouldRun || !canvas) {
            if (canvas) {
                const ctx = canvas.getContext("2d");
                ctx?.clearRect(0, 0, canvas.width, canvas.height);
            }
            resetAudioSpectrumBus();
            void getNative()?.stopAudioCapture?.().catch(() => {});
            return;
        }

        const maybeCtx = canvas.getContext("2d");
        if (!maybeCtx) return;
        const ctx: CanvasRenderingContext2D = maybeCtx;

        let disposed = false;
        let rafId = 0;
        let sleepTimerId = 0;
        let isSleeping = false;
        let silentSinceAt = 0;
        let lastFrameAt = 0;
        let lastIpcPollAt = 0;
        let canvasIsClear = true;
        let cachedW = 0;
        let cachedH = 0;
        let cachedDpr = 0;
        let prevBass = 0;

        // Audio source runtime state
        let activeBackend: "none" | "linux-pulse" | "windows-loopback" | "rhythmic" = "none";
        let ipcInFlight = false;
        let latestLinuxFrame: NativeAudioFrame | null = null;
        let winStream: MediaStream | null = null;
        let winAudioCtx: AudioContext | null = null;
        let winAnalyser: AnalyserNode | null = null;
        let winFreqBuf: Uint8Array<ArrayBuffer> | null = null;

        // Reusable spectrum & animation buffers (zero per-frame allocations)
        const targetBars = new Float32Array(BAND_COUNT);
        const displayBars = new Float32Array(BAND_COUNT);
        const peakBars = new Float32Array(BAND_COUNT);
        const peakHoldFrames = new Uint8Array(BAND_COUNT);
        const sparkPool = createSparkPool();

        let cachedPrimaryHex = "";
        let cachedSecondaryHex = "";
        let cachedCustomPalette = buildCustomPalette(DEFAULT_CUSTOM_PRIMARY, DEFAULT_CUSTOM_SECONDARY);

        let bgSampleCanvas: HTMLCanvasElement | null = null;
        let bgSampleCtx: CanvasRenderingContext2D | null = null;
        const getBgSampleCtx = (): CanvasRenderingContext2D | null => {
            if (!bgSampleCanvas) {
                bgSampleCanvas = document.createElement("canvas");
                bgSampleCanvas.width = BG_SAMPLE_SIZE;
                bgSampleCanvas.height = BG_SAMPLE_SIZE;
                bgSampleCtx = bgSampleCanvas.getContext("2d", { willReadFrequently: true });
            }
            return bgSampleCtx;
        };

        const initialTheme = readThemePalette();
        const layout: LayoutCache = {
            dock: null,
            player: null,
            theme: initialTheme,
            bgTarget: initialTheme,
            bgCurrent: initialTheme,
            musicPlaying: checkMusicPlaying(),
            lastRectAt: 0,
            lastBgSampleAt: 0,
            lastMusicAt: 0
        };

        const syncCanvasSize = () => {
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
            if (vw === cachedW && vh === cachedH && dpr === cachedDpr) return;

            cachedW = vw;
            cachedH = vh;
            cachedDpr = dpr;
            canvas.width = Math.max(1, Math.round(vw * dpr));
            canvas.height = Math.max(1, Math.round(vh * dpr));
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            canvasIsClear = true;
        };

        const refreshLayoutCache = (now: number, force = false) => {
            if (!force && now - layout.lastRectAt < RECT_REFRESH_MS) return;
            layout.lastRectAt = now;
            layout.dock = queryVisibleRect(".vc-edock-dock", 22);
            layout.player =
                queryVisibleRect(".ewog-mk-card", 10) ??
                queryVisibleRect(".ewog-mk-wrap", 10);
            layout.theme = readThemePalette();
        };

        const handleResize = () => {
            syncCanvasSize();
            refreshLayoutCache(performance.now(), true);
        };

        const stopWindowsAudio = () => {
            if (winStream) {
                for (const track of winStream.getTracks()) {
                    try {
                        track.stop();
                    } catch {
                        // Ignore track cleanup errors
                    }
                }
                winStream = null;
            }
            winAnalyser = null;
            winFreqBuf = null;
            if (winAudioCtx) {
                const audioCtx = winAudioCtx;
                winAudioCtx = null;
                void audioCtx.close().catch(() => {});
            }
        };

        const startWindowsLoopback = async (sourceId: string): Promise<boolean> => {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        mandatory: {
                            chromeMediaSource: "desktop",
                            chromeMediaSourceId: sourceId
                        }
                    } as unknown as MediaTrackConstraints,
                    video: {
                        mandatory: {
                            chromeMediaSource: "desktop",
                            chromeMediaSourceId: sourceId,
                            maxWidth: 1,
                            maxHeight: 1,
                            maxFrameRate: 1
                        }
                    } as unknown as MediaTrackConstraints
                });

                for (const videoTrack of stream.getVideoTracks()) {
                    videoTrack.stop();
                    stream.removeTrack(videoTrack);
                }

                if (disposed) {
                    for (const track of stream.getTracks()) track.stop();
                    return false;
                }

                if (stream.getAudioTracks().length === 0) {
                    for (const track of stream.getTracks()) track.stop();
                    return false;
                }

                const audioCtx = new AudioContext();
                if (audioCtx.state === "suspended") {
                    await audioCtx.resume().catch(() => {});
                }
                if (disposed) {
                    for (const track of stream.getTracks()) track.stop();
                    void audioCtx.close().catch(() => {});
                    return false;
                }

                const source = audioCtx.createMediaStreamSource(stream);
                const analyser = audioCtx.createAnalyser();
                analyser.fftSize = WIN_FFT_SIZE;
                analyser.smoothingTimeConstant = 0.72;
                analyser.minDecibels = -88;
                analyser.maxDecibels = -18;
                source.connect(analyser);

                winStream = stream;
                winAudioCtx = audioCtx;
                winAnalyser = analyser;
                winFreqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
                return true;
            } catch {
                stopWindowsAudio();
                return false;
            }
        };

        const initAudioSource = async () => {
            const { captureMode } = configRef.current;
            if (captureMode === "rhythmic") {
                activeBackend = "rhythmic";
                wakeFromSleep();
                return;
            }

            const native = getNative();
            if (!native?.startAudioCapture) {
                activeBackend = captureMode === "auto" ? "rhythmic" : "none";
                if (activeBackend !== "none") wakeFromSleep();
                return;
            }

            try {
                const res = await native.startAudioCapture(configRef.current.audioFocus);
                if (disposed) {
                    if (res.mode === "linux-pulse") {
                        void native.stopAudioCapture?.().catch(() => {});
                    }
                    return;
                }

                if (res.ok && res.mode === "linux-pulse") {
                    activeBackend = "linux-pulse";
                    wakeFromSleep();
                    return;
                }

                if (res.ok && res.mode === "windows-loopback" && res.sourceId) {
                    const ok = await startWindowsLoopback(res.sourceId);
                    if (disposed) {
                        stopWindowsAudio();
                        return;
                    }
                    if (ok) {
                        activeBackend = "windows-loopback";
                        wakeFromSleep();
                        return;
                    }
                }
            } catch {
                // Fall through to fallback handling
            }

            activeBackend = captureMode === "auto" ? "rhythmic" : "none";
            if (activeBackend !== "none") wakeFromSleep();
        };

        const pollLinuxFrame = (now: number, minIntervalMs: number) => {
            if (ipcInFlight || disposed) return;
            if (lastIpcPollAt > 0 && now - lastIpcPollAt < minIntervalMs) return;
            const native = getNative();
            if (!native?.getAudioFrame) return;

            lastIpcPollAt = now;
            ipcInFlight = true;
            void native.getAudioFrame()
                .then(frame => {
                    if (disposed) return;
                    latestLinuxFrame = frame;
                    if (isSleeping && frame) {
                        const sens = Number.isFinite(configRef.current.sensitivity)
                            ? configRef.current.sensitivity
                            : 1.2;
                        if (frame.active || frame.energy * sens >= SILENCE_EPSILON) {
                            wakeFromSleep();
                        }
                    }
                })
                .catch(() => {
                    if (!disposed) latestLinuxFrame = null;
                })
                .finally(() => {
                    ipcInFlight = false;
                });
        };

        let winAgcGain = 1.4;
        const sampleWindowsAnalyser = () => {
            if (!winAnalyser || !winFreqBuf) {
                targetBars.fill(0);
                return;
            }
            if (winAudioCtx?.state === "suspended") {
                void winAudioCtx.resume().catch(() => {});
            }

            winAnalyser.getByteFrequencyData(winFreqBuf);
            let framePeak = 0;
            for (let b = 0; b < BAND_COUNT; b++) {
                const lo = WIN_BAND_EDGES[b];
                const hi = WIN_BAND_EDGES[b + 1];
                const startBin = Math.floor(lo);
                const endBin = Math.min(WIN_BIN_COUNT - 1, Math.ceil(hi));

                let sum = 0;
                let peak = 0;
                let count = 0;
                for (let k = Math.max(1, startBin); k <= endBin; k++) {
                    const v = winFreqBuf[k] / 255;
                    sum += v;
                    if (v > peak) peak = v;
                    count++;
                }

                const avg = count > 0 ? sum / count : 0;
                const combined = avg * 0.55 + peak * 0.45;
                if (combined < 0.012) {
                    targetBars[b] = 0;
                } else {
                    const gated = (combined - 0.012) / 0.988;
                    const tilt = 1 + (b / (BAND_COUNT - 1)) * 0.22;
                    const val = Math.pow(gated, 1.1) * tilt;
                    targetBars[b] = val;
                    if (val > framePeak) framePeak = val;
                }
            }

            if (framePeak > 0.015) {
                const desired = Math.max(1.0, Math.min(4.2, 0.72 / framePeak));
                const rate = desired < winAgcGain ? 0.24 : 0.06;
                winAgcGain += (desired - winAgcGain) * rate;
                for (let b = 0; b < BAND_COUNT; b++) {
                    targetBars[b] = clamp01(targetBars[b] * winAgcGain);
                }
            } else {
                winAgcGain += (1.4 - winAgcGain) * 0.04;
            }
        };

        function scheduleSleepTick() {
            if (disposed || !isSleeping) return;
            if (sleepTimerId) window.clearTimeout(sleepTimerId);
            sleepTimerId = window.setTimeout(sleepTick, SILENCE_POLL_MS);
        }

        function wakeFromSleep() {
            if (disposed || !isSleeping) return;
            isSleeping = false;
            silentSinceAt = 0;
            if (sleepTimerId) {
                window.clearTimeout(sleepTimerId);
                sleepTimerId = 0;
            }
            lastFrameAt = 0;
            if (!rafId) {
                rafId = requestAnimationFrame(tick);
            }
        }

        function enterSleep() {
            if (disposed || isSleeping) return;
            isSleeping = true;
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
            scheduleSleepTick();
        }

        function sleepTick() {
            sleepTimerId = 0;
            if (disposed || !isSleeping) return;

            const now = performance.now();
            const cfg = configRef.current;

            if (now - layout.lastMusicAt >= MUSIC_CHECK_MS) {
                layout.lastMusicAt = now;
                layout.musicPlaying = checkMusicPlaying();
            }

            const sens = Number.isFinite(cfg.sensitivity) ? cfg.sensitivity : 1.2;

            if (activeBackend === "linux-pulse") {
                const frame = latestLinuxFrame;
                if (frame) {
                    audioSpectrumBus.focusSource = frame.focusSource;
                    audioSpectrumBus.focusLabel = frame.focusLabel;
                    if (frame.active || frame.energy * sens >= SILENCE_EPSILON) {
                        wakeFromSleep();
                        return;
                    }
                }
                pollLinuxFrame(now, SILENCE_POLL_MS);
                scheduleSleepTick();
                return;
            }

            if (activeBackend === "windows-loopback") {
                if (cfg.audioFocus === "music" && !layout.musicPlaying) {
                    audioSpectrumBus.focusSource = "idle";
                    audioSpectrumBus.focusLabel = "";
                    scheduleSleepTick();
                    return;
                }
                sampleWindowsAnalyser();
                let maxBar = 0;
                for (let i = 0; i < BAND_COUNT; i++) {
                    if (targetBars[i] > maxBar) maxBar = targetBars[i];
                }
                if (maxBar * sens >= SILENCE_EPSILON) {
                    wakeFromSleep();
                    return;
                }
                scheduleSleepTick();
                return;
            }

            if (activeBackend === "rhythmic") {
                if (layout.musicPlaying) {
                    wakeFromSleep();
                    return;
                }
                audioSpectrumBus.focusSource = "idle";
                audioSpectrumBus.focusLabel = "";
                scheduleSleepTick();
                return;
            }

            scheduleSleepTick();
        }

        syncCanvasSize();
        refreshLayoutCache(performance.now(), true);
        window.addEventListener("resize", handleResize);
        void initAudioSource();

        function tick(now: number) {
            rafId = 0;
            if (disposed || isSleeping) return;

            const cfg = configRef.current;
            const targetFps = normalizeFrameRate(cfg.frameRate);
            const frameIntervalMs = getFrameIntervalMs(targetFps);
            if (lastFrameAt > 0 && now - lastFrameAt < frameIntervalMs) {
                rafId = requestAnimationFrame(tick);
                return;
            }
            lastFrameAt = now;

            syncCanvasSize();
            refreshLayoutCache(now);

            if (now - layout.lastMusicAt >= MUSIC_CHECK_MS) {
                layout.lastMusicAt = now;
                layout.musicPlaying = checkMusicPlaying();
            }

            // Refresh parsed custom RGB palette only when hex strings change
            if (cfg.customColorPrimary !== cachedPrimaryHex || cfg.customColorSecondary !== cachedSecondaryHex) {
                cachedPrimaryHex = cfg.customColorPrimary;
                cachedSecondaryHex = cfg.customColorSecondary;
                cachedCustomPalette = buildCustomPalette(cachedPrimaryHex, cachedSecondaryHex);
            }

            // Acquire target 24-band spectrum from active backend
            if (activeBackend === "linux-pulse") {
                pollLinuxFrame(now, frameIntervalMs);
                const frame = latestLinuxFrame;
                if (frame && frame.bars.length >= BAND_COUNT) {
                    for (let i = 0; i < BAND_COUNT; i++) {
                        targetBars[i] = frame.bars[i];
                    }
                    audioSpectrumBus.focusSource = frame.focusSource;
                    audioSpectrumBus.focusLabel = frame.focusLabel;
                } else {
                    targetBars.fill(0);
                    audioSpectrumBus.focusSource = "idle";
                    audioSpectrumBus.focusLabel = "";
                }
            } else if (activeBackend === "windows-loopback") {
                if (cfg.audioFocus === "music" && !layout.musicPlaying) {
                    targetBars.fill(0);
                    audioSpectrumBus.focusSource = "idle";
                    audioSpectrumBus.focusLabel = "";
                } else {
                    sampleWindowsAnalyser();
                    if (cfg.audioFocus === "all") {
                        audioSpectrumBus.focusSource = "system";
                        audioSpectrumBus.focusLabel = "System";
                    } else if (layout.musicPlaying) {
                        audioSpectrumBus.focusSource = "music";
                        audioSpectrumBus.focusLabel = "Music";
                    } else {
                        audioSpectrumBus.focusSource = "voice";
                        audioSpectrumBus.focusLabel = "Voice";
                    }
                }
            } else if (activeBackend === "rhythmic") {
                fillRhythmicTarget(targetBars, now * 0.001, layout.musicPlaying);
                audioSpectrumBus.focusSource = layout.musicPlaying ? "rhythmic" : "idle";
                audioSpectrumBus.focusLabel = layout.musicPlaying ? "Rhythmic" : "";
            } else {
                targetBars.fill(0);
                audioSpectrumBus.focusSource = "idle";
                audioSpectrumBus.focusLabel = "";
            }

            // Apply sensitivity, FPS-compensated smoothing, and falling peak-hold caps
            const sensitivity = Number.isFinite(cfg.sensitivity) ? cfg.sensitivity : 1.2;
            const fpsScale = 30 / targetFps;
            const attackRate = Math.min(0.75, 0.5 * Math.sqrt(fpsScale));
            const releaseRate = Math.min(0.45, 0.22 * fpsScale);
            const peakHoldCount = Math.max(3, Math.round(6 / fpsScale));
            const peakFallStep = 0.022 * fpsScale;

            for (let i = 0; i < BAND_COUNT; i++) {
                const target = applySoftKneeSensitivity(targetBars[i], sensitivity);
                const prev = displayBars[i];
                const rate = target > prev ? attackRate : releaseRate;
                const next = prev + (target - prev) * rate;
                const val = next < 0.002 ? 0 : next;
                displayBars[i] = val;
                audioSpectrumBus.bars[i] = val;

                if (val >= peakBars[i]) {
                    peakBars[i] = val;
                    peakHoldFrames[i] = peakHoldCount;
                } else if (peakHoldFrames[i] > 0) {
                    peakHoldFrames[i] -= 1;
                } else {
                    peakBars[i] = Math.max(0, peakBars[i] - peakFallStep);
                }
            }

            let bassSum = 0;
            for (let i = 0; i <= 4; i++) bassSum += displayBars[i];
            const bass = bassSum / 5;
            const bassDelta = bass - prevBass;
            prevBass = bass;

            let midSum = 0;
            for (let i = 5; i <= 13; i++) midSum += displayBars[i];
            const mid = midSum / 9;

            let trebleSum = 0;
            for (let i = 14; i < BAND_COUNT; i++) trebleSum += displayBars[i];
            const treble = trebleSum / 10;

            const energy = clamp01(bass * 0.46 + mid * 0.34 + treble * 0.2);

            audioSpectrumBus.bass = bass;
            audioSpectrumBus.mid = mid;
            audioSpectrumBus.treble = treble;
            audioSpectrumBus.energy = energy;
            audioSpectrumBus.active = energy >= SILENCE_EPSILON;
            audioSpectrumBus.auroraBoost = cfg.syncAuroraShader
                ? Math.min(1, bass * 0.75 + energy * 0.35)
                : 0;
            audioSpectrumBus.updatedAt = now;

            // Keep canvas completely clear when silent, and enter low-power sleep after 800ms
            if (energy < SILENCE_EPSILON) {
                if (!canvasIsClear) {
                    ctx.clearRect(0, 0, cachedW, cachedH);
                    canvasIsClear = true;
                    peakBars.fill(0);
                    for (let i = 0; i < sparkPool.length; i++) sparkPool[i].active = false;
                }
                if (silentSinceAt === 0) {
                    silentSinceAt = now;
                } else if (now - silentSinceAt >= SILENCE_SLEEP_AFTER_MS) {
                    enterSleep();
                    return;
                }
                rafId = requestAnimationFrame(tick);
                return;
            }

            silentSinceAt = 0;
            ctx.clearRect(0, 0, cachedW, cachedH);
            canvasIsClear = false;

            // Periodically sample background image/video/Aurora/theme when in Background Match mode
            if (cfg.colorMode === "background") {
                if (now - layout.lastBgSampleAt >= BG_SAMPLE_MS || layout.lastBgSampleAt === 0) {
                    const firstSample = layout.lastBgSampleAt === 0;
                    layout.lastBgSampleAt = now;
                    layout.bgTarget = readBackgroundPalette(getBgSampleCtx(), layout.theme);
                    if (firstSample) {
                        layout.bgCurrent = layout.bgTarget;
                    }
                } else {
                    layout.bgCurrent = lerpTriadInPlace(layout.bgCurrent, layout.bgTarget, 0.12);
                }
            }

            const alphaScale = Math.max(0.15, Math.min(1, (cfg.intensity || 65) / 100));
            const sizeScale = Math.max(0.25, Math.min(1.8, (cfg.sizeScale || 75) / 100));
            const spreadScale = Math.max(0, Math.min(1, (Number.isFinite(cfg.edgeSpread) ? cfg.edgeSpread : 35) / 100));
            const phase = now * 0.001;

            if (cfg.showEdgeGlow) {
                drawEdgeGlow(
                    ctx,
                    cachedW,
                    cachedH,
                    displayBars,
                    peakBars,
                    bass,
                    mid,
                    treble,
                    energy,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    layout.bgCurrent,
                    cachedCustomPalette,
                    phase,
                    alphaScale,
                    sizeScale,
                    spreadScale
                );
            }

            if (cfg.showDockWaves && layout.dock) {
                drawDockWaves(
                    ctx,
                    layout.dock,
                    displayBars,
                    peakBars,
                    bass,
                    energy,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    layout.bgCurrent,
                    cachedCustomPalette,
                    phase,
                    alphaScale,
                    sizeScale,
                    spreadScale
                );
            }

            if (cfg.showPlayerBars && layout.player) {
                drawPlayerCardSpectrum(
                    ctx,
                    layout.player,
                    displayBars,
                    peakBars,
                    bass,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    layout.bgCurrent,
                    cachedCustomPalette,
                    phase,
                    alphaScale,
                    sizeScale,
                    spreadScale
                );
            }

            if (cfg.visualStyle === "pulse") {
                updateAndDrawSparks(
                    ctx,
                    sparkPool,
                    cachedW,
                    cachedH,
                    layout.dock,
                    cfg.showEdgeGlow,
                    cfg.showDockWaves,
                    bass,
                    bassDelta,
                    cfg.colorMode,
                    layout.theme,
                    layout.bgCurrent,
                    cachedCustomPalette,
                    phase,
                    alphaScale,
                    sizeScale
                );
            }

            if (!disposed && !isSleeping) {
                rafId = requestAnimationFrame(tick);
            }
        }

        rafId = requestAnimationFrame(tick);

        return () => {
            disposed = true;
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
            if (sleepTimerId) {
                window.clearTimeout(sleepTimerId);
                sleepTimerId = 0;
            }
            window.removeEventListener("resize", handleResize);
            stopWindowsAudio();
            bgSampleCanvas = null;
            bgSampleCtx = null;
            void getNative()?.stopAudioCapture?.().catch(() => {});
            ctx.clearRect(0, 0, cachedW || canvas.width, cachedH || canvas.height);
            resetAudioSpectrumBus();
        };
    }, [shouldRun, config.captureMode]);

    return (
        <canvas
            ref={canvasRef}
            className="ewog-av-canvas"
            aria-hidden="true"
        />
    );
}
