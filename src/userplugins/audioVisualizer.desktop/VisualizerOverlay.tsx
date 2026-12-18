import { isLiteBackgroundPaused } from "@userplugins/liteMode";
import { SpotifyStore } from "@userplugins/musicControls.desktop/spotifyStore";
import type { PluginNative } from "@utils/types";
import { RunningGameStore, useEffect, useRef, useState } from "@webpack/common";

import { audioSpectrumBus, BAND_COUNT, resetAudioSpectrumBus } from "./bus";
import type { NativeAudioFrame } from "./native";

export type CaptureMode = "auto" | "system" | "rhythmic";
export type VisualStyle = "wave" | "bars" | "ambient";
export type ColorMode = "theme" | "aurora" | "rainbow";

export interface VisualizerConfig {
    active: boolean;
    captureMode: CaptureMode;
    visualStyle: VisualStyle;
    colorMode: ColorMode;
    sensitivity: number;
    intensity: number;
    showEdgeGlow: boolean;
    showDockWaves: boolean;
    showPlayerBars: boolean;
    syncAuroraShader: boolean;
    pauseInGames: boolean;
}

type Rgb = readonly [number, number, number];

interface ThemePaletteRgb {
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

interface LayoutCache {
    dock: RectBox | null;
    player: RectBox | null;
    theme: ThemePaletteRgb;
    musicPlaying: boolean;
    lastRectAt: number;
    lastMusicAt: number;
}

const FRAME_INTERVAL_MS = 33; // ~30 FPS
const MAX_DPR = 1.25;
const RECT_REFRESH_MS = 1500;
const MUSIC_CHECK_MS = 450;
const SILENCE_EPSILON = 0.008;
const DEFAULT_ACCENT: Rgb = [146, 20, 196]; // #9214c4
const AURORA_STOPS: readonly Rgb[] = [
    [139, 92, 246], // #8b5cf6
    [56, 189, 248], // #38bdf8
    [236, 72, 153] // #ec4899
];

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

function clamp01(value: number): number {
    if (value <= 0) return 0;
    if (value >= 1) return 1;
    return value;
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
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

function buildThemePalette(primary: Rgb): ThemePaletteRgb {
    const [h, s, l] = rgbToHsl(primary);
    const sat = Math.max(0.55, Math.min(0.95, s || 0.75));
    const lit = Math.max(0.46, Math.min(0.66, l));
    return {
        primary,
        secondary: hslToRgb(h + 34, sat, Math.min(0.68, lit + 0.08)),
        tertiary: hslToRgb(h - 28, sat, Math.min(0.72, lit + 0.12))
    };
}

function readThemePalette(): ThemePaletteRgb {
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

function sampleColor(t: number, mode: ColorMode, theme: ThemePaletteRgb, phase: number): Rgb {
    const u = clamp01(t);

    if (mode === "rainbow") {
        const hue = (u * 300 + phase * 42) % 360;
        return hslToRgb(hue, 0.88, 0.6);
    }

    if (mode === "aurora") {
        const shifted = (u + Math.sin(phase * 0.45) * 0.12 + 1) % 1;
        const scaled = shifted * 2;
        const a = scaled < 1 ? AURORA_STOPS[0] : AURORA_STOPS[1];
        const b = scaled < 1 ? AURORA_STOPS[1] : AURORA_STOPS[2];
        const f = scaled < 1 ? scaled : scaled - 1;
        return [
            Math.round(lerp(a[0], b[0], f)),
            Math.round(lerp(a[1], b[1], f)),
            Math.round(lerp(a[2], b[2], f))
        ];
    }

    // Theme mode: blend primary -> secondary -> tertiary
    if (u < 0.5) {
        const f = u * 2;
        return [
            Math.round(lerp(theme.primary[0], theme.secondary[0], f)),
            Math.round(lerp(theme.primary[1], theme.secondary[1], f)),
            Math.round(lerp(theme.primary[2], theme.secondary[2], f))
        ];
    }
    const f = (u - 0.5) * 2;
    return [
        Math.round(lerp(theme.secondary[0], theme.tertiary[0], f)),
        Math.round(lerp(theme.secondary[1], theme.tertiary[1], f)),
        Math.round(lerp(theme.secondary[2], theme.tertiary[2], f))
    ];
}

function rgba(rgb: Rgb, alpha: number): string {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp01(alpha).toFixed(3)})`;
}

function roundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
) {
    const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    ctx.beginPath();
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

function fillRhythmicTarget(out: Float32Array, timeSec: number, playing: boolean) {
    if (!playing) {
        out.fill(0);
        return;
    }

    // Organic ~122 BPM multi-harmonic groove with kick, snare, bassline, and shimmer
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

function drawEdgeGlow(
    ctx: CanvasRenderingContext2D,
    vw: number,
    vh: number,
    bars: Float32Array,
    bass: number,
    mid: number,
    treble: number,
    energy: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: ThemePaletteRgb,
    phase: number,
    alphaScale: number
) {
    const cBass = sampleColor(0.12, colorMode, theme, phase);
    const cMid = sampleColor(0.5, colorMode, theme, phase);
    const cTreble = sampleColor(0.88, colorMode, theme, phase);

    // 1. AmbiLight 4-border soft edge gradients (present in all styles, richest in ambient)
    const ambientBoost = style === "ambient" ? 1.28 : style === "wave" ? 0.92 : 0.65;
    const sideDepth = (32 + bass * 88 + energy * 24) * ambientBoost;
    const tbDepth = (24 + (bass * 0.6 + treble * 0.4) * 66) * ambientBoost;
    const baseAlpha = clamp01((0.12 + bass * 0.32 + energy * 0.12) * alphaScale * ambientBoost);

    // Left edge glow
    const leftGrad = ctx.createLinearGradient(0, 0, sideDepth, 0);
    leftGrad.addColorStop(0, rgba(cBass, baseAlpha));
    leftGrad.addColorStop(0.42, rgba(cMid, baseAlpha * 0.34));
    leftGrad.addColorStop(1, rgba(cBass, 0));
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, sideDepth, vh);

    // Right edge glow
    const rightGrad = ctx.createLinearGradient(vw, 0, vw - sideDepth, 0);
    rightGrad.addColorStop(0, rgba(cTreble, baseAlpha));
    rightGrad.addColorStop(0.42, rgba(cMid, baseAlpha * 0.34));
    rightGrad.addColorStop(1, rgba(cTreble, 0));
    ctx.fillStyle = rightGrad;
    ctx.fillRect(vw - sideDepth, 0, sideDepth, vh);

    // Top edge glow
    const topAlpha = clamp01((0.08 + treble * 0.26 + mid * 0.12) * alphaScale * ambientBoost);
    const topGrad = ctx.createLinearGradient(0, 0, 0, tbDepth);
    topGrad.addColorStop(0, rgba(cTreble, topAlpha));
    topGrad.addColorStop(0.48, rgba(cMid, topAlpha * 0.28));
    topGrad.addColorStop(1, rgba(cTreble, 0));
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, vw, tbDepth);

    // Bottom edge glow
    const botAlpha = clamp01((0.1 + bass * 0.3 + mid * 0.1) * alphaScale * ambientBoost);
    const botGrad = ctx.createLinearGradient(0, vh, 0, vh - tbDepth);
    botGrad.addColorStop(0, rgba(cBass, botAlpha));
    botGrad.addColorStop(0.45, rgba(cMid, botAlpha * 0.3));
    botGrad.addColorStop(1, rgba(cBass, 0));
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, vh - tbDepth, vw, tbDepth);

    if (style === "ambient") {
        // Subtle corner bass blooms for AmbiLight depth
        const cornerRadius = Math.min(vw, vh) * (0.22 + bass * 0.14);
        const cornerAlpha = clamp01((0.14 + bass * 0.26) * alphaScale);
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

    if (style === "wave") {
        // Smooth bezier frequency wave ribbons along left & right edges
        const maxReach = Math.min(54, Math.max(20, vw * 0.038)) * (0.55 + alphaScale * 0.55);
        const padY = vh * 0.06;
        const usableH = vh - padY * 2;
        const stepY = usableH / (BAND_COUNT - 1);

        const drawSideRibbon = (isRight: boolean) => {
            const edgeX = isRight ? vw : 0;
            const dir = isRight ? -1 : 1;

            const fillGrad = ctx.createLinearGradient(edgeX, padY, edgeX, vh - padY);
            fillGrad.addColorStop(0, rgba(cTreble, 0.34 * alphaScale));
            fillGrad.addColorStop(0.5, rgba(cMid, 0.42 * alphaScale));
            fillGrad.addColorStop(1, rgba(cBass, 0.48 * alphaScale));

            const strokeGrad = ctx.createLinearGradient(edgeX, padY, edgeX, vh - padY);
            strokeGrad.addColorStop(0, rgba(cTreble, 0.85 * alphaScale));
            strokeGrad.addColorStop(0.5, rgba(cMid, 0.9 * alphaScale));
            strokeGrad.addColorStop(1, rgba(cBass, 0.95 * alphaScale));

            ctx.beginPath();
            ctx.moveTo(edgeX, padY);

            let prevX = edgeX;
            let prevY = padY;
            for (let i = 0; i < BAND_COUNT; i++) {
                // Low frequencies near bottom, high frequencies near top
                const bandIdx = BAND_COUNT - 1 - i;
                const y = padY + i * stepY;
                const edgeTaper = Math.sin((i / (BAND_COUNT - 1)) * Math.PI);
                const amp = (2.5 + bars[bandIdx] * maxReach) * (0.28 + 0.72 * edgeTaper);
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

            ctx.lineWidth = 1.65;
            ctx.strokeStyle = strokeGrad;
            ctx.stroke();
        };

        drawSideRibbon(false);
        drawSideRibbon(true);

        // Subtle top & bottom horizontal edge shimmer ribbons
        const drawHorizontalShimmer = (isBottom: boolean) => {
            const edgeY = isBottom ? vh : 0;
            const dir = isBottom ? -1 : 1;
            const reach = (isBottom ? 14 : 10) * (0.5 + alphaScale * 0.6);
            const padX = vw * 0.1;
            const usableW = vw - padX * 2;
            const segCount = 24;
            const stepX = usableW / (segCount - 1);

            ctx.beginPath();
            ctx.moveTo(padX, edgeY);
            let prevX = padX;
            let prevY = edgeY;

            for (let i = 0; i < segCount; i++) {
                const distCenter = Math.abs((i / (segCount - 1)) * 2 - 1); // 0 center -> 1 edge
                const bandIdx = Math.min(BAND_COUNT - 1, Math.floor(distCenter * (BAND_COUNT - 1)));
                const x = padX + i * stepX;
                const taper = Math.sin((i / (segCount - 1)) * Math.PI);
                const boost = isBottom ? bars[bandIdx] * 0.8 + bass * 0.35 : bars[bandIdx] * 0.65 + treble * 0.35;
                const y = edgeY + dir * (1.2 + boost * reach) * taper;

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
            hGrad.addColorStop(0, rgba(cTreble, 0.06 * alphaScale));
            hGrad.addColorStop(0.5, rgba(isBottom ? cBass : cMid, 0.32 * alphaScale));
            hGrad.addColorStop(1, rgba(cTreble, 0.06 * alphaScale));
            ctx.fillStyle = hGrad;
            ctx.fill();
        };

        drawHorizontalShimmer(false);
        drawHorizontalShimmer(true);
        return;
    }

    // "bars" style: crisp symmetrical rounded equalizer bars along left & right edges + subtle bottom corners
    const padY = vh * 0.1;
    const usableH = vh - padY * 2;
    const barSlot = usableH / BAND_COUNT;
    const barThick = Math.max(3, Math.min(8, barSlot * 0.52));
    const maxLen = Math.min(48, Math.max(18, vw * 0.034)) * (0.55 + alphaScale * 0.55);

    for (let i = 0; i < BAND_COUNT; i++) {
        // Mirror so bass sits near vertical center and treble reaches top & bottom symmetrically
        const distFromMid = Math.abs(i - (BAND_COUNT - 1) * 0.5) / ((BAND_COUNT - 1) * 0.5);
        const bandIdx = Math.min(BAND_COUNT - 1, Math.floor(distFromMid * (BAND_COUNT - 1)));
        const val = bars[bandIdx];
        if (val < 0.015) continue;

        const len = 3 + val * maxLen;
        const y = padY + i * barSlot + (barSlot - barThick) * 0.5;
        const col = sampleColor(bandIdx / (BAND_COUNT - 1), colorMode, theme, phase);
        const barAlpha = clamp01((0.36 + val * 0.54) * alphaScale);

        ctx.fillStyle = rgba(col, barAlpha);
        roundedRectPath(ctx, 2, y, len, barThick, barThick * 0.5);
        ctx.fill();

        roundedRectPath(ctx, vw - 2 - len, y, len, barThick, barThick * 0.5);
        ctx.fill();
    }

    // Subtle bottom-corner micro equalizer accents
    const cornerCount = 8;
    const cornerBarW = 4;
    const cornerGap = 4;
    const cornerMaxH = 22 * alphaScale;
    for (let i = 0; i < cornerCount; i++) {
        const val = bars[i];
        if (val < 0.02) continue;
        const h = 3 + val * cornerMaxH;
        const offset = 12 + i * (cornerBarW + cornerGap);
        const col = sampleColor(i / cornerCount, colorMode, theme, phase);
        ctx.fillStyle = rgba(col, clamp01((0.28 + val * 0.45) * alphaScale));

        roundedRectPath(ctx, offset, vh - h - 2, cornerBarW, h, 2);
        ctx.fill();

        roundedRectPath(ctx, vw - offset - cornerBarW, vh - h - 2, cornerBarW, h, 2);
        ctx.fill();
    }
}

function drawDockWaves(
    ctx: CanvasRenderingContext2D,
    dock: RectBox,
    bars: Float32Array,
    bass: number,
    energy: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: ThemePaletteRgb,
    phase: number,
    alphaScale: number
) {
    const cx = dock.left + dock.width * 0.5;
    const cBass = sampleColor(0.15, colorMode, theme, phase);
    const cMid = sampleColor(0.5, colorMode, theme, phase);
    const cHigh = sampleColor(0.85, colorMode, theme, phase);

    // 1. Bass-reactive elliptical halo glow beneath & behind the Server Dock
    const haloRx = dock.width * 0.56 + 26 + bass * 24;
    const haloRy = dock.height * 0.62 + 18 + bass * 18;
    const haloCy = dock.bottom - dock.height * 0.28;

    ctx.save();
    ctx.translate(cx, haloCy);
    ctx.scale(1, haloRy / Math.max(1, haloRx));
    const haloGrad = ctx.createRadialGradient(0, 0, haloRx * 0.1, 0, 0, haloRx);
    haloGrad.addColorStop(0, rgba(cBass, clamp01((0.24 + bass * 0.36) * alphaScale)));
    haloGrad.addColorStop(0.55, rgba(cMid, clamp01((0.12 + energy * 0.2) * alphaScale)));
    haloGrad.addColorStop(1, rgba(cHigh, 0));
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(0, 0, haloRx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Soft glowing rim outline around the dock container
    const rimGrad = ctx.createLinearGradient(dock.left, dock.top, dock.right, dock.top);
    rimGrad.addColorStop(0, rgba(cHigh, clamp01((0.22 + energy * 0.38) * alphaScale)));
    rimGrad.addColorStop(0.5, rgba(cBass, clamp01((0.35 + bass * 0.5) * alphaScale)));
    rimGrad.addColorStop(1, rgba(cHigh, clamp01((0.22 + energy * 0.38) * alphaScale)));

    roundedRectPath(
        ctx,
        dock.left - 1.5,
        dock.top - 1.5,
        dock.width + 3,
        dock.height + 3,
        dock.radius + 1.5
    );
    ctx.lineWidth = 1.6 + bass * 1.4;
    ctx.strokeStyle = rimGrad;
    ctx.stroke();

    // 2. Symmetrical mirrored wave / equalizer arcs along top & bottom edges of the dock
    const innerPad = Math.min(20, dock.width * 0.08);
    const spanLeft = dock.left + innerPad;
    const spanW = Math.max(24, dock.width - innerPad * 2);

    if (style === "bars") {
        const halfBars = 12;
        const totalBars = halfBars * 2;
        const slotW = spanW / totalBars;
        const barW = Math.max(2.5, Math.min(6, slotW * 0.56));
        const maxRise = 18 * (0.55 + alphaScale * 0.55);

        for (let i = 0; i < totalBars; i++) {
            const distCenter = Math.abs(i - (totalBars - 1) * 0.5) / ((totalBars - 1) * 0.5);
            const bandIdx = Math.min(BAND_COUNT - 1, Math.floor(distCenter * (BAND_COUNT - 1)));
            const val = bars[bandIdx];
            if (val < 0.02) continue;

            const h = 2.5 + val * maxRise;
            const x = spanLeft + i * slotW + (slotW - barW) * 0.5;
            const col = sampleColor(bandIdx / (BAND_COUNT - 1), colorMode, theme, phase);
            const a = clamp01((0.38 + val * 0.52) * alphaScale);

            ctx.fillStyle = rgba(col, a);
            // Rising cleanly behind/above the top rim of the dock
            roundedRectPath(ctx, x, dock.top - h - 1, barW, h, barW * 0.5);
            ctx.fill();

            // Subtle mirrored reflection glow along the bottom edge of the dock
            const botH = Math.max(2, h * 0.42);
            ctx.fillStyle = rgba(col, a * 0.65);
            roundedRectPath(ctx, x, dock.bottom + 1, barW, botH, barW * 0.5);
            ctx.fill();
        }
        return;
    }

    // Smooth symmetrical mirrored wave arc hugging top & bottom dock edges
    const points = 25;
    const stepX = spanW / (points - 1);
    const maxArc = (style === "wave" ? 20 : 12) * (0.55 + alphaScale * 0.55);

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
            const y = baseY + dir * (1.5 + val * maxArc * scale) * taper;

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
        grad.addColorStop(0, rgba(cHigh, 0.14 * alphaScale * opacityMul));
        grad.addColorStop(0.5, rgba(cBass, 0.46 * alphaScale * opacityMul));
        grad.addColorStop(1, rgba(cHigh, 0.14 * alphaScale * opacityMul));
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.lineWidth = 1.5;
        ctx.strokeStyle = rimGrad;
        ctx.stroke();
    };

    drawDockArc(dock.top, -1, 1, 1);
    drawDockArc(dock.bottom, 1, 0.45, 0.72);
}

function drawPlayerCardSpectrum(
    ctx: CanvasRenderingContext2D,
    player: RectBox,
    bars: Float32Array,
    bass: number,
    style: VisualStyle,
    colorMode: ColorMode,
    theme: ThemePaletteRgb,
    phase: number,
    alphaScale: number
) {
    ctx.save();
    roundedRectPath(ctx, player.left, player.top, player.width, player.height, player.radius);
    ctx.clip();

    const maxH = Math.max(14, Math.min(player.height * 0.36, 42));
    const cBass = sampleColor(0.14, colorMode, theme, phase);
    const cMid = sampleColor(0.52, colorMode, theme, phase);
    const cHigh = sampleColor(0.86, colorMode, theme, phase);

    // Subtle bottom bass wash inside the card
    const washGrad = ctx.createLinearGradient(0, player.bottom, 0, player.bottom - maxH * 1.15);
    washGrad.addColorStop(0, rgba(cBass, clamp01((0.12 + bass * 0.2) * alphaScale)));
    washGrad.addColorStop(1, rgba(cBass, 0));
    ctx.fillStyle = washGrad;
    ctx.fillRect(player.left, player.bottom - maxH * 1.15, player.width, maxH * 1.15);

    if (style === "bars") {
        const barCount = 24;
        const padX = 6;
        const availW = Math.max(20, player.width - padX * 2);
        const slotW = availW / barCount;
        const barW = Math.max(2, slotW * 0.58);

        for (let i = 0; i < barCount; i++) {
            const val = bars[i];
            if (val < 0.02) continue;
            const h = 2 + val * maxH;
            const x = player.left + padX + i * slotW + (slotW - barW) * 0.5;
            const col = sampleColor(i / (barCount - 1), colorMode, theme, phase);
            ctx.fillStyle = rgba(col, clamp01((0.18 + val * 0.28) * alphaScale));
            roundedRectPath(ctx, x, player.bottom - h, barW, h + 2, 2);
            ctx.fill();
        }
    } else {
        // Smooth translucent spectrum wave clipped cleanly along the bottom of the card
        const stepX = player.width / (BAND_COUNT - 1);
        ctx.beginPath();
        ctx.moveTo(player.left, player.bottom);

        let prevX = player.left;
        let prevY = player.bottom;
        for (let i = 0; i < BAND_COUNT; i++) {
            const x = player.left + i * stepX;
            const y = player.bottom - (2 + bars[i] * maxH);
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
        waveGrad.addColorStop(0, rgba(cBass, 0.28 * alphaScale));
        waveGrad.addColorStop(0.5, rgba(cMid, 0.26 * alphaScale));
        waveGrad.addColorStop(1, rgba(cHigh, 0.24 * alphaScale));
        ctx.fillStyle = waveGrad;
        ctx.fill();

        ctx.lineWidth = 1.25;
        ctx.strokeStyle = rgba(cMid, 0.42 * alphaScale);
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

    useEffect(() => {
        const onVisibility = () => setDocHidden(document.hidden);
        const onLiteChange = () => setLitePaused(isLiteBackgroundPaused());
        const onGameChange = () => setGameRunning(detectRunningGame());

        document.addEventListener("visibilitychange", onVisibility);
        window.addEventListener("ewog:litemod-changed", onLiteChange);
        RunningGameStore?.addChangeListener?.(onGameChange);

        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
            window.removeEventListener("ewog:litemod-changed", onLiteChange);
            RunningGameStore?.removeChangeListener?.(onGameChange);
        };
    }, []);

    const shouldRun =
        config.active &&
        !docHidden &&
        !litePaused &&
        !(config.pauseInGames && gameRunning);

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

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        let disposed = false;
        let rafId = 0;
        let lastFrameAt = 0;
        let canvasIsClear = true;
        let cachedW = 0;
        let cachedH = 0;
        let cachedDpr = 0;

        // Audio source runtime state
        let activeBackend: "none" | "linux-pulse" | "windows-loopback" | "rhythmic" = "none";
        let ipcInFlight = false;
        let latestLinuxFrame: NativeAudioFrame | null = null;
        let winStream: MediaStream | null = null;
        let winAudioCtx: AudioContext | null = null;
        let winAnalyser: AnalyserNode | null = null;
        let winFreqBuf: Uint8Array<ArrayBuffer> | null = null;

        // Reusable spectrum working buffers
        const targetBars = new Float32Array(BAND_COUNT);
        const displayBars = new Float32Array(BAND_COUNT);

        const layout: LayoutCache = {
            dock: null,
            player: null,
            theme: readThemePalette(),
            musicPlaying: checkMusicPlaying(),
            lastRectAt: 0,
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

                // Immediately drop the 1px video track; we only need system audio loopback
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
                analyser.minDecibels = -78;
                analyser.maxDecibels = -12;
                // Intentionally NOT connected to audioCtx.destination to avoid echo/feedback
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
                return;
            }

            const native = getNative();
            if (!native?.startAudioCapture) {
                activeBackend = captureMode === "auto" ? "rhythmic" : "none";
                return;
            }

            try {
                const res = await native.startAudioCapture();
                if (disposed) {
                    if (res.mode === "linux-pulse") {
                        void native.stopAudioCapture?.().catch(() => {});
                    }
                    return;
                }

                if (res.ok && res.mode === "linux-pulse") {
                    activeBackend = "linux-pulse";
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
                        return;
                    }
                }
            } catch {
                // Fall through to fallback handling
            }

            activeBackend = captureMode === "auto" ? "rhythmic" : "none";
        };

        const pollLinuxFrame = () => {
            if (ipcInFlight || disposed) return;
            const native = getNative();
            if (!native?.getAudioFrame) return;

            ipcInFlight = true;
            void native.getAudioFrame()
                .then(frame => {
                    if (!disposed) latestLinuxFrame = frame;
                })
                .catch(() => {
                    if (!disposed) latestLinuxFrame = null;
                })
                .finally(() => {
                    ipcInFlight = false;
                });
        };

        const sampleWindowsAnalyser = () => {
            if (!winAnalyser || !winFreqBuf) {
                targetBars.fill(0);
                return;
            }

            winAnalyser.getByteFrequencyData(winFreqBuf);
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
                const combined = avg * 0.65 + peak * 0.35;
                // Noise-floor gate so total silence stays cleanly at 0
                if (combined < 0.04) {
                    targetBars[b] = 0;
                } else {
                    const gated = (combined - 0.04) / 0.96;
                    const tilt = 1 + (b / (BAND_COUNT - 1)) * 0.22;
                    targetBars[b] = clamp01(Math.pow(gated, 1.15) * tilt);
                }
            }
        };

        syncCanvasSize();
        refreshLayoutCache(performance.now(), true);
        window.addEventListener("resize", handleResize);
        void initAudioSource();

        const tick = (now: number) => {
            if (disposed) return;
            rafId = requestAnimationFrame(tick);

            if (now - lastFrameAt < FRAME_INTERVAL_MS) return;
            lastFrameAt = now;

            const cfg = configRef.current;
            syncCanvasSize();
            refreshLayoutCache(now);

            if (now - layout.lastMusicAt >= MUSIC_CHECK_MS) {
                layout.lastMusicAt = now;
                layout.musicPlaying = checkMusicPlaying();
            }

            // Acquire target 24-band spectrum from active backend
            if (activeBackend === "linux-pulse") {
                pollLinuxFrame();
                const frame = latestLinuxFrame;
                if (frame && frame.bars.length >= BAND_COUNT) {
                    for (let i = 0; i < BAND_COUNT; i++) {
                        targetBars[i] = frame.bars[i];
                    }
                } else {
                    targetBars.fill(0);
                }
            } else if (activeBackend === "windows-loopback") {
                sampleWindowsAnalyser();
            } else if (activeBackend === "rhythmic") {
                fillRhythmicTarget(targetBars, now * 0.001, layout.musicPlaying);
            } else {
                targetBars.fill(0);
            }

            // Apply sensitivity, attack/release smoothing, and compute band summaries
            const sensitivity = Number.isFinite(cfg.sensitivity) ? cfg.sensitivity : 1.2;
            for (let i = 0; i < BAND_COUNT; i++) {
                const target = applySoftKneeSensitivity(targetBars[i], sensitivity);
                const prev = displayBars[i];
                const rate = target > prev ? 0.5 : 0.22;
                const next = prev + (target - prev) * rate;
                displayBars[i] = next < 0.002 ? 0 : next;
                audioSpectrumBus.bars[i] = displayBars[i];
            }

            let bassSum = 0;
            for (let i = 0; i <= 4; i++) bassSum += displayBars[i];
            const bass = bassSum / 5;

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

            // Keep canvas completely clear when silent (zero visual clutter)
            if (energy < SILENCE_EPSILON) {
                if (!canvasIsClear) {
                    ctx.clearRect(0, 0, cachedW, cachedH);
                    canvasIsClear = true;
                }
                return;
            }

            ctx.clearRect(0, 0, cachedW, cachedH);
            canvasIsClear = false;

            const alphaScale = Math.max(0.15, Math.min(1, (cfg.intensity || 65) / 100));
            const phase = now * 0.001;

            if (cfg.showEdgeGlow) {
                drawEdgeGlow(
                    ctx,
                    cachedW,
                    cachedH,
                    displayBars,
                    bass,
                    mid,
                    treble,
                    energy,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    phase,
                    alphaScale
                );
            }

            if (cfg.showDockWaves && layout.dock) {
                drawDockWaves(
                    ctx,
                    layout.dock,
                    displayBars,
                    bass,
                    energy,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    phase,
                    alphaScale
                );
            }

            if (cfg.showPlayerBars && layout.player) {
                drawPlayerCardSpectrum(
                    ctx,
                    layout.player,
                    displayBars,
                    bass,
                    cfg.visualStyle,
                    cfg.colorMode,
                    layout.theme,
                    phase,
                    alphaScale
                );
            }
        };

        rafId = requestAnimationFrame(tick);

        return () => {
            disposed = true;
            cancelAnimationFrame(rafId);
            window.removeEventListener("resize", handleResize);
            stopWindowsAudio();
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
