import "./style.css";

import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings, SettingsStore } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { isLiteBackgroundPaused } from "@userplugins/liteMode";
import { getCurrentPalette, setChameleonRgb } from "@userplugins/themePalette";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import {
    ApplicationStreamingStore,
    createRoot,
    showToast,
    useEffect,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties, MouseEvent } from "react";
import type { Root } from "react-dom/client";

import {
    AURORA_PRESETS,
    AuroraShader,
    getAuroraPresetLabel,
    isValidAuroraPreset
} from "./AuroraShader";
import {
    type BackgroundConfig,
    type BackgroundFit,
    type BackgroundMode,
    BackgroundPanel,
    type MediaKind,
    type ResolvedMedia,
    WallpaperIcon
} from "./BackgroundPanel";

const logger = new Logger("CustomBackground");
const cl = classNameFactory("vc-earkaplan-");
const Native = EwogNative.pluginHelpers.CustomBackground as PluginNative<typeof import("./native")>;

const DATASTORE_KEY = "EArkaPlan_config";
const LOCAL_STORAGE_KEY = "ewog_earkaplan_config";
const LAYER_ELEMENT_ID = "vc-earkaplan-layer";
const OVERRIDE_STYLE_ID = "vc-earkaplan-override";
const SAMPLE_SIZE = 48;
const VIDEO_RESAMPLE_MS = 8000;

const DEFAULT_VISUALS = {
    dim: 45,
    blur: 0,
    brightness: 100,
    saturation: 105,
    fit: "cover" as BackgroundFit
};

const DEFAULT_CONFIG: BackgroundConfig = {
    mode: "default",
    customPath: "",
    customUrl: "",
    ...DEFAULT_VISUALS,
    videoPaused: false,
    videoSpeed: 1,
    videoLoop: true,
    autoPauseOnBlur: true,
    autoPauseOnStream: true,
    desktopSyncIntervalSec: 15,
    auroraPreset: "owog",
    auroraSpeed: 1,
    auroraIntensity: 75
};

const settings = definePluginSettings({
    mode: {
        type: OptionType.SELECT,
        description: "Active background source.",
        options: [
            { label: "Default Theme", value: "default", default: true },
            { label: "Aurora GPU (WebGL Shader)", value: "aurora" },
            { label: "Desktop Wallpaper (Auto Sync)", value: "desktop" },
            { label: "Custom File or URL", value: "custom" }
        ]
    },
    autoPauseOnBlur: {
        type: OptionType.BOOLEAN,
        description: "Automatically pause video and GPU shader backgrounds when the window is unfocused.",
        default: true
    },
    autoPauseOnStream: {
        type: OptionType.BOOLEAN,
        description: "Automatically pause video and GPU shader backgrounds while streaming, screen sharing, or watching a live stream.",
        default: true
    },
    desktopSyncIntervalSec: {
        type: OptionType.NUMBER,
        description: "Desktop wallpaper change check interval in seconds (5-300).",
        default: 15
    },
    configJson: {
        type: OptionType.STRING,
        description: "CustomBackground configuration data.",
        default: "",
        hidden: true
    }
});

let pluginRunning = false;
let currentConfig: BackgroundConfig = { ...DEFAULT_CONFIG };
let activeMedia: ResolvedMedia | null = null;
let mediaBusy = false;
let mediaError: string | null = null;
let windowFocused = true;
let documentHidden = false;
let litePaused = false;
let sleepPaused = false;
let lastDesktopCheckAt = 0;
let lastNotifiedErrorUrl = "";
let suppressSettingsSync = false;

let layerContainer: HTMLDivElement | null = null;
let layerRoot: Root | null = null;
let overrideStyleEl: HTMLStyleElement | null = null;
let desktopPollTimer: ReturnType<typeof setInterval> | undefined;
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let reassertTimer: ReturnType<typeof setTimeout> | undefined;
let desktopInFlight: Promise<void> | null = null;
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;

const listeners = new Set<() => void>();

function getSampleContext(): CanvasRenderingContext2D | null {
    if (!sampleCanvas) {
        sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = SAMPLE_SIZE;
        sampleCanvas.height = SAMPLE_SIZE;
        sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    }
    return sampleCtx;
}

function extractDominantColor(mediaEl: HTMLImageElement | HTMLVideoElement): [number, number, number] | null {
    if (mediaEl instanceof HTMLImageElement) {
        if (!mediaEl.complete || mediaEl.naturalWidth <= 0 || mediaEl.naturalHeight <= 0) return null;
    } else if (mediaEl.readyState < 2 || mediaEl.videoWidth <= 0 || mediaEl.videoHeight <= 0) {
        return null;
    }

    const ctx = getSampleContext();
    if (!ctx) return null;

    let data: Uint8ClampedArray;
    try {
        ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        ctx.drawImage(mediaEl, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        ({ data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE));
    } catch {
        // Cross-origin HTTPS media without CORS headers taints the canvas; fail silently
        return null;
    }

    const BUCKET_COUNT = 12;
    const bucketWeight = new Float64Array(BUCKET_COUNT);
    const bucketR = new Float64Array(BUCKET_COUNT);
    const bucketG = new Float64Array(BUCKET_COUNT);
    const bucketB = new Float64Array(BUCKET_COUNT);

    let fallbackR = 0;
    let fallbackG = 0;
    let fallbackB = 0;
    let fallbackCount = 0;

    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;

        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        fallbackR += r;
        fallbackG += g;
        fallbackB += b;
        fallbackCount++;

        const rn = r / 255;
        const gn = g / 255;
        const bn = b / 255;
        const max = Math.max(rn, gn, bn);
        const min = Math.min(rn, gn, bn);
        const delta = max - min;
        if (delta === 0) continue;

        const lightness = (max + min) / 2;
        const denom = 1 - Math.abs(2 * lightness - 1);
        const saturation = denom > 0 ? delta / denom : 0;
        const weight = saturation * (1 - Math.abs(lightness - 0.5) * 1.4);
        if (weight <= 0.08 || saturation < 0.15) continue;

        let hue = 0;
        if (max === rn) {
            hue = ((gn - bn) / delta) % 6;
        } else if (max === gn) {
            hue = (bn - rn) / delta + 2;
        } else {
            hue = (rn - gn) / delta + 4;
        }
        hue = ((hue * 60) + 360) % 360;

        const bucket = Math.floor(hue / (360 / BUCKET_COUNT)) % BUCKET_COUNT;
        bucketWeight[bucket] += weight;
        bucketR[bucket] += r * weight;
        bucketG[bucket] += g * weight;
        bucketB[bucket] += b * weight;
    }

    let bestBucket = -1;
    let bestWeight = 0;
    for (let b = 0; b < BUCKET_COUNT; b++) {
        if (bucketWeight[b] > bestWeight) {
            bestWeight = bucketWeight[b];
            bestBucket = b;
        }
    }

    if (bestBucket >= 0 && bestWeight > 0) {
        return [
            Math.round(bucketR[bestBucket] / bestWeight),
            Math.round(bucketG[bestBucket] / bestWeight),
            Math.round(bucketB[bestBucket] / bestWeight)
        ];
    }

    if (fallbackCount > 0) {
        return [
            Math.round(fallbackR / fallbackCount),
            Math.round(fallbackG / fallbackCount),
            Math.round(fallbackB / fallbackCount)
        ];
    }

    return null;
}

function sampleMediaColor(el: HTMLImageElement | HTMLVideoElement | null) {
    if (!el || !pluginRunning || currentConfig.mode === "default") return;
    const rgb = extractDominantColor(el);
    setChameleonRgb(rgb);
}

function notify() {
    for (const listener of listeners) listener();
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, num));
}

function isValidMode(value: unknown): value is BackgroundMode {
    return value === "default" || value === "aurora" || value === "desktop" || value === "custom";
}

function isValidFit(value: unknown): value is BackgroundFit {
    return value === "cover" || value === "contain" || value === "fill";
}

function sanitizeConfig(raw: unknown): BackgroundConfig {
    const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    return {
        mode: isValidMode(src.mode) ? src.mode : DEFAULT_CONFIG.mode,
        customPath: typeof src.customPath === "string" ? src.customPath.trim() : "",
        customUrl: typeof src.customUrl === "string" ? src.customUrl.trim() : "",
        dim: Math.round(clampNumber(src.dim, DEFAULT_CONFIG.dim, 0, 90)),
        blur: Math.round(clampNumber(src.blur, DEFAULT_CONFIG.blur, 0, 20)),
        brightness: Math.round(clampNumber(src.brightness, DEFAULT_CONFIG.brightness, 30, 150)),
        saturation: Math.round(clampNumber(src.saturation, DEFAULT_CONFIG.saturation, 0, 200)),
        fit: isValidFit(src.fit) ? src.fit : DEFAULT_CONFIG.fit,
        videoPaused: typeof src.videoPaused === "boolean" ? src.videoPaused : DEFAULT_CONFIG.videoPaused,
        videoSpeed: Math.round(clampNumber(src.videoSpeed, DEFAULT_CONFIG.videoSpeed, 0.25, 2) * 100) / 100,
        videoLoop: typeof src.videoLoop === "boolean" ? src.videoLoop : DEFAULT_CONFIG.videoLoop,
        autoPauseOnBlur: typeof src.autoPauseOnBlur === "boolean" ? src.autoPauseOnBlur : DEFAULT_CONFIG.autoPauseOnBlur,
        autoPauseOnStream: typeof src.autoPauseOnStream === "boolean" ? src.autoPauseOnStream : DEFAULT_CONFIG.autoPauseOnStream,
        desktopSyncIntervalSec: Math.round(clampNumber(src.desktopSyncIntervalSec, DEFAULT_CONFIG.desktopSyncIntervalSec, 5, 300)),
        auroraPreset: isValidAuroraPreset(src.auroraPreset) ? src.auroraPreset : DEFAULT_CONFIG.auroraPreset,
        auroraSpeed: Math.round(clampNumber(src.auroraSpeed, DEFAULT_CONFIG.auroraSpeed, 0.25, 2) * 100) / 100,
        auroraIntensity: Math.round(clampNumber(src.auroraIntensity, DEFAULT_CONFIG.auroraIntensity, 20, 100))
    };
}

function readLocalConfig(): BackgroundConfig | null {
    try {
        const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
        if (!raw) return null;
        return sanitizeConfig(JSON.parse(raw));
    } catch {
        return null;
    }
}

function writeLocalConfig(config: BackgroundConfig) {
    try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
    } catch {
        // Ignore storage quota / privacy mode errors
    }
}

function readSettingsConfig(): BackgroundConfig | null {
    const plain = SettingsStore.plain.plugins?.CustomBackground;
    if (!plain) return null;

    let base: Record<string, unknown> = {};
    if (typeof plain.configJson === "string" && plain.configJson.trim()) {
        try {
            const parsed = JSON.parse(plain.configJson);
            if (parsed && typeof parsed === "object") {
                base = parsed as Record<string, unknown>;
            }
        } catch {
            // Ignore malformed JSON
        }
    }

    const hasExplicit = Boolean(
        plain.configJson ||
        plain.mode !== undefined ||
        plain.autoPauseOnBlur !== undefined ||
        plain.autoPauseOnStream !== undefined ||
        plain.desktopSyncIntervalSec !== undefined
    );
    if (!hasExplicit) return null;

    return sanitizeConfig({
        ...base,
        mode: isValidMode(plain.mode) ? plain.mode : base.mode,
        autoPauseOnBlur: typeof plain.autoPauseOnBlur === "boolean" ? plain.autoPauseOnBlur : base.autoPauseOnBlur,
        autoPauseOnStream: typeof plain.autoPauseOnStream === "boolean" ? plain.autoPauseOnStream : base.autoPauseOnStream,
        desktopSyncIntervalSec: typeof plain.desktopSyncIntervalSec === "number" ? plain.desktopSyncIntervalSec : base.desktopSyncIntervalSec
    });
}

function flushPersistConfig() {
    clearTimeout(persistTimer);
    persistTimer = undefined;

    const snapshot = { ...currentConfig };
    writeLocalConfig(snapshot);

    suppressSettingsSync = true;
    try {
        const serialized = JSON.stringify(snapshot);
        if (settings.store.mode !== snapshot.mode) settings.store.mode = snapshot.mode;
        if (settings.store.autoPauseOnBlur !== snapshot.autoPauseOnBlur) settings.store.autoPauseOnBlur = snapshot.autoPauseOnBlur;
        if (settings.store.autoPauseOnStream !== snapshot.autoPauseOnStream) settings.store.autoPauseOnStream = snapshot.autoPauseOnStream;
        if (settings.store.desktopSyncIntervalSec !== snapshot.desktopSyncIntervalSec) settings.store.desktopSyncIntervalSec = snapshot.desktopSyncIntervalSec;
        if (settings.store.configJson !== serialized) settings.store.configJson = serialized;
    } finally {
        suppressSettingsSync = false;
    }

    void DataStore.set(DATASTORE_KEY, snapshot).catch(() => {});
}

function schedulePersist(immediate = false) {
    writeLocalConfig(currentConfig);
    if (immediate) {
        flushPersistConfig();
        return;
    }
    clearTimeout(persistTimer);
    persistTimer = setTimeout(flushPersistConfig, 150);
}

function removeOverrideStyle() {
    if (overrideStyleEl) {
        overrideStyleEl.remove();
        overrideStyleEl = null;
    }
    document.getElementById(OVERRIDE_STYLE_ID)?.remove();
}

function shouldOverrideBackground(): boolean {
    return pluginRunning && (currentConfig.mode === "aurora" || (currentConfig.mode !== "default" && Boolean(activeMedia)));
}

function syncOverrideStyle() {
    if (!shouldOverrideBackground()) {
        removeOverrideStyle();
        return;
    }

    if (!overrideStyleEl || !overrideStyleEl.isConnected) {
        document.getElementById(OVERRIDE_STYLE_ID)?.remove();
        overrideStyleEl = document.createElement("style");
        overrideStyleEl.id = OVERRIDE_STYLE_ID;
        overrideStyleEl.textContent = `:root,
html,
body,
.theme-light,
.theme-dark,
.theme-darker,
.theme-midnight,
:is(.theme-dark, .theme-light .theme-dark),
:is(.theme-darker, .theme-light .theme-darker),
:is(.theme-midnight, .theme-light .theme-midnight) {
    --background-image: none !important;
}

html,
body,
#app-mount {
    background-color: transparent !important;
    background-image: none !important;
}

body::before,
#app-mount::before {
    background-image: none !important;
}`;
        document.head.appendChild(overrideStyleEl);
    } else if (document.head.lastElementChild !== overrideStyleEl) {
        document.head.appendChild(overrideStyleEl);
    }
}

function parseCustomHttpsUrl(input: string): { ok: true; media: ResolvedMedia; } | { ok: false; error: string; } {
    const trimmed = input.trim();
    if (!trimmed) {
        return { ok: false, error: t("Enter a valid https:// URL.", "Geçerli bir https:// bağlantısı gir.") };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { ok: false, error: t("Invalid URL format.", "Geçersiz URL biçimi.") };
    }

    if (parsed.protocol !== "https:") {
        return { ok: false, error: t("Only https:// URLs are supported for security.", "Güvenlik için yalnızca https:// bağlantıları desteklenir.") };
    }

    const lowerPath = parsed.pathname.toLowerCase();
    let kind: MediaKind = "image";
    if (lowerPath.endsWith(".mp4") || lowerPath.endsWith(".webm")) {
        kind = "video";
    } else if (lowerPath.endsWith(".gif")) {
        kind = "gif";
    }

    const segments = parsed.pathname.split("/").filter(Boolean);
    const rawName = segments[segments.length - 1] || parsed.hostname;
    let decodedName = rawName;
    try {
        decodedName = decodeURIComponent(rawName);
    } catch {
        // Keep raw filename segment
    }

    return {
        ok: true,
        media: {
            url: parsed.toString(),
            kind,
            name: decodedName,
            source: parsed.hostname
        }
    };
}

function restartDesktopPoller() {
    clearInterval(desktopPollTimer);
    desktopPollTimer = undefined;

    if (!pluginRunning || currentConfig.mode !== "desktop") return;

    const intervalMs = clampNumber(currentConfig.desktopSyncIntervalSec, 15, 5, 300) * 1000;
    desktopPollTimer = setInterval(() => {
        if (!pluginRunning || currentConfig.mode !== "desktop" || document.hidden) return;
        void syncDesktopWallpaper(false);
    }, intervalMs);
}

async function syncDesktopWallpaper(manual: boolean) {
    if (!pluginRunning) return;
    if (desktopInFlight) return desktopInFlight;

    desktopInFlight = (async () => {
        lastDesktopCheckAt = Date.now();
        if (manual || !activeMedia) {
            mediaBusy = true;
            notify();
        }

        try {
            const result = await Native.detectDesktopWallpaper();
            if (!pluginRunning || currentConfig.mode !== "desktop") return;

            if (!result.ok) {
                mediaError = result.error ?? t("Could not detect desktop wallpaper.", "Masaüstü duvar kağıdı algılanamadı.");
                if (manual) {
                    showToast({ text: mediaError, variant: "critical" });
                }
                syncOverrideStyle();
                notify();
                return;
            }

            mediaError = null;
            const unchanged =
                activeMedia != null &&
                activeMedia.path === result.path &&
                activeMedia.mtimeMs === result.mtimeMs &&
                activeMedia.url === result.url &&
                activeMedia.source === result.source;

            if (!unchanged) {
                lastNotifiedErrorUrl = "";
                activeMedia = {
                    url: result.url,
                    kind: result.kind,
                    name: result.name,
                    source: result.source,
                    path: result.path,
                    mtimeMs: result.mtimeMs
                };
                syncOverrideStyle();
                notify();
            }

            if (manual) {
                showToast({
                    text: t(`Desktop wallpaper updated (${result.source})`, `Masaüstü duvar kağıdı güncellendi (${result.source})`),
                    variant: "success"
                });
            }
        } catch (err) {
            logger.warn("Failed to read desktop wallpaper.", err);
            mediaError = t("An error occurred while reading the desktop wallpaper.", "Masaüstü duvar kağıdı okunurken hata oluştu.");
            if (manual) showToast({ text: mediaError, variant: "critical" });
            notify();
        } finally {
            if (mediaBusy) {
                mediaBusy = false;
                notify();
            }
            desktopInFlight = null;
        }
    })();

    return desktopInFlight;
}

async function syncCustomMedia(manual: boolean) {
    if (!pluginRunning || currentConfig.mode !== "custom") return;

    if (currentConfig.customPath) {
        mediaBusy = true;
        mediaError = null;
        notify();
        try {
            const result = await Native.activateLocalFile(currentConfig.customPath);
            if (!pluginRunning || currentConfig.mode !== "custom") return;

            if (!result.ok) {
                activeMedia = null;
                mediaError = result.error ?? t("Selected file could not be found.", "Seçilen dosya bulunamadı.");
                syncOverrideStyle();
                if (manual) showToast({ text: mediaError, variant: "critical" });
            } else {
                lastNotifiedErrorUrl = "";
                activeMedia = {
                    url: result.url,
                    kind: result.kind,
                    name: result.name,
                    source: result.source,
                    path: result.path,
                    mtimeMs: result.mtimeMs
                };
                mediaError = null;
                syncOverrideStyle();
            }
        } catch (err) {
            logger.warn("Failed to open custom background file.", err);
            activeMedia = null;
            mediaError = t("An error occurred while loading the custom file.", "Özel dosya yüklenirken hata oluştu.");
            syncOverrideStyle();
        } finally {
            mediaBusy = false;
            notify();
        }
        return;
    }

    if (currentConfig.customUrl) {
        const parsed = parseCustomHttpsUrl(currentConfig.customUrl);
        if (!parsed.ok) {
            activeMedia = null;
            mediaError = parsed.error;
            syncOverrideStyle();
            notify();
            return;
        }

        void Native.clearLocalFile().catch(() => {});
        lastNotifiedErrorUrl = "";
        activeMedia = parsed.media;
        mediaError = null;
        syncOverrideStyle();
        notify();
        return;
    }

    activeMedia = null;
    mediaError = null;
    setChameleonRgb(null);
    syncOverrideStyle();
    notify();
}

async function applyMode(mode: BackgroundMode, manual = true) {
    currentConfig = { ...currentConfig, mode };
    mediaError = null;
    schedulePersist(true);
    restartDesktopPoller();

    if (mode === "default") {
        activeMedia = null;
        mediaBusy = false;
        setChameleonRgb(null);
        syncOverrideStyle();
        notify();
        void Native.clearLocalFile().catch(() => {});
        return;
    }

    if (mode === "aurora") {
        activeMedia = null;
        mediaBusy = false;
        setChameleonRgb(AURORA_PRESETS[currentConfig.auroraPreset].rgb);
        syncOverrideStyle();
        notify();
        void Native.clearLocalFile().catch(() => {});
        return;
    }

    notify();
    if (mode === "desktop") {
        await syncDesktopWallpaper(manual);
    } else {
        await syncCustomMedia(manual);
    }
}

async function pickCustomFileAction() {
    if (mediaBusy) return;
    mediaBusy = true;
    mediaError = null;
    notify();

    try {
        const result = await Native.pickCustomFile();
        if (!pluginRunning) return;

        if (!result.ok) {
            if (!result.canceled && result.error) {
                mediaError = result.error;
                showToast({ text: result.error, variant: "critical" });
            }
            return;
        }

        currentConfig = {
            ...currentConfig,
            mode: "custom",
            customPath: result.path,
            customUrl: ""
        };
        lastNotifiedErrorUrl = "";
        activeMedia = {
            url: result.url,
            kind: result.kind,
            name: result.name,
            source: result.source,
            path: result.path,
            mtimeMs: result.mtimeMs
        };
        mediaError = null;
        schedulePersist(true);
        restartDesktopPoller();
        syncOverrideStyle();
        showToast({ text: t(`Background applied: ${result.name}`, `Arka plan uygulandı: ${result.name}`), variant: "success" });
    } catch (err) {
        logger.warn("File selection failed.", err);
        mediaError = t("Could not open the file picker.", "Dosya seçici açılamadı.");
        showToast({ text: mediaError, variant: "critical" });
    } finally {
        mediaBusy = false;
        notify();
    }
}

function applyCustomUrlAction(rawUrl: string) {
    const parsed = parseCustomHttpsUrl(rawUrl);
    if (!parsed.ok) {
        mediaError = parsed.error;
        showToast({ text: parsed.error, variant: "critical" });
        notify();
        return;
    }

    currentConfig = {
        ...currentConfig,
        mode: "custom",
        customPath: "",
        customUrl: parsed.media.url
    };
    lastNotifiedErrorUrl = "";
    activeMedia = parsed.media;
    mediaError = null;
    schedulePersist(true);
    restartDesktopPoller();
    syncOverrideStyle();
    void Native.clearLocalFile().catch(() => {});
    notify();
    showToast({ text: t("Custom URL applied as background.", "Özel bağlantı arka plan olarak uygulandı."), variant: "success" });
}

function updateConfig(patch: Partial<BackgroundConfig>, immediatePersist = false) {
    const prevInterval = currentConfig.desktopSyncIntervalSec;
    currentConfig = sanitizeConfig({ ...currentConfig, ...patch });
    schedulePersist(immediatePersist);
    if (currentConfig.desktopSyncIntervalSec !== prevInterval) {
        restartDesktopPoller();
    }
    notify();
}

function resetVisuals() {
    updateConfig(DEFAULT_VISUALS, true);
}

function handleMediaLoadError(url: string) {
    mediaError = t(
        "Failed to load media. The file may have been moved or the URL may be blocked by CSP.",
        "Medya yüklenemedi. Dosya taşınmış veya bağlantı CSP tarafından engellenmiş olabilir."
    );
    if (lastNotifiedErrorUrl !== url) {
        lastNotifiedErrorUrl = url;
        showToast({ text: mediaError, variant: "critical" });
    }
    notify();
}

function onWindowFocus() {
    windowFocused = true;
    notify();
}

function onWindowBlur() {
    windowFocused = false;
    notify();
}

function onVisibilityChange() {
    documentHidden = document.hidden;
    notify();
    if (!documentHidden && pluginRunning && currentConfig.mode === "desktop") {
        if (Date.now() - lastDesktopCheckAt > 2000) {
            void syncDesktopWallpaper(false);
        }
    }
}

function onSettingsChange() {
    if (!pluginRunning || suppressSettingsSync) return;
    const prevMode = currentConfig.mode;
    const prevInterval = currentConfig.desktopSyncIntervalSec;
    const next = sanitizeConfig({
        ...currentConfig,
        mode: settings.store.mode,
        autoPauseOnBlur: settings.store.autoPauseOnBlur,
        autoPauseOnStream: settings.store.autoPauseOnStream,
        desktopSyncIntervalSec: settings.store.desktopSyncIntervalSec
    });
    currentConfig = next;
    writeLocalConfig(next);
    void DataStore.set(DATASTORE_KEY, next).catch(() => {});

    if (next.mode !== prevMode) {
        void applyMode(next.mode, false);
        return;
    }

    if (next.desktopSyncIntervalSec !== prevInterval) {
        restartDesktopPoller();
    }
    notify();
}

function usePluginSnapshot() {
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    }, []);

    return {
        config: currentConfig,
        media: activeMedia,
        busy: mediaBusy,
        error: mediaError,
        windowFocused,
        documentHidden,
        litePaused,
        sleepPaused
    };
}

function onLiteModChanged() {
    const next = isLiteBackgroundPaused();
    if (next === litePaused) return;
    litePaused = next;
    notify();
}

function onSleepChanged(event: Event) {
    const { detail } = event as CustomEvent<{ sleeping?: unknown; }>;
    const next = Boolean(detail && typeof detail.sleeping === "boolean" && detail.sleeping);
    if (next === sleepPaused) return;
    sleepPaused = next;
    notify();
}

function useIsStreaming(): boolean {
    return useStateFromStores(
        [ApplicationStreamingStore],
        () => Boolean(
            ApplicationStreamingStore?.getCurrentUserActiveStream?.()
            || (ApplicationStreamingStore?.getAllActiveStreams?.()?.length ?? 0) > 0
        )
    );
}

function BackgroundLayer() {
    const {
        config,
        media,
        windowFocused: focused,
        documentHidden: hidden,
        litePaused: pausedByLite,
        sleepPaused: pausedBySleep
    } = usePluginSnapshot();
    const isStreaming = useIsStreaming();
    const videoRef = useRef<HTMLVideoElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);

    const isAurora = config.mode === "aurora";
    const active = isAurora || (config.mode !== "default" && media != null);
    const pausedByBlur = config.autoPauseOnBlur && (!focused || hidden);
    const pausedBySleepEffective = config.autoPauseOnBlur && pausedBySleep;
    const pausedByStream = config.autoPauseOnStream && isStreaming;
    const shouldPauseVideo = config.videoPaused || pausedByBlur || pausedByStream || pausedByLite || pausedBySleepEffective;
    const shouldPauseAurora = pausedByBlur || pausedByStream || pausedByLite || pausedBySleepEffective;

    useEffect(() => {
        if (!active || isAurora || !media || media.kind !== "video") return;
        const video = videoRef.current;
        if (!video) return;

        video.playbackRate = config.videoSpeed;
        video.loop = config.videoLoop;

        if (shouldPauseVideo) {
            if (!video.paused) video.pause();
        } else {
            void video.play().catch(() => {});
        }
    }, [active, isAurora, media?.url, media?.kind, shouldPauseVideo, config.videoSpeed, config.videoLoop]);

    useEffect(() => {
        if (!active) {
            setChameleonRgb(null);
            return;
        }

        if (isAurora) {
            setChameleonRgb(AURORA_PRESETS[config.auroraPreset].rgb);
            return;
        }

        if (!media) return;

        if (media.kind === "video") {
            const video = videoRef.current;
            if (video && video.readyState >= 2) {
                sampleMediaColor(video);
            }

            const timer = setInterval(() => {
                const currentVideo = videoRef.current;
                if (!currentVideo || currentVideo.paused || document.hidden) return;
                if (getCurrentPalette().id !== "chameleon") return;
                sampleMediaColor(currentVideo);
            }, VIDEO_RESAMPLE_MS);

            return () => clearInterval(timer);
        }

        const img = imgRef.current;
        if (img && img.complete && img.naturalWidth > 0) {
            sampleMediaColor(img);
        }
    }, [active, isAurora, config.auroraPreset, media?.url, media?.kind]);

    if (!active) return null;

    const filters: string[] = [];
    if (config.blur > 0) filters.push(`blur(${config.blur}px)`);
    if (config.brightness !== 100) filters.push(`brightness(${config.brightness}%)`);
    if (config.saturation !== 100) filters.push(`saturate(${config.saturation}%)`);

    const filterValue = filters.length > 0 ? filters.join(" ") : "none";
    const blurTransform = config.blur > 0 ? "scale(1.06)" : undefined;

    if (isAurora) {
        const auroraStyle: CSSProperties = {
            filter: filterValue,
            transform: blurTransform
        };

        return (
            <div className={cl("stage")}>
                <AuroraShader
                    preset={config.auroraPreset}
                    speed={config.auroraSpeed}
                    intensity={config.auroraIntensity}
                    paused={shouldPauseAurora}
                    style={auroraStyle}
                />
                <div className={cl("dim")} style={{ opacity: config.dim / 100 }} />
            </div>
        );
    }

    if (!media) return null;

    const mediaStyle: CSSProperties = {
        objectFit: config.fit,
        filter: filterValue,
        transform: blurTransform
    };

    const syncVideoPlayback = () => {
        const video = videoRef.current;
        if (!video) return;
        video.playbackRate = config.videoSpeed;
        video.loop = config.videoLoop;
        if (shouldPauseVideo) {
            if (!video.paused) video.pause();
        } else {
            void video.play().catch(() => {});
        }
    };

    const handleVideoLoadedData = () => {
        syncVideoPlayback();
        sampleMediaColor(videoRef.current);
    };

    return (
        <div className={cl("stage")}>
            {media.kind === "video" ? (
                <video
                    ref={videoRef}
                    key={media.url}
                    className={cl("media")}
                    src={media.url}
                    crossOrigin={media.url.startsWith("http://127.0.0.1:") ? "anonymous" : undefined}
                    style={mediaStyle}
                    autoPlay={!shouldPauseVideo}
                    muted
                    playsInline
                    loop={config.videoLoop}
                    preload="auto"
                    disablePictureInPicture
                    disableRemotePlayback
                    onLoadedData={handleVideoLoadedData}
                    onCanPlay={syncVideoPlayback}
                    onSeeked={() => sampleMediaColor(videoRef.current)}
                    onError={() => handleMediaLoadError(media.url)}
                />
            ) : (
                <img
                    ref={imgRef}
                    key={media.url}
                    className={cl("media")}
                    src={media.url}
                    crossOrigin={media.url.startsWith("http://127.0.0.1:") ? "anonymous" : undefined}
                    alt=""
                    decoding="async"
                    draggable={false}
                    style={mediaStyle}
                    onLoad={e => sampleMediaColor(e.currentTarget)}
                    onError={() => handleMediaLoadError(media.url)}
                />
            )}
            <div className={cl("dim")} style={{ opacity: config.dim / 100 }} />
        </div>
    );
}

function HeaderIconWithDot({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const { config } = usePluginSnapshot();
    const isActive = config.mode !== "default";

    return (
        <span className={cl("icon-wrap")}>
            <WallpaperIcon width={width} height={height} />
            {isActive && <span className={cl("dot")} />}
        </span>
    );
}

function BackgroundHeaderButton() {
    const lang = useEwogLanguage();
    const {
        config,
        media,
        busy,
        error,
        windowFocused: focused,
        documentHidden: hidden,
        litePaused: pausedByLite,
        sleepPaused: pausedBySleep
    } = usePluginSnapshot();
    const isStreaming = useIsStreaming();
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const buttonRef = useRef<HTMLDivElement>(null);

    const canAutoPause = config.mode === "aurora" || (media?.kind === "video" && !config.videoPaused);
    const autoPausedReason = canAutoPause
        ? (pausedByLite
            ? t("Auto-paused (LiteMode)", "Otomatik duraklatıldı (Lite Mod)", lang)
            : pausedBySleep
                ? t("Auto-paused (Sleep Mode)", "Otomatik duraklatıldı (Uyku Modu)", lang)
                : config.autoPauseOnStream && isStreaming
                    ? t("Auto-paused (streaming)", "Otomatik duraklatıldı (yayın)", lang)
                    : config.autoPauseOnBlur && (!focused || hidden)
                        ? t("Auto-paused", "Otomatik duraklatıldı", lang)
                        : null)
        : null;

    const tooltip = config.mode === "default"
        ? t("Background · Default", "Arka Plan · Varsayılan", lang)
        : config.mode === "aurora"
            ? `${t("Background", "Arka Plan", lang)} · Aurora GPU (${getAuroraPresetLabel(config.auroraPreset, lang)})`
            : config.mode === "desktop"
                ? `${t("Background · Desktop", "Arka Plan · Masaüstü", lang)}${media?.source ? ` (${media.source})` : ""}`
                : `${t("Background", "Arka Plan", lang)} · ${media?.name ?? t("Custom File", "Özel Dosya", lang)}`;

    function handleToggle(event: MouseEvent<HTMLDivElement>) {
        event.preventDefault();
        event.stopPropagation();
        const rect = buttonRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(prev => !prev);
    }

    return (
        <>
            <HeaderBarButton
                ref={buttonRef}
                icon={HeaderIconWithDot}
                tooltip={tooltip}
                aria-label={tooltip}
                selected={open || config.mode !== "default"}
                className={cl("header-btn")}
                onClick={handleToggle}
                onContextMenu={handleToggle}
            />
            {open && (
                <BackgroundPanel
                    anchorRect={anchorRect}
                    config={config}
                    media={media}
                    busy={busy}
                    error={error}
                    autoPausedReason={autoPausedReason}
                    onClose={() => setOpen(false)}
                    onSetMode={mode => void applyMode(mode, true)}
                    onRefreshDesktop={() => void syncDesktopWallpaper(true)}
                    onPickCustomFile={() => void pickCustomFileAction()}
                    onApplyCustomUrl={applyCustomUrlAction}
                    onUpdateConfig={updateConfig}
                    onResetVisuals={resetVisuals}
                />
            )}
        </>
    );
}

export default definePlugin({
    name: "CustomBackground",
    description: "Dynamic background manager with desktop wallpaper sync, WebGL Aurora shader, custom video/GIF/image support, Chameleon theme matching, and smart auto-pause.",
    authors: [EwogDevs.OWog],
    tags: ["Appearance", "Customisation"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: WallpaperIcon,
        render: () => <BackgroundHeaderButton />
    },

    flux: {
        CONNECTION_OPEN() {
            if (shouldOverrideBackground()) {
                syncOverrideStyle();
            }
        }
    },

    start() {
        pluginRunning = true;
        windowFocused = document.hasFocus();
        documentHidden = document.hidden;
        litePaused = isLiteBackgroundPaused();
        sleepPaused = false;
        lastNotifiedErrorUrl = "";
        mediaError = null;

        const fromSettings = readSettingsConfig();
        const fromLocal = readLocalConfig();
        currentConfig = fromSettings ?? fromLocal ?? { ...DEFAULT_CONFIG };

        if (!fromSettings && fromLocal) {
            flushPersistConfig();
        } else if (fromSettings) {
            writeLocalConfig(fromSettings);
        }

        document.getElementById(LAYER_ELEMENT_ID)?.remove();
        layerContainer = document.createElement("div");
        layerContainer.id = LAYER_ELEMENT_ID;
        layerContainer.setAttribute("aria-hidden", "true");
        document.body.prepend(layerContainer);
        layerRoot = createRoot(layerContainer);
        layerRoot.render(
            <ErrorBoundary noop>
                <BackgroundLayer />
            </ErrorBoundary>
        );

        window.addEventListener("focus", onWindowFocus);
        window.addEventListener("blur", onWindowBlur);
        window.addEventListener("ewog:litemod-changed", onLiteModChanged);
        window.addEventListener("ewog:sleep-changed", onSleepChanged);
        document.addEventListener("visibilitychange", onVisibilityChange);

        SettingsStore.addChangeListener("plugins.CustomBackground.mode", onSettingsChange);
        SettingsStore.addChangeListener("plugins.CustomBackground.autoPauseOnBlur", onSettingsChange);
        SettingsStore.addChangeListener("plugins.CustomBackground.autoPauseOnStream", onSettingsChange);
        SettingsStore.addChangeListener("plugins.CustomBackground.desktopSyncIntervalSec", onSettingsChange);

        restartDesktopPoller();
        if (currentConfig.mode === "desktop") {
            void syncDesktopWallpaper(false);
        } else if (currentConfig.mode === "custom") {
            void syncCustomMedia(false);
        } else {
            syncOverrideStyle();
        }

        reassertTimer = setTimeout(() => {
            if (shouldOverrideBackground()) {
                syncOverrideStyle();
            }
        }, 1500);

        if (!fromSettings && !fromLocal) {
            void DataStore.get(DATASTORE_KEY).then(stored => {
                if (!pluginRunning || !stored) return;
                const restored = sanitizeConfig(stored);
                currentConfig = restored;
                flushPersistConfig();
                restartDesktopPoller();
                if (restored.mode === "desktop") {
                    void syncDesktopWallpaper(false);
                } else if (restored.mode === "custom") {
                    void syncCustomMedia(false);
                } else {
                    syncOverrideStyle();
                    notify();
                }
            }).catch(() => {});
        }
    },

    stop() {
        pluginRunning = false;
        if (persistTimer) flushPersistConfig();

        clearInterval(desktopPollTimer);
        desktopPollTimer = undefined;
        clearTimeout(reassertTimer);
        reassertTimer = undefined;
        desktopInFlight = null;

        window.removeEventListener("focus", onWindowFocus);
        window.removeEventListener("blur", onWindowBlur);
        window.removeEventListener("ewog:litemod-changed", onLiteModChanged);
        window.removeEventListener("ewog:sleep-changed", onSleepChanged);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        litePaused = false;
        sleepPaused = false;

        SettingsStore.removeChangeListener("plugins.CustomBackground.mode", onSettingsChange);
        SettingsStore.removeChangeListener("plugins.CustomBackground.autoPauseOnBlur", onSettingsChange);
        SettingsStore.removeChangeListener("plugins.CustomBackground.autoPauseOnStream", onSettingsChange);
        SettingsStore.removeChangeListener("plugins.CustomBackground.desktopSyncIntervalSec", onSettingsChange);

        activeMedia = null;
        mediaBusy = false;
        mediaError = null;
        setChameleonRgb(null);
        sampleCanvas = null;
        sampleCtx = null;
        removeOverrideStyle();

        layerRoot?.unmount();
        layerContainer?.remove();
        layerRoot = null;
        layerContainer = null;

        void Native.clearLocalFile().catch(() => {});
        notify();
    }
});
