import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import {
    ReactDOM,
    RTCConnectionStore,
    showToast,
    Tooltip,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

import { CapturesViewContent } from "./CapturesView";
import type { CaptureSource } from "./native";

const cl = classNameFactory("vc-eseskayit-");
const logger = new Logger("ScreenRecorder");
const getNative = () => EwogNative.pluginHelpers.ScreenRecorder as PluginNative<typeof import("./native")>;

const SELECTED_SOURCE_STORAGE_KEY = "ESesKayit_selectedSourceId";
const HEADER_SETTING_KEYS: ("onlyInVoice" | "screenshotShortcut" | "recordShortcut")[] = [
    "onlyInVoice",
    "screenshotShortcut",
    "recordShortcut"
];
const POPOVER_SETTING_KEYS: (
    | "onlyInVoice"
    | "screenshotShortcut"
    | "recordShortcut"
    | "captureMicAudio"
    | "captureOthersAudio"
)[] = [
    "onlyInVoice",
    "screenshotShortcut",
    "recordShortcut",
    "captureMicAudio",
    "captureOthersAudio"
];
const ONLY_IN_VOICE_KEY: ["onlyInVoice"] = ["onlyInVoice"];
const RECORD_SHORTCUT_KEY: ["recordShortcut"] = ["recordShortcut"];

const settings = definePluginSettings({
    onlyInVoice: {
        type: OptionType.BOOLEAN,
        description: "Enable capture shortcuts only while connected to a voice channel.",
        default: true
    },
    screenshotShortcut: {
        type: OptionType.STRING,
        description: "Keyboard shortcut for taking a screenshot (e.g. Alt+Shift+S).",
        default: "Alt+Shift+S"
    },
    recordShortcut: {
        type: OptionType.STRING,
        description: "Keyboard shortcut for starting or stopping screen recording (e.g. Alt+Shift+R).",
        default: "Alt+Shift+R"
    },
    copyScreenshot: {
        type: OptionType.BOOLEAN,
        description: "Also copy captured screenshots to the clipboard.",
        default: true
    },
    recordFps: {
        type: OptionType.SELECT,
        description: "Frame rate (FPS) for screen recordings.",
        options: [
            { label: "30 FPS", value: 30, default: true },
            { label: "60 FPS", value: 60 }
        ]
    },
    recordQuality: {
        type: OptionType.SELECT,
        description: "Video quality for screen recordings.",
        options: [
            { label: "Medium (4 Mbps)", value: "medium" },
            { label: "High (8 Mbps)", value: "high", default: true }
        ]
    },
    captureMicAudio: {
        type: OptionType.BOOLEAN,
        description: "Include your own microphone audio in screen recordings.",
        default: true
    },
    captureOthersAudio: {
        type: OptionType.BOOLEAN,
        description: "Include system and voice channel audio in screen recordings.",
        default: true
    }
});

interface ParsedShortcut {
    ctrl: boolean;
    alt: boolean;
    shift: boolean;
    meta: boolean;
    key: string;
}

export interface CaptureStateSnapshot {
    isRecording: boolean;
    isFinalizing: boolean;
    isCapturingScreenshot: boolean;
    recordingStartedAt: number | null;
    selectedSourceId: string;
    sources: CaptureSource[];
    sourcesLoading: boolean;
    sourcesError: string | null;
    lastCapturePath: string | null;
    lastCaptureName: string | null;
    activeRecordingSourceName: string | null;
    capturesRevision: number;
}

let pluginRunning = false;
let isRecording = false;
let isStartingRecording = false;
let isFinalizing = false;
let isCapturingScreenshot = false;
let recordingStartedAt: number | null = null;
let selectedSourceId = "";
let cachedSources: CaptureSource[] = [];
let sourcesLoading = false;
let sourcesError: string | null = null;
let lastCapturePath: string | null = null;
let lastCaptureName: string | null = null;
let activeRecordingSourceName: string | null = null;
let capturesRevision = 0;

let activeRecorder: MediaRecorder | null = null;
let activeStreams: MediaStream[] = [];
let activeAudioContext: AudioContext | null = null;
let recordedChunks: Blob[] = [];
let activeRecordingMime = "video/webm";
let stopFallbackTimer: ReturnType<typeof setTimeout> | undefined;

const stateListeners = new Set<() => void>();

function notifyState() {
    for (const listener of stateListeners) listener();
}

function getStateSnapshot(): CaptureStateSnapshot {
    return {
        isRecording,
        isFinalizing,
        isCapturingScreenshot,
        recordingStartedAt,
        selectedSourceId,
        sources: cachedSources,
        sourcesLoading,
        sourcesError,
        lastCapturePath,
        lastCaptureName,
        activeRecordingSourceName,
        capturesRevision
    };
}

function readStoredSourceId(): string {
    try {
        return localStorage.getItem(SELECTED_SOURCE_STORAGE_KEY) ?? "";
    } catch {
        return "";
    }
}

function writeStoredSourceId(id: string) {
    selectedSourceId = id;
    try {
        if (id) localStorage.setItem(SELECTED_SOURCE_STORAGE_KEY, id);
        else localStorage.removeItem(SELECTED_SOURCE_STORAGE_KEY);
    } catch {
        // Ignore storage errors
    }
    notifyState();
}

function stopStreamTracks(stream: MediaStream | null | undefined) {
    if (!stream) return;
    for (const track of stream.getTracks()) {
        try {
            track.onended = null;
            track.stop();
        } catch {
            // Ignore track stop errors
        }
    }
}

function stopAllActiveRecordingStreams() {
    const streams = activeStreams.splice(0);
    for (const stream of streams) stopStreamTracks(stream);
    if (activeAudioContext) {
        const ctx = activeAudioContext;
        activeAudioContext = null;
        void ctx.close().catch(() => {});
    }
}

function formatDuration(startedAt: number | null, now = Date.now()): string {
    if (!startedAt) return "00:00";
    const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");
    if (hours > 0) return `${String(hours).padStart(2, "0")}:${mm}:${ss}`;
    return `${mm}:${ss}`;
}

function describeCaptureError(error: unknown): string {
    if (error instanceof DOMException || error instanceof Error) {
        const name = error.name || "";
        const msg = error.message || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
            return t(
                "Screen capture permission was denied. Check your system privacy settings.",
                "Ekran yakalama izni reddedildi. Sistem gizlilik ayarlarını kontrol et."
            );
        }
        if (name === "NotFoundError" || name === "DevicesNotFoundError") {
            return t("Selected screen or window source was not found.", "Seçili ekran veya pencere kaynağı bulunamadı.");
        }
        if (name === "NotReadableError" || name === "TrackStartError") {
            return t(
                "Screen source could not be read. Another app or system permission may be blocking it.",
                "Ekran kaynağı okunamadı. Başka bir uygulama veya sistem izni engelliyor olabilir."
            );
        }
        if (name === "AbortError") {
            return t("Screen capture was canceled.", "Ekran yakalama işlemi iptal edildi.");
        }
        if (name === "OverconstrainedError") {
            return t("Requested capture settings are not supported by this source.", "İstenen yakalama ayarları bu kaynakta desteklenmiyor.");
        }
        if (msg.trim().length > 0 && /[\p{L}]/u.test(msg)) {
            return msg;
        }
    }
    return t("Failed to start screen capture. Check your system permissions.", "Ekran yakalama başlatılamadı. Sistem izinlerini kontrol et.");
}

async function refreshSources(silent = false): Promise<CaptureSource[]> {
    sourcesLoading = true;
    sourcesError = null;
    notifyState();

    try {
        const result = await getNative().listSources();
        if (!result.ok) {
            sourcesError = result.error;
            cachedSources = [];
            if (!silent) showToast({ text: result.error, variant: "critical" });
            return [];
        }

        cachedSources = result.sources;
        sourcesError = null;
        return cachedSources;
    } catch (err) {
        logger.warn("Failed to list screen sources.", err);
        sourcesError = t("Failed to list screen sources.", "Ekran kaynakları alınamadı.");
        cachedSources = [];
        if (!silent) showToast({ text: sourcesError, variant: "critical" });
        return [];
    } finally {
        sourcesLoading = false;
        notifyState();
    }
}

async function acquireScreenStream(
    sourceId?: string,
    fps = 30,
    includeDesktopAudio = false
): Promise<{ stream: MediaStream; sourceName: string; sourceId: string; }> {
    let targetId = sourceId;
    let sourceName = t("Screen", "Ekran");

    if (!targetId) {
        const sources = await refreshSources(true);
        if (sources.length === 0) {
            throw new Error(sourcesError ?? t("No screen or window sources available to capture.", "Yakalanabilecek ekran veya pencere kaynağı bulunamadı."));
        }

        const preferred = selectedSourceId
            ? sources.find(src => src.id === selectedSourceId)
            : undefined;
        const chosen = preferred ?? sources.find(src => src.kind === "screen") ?? sources[0];
        targetId = chosen.id;
        sourceName = chosen.name;
    } else {
        const match = cachedSources.find(src => src.id === targetId);
        if (match) sourceName = match.name;
    }

    if (includeDesktopAudio) {
        const audioVideoConstraints = {
            audio: {
                mandatory: {
                    chromeMediaSource: "desktop",
                    chromeMediaSourceId: targetId
                }
            },
            video: {
                mandatory: {
                    chromeMediaSource: "desktop",
                    chromeMediaSourceId: targetId,
                    maxFrameRate: fps
                }
            }
        } as unknown as MediaStreamConstraints;

        try {
            const stream = await navigator.mediaDevices.getUserMedia(audioVideoConstraints);
            return { stream, sourceName, sourceId: targetId };
        } catch (audioErr) {
            logger.warn("Masaüstü geri döngü sesi doğrudan alınamadı, video-only akışa düşülüyor.", audioErr);
        }
    }

    const constraints = {
        audio: false,
        video: {
            mandatory: {
                chromeMediaSource: "desktop",
                chromeMediaSourceId: targetId,
                maxFrameRate: fps
            }
        }
    } as unknown as MediaStreamConstraints;

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    return { stream, sourceName, sourceId: targetId };
}

interface OthersAudioResult {
    streams: MediaStream[];
    ownedStreams: MediaStream[];
    captured: boolean;
}

const SYSTEM_MONITOR_KEYWORDS = ["monitor of", "stereo mix", "loopback", "what u hear"];

function collectVoiceElementAudioStreams(): MediaStream[] {
    const seenTrackIds = new Set<string>();
    const clonedStreams: MediaStream[] = [];
    const audioElements = document.querySelectorAll("audio");

    for (const el of audioElements) {
        const srcObj = el.srcObject;
        if (!(srcObj instanceof MediaStream)) continue;

        for (const track of srcObj.getAudioTracks()) {
            if (track.readyState !== "live" || !track.enabled) continue;
            if (seenTrackIds.has(track.id)) continue;
            seenTrackIds.add(track.id);

            try {
                const cloned = track.clone();
                if (cloned.readyState === "live") {
                    clonedStreams.push(new MediaStream([cloned]));
                } else {
                    cloned.stop();
                }
            } catch (err) {
                logger.warn("Ses kanalı izi klonlanamadı.", err);
            }
        }
    }

    return clonedStreams;
}

function rankMonitorAudioInputs(
    devices: MediaDeviceInfo[],
    defaultMonitor: string | null
): MediaDeviceInfo[] {
    const audioInputs = devices.filter(
        dev => dev.kind === "audioinput" && Boolean(dev.deviceId) && Boolean(dev.label)
    );
    if (audioInputs.length === 0) return [];

    const normalizedMonitor = defaultMonitor?.trim().toLowerCase() || "";
    const normalizedSink = normalizedMonitor.endsWith(".monitor")
        ? normalizedMonitor.slice(0, -".monitor".length)
        : "";

    const primaryMatches: MediaDeviceInfo[] = [];
    const secondaryMatches: MediaDeviceInfo[] = [];

    for (const dev of audioInputs) {
        const label = dev.label.toLowerCase();
        const isDefaultMonitorMatch =
            Boolean(normalizedMonitor) &&
            (label === normalizedMonitor ||
                label.includes(normalizedMonitor) ||
                (Boolean(normalizedSink) && label.includes("monitor") && label.includes(normalizedSink)));

        if (isDefaultMonitorMatch) {
            primaryMatches.push(dev);
            continue;
        }

        if (SYSTEM_MONITOR_KEYWORDS.some(keyword => label.includes(keyword))) {
            secondaryMatches.push(dev);
        }
    }

    return [...primaryMatches, ...secondaryMatches];
}

async function acquireOthersAudioStreams(
    _sourceId: string,
    screenStream: MediaStream
): Promise<OthersAudioResult> {
    // Tier 1: Electron Desktop Loopback (natively works on Windows WASAPI)
    const desktopAudioTracks = screenStream
        .getAudioTracks()
        .filter(track => track.readyState === "live");
    if (desktopAudioTracks.length > 0) {
        return {
            streams: [new MediaStream(desktopAudioTracks)],
            ownedStreams: [],
            captured: true
        };
    }

    // Tier 2: Discord Live Voice <audio> Elements (works on both Linux & Windows in voice)
    const voiceStreams = collectVoiceElementAudioStreams();
    if (voiceStreams.length > 0) {
        return {
            streams: voiceStreams,
            ownedStreams: voiceStreams,
            captured: true
        };
    }

    // Tier 3: Linux PipeWire / PulseAudio (or Stereo Mix / Loopback) System Monitor Fallback
    let defaultMonitor: string | null = null;
    try {
        const hint = await getNative().getAudioMonitorHint();
        defaultMonitor = hint?.defaultMonitor ?? null;
    } catch (err) {
        logger.warn("Sistem ses monitörü ipucu alınamadı.", err);
    }

    let devices: MediaDeviceInfo[] = [];
    try {
        devices = await navigator.mediaDevices.enumerateDevices();
    } catch (err) {
        logger.warn("Ses aygıtları listelenemedi.", err);
        return { streams: [], ownedStreams: [], captured: false };
    }

    const candidates = rankMonitorAudioInputs(devices, defaultMonitor);
    for (const dev of candidates) {
        try {
            const monitorStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    deviceId: { exact: dev.deviceId },
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                },
                video: false
            });

            if (monitorStream.getAudioTracks().some(track => track.readyState === "live")) {
                return {
                    streams: [monitorStream],
                    ownedStreams: [monitorStream],
                    captured: true
                };
            }

            stopStreamTracks(monitorStream);
        } catch (err) {
            logger.warn(`Sistem ses monitörü açılamadı (${dev.label}).`, err);
        }
    }

    return { streams: [], ownedStreams: [], captured: false };
}

async function createMixedAudioStream(
    audioStreams: MediaStream[]
): Promise<{ audioContext: AudioContext; mixedStream: MediaStream; } | null> {
    if (audioStreams.length === 0) return null;

    const audioContext = new AudioContext();
    try {
        if (audioContext.state === "suspended") {
            await audioContext.resume().catch(() => {});
        }

        const destination = audioContext.createMediaStreamDestination();
        let connectedCount = 0;

        for (const stream of audioStreams) {
            if (!stream.getAudioTracks().some(track => track.readyState === "live")) continue;
            try {
                const sourceNode = audioContext.createMediaStreamSource(stream);
                const gainNode = audioContext.createGain();
                gainNode.gain.value = 1;
                sourceNode.connect(gainNode);
                gainNode.connect(destination);
                connectedCount += 1;
            } catch (err) {
                logger.warn("Ses akışı karıştırıcıya bağlanamadı.", err);
            }
        }

        if (connectedCount === 0 || destination.stream.getAudioTracks().length === 0) {
            void audioContext.close().catch(() => {});
            return null;
        }

        return { audioContext, mixedStream: destination.stream };
    } catch (err) {
        void audioContext.close().catch(() => {});
        throw err;
    }
}

function buildRecordingStartToast(
    wantMic: boolean,
    wantOthers: boolean,
    hasMic: boolean,
    hasOthers: boolean
): string {
    let base: string;
    if (hasMic && hasOthers) {
        base = t("Recording started (Mic + System audio)", "Kayıt başladı (Mikrofon + Diğerlerinin sesi)");
    } else if (hasMic) {
        base = t("Recording started (Microphone only)", "Kayıt başladı (Yalnızca mikrofon)");
    } else if (hasOthers) {
        base = t("Recording started (System/voice audio only)", "Kayıt başladı (Yalnızca sistem/diğerlerinin sesi)");
    } else {
        base = t("Recording started (Muted)", "Kayıt başladı (Sessiz)");
    }

    const missingMic = wantMic && !hasMic;
    const missingOthers = wantOthers && !hasOthers;
    if (!missingMic && !missingOthers) return base;
    if (missingMic && missingOthers) {
        return `${base} · ${t("Could not capture microphone or system audio.", "Mikrofon ve sistem/diğerlerinin sesi yakalanamadı.")}`;
    }
    return missingMic
        ? `${base} · ${t("Microphone access unavailable.", "Mikrofon erişimi alınamadı.")}`
        : `${base} · ${t("System/voice audio unavailable.", "Sistem/diğerlerinin sesi yakalanamadı.")}`;
}

function waitForDecodedVideoFrame(video: HTMLVideoElement): Promise<void> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timeoutId = setTimeout(() => {
            if (!settled) {
                settled = true;
                cleanup();
                reject(new Error(t("Timed out waiting for screen frame.", "Ekran karesi zaman aşımına uğradı.")));
            }
        }, 5000);

        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            cleanup();
            resolve();
        };

        const fail = (reason: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            cleanup();
            reject(reason instanceof Error ? reason : new Error(t("Could not read video stream.", "Video akışı okunamadı.")));
        };

        const waitOnePaintedFrame = () => {
            const rvfc = (video as HTMLVideoElement & {
                requestVideoFrameCallback?: (cb: () => void) => number;
            }).requestVideoFrameCallback;

            if (typeof rvfc === "function") {
                const fallback = setTimeout(finish, 300);
                rvfc.call(video, () => {
                    clearTimeout(fallback);
                    finish();
                });
            } else {
                requestAnimationFrame(() => requestAnimationFrame(finish));
            }
        };

        const onLoadedData = () => {
            void video.play().then(waitOnePaintedFrame).catch(fail);
        };

        const onError = () => fail(new Error(t("Failed to capture video frame.", "Video karesi yakalanamadı.")));

        const cleanup = () => {
            video.removeEventListener("loadeddata", onLoadedData);
            video.removeEventListener("error", onError);
        };

        video.addEventListener("loadeddata", onLoadedData, { once: true });
        video.addEventListener("error", onError, { once: true });

        if (video.readyState >= 2) {
            onLoadedData();
        }
    });
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (!blob) {
                reject(new Error(t("Failed to create PNG image.", "PNG görüntüsü oluşturulamadı.")));
                return;
            }
            void blob.arrayBuffer()
                .then(buffer => resolve(new Uint8Array(buffer)))
                .catch(reject);
        }, "image/png");
    });
}

export async function takeScreenshot(sourceId?: string): Promise<void> {
    if (isCapturingScreenshot) return;
    isCapturingScreenshot = true;
    notifyState();

    let stream: MediaStream | null = null;
    try {
        const acquired = await acquireScreenStream(sourceId, 30);
        ({ stream } = acquired);

        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;

        await waitForDecodedVideoFrame(video);

        const width = video.videoWidth;
        const height = video.videoHeight;
        if (width <= 0 || height <= 0) {
            throw new Error(t("Could not read screenshot dimensions.", "Ekran görüntüsü boyutu alınamadı."));
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            throw new Error(t("Could not create drawing context.", "Çizim bağlamı oluşturulamadı."));
        }

        ctx.drawImage(video, 0, 0, width, height);

        // Immediately release media stream before encoding & IPC
        video.pause();
        video.srcObject = null;
        stopStreamTracks(stream);
        stream = null;

        const pngBytes = await canvasToPngBytes(canvas);
        const copyRequested = Boolean(settings.store.copyScreenshot);
        const saved = await getNative().saveScreenshot(pngBytes, copyRequested);

        if (!saved.ok) {
            showToast({ text: saved.error, variant: "critical" });
            return;
        }

        lastCapturePath = saved.filePath;
        lastCaptureName = saved.filename;
        capturesRevision += 1;
        notifyState();

        const toastText = copyRequested && saved.copied
            ? t("Screenshot saved and copied to clipboard.", "Ekran görüntüsü kaydedildi ve panoya kopyalandı.")
            : t("Screenshot saved.", "Ekran görüntüsü kaydedildi.");
        showToast({ text: toastText, variant: "success" });
    } catch (err) {
        logger.warn("Failed to take screenshot.", err);
        showToast({ text: describeCaptureError(err), variant: "critical" });
    } finally {
        stopStreamTracks(stream);
        isCapturingScreenshot = false;
        notifyState();
    }
}

function pickRecorderMimeType(hasAudio: boolean): string {
    const candidates = hasAudio
        ? [
            "video/webm;codecs=vp9,opus",
            "video/webm;codecs=vp8,opus",
            "video/webm;codecs=vp9",
            "video/webm;codecs=vp8",
            "video/webm"
        ]
        : [
            "video/webm;codecs=vp9",
            "video/webm;codecs=vp8",
            "video/webm"
        ];

    for (const mime of candidates) {
        if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) {
            return mime;
        }
    }
    return "";
}

async function finalizeRecordedChunks(chunks: Blob[], mimeType: string, silent: boolean) {
    try {
        if (chunks.length === 0) {
            if (!silent) showToast({ text: t("No recording data was captured.", "Kayıt verisi oluşturulamadı."), variant: "critical" });
            return;
        }

        const blob = new Blob(chunks, { type: mimeType || "video/webm" });
        if (blob.size === 0) {
            if (!silent) showToast({ text: t("Recording data is empty.", "Kayıt verisi boş."), variant: "critical" });
            return;
        }

        const bytes = new Uint8Array(await blob.arrayBuffer());
        const saved = await getNative().saveRecording(bytes);
        if (!saved.ok) {
            if (!silent) showToast({ text: saved.error, variant: "critical" });
            return;
        }

        lastCapturePath = saved.filePath;
        lastCaptureName = saved.filename;
        capturesRevision += 1;
        notifyState();

        if (!silent) {
            showToast({
                text: t(`Screen recording saved: ${saved.filename}`, `Ekran kaydı kaydedildi: ${saved.filename}`),
                variant: "success"
            });
        }
    } catch (err) {
        logger.warn("Failed to save screen recording.", err);
        if (!silent) {
            showToast({ text: t("Failed to save screen recording.", "Ekran kaydı kaydedilemedi."), variant: "critical" });
        }
    } finally {
        isFinalizing = false;
        notifyState();
    }
}

function stopRecording(options: { silent?: boolean; discard?: boolean; } = {}) {
    const { silent = false, discard = false } = options;
    const recorder = activeRecorder;

    if (!recorder) {
        stopAllActiveRecordingStreams();
        isRecording = false;
        isFinalizing = false;
        recordingStartedAt = null;
        activeRecordingSourceName = null;
        recordedChunks = [];
        notifyState();
        return;
    }

    activeRecorder = null;
    isRecording = false;
    recordingStartedAt = null;
    activeRecordingSourceName = null;

    if (discard) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        try {
            if (recorder.state !== "inactive") recorder.stop();
        } catch {
            // Ignore stop errors on unload
        }
        stopAllActiveRecordingStreams();
        recordedChunks = [];
        isFinalizing = false;
        notifyState();
        return;
    }

    isFinalizing = true;
    notifyState();

    let handledStop = false;
    const completeStop = () => {
        if (handledStop) return;
        handledStop = true;
        clearTimeout(stopFallbackTimer);
        stopFallbackTimer = undefined;
        stopAllActiveRecordingStreams();
        const chunksToSave = recordedChunks.splice(0);
        const mime = activeRecordingMime;
        void finalizeRecordedChunks(chunksToSave, mime, silent);
    };

    recorder.onstop = completeStop;

    try {
        if (recorder.state !== "inactive") {
            recorder.stop();
            stopFallbackTimer = setTimeout(completeStop, 2500);
        } else {
            completeStop();
        }
    } catch (err) {
        logger.warn("Kayıt durdurulurken hata oluştu.", err);
        completeStop();
    }
}

async function startRecording(sourceId?: string): Promise<void> {
    if (isRecording || isStartingRecording || isFinalizing) return;
    isStartingRecording = true;
    notifyState();

    let screenStream: MediaStream | null = null;
    let micStream: MediaStream | null = null;
    let othersOwnedStreams: MediaStream[] = [];
    let mixedAudioStream: MediaStream | null = null;
    let mixerContext: AudioContext | null = null;

    try {
        const fps = settings.store.recordFps === 60 ? 60 : 30;
        const wantMic = Boolean(settings.store.captureMicAudio);
        const wantOthers = Boolean(settings.store.captureOthersAudio);

        const acquired = await acquireScreenStream(sourceId, fps, wantOthers);
        screenStream = acquired.stream;

        const tracks: MediaStreamTrack[] = [...screenStream.getVideoTracks()];
        const audioStreamsToMix: MediaStream[] = [];
        let hasMic = false;
        let hasOthers = false;

        if (wantMic) {
            try {
                micStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true
                    },
                    video: false
                });
                if (micStream.getAudioTracks().some(track => track.readyState === "live")) {
                    audioStreamsToMix.push(micStream);
                    hasMic = true;
                } else {
                    stopStreamTracks(micStream);
                    micStream = null;
                }
            } catch (micErr) {
                logger.warn("Mikrofon erişimi alınamadı.", micErr);
                stopStreamTracks(micStream);
                micStream = null;
            }
        }

        if (wantOthers) {
            try {
                const othersResult = await acquireOthersAudioStreams(acquired.sourceId, screenStream);
                othersOwnedStreams = othersResult.ownedStreams;
                if (othersResult.captured && othersResult.streams.length > 0) {
                    audioStreamsToMix.push(...othersResult.streams);
                    hasOthers = true;
                }
            } catch (othersErr) {
                logger.warn("Diğerlerinin/sistem sesi yakalanamadı.", othersErr);
            }
        }

        let hasAudio = false;
        if (audioStreamsToMix.length > 0) {
            try {
                const mixed = await createMixedAudioStream(audioStreamsToMix);
                const mixedTrack = mixed?.mixedStream.getAudioTracks()[0];
                if (mixed && mixedTrack) {
                    mixerContext = mixed.audioContext;
                    mixedAudioStream = mixed.mixedStream;
                    tracks.push(mixedTrack);
                    hasAudio = true;
                } else {
                    if (mixed) {
                        stopStreamTracks(mixed.mixedStream);
                        void mixed.audioContext.close().catch(() => {});
                    }
                    hasMic = false;
                    hasOthers = false;
                }
            } catch (mixErr) {
                logger.warn("Ses akışları birleştirilemedi, kayıt sessiz devam ediyor.", mixErr);
                hasMic = false;
                hasOthers = false;
            }
        }

        const combinedStream = new MediaStream(tracks);
        const mimeType = pickRecorderMimeType(hasAudio);
        const videoBitsPerSecond = settings.store.recordQuality === "medium" ? 4_000_000 : 8_000_000;

        const recorderOptions: MediaRecorderOptions = { videoBitsPerSecond };
        if (hasAudio) recorderOptions.audioBitsPerSecond = 128_000;
        if (mimeType) recorderOptions.mimeType = mimeType;

        const recorder = new MediaRecorder(combinedStream, recorderOptions);
        activeRecordingMime = mimeType || recorder.mimeType || "video/webm";
        recordedChunks = [];
        activeStreams = [
            screenStream,
            ...(micStream ? [micStream] : []),
            ...othersOwnedStreams,
            ...(mixedAudioStream ? [mixedAudioStream] : []),
            combinedStream
        ];
        activeAudioContext = mixerContext;
        activeRecorder = recorder;
        activeRecordingSourceName = acquired.sourceName;

        recorder.ondataavailable = event => {
            if (event.data && event.data.size > 0) {
                recordedChunks.push(event.data);
            }
        };

        recorder.onerror = event => {
            logger.warn("MediaRecorder error.", event);
            showToast({ text: t("An unexpected error occurred during screen recording.", "Ekran kaydı sırasında beklenmeyen bir hata oluştu."), variant: "critical" });
            stopRecording({ silent: true });
        };

        for (const videoTrack of screenStream.getVideoTracks()) {
            videoTrack.onended = () => {
                if (activeRecorder === recorder && isRecording) {
                    stopRecording();
                }
            };
        }

        recorder.start(1000);
        isRecording = true;
        recordingStartedAt = Date.now();
        notifyState();
        showToast({ text: buildRecordingStartToast(wantMic, wantOthers, hasMic, hasOthers) });
    } catch (err) {
        stopStreamTracks(screenStream);
        stopStreamTracks(micStream);
        for (const stream of othersOwnedStreams) stopStreamTracks(stream);
        stopStreamTracks(mixedAudioStream);
        if (mixerContext) {
            void mixerContext.close().catch(() => {});
        }
        activeStreams = [];
        activeAudioContext = null;
        activeRecorder = null;
        recordedChunks = [];
        activeRecordingSourceName = null;
        logger.warn("Ekran kaydı başlatılamadı.", err);
        showToast({ text: describeCaptureError(err), variant: "critical" });
    } finally {
        isStartingRecording = false;
        notifyState();
    }
}

export async function toggleRecording(sourceId?: string): Promise<void> {
    if (isFinalizing || isStartingRecording) return;
    if (isRecording || activeRecorder) {
        stopRecording();
        return;
    }
    await startRecording(sourceId);
}

function normalizeShortcutKeyName(raw: string): string {
    const key = raw.trim().toLowerCase();
    if (key === "esc") return "escape";
    if (key === "spacebar" || key === " ") return "space";
    if (key === "prtsc" || key === "prntscrn" || key === "snapshot") return "printscreen";
    if (key === "del") return "delete";
    if (key === "ins") return "insert";
    if (key === "up") return "arrowup";
    if (key === "down") return "arrowdown";
    if (key === "left") return "arrowleft";
    if (key === "right") return "arrowright";
    return key;
}

function parseShortcut(raw: string): ParsedShortcut | null {
    if (typeof raw !== "string") return null;
    const parts = raw
        .split("+")
        .map(part => part.trim())
        .filter(Boolean);

    if (parts.length === 0) return null;

    let ctrl = false;
    let alt = false;
    let shift = false;
    let meta = false;
    let mainKey = "";

    for (const part of parts) {
        const lower = part.toLowerCase();
        if (lower === "ctrl" || lower === "control") {
            ctrl = true;
        } else if (lower === "alt" || lower === "option") {
            alt = true;
        } else if (lower === "shift") {
            shift = true;
        } else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super" || lower === "win") {
            meta = true;
        } else {
            mainKey = normalizeShortcutKeyName(part);
        }
    }

    if (!mainKey) return null;
    return { ctrl, alt, shift, meta, key: mainKey };
}

function keyFromEventCode(code: string): string {
    if (!code) return "";
    if (code.startsWith("Key") && code.length === 4) return code.slice(3).toLowerCase();
    if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
    if (code.startsWith("Numpad") && code.length === 7) return code.slice(6);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();
    if (code === "Space") return "space";
    if (code === "PrintScreen") return "printscreen";
    return code.toLowerCase();
}

function matchesShortcut(event: KeyboardEvent, parsed: ParsedShortcut | null): boolean {
    if (!parsed) return false;
    if (
        event.ctrlKey !== parsed.ctrl ||
        event.altKey !== parsed.alt ||
        event.shiftKey !== parsed.shift ||
        event.metaKey !== parsed.meta
    ) {
        return false;
    }

    const eventKey = normalizeShortcutKeyName(event.key === " " ? "space" : event.key);
    if (eventKey === parsed.key) return true;

    const codeKey = keyFromEventCode(event.code);
    return codeKey === parsed.key;
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (target.isContentEditable) return true;
    return Boolean(target.closest("[contenteditable='true'], [role='textbox']"));
}

function isVoiceConnected(): boolean {
    try {
        return Boolean(RTCConnectionStore?.isConnected?.());
    } catch {
        return false;
    }
}

function onGlobalKeyDown(event: KeyboardEvent) {
    if (!pluginRunning || event.repeat) return;

    const screenshotParsed = parseShortcut(settings.store.screenshotShortcut);
    const recordParsed = parseShortcut(settings.store.recordShortcut);

    const matchedScreenshot = matchesShortcut(event, screenshotParsed);
    const matchedRecord = !matchedScreenshot && matchesShortcut(event, recordParsed);
    const matched = matchedScreenshot ? screenshotParsed : matchedRecord ? recordParsed : null;
    if (!matched) return;
    const allowsInEditable = matched.alt || (matched.ctrl && matched.shift);
    if (isEditableTarget(event.target) && !allowsInEditable) return;

    const onlyInVoice = Boolean(settings.store.onlyInVoice);
    if (matchedRecord) {
        // Always allow stopping an already-running recording even if the user just left voice
        if (!isRecording && onlyInVoice && !isVoiceConnected()) return;
        event.preventDefault();
        event.stopPropagation();
        void toggleRecording();
        return;
    }

    if (onlyInVoice && !isVoiceConnected()) return;
    event.preventDefault();
    event.stopPropagation();
    void takeScreenshot();
}

function onBeforeUnload() {
    if (activeRecorder || activeStreams.length > 0 || activeAudioContext) {
        stopRecording({ silent: true, discard: true });
    }
}

export function useCaptureSnapshot(): CaptureStateSnapshot {
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    return getStateSnapshot();
}

export function CapturesView() {
    const snapshot = useCaptureSnapshot();
    const native = useMemo(() => getNative(), []);

    return (
        <CapturesViewContent
            snapshot={snapshot}
            native={native}
            onTakeScreenshot={takeScreenshot}
            onToggleRecording={toggleRecording}
        />
    );
}

function CaptureIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect
                x="2.8"
                y="5.2"
                width="14.4"
                height="13.6"
                rx="3"
                stroke="currentColor"
                strokeWidth="1.8"
            />
            <circle cx="10" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.75" />
            <path
                d="M17.2 10.2L20.8 8.1C21.3 7.8 21.8 8.15 21.8 8.7V15.3C21.8 15.85 21.3 16.2 20.8 15.9L17.2 13.8"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function CameraSmallIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M4 7.5H7.2L8.7 5.2H15.3L16.8 7.5H20C20.83 7.5 21.5 8.17 21.5 9V18C21.5 18.83 20.83 19.5 20 19.5H4C3.17 19.5 2.5 18.83 2.5 18V9C2.5 8.17 3.17 7.5 4 7.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
            />
            <circle cx="12" cy="13.5" r="3.2" stroke="currentColor" strokeWidth="1.8" />
        </svg>
    );
}

function RecordSmallIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="4.2" fill="currentColor" />
        </svg>
    );
}

function RefreshSmallIcon({ spinning }: { spinning?: boolean; }) {
    return (
        <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className={spinning ? cl("spin") : undefined}
        >
            <path
                d="M20 12A8 8 0 1 1 17.66 6.34M20 4.5V8.8H15.7"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function FolderSmallIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M3.5 6.8C3.5 5.97 4.17 5.3 5 5.3H9.2L11 7.4H19C19.83 7.4 20.5 8.07 20.5 8.9V17.4C20.5 18.23 19.83 18.9 19 18.9H5C4.17 18.9 3.5 18.23 3.5 17.4V6.8Z"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function MonitorSmallIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="4.5" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.75" />
            <path d="M8.5 20H15.5M12 16.5V20" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
    );
}

function CloseSmallIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function MicSmallIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.8" />
            <path
                d="M6 11.5A6 6 0 0 0 18 11.5M12 17.5V20.5M9 20.5H15"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function SpeakerSmallIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M4.5 9.5H8L13 5.5V18.5L8 14.5H4.5C3.95 14.5 3.5 14.05 3.5 13.5V10.5C3.5 9.95 3.95 9.5 4.5 9.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
            />
            <path
                d="M16.5 9.2A4.2 4.2 0 0 1 16.5 14.8M19 6.8A7.4 7.4 0 0 1 19 17.2"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function CaptureButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const inVoice = useStateFromStores([RTCConnectionStore], () => isVoiceConnected());
    const { onlyInVoice } = settings.use(ONLY_IN_VOICE_KEY);
    const showReadyDot = inVoice || !onlyInVoice;

    return (
        <span className={cl("icon-wrap")}>
            <CaptureIcon width={width} height={height} />
            {showReadyDot && <span className={inVoice ? `${cl("dot")} ${cl("dot-voice")}` : cl("dot")} />}
        </span>
    );
}

interface CapturePopoverProps {
    anchorRect: DOMRect | null;
    inVoice: boolean;
    state: CaptureStateSnapshot;
    onClose: () => void;
}

function CapturePopover({ anchorRect, inVoice, state, onClose }: CapturePopoverProps) {
    const lang = useEwogLanguage();
    const {
        onlyInVoice,
        screenshotShortcut,
        recordShortcut,
        captureMicAudio,
        captureOthersAudio
    } = settings.use(POPOVER_SETTING_KEYS);
    const panelRef = useRef<HTMLDivElement>(null);
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: 16 });

    useEffect(() => {
        void refreshSources(true);
    }, []);

    useLayoutEffect(() => {
        const panelWidth = 344;
        const margin = 12;
        const panelHeight = panelRef.current?.offsetHeight ?? 520;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;

        let left = viewportW - panelWidth - margin;
        let top = 46;

        if (anchorRect) {
            left = anchorRect.right - panelWidth;
            top = anchorRect.bottom + 8;
        }

        left = Math.max(margin, Math.min(left, viewportW - panelWidth - margin));
        if (top + panelHeight > viewportH - margin) {
            top = Math.max(margin, viewportH - panelHeight - margin);
        }

        setCoords({ top, left });
    }, [anchorRect, state.sources.length, Boolean(state.lastCapturePath)]);

    useEffect(() => {
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (target.closest(`.${cl("header-btn")}`)) return;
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
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [onClose]);

    const popoverStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    const statusSubtitle = inVoice
        ? t("In voice · Shortcuts ready", "Sesli kanalda · Kısayollar hazır", lang)
        : onlyInVoice
            ? t("Not in voice · Shortcuts on standby", "Seste değil · Kısayollar beklemede", lang)
            : t("Always active · Shortcuts ready", "Her zaman etkin · Kısayollar hazır", lang);

    function handleTakeScreenshotClick() {
        onClose();
        // Wait briefly so the popover unmounts before grabbing the screen frame
        setTimeout(() => {
            void takeScreenshot();
        }, 120);
    }

    function handleToggleRecordingClick() {
        onClose();
        void toggleRecording();
    }

    async function handleOpenFolder(kind: "pictures" | "videos") {
        const res = await getNative().openCapturesFolder(kind);
        if (!res.ok) {
            showToast({ text: res.error, variant: "critical" });
            return;
        }
        onClose();
    }

    async function handleRevealLastCapture() {
        if (!state.lastCapturePath) return;
        const res = await getNative().revealFile(state.lastCapturePath);
        if (!res.ok) {
            showToast({ text: res.error, variant: "critical" });
            return;
        }
        onClose();
    }

    const panel = (
        <div
            ref={panelRef}
            className={cl("popover")}
            style={popoverStyle}
            role="dialog"
            aria-label={t("Screen Capture & Recording Menu", "Ekran Görüntüsü ve Kayıt Menüsü", lang)}
        >
            <div className={cl("header")}>
                <div className={cl("header-left")}>
                    <span className={cl("header-icon")}>
                        <CaptureIcon width={16} height={16} />
                    </span>
                    <div className={cl("header-titles")}>
                        <span className={cl("title")}>{t("Screen Capture", "Ekran Yakalama", lang)}</span>
                        <span className={cl("subtitle")}>{statusSubtitle}</span>
                    </div>
                </div>
                <button
                    type="button"
                    className={cl("icon-btn")}
                    aria-label={t("Close menu", "Menüyü kapat", lang)}
                    onClick={onClose}
                >
                    <CloseSmallIcon />
                </button>
            </div>

            <div className={cl("body")}>
                <div className={cl("actions")}>
                    <button
                        type="button"
                        className={cl("action-btn")}
                        disabled={state.isCapturingScreenshot}
                        onClick={handleTakeScreenshotClick}
                    >
                        <span className={cl("action-main")}>
                            <span className={cl("action-icon")}>
                                <CameraSmallIcon />
                            </span>
                            <span className={cl("action-label")}>
                                {state.isCapturingScreenshot ? t("Capturing...", "Görüntü Alınıyor...", lang) : t("Take Screenshot", "Ekran Görüntüsü Al", lang)}
                            </span>
                        </span>
                        {screenshotShortcut && <kbd className={cl("kbd")}>{screenshotShortcut}</kbd>}
                    </button>

                    <button
                        type="button"
                        className={state.isRecording ? `${cl("action-btn")} ${cl("action-btn-danger")}` : cl("action-btn")}
                        disabled={state.isFinalizing}
                        onClick={handleToggleRecordingClick}
                    >
                        <span className={cl("action-main")}>
                            <span className={state.isRecording ? `${cl("action-icon")} ${cl("action-icon-rec")}` : cl("action-icon")}>
                                <RecordSmallIcon />
                            </span>
                            <span className={cl("action-label")}>
                                {state.isRecording
                                    ? t("Stop Screen Recording", "Ekran Kaydını Durdur", lang)
                                    : state.isFinalizing
                                        ? t("Saving Recording...", "Kayıt Kaydediliyor...", lang)
                                        : t("Start Screen Recording", "Ekran Kaydını Başlat", lang)}
                            </span>
                        </span>
                        {recordShortcut && <kbd className={cl("kbd")}>{recordShortcut}</kbd>}
                    </button>
                </div>

                <div className={cl("section")}>
                    <div className={cl("section-head")}>
                        <span className={cl("section-title")}>{t("Screen / Window Source", "Ekran / Pencere Kaynağı", lang)}</span>
                        <button
                            type="button"
                            className={cl("refresh-btn")}
                            disabled={state.sourcesLoading}
                            onClick={() => void refreshSources(false)}
                            title={t("Refresh source list", "Kaynak listesini yenile", lang)}
                        >
                            <RefreshSmallIcon spinning={state.sourcesLoading} />
                            <span>{t("Refresh", "Yenile", lang)}</span>
                        </button>
                    </div>

                    <div className={cl("sources-list")}>
                        <button
                            type="button"
                            className={state.selectedSourceId === "" ? `${cl("source-item")} ${cl("source-item-active")}` : cl("source-item")}
                            onClick={() => writeStoredSourceId("")}
                        >
                            <span className={cl("source-thumb-placeholder")}>
                                <MonitorSmallIcon />
                            </span>
                            <span className={cl("source-meta")}>
                                <span className={cl("source-name")}>{t("Automatic (Primary Display)", "Otomatik (Ana Ekran)", lang)}</span>
                                <span className={cl("source-kind")}>{t("Default screen", "Varsayılan ekran", lang)}</span>
                            </span>
                            {state.selectedSourceId === "" && <span className={cl("source-check")} />}
                        </button>

                        {state.sourcesError && (
                            <div className={cl("sources-empty")}>{state.sourcesError}</div>
                        )}

                        {!state.sourcesError && state.sourcesLoading && state.sources.length === 0 && (
                            <div className={cl("sources-empty")}>{t("Scanning sources...", "Kaynaklar taranıyor...", lang)}</div>
                        )}

                        {state.sources.map(source => {
                            const selected = state.selectedSourceId === source.id;
                            return (
                                <button
                                    key={source.id}
                                    type="button"
                                    className={selected ? `${cl("source-item")} ${cl("source-item-active")}` : cl("source-item")}
                                    onClick={() => writeStoredSourceId(source.id)}
                                    title={source.name}
                                >
                                    {source.thumbnail ? (
                                        <img
                                            src={source.thumbnail}
                                            alt=""
                                            className={cl("source-thumb")}
                                        />
                                    ) : (
                                        <span className={cl("source-thumb-placeholder")}>
                                            <MonitorSmallIcon />
                                        </span>
                                    )}
                                    <span className={cl("source-meta")}>
                                        <span className={cl("source-name")}>{source.name}</span>
                                        <span className={cl("source-kind")}>
                                            {source.kind === "screen" ? t("Screen", "Ekran", lang) : t("Window", "Pencere", lang)}
                                        </span>
                                    </span>
                                    {selected && <span className={cl("source-check")} />}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className={cl("toggles")}>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={captureMicAudio}
                        className={cl("toggle-row")}
                        onClick={() => {
                            settings.store.captureMicAudio = !captureMicAudio;
                        }}
                    >
                        <span className={cl("toggle-main")}>
                            <span className={captureMicAudio ? `${cl("toggle-icon")} ${cl("toggle-icon-on")}` : cl("toggle-icon")}>
                                <MicSmallIcon />
                            </span>
                            <span className={cl("toggle-label")}>{t("My Audio (Microphone)", "Kendi Sesim (Mikrofon)", lang)}</span>
                        </span>
                        <span className={captureMicAudio ? `${cl("switch")} ${cl("switch-on")}` : cl("switch")}>
                            <span className={cl("switch-knob")} />
                        </span>
                    </button>

                    <button
                        type="button"
                        role="switch"
                        aria-checked={captureOthersAudio}
                        className={cl("toggle-row")}
                        onClick={() => {
                            settings.store.captureOthersAudio = !captureOthersAudio;
                        }}
                    >
                        <span className={cl("toggle-main")}>
                            <span className={captureOthersAudio ? `${cl("toggle-icon")} ${cl("toggle-icon-on")}` : cl("toggle-icon")}>
                                <SpeakerSmallIcon />
                            </span>
                            <span className={cl("toggle-label")}>{t("System / Voice Audio", "Diğerlerinin / Sistem Sesi", lang)}</span>
                        </span>
                        <span className={captureOthersAudio ? `${cl("switch")} ${cl("switch-on")}` : cl("switch")}>
                            <span className={cl("switch-knob")} />
                        </span>
                    </button>

                    <button
                        type="button"
                        role="switch"
                        aria-checked={onlyInVoice}
                        className={cl("toggle-row")}
                        onClick={() => {
                            settings.store.onlyInVoice = !onlyInVoice;
                        }}
                    >
                        <span className={cl("toggle-label")}>{t("Shortcuts Only in Voice", "Yalnızca Sesteyken Kısayollar", lang)}</span>
                        <span className={onlyInVoice ? `${cl("switch")} ${cl("switch-on")}` : cl("switch")}>
                            <span className={cl("switch-knob")} />
                        </span>
                    </button>
                </div>

                <div className={cl("links")}>
                    <button
                        type="button"
                        className={cl("link-btn")}
                        onClick={() => void handleOpenFolder("pictures")}
                    >
                        <FolderSmallIcon />
                        <span>{t("Screenshots Folder", "Ekran Görüntüleri Klasörü", lang)}</span>
                    </button>
                    <button
                        type="button"
                        className={cl("link-btn")}
                        onClick={() => void handleOpenFolder("videos")}
                    >
                        <FolderSmallIcon />
                        <span>{t("Recordings Folder", "Kayıtlar Klasörü", lang)}</span>
                    </button>
                    {state.lastCapturePath && (
                        <button
                            type="button"
                            className={`${cl("link-btn")} ${cl("link-btn-accent")}`}
                            onClick={() => void handleRevealLastCapture()}
                            title={state.lastCaptureName ?? state.lastCapturePath}
                        >
                            <FolderSmallIcon />
                            <span className={cl("link-ellipsis")}>
                                {t("Show Last Capture", "Son Kaydı Göster", lang)}{state.lastCaptureName ? ` · ${state.lastCaptureName}` : ""}
                            </span>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );

    return ReactDOM.createPortal(panel, document.body);
}

function RecordingPillButton({ startedAt, sourceName }: { startedAt: number | null; sourceName: string | null; }) {
    const lang = useEwogLanguage();
    const { recordShortcut } = settings.use(RECORD_SHORTCUT_KEY);
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);

    const elapsed = formatDuration(startedAt, now);
    const stopLabel = t("Stop and save recording", "Kaydı durdur ve kaydet", lang);
    const tooltip = sourceName
        ? `${stopLabel} · ${sourceName}${recordShortcut ? ` (${recordShortcut})` : ""}`
        : `${stopLabel}${recordShortcut ? ` (${recordShortcut})` : ""}`;

    return (
        <Tooltip text={tooltip} position="bottom">
            {({ onMouseEnter, onMouseLeave }) => (
                <button
                    type="button"
                    className={cl("rec-pill")}
                    onClick={() => void toggleRecording()}
                    onMouseEnter={onMouseEnter}
                    onMouseLeave={onMouseLeave}
                    aria-label={tooltip}
                >
                    <span className={cl("rec-dot")} />
                    <span className={cl("rec-label")}>REC</span>
                    <span className={cl("rec-time")}>{elapsed}</span>
                </button>
            )}
        </Tooltip>
    );
}

function CaptureHeaderButton() {
    const lang = useEwogLanguage();
    const state = useCaptureSnapshot();
    const inVoice = useStateFromStores([RTCConnectionStore], () => isVoiceConnected());
    const { onlyInVoice, screenshotShortcut, recordShortcut } = settings.use(HEADER_SETTING_KEYS);
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const buttonRef = useRef<HTMLDivElement>(null);

    if (state.isRecording) {
        return (
            <RecordingPillButton
                startedAt={state.recordingStartedAt}
                sourceName={state.activeRecordingSourceName}
            />
        );
    }

    if (state.isFinalizing) {
        return (
            <div className={`${cl("rec-pill")} ${cl("rec-pill-saving")}`} aria-live="polite">
                <span className={cl("rec-label")}>{t("Saving...", "Kaydediliyor...", lang)}</span>
            </div>
        );
    }

    const tooltip = inVoice || !onlyInVoice
        ? t(
            `Screen Capture · Shot: ${screenshotShortcut || "—"} · Rec: ${recordShortcut || "—"}`,
            `Ekran Yakalama · SS: ${screenshotShortcut || "—"} · Kayıt: ${recordShortcut || "—"}`,
            lang
        )
        : t("Screen Capture (Shortcuts active in voice)", "Ekran Yakalama (Kısayollar sesli kanalda etkin)", lang);

    function handleToggle(event: ReactMouseEvent<HTMLDivElement>) {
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
                icon={CaptureButtonIcon}
                tooltip={open ? null : tooltip}
                aria-label={t("Screen Capture", "Ekran Yakalama", lang)}
                selected={open}
                className={cl("header-btn")}
                onClick={handleToggle}
                onContextMenu={handleToggle}
            />
            {open && (
                <CapturePopover
                    anchorRect={anchorRect}
                    inVoice={inVoice}
                    state={state}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    );
}

export default definePlugin({
    name: "ScreenRecorder",
    description: "Capture instant screenshots and record your screen with audio using keyboard shortcuts or the header bar button.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Media", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: CaptureIcon,
        render: () => <CaptureHeaderButton />
    },

    start() {
        pluginRunning = true;
        selectedSourceId = readStoredSourceId();
        window.addEventListener("keydown", onGlobalKeyDown, true);
        window.addEventListener("beforeunload", onBeforeUnload);
    },

    stop() {
        pluginRunning = false;
        window.removeEventListener("keydown", onGlobalKeyDown, true);
        window.removeEventListener("beforeunload", onBeforeUnload);
        clearTimeout(stopFallbackTimer);
        stopFallbackTimer = undefined;
        if (activeRecorder || activeStreams.length > 0 || activeAudioContext) {
            stopRecording({ silent: true });
        }
    }
});
