import { type ChildProcess, execFile, spawn } from "child_process";
import { app, desktopCapturer, type IpcMainInvokeEvent } from "electron";

export type AudioCaptureMode = "linux-pulse" | "windows-loopback" | "unavailable";
export type AudioFocusMode = "smart" | "music" | "all";
export type NativeFocusSource = "music" | "voice" | "system" | "idle";

export interface StartAudioCaptureResult {
    ok: boolean;
    mode: AudioCaptureMode;
    sourceId?: string;
    reason?: string;
}

export interface NativeAudioFrame {
    active: boolean;
    bars: number[];
    bass: number;
    mid: number;
    treble: number;
    energy: number;
    focusSource: NativeFocusSource;
    focusLabel: string;
}

interface ParsedSinkInput {
    id: string;
    corked: boolean;
    muted: boolean;
    mediaRole: string;
    mediaCategory: string;
    appName: string;
    nodeName: string;
    mediaName: string;
    binary: string;
}

interface LinuxCaptureTarget {
    key: string;
    kind: "stream" | "monitor" | "idle";
    streamId?: string;
    focusSource: NativeFocusSource;
    focusLabel: string;
}

const SAMPLE_RATE = 16000;
const FFT_SIZE = 256;
const HALF_FFT = FFT_SIZE >> 1;
const BAND_COUNT = 24;
const RMS_SILENCE_FLOOR = 0.00018; // ~ -75 dBFS (passes 10-15% Spotify & soft voices; blocks digital silence)
const AGC_TARGET_RMS = 0.14;
const AGC_MIN_GAIN = 1.0;
const AGC_MAX_GAIN = 22.0; // up to +27 dB smooth auto-leveling for low-volume music & quiet speakers
const AGC_DEFAULT_GAIN = 2.5;
const BIN_NOISE_FLOOR = 0.00045;
const MIN_DB = -62;
const MAX_DB = -8;
const DB_RANGE = MAX_DB - MIN_DB;
const ATTACK_SMOOTH = 0.56;
const RELEASE_SMOOTH = 0.24;
const SILENCE_HOLD_MS = 1800;
const IDLE_STALE_MS = 15000;
const STALE_CHECK_MS = 15000;
const SUBSCRIBE_DEBOUNCE_MS = 350;

const C_LOCALE_ENV = { ...process.env, LC_ALL: "C", LANG: "C" };
const SINK_INPUT_EVENT_RE = /^Event '(new|change|remove)' on sink-input/i;

const DISCORD_STREAM_RE = /\b(ewog|discord|vesktop|vencord|equicord|legcord|armcord|webrtc)\b/i;
const MUSIC_PLAYER_RE = /\b(spotify|spotifyd|ncspot|tidal|rhythmbox|clementine|strawberry|amberol|elisa|lollypop|audacious|deadbeef|cmus|mpd|feishin|youtube\s*music|ytmdesktop|apple\s*music|deezer|vlc|mpv|celluloid|haruna|kodi|foobar|plexamp|qobuz|cider|sonixd|gapless|g4music|pragha|sayonara)\b/i;
const BROWSER_VIDEO_RE = /\b(firefox|chrome|chromium|brave|zen|vivaldi|edge|opera|librewolf|floorp|waterfox|smplayer|totem|freetube|stremio)\b/i;
const IGNORED_STREAM_RE = /\b(parec|pulsemixer|pavucontrol|easyeffects|pipewire-pulse)\b/i;

// Precomputed DSP tables (allocated once)
const HANN_WINDOW = new Float32Array(FFT_SIZE);
const BIT_REV = new Uint16Array(FFT_SIZE);
const COS_TABLE = new Float32Array(HALF_FFT);
const SIN_TABLE = new Float32Array(HALF_FFT);
const BAND_EDGES = new Float32Array(BAND_COUNT + 1);

(() => {
    const bits = Math.round(Math.log2(FFT_SIZE));
    for (let i = 0; i < FFT_SIZE; i++) {
        HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
        let rev = 0;
        let x = i;
        for (let b = 0; b < bits; b++) {
            rev = (rev << 1) | (x & 1);
            x >>= 1;
        }
        BIT_REV[i] = rev;
    }

    for (let i = 0; i < HALF_FFT; i++) {
        const angle = (2 * Math.PI * i) / FFT_SIZE;
        COS_TABLE[i] = Math.cos(angle);
        SIN_TABLE[i] = -Math.sin(angle);
    }

    const binHz = SAMPLE_RATE / FFT_SIZE; // 62.5 Hz
    const minFreq = 62.5;
    const maxFreq = 7800;
    const ratio = maxFreq / minFreq;
    for (let i = 0; i <= BAND_COUNT; i++) {
        const freq = minFreq * Math.pow(ratio, i / BAND_COUNT);
        BAND_EDGES[i] = Math.max(1, Math.min(HALF_FFT - 1, freq / binHz));
    }
})();

// Reusable DSP buffers
const ringBuf = new Float32Array(FFT_SIZE);
const fftRe = new Float32Array(FFT_SIZE);
const fftIm = new Float32Array(FFT_SIZE);
const magnitudes = new Float32Array(HALF_FFT);
const smoothedBars = new Float32Array(BAND_COUNT);

let ringWritePos = 0;
let samplesSinceFft = 0;
let carryByte: number | null = null;
let agcGain = AGC_DEFAULT_GAIN;
let currentBass = 0;
let currentMid = 0;
let currentTreble = 0;
let currentEnergy = 0;
let lastNonSilentAt = 0;
let lastChunkAt = 0;
let lastFrameRequestAt = 0;

let parecProc: ChildProcess | null = null;
let subscribeProc: ChildProcess | null = null;
let subscribeAlive = false;
let subscribeLineBuf = "";
let captureGeneration = 0;
let quitHookRegistered = false;
let linuxSessionActive = false;
let currentFocusMode: AudioFocusMode = "smart";
let activeTargetKey = "";
let activeFocusSource: NativeFocusSource = "idle";
let activeFocusLabel = "";
let staleCheckTimer: NodeJS.Timeout | null = null;
let reconcileTimer: NodeJS.Timeout | null = null;
let reconcileInFlight = false;
let reconcilePending = false;

function normalizeFocusMode(value: unknown): AudioFocusMode {
    if (value === "music" || value === "all") return value;
    return "smart";
}

function resetDspState(preserveBars = false) {
    ringBuf.fill(0);
    fftRe.fill(0);
    fftIm.fill(0);
    magnitudes.fill(0);
    ringWritePos = 0;
    samplesSinceFft = 0;
    carryByte = null;
    agcGain = AGC_DEFAULT_GAIN;
    if (!preserveBars) {
        smoothedBars.fill(0);
        currentBass = 0;
        currentMid = 0;
        currentTreble = 0;
        currentEnergy = 0;
        lastNonSilentAt = 0;
        lastChunkAt = 0;
    }
}

function clamp01(value: number): number {
    if (value <= 0) return 0;
    if (value >= 1) return 1;
    return value;
}

function recomputeSummaryMetrics() {
    let bassSum = 0;
    for (let i = 0; i <= 4; i++) bassSum += smoothedBars[i];
    currentBass = bassSum / 5;

    let midSum = 0;
    for (let i = 5; i <= 13; i++) midSum += smoothedBars[i];
    currentMid = midSum / 9;

    let trebleSum = 0;
    for (let i = 14; i < BAND_COUNT; i++) trebleSum += smoothedBars[i];
    currentTreble = trebleSum / 10;

    currentEnergy = clamp01(currentBass * 0.46 + currentMid * 0.34 + currentTreble * 0.2);
}

function runFftAndUpdateBands() {
    // 1. Measure true time-domain RMS so narrowband quiet voices & low-volume Spotify aren't averaged away across 128 bins
    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
        const s = ringBuf[(ringWritePos + i) & (FFT_SIZE - 1)];
        sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / FFT_SIZE);
    const now = Date.now();
    const isSilent = rms < RMS_SILENCE_FLOOR;

    if (!isSilent) {
        const desiredGain = Math.max(AGC_MIN_GAIN, Math.min(AGC_MAX_GAIN, AGC_TARGET_RMS / rms));
        // Fast attack when sound gets louder (prevents pegging), smooth lift for quiet music/speakers
        const agcRate = desiredGain < agcGain ? 0.24 : 0.065;
        agcGain += (desiredGain - agcGain) * agcRate;
    } else if (now - lastNonSilentAt > 2500) {
        // Gently relax gain back toward neutral during prolonged silence
        agcGain += (AGC_DEFAULT_GAIN - agcGain) * 0.05;
    }

    const gain = isSilent ? 1 : agcGain;

    for (let i = 0; i < FFT_SIZE; i++) {
        const sample = ringBuf[(ringWritePos + i) & (FFT_SIZE - 1)] * gain;
        const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
        const rev = BIT_REV[i];
        fftRe[rev] = clamped * HANN_WINDOW[i];
        fftIm[rev] = 0;
    }

    for (let size = 2; size <= FFT_SIZE; size <<= 1) {
        const half = size >> 1;
        const tableStep = FFT_SIZE / size;
        for (let start = 0; start < FFT_SIZE; start += size) {
            for (let j = 0; j < half; j++) {
                const k = j * tableStep;
                const wr = COS_TABLE[k];
                const wi = SIN_TABLE[k];
                const idxEven = start + j;
                const idxOdd = idxEven + half;

                const oddRe = fftRe[idxOdd];
                const oddIm = fftIm[idxOdd];
                const tr = wr * oddRe - wi * oddIm;
                const ti = wr * oddIm + wi * oddRe;

                fftRe[idxOdd] = fftRe[idxEven] - tr;
                fftIm[idxOdd] = fftIm[idxEven] - ti;
                fftRe[idxEven] += tr;
                fftIm[idxEven] += ti;
            }
        }
    }

    const invHalf = 2 / FFT_SIZE;
    let peakMag = 0;
    for (let k = 1; k < HALF_FFT; k++) {
        const mag = Math.hypot(fftRe[k], fftIm[k]) * invHalf;
        magnitudes[k] = mag;
        if (mag > peakMag) peakMag = mag;
    }

    const effectiveSilent = isSilent || peakMag < BIN_NOISE_FLOOR;

    for (let b = 0; b < BAND_COUNT; b++) {
        let target = 0;
        if (!effectiveSilent) {
            const startBin = Math.floor(BAND_EDGES[b]);
            const endBin = Math.min(HALF_FFT - 1, Math.ceil(BAND_EDGES[b + 1]));
            let sum = 0;
            let peak = 0;
            let count = 0;
            for (let k = Math.max(1, startBin); k <= endBin; k++) {
                const m = magnitudes[k];
                sum += m;
                if (m > peak) peak = m;
                count++;
            }
            const avg = count > 0 ? sum / count : 0;
            const combined = avg * 0.55 + peak * 0.45;
            if (combined > BIN_NOISE_FLOOR) {
                const db = 20 * Math.log10(combined + 1e-7);
                const norm = clamp01((db - MIN_DB) / DB_RANGE);
                const tilt = 1 + (b / (BAND_COUNT - 1)) * 0.25;
                target = clamp01(Math.pow(norm, 1.1) * tilt);
            }
        }

        const prev = smoothedBars[b];
        const alpha = target > prev ? ATTACK_SMOOTH : RELEASE_SMOOTH;
        const next = prev + (target - prev) * alpha;
        smoothedBars[b] = next < 0.0025 ? 0 : next;
    }

    recomputeSummaryMetrics();
    if (currentEnergy > 0.008) {
        lastNonSilentAt = now;
    }
}

function ingestPcmChunk(chunk: Buffer) {
    lastChunkAt = Date.now();
    let offset = 0;

    if (carryByte !== null && chunk.length > 0) {
        let sample = carryByte | (chunk[0] << 8);
        if (sample >= 0x8000) sample -= 0x10000;
        ringBuf[ringWritePos] = sample / 32768;
        ringWritePos = (ringWritePos + 1) & (FFT_SIZE - 1);
        samplesSinceFft++;
        carryByte = null;
        offset = 1;

        if (samplesSinceFft >= FFT_SIZE) {
            samplesSinceFft = 0;
            runFftAndUpdateBands();
        }
    }

    const usableEnd = chunk.length - ((chunk.length - offset) & 1);
    for (let i = offset; i < usableEnd; i += 2) {
        const sample = chunk.readInt16LE(i);
        ringBuf[ringWritePos] = sample / 32768;
        ringWritePos = (ringWritePos + 1) & (FFT_SIZE - 1);
        samplesSinceFft++;

        if (samplesSinceFft >= FFT_SIZE) {
            samplesSinceFft = 0;
            runFftAndUpdateBands();
        }
    }

    if (usableEnd < chunk.length) {
        carryByte = chunk[chunk.length - 1];
    }
}

function killSubscribeProc() {
    const proc = subscribeProc;
    subscribeProc = null;
    subscribeAlive = false;
    subscribeLineBuf = "";

    if (proc) {
        try {
            proc.stdout?.removeAllListeners();
            proc.stderr?.removeAllListeners();
            proc.removeAllListeners();
            if (!proc.killed && proc.exitCode === null) {
                proc.kill("SIGTERM");
                const timer = setTimeout(() => {
                    try {
                        if (!proc.killed && proc.exitCode === null) {
                            proc.kill("SIGKILL");
                        }
                    } catch {
                        // Process already exited
                    }
                }, 400);
                timer.unref?.();
            }
        } catch {
            // Ignore cleanup errors
        }
    }
}

function clearFocusTimers() {
    if (staleCheckTimer) {
        clearInterval(staleCheckTimer);
        staleCheckTimer = null;
    }
    if (reconcileTimer) {
        clearTimeout(reconcileTimer);
        reconcileTimer = null;
    }
    reconcilePending = false;
    killSubscribeProc();
}

function killParec(preserveBars = false) {
    const proc = parecProc;
    parecProc = null;

    if (proc) {
        try {
            proc.stdout?.removeAllListeners();
            proc.stderr?.removeAllListeners();
            proc.removeAllListeners();
            if (!proc.killed && proc.exitCode === null) {
                proc.kill("SIGTERM");
                const timer = setTimeout(() => {
                    try {
                        if (!proc.killed && proc.exitCode === null) {
                            proc.kill("SIGKILL");
                        }
                    } catch {
                        // Process already exited
                    }
                }, 400);
                timer.unref?.();
            }
        } catch {
            // Ignore cleanup errors
        }
    }

    resetDspState(preserveBars);
}

function ensureQuitCleanup() {
    if (quitHookRegistered) return;
    quitHookRegistered = true;
    app.once("will-quit", () => {
        linuxSessionActive = false;
        captureGeneration++;
        clearFocusTimers();
        killParec();
    });
}

function extractProp(block: string, key: string): string {
    const escaped = key.replace(/\./g, "\\.");
    const m = block.match(new RegExp(`^\\s*${escaped}\\s*=\\s*"([^"]*)"`, "m"));
    return m ? m[1].trim() : "";
}

function parseSinkInputs(stdout: string): ParsedSinkInput[] {
    const results: ParsedSinkInput[] = [];
    const blocks = stdout.split(/(?=^Sink Input #\d+)/m);

    for (const block of blocks) {
        const idMatch = block.match(/^Sink Input #(\d+)/);
        if (!idMatch) continue;

        results.push({
            id: idMatch[1],
            corked: /^\s*Corked:\s*yes\b/im.test(block),
            muted: /^\s*Mute:\s*yes\b/im.test(block),
            mediaRole: extractProp(block, "media.role").toLowerCase(),
            mediaCategory: extractProp(block, "media.category").toLowerCase(),
            appName: extractProp(block, "application.name"),
            nodeName: extractProp(block, "node.name"),
            mediaName: extractProp(block, "media.name"),
            binary: extractProp(block, "application.process.binary")
        });
    }

    return results;
}

function querySinkInputs(): Promise<ParsedSinkInput[]> {
    return new Promise(resolve => {
        try {
            execFile(
                "pactl",
                ["list", "sink-inputs"],
                { timeout: 1500, encoding: "utf8", env: C_LOCALE_ENV, maxBuffer: 1024 * 512 },
                (err, stdout) => {
                    if (err || typeof stdout !== "string") {
                        resolve([]);
                        return;
                    }
                    resolve(parseSinkInputs(stdout));
                }
            );
        } catch {
            resolve([]);
        }
    });
}

function isDiscordStream(item: ParsedSinkInput): boolean {
    if (item.mediaRole === "phone") return true;
    const combined = `${item.appName} ${item.nodeName} ${item.binary}`;
    return DISCORD_STREAM_RE.test(combined);
}

function scoreMediaStream(item: ParsedSinkInput): number {
    if (item.corked || item.muted) return 0;
    const combined = `${item.appName} ${item.nodeName} ${item.binary} ${item.mediaName}`;
    if (IGNORED_STREAM_RE.test(combined)) return 0;
    if (isDiscordStream(item)) return 0;
    if (item.mediaRole === "event" || item.mediaRole === "notification") return 0;

    if (item.mediaRole === "music" || MUSIC_PLAYER_RE.test(combined)) {
        return 100;
    }
    if (item.mediaRole === "video" || BROWSER_VIDEO_RE.test(combined)) {
        return 65;
    }
    if (item.mediaCategory === "playback") {
        return 35;
    }
    return 0;
}

function formatStreamLabel(item: ParsedSinkInput): string {
    const raw = item.appName || item.nodeName || item.binary || "Media";
    if (raw.length <= 24) return raw;
    return `${raw.slice(0, 23)}…`;
}

async function resolveLinuxTarget(focusMode: AudioFocusMode): Promise<LinuxCaptureTarget> {
    if (focusMode === "all") {
        return {
            key: "monitor",
            kind: "monitor",
            focusSource: "system",
            focusLabel: "System"
        };
    }

    const inputs = await querySinkInputs();

    let bestMedia: ParsedSinkInput | null = null;
    let bestScore = 0;
    let bestNumId = -1;
    let hasActiveDiscord = false;

    for (const item of inputs) {
        if (!item.corked && !item.muted && isDiscordStream(item)) {
            hasActiveDiscord = true;
        }
        const score = scoreMediaStream(item);
        if (score > 0) {
            const numId = Number(item.id) || 0;
            if (score > bestScore || (score === bestScore && numId > bestNumId)) {
                bestScore = score;
                bestNumId = numId;
                bestMedia = item;
            }
        }
    }

    if (bestMedia) {
        return {
            key: `stream:${bestMedia.id}`,
            kind: "stream",
            streamId: bestMedia.id,
            focusSource: "music",
            focusLabel: formatStreamLabel(bestMedia)
        };
    }

    if (focusMode === "music") {
        return {
            key: "idle",
            kind: "idle",
            focusSource: "idle",
            focusLabel: ""
        };
    }

    // Smart mode when no music/media is playing: focus cleanly on voice chat / default monitor
    return {
        key: "monitor",
        kind: "monitor",
        focusSource: hasActiveDiscord ? "voice" : "voice",
        focusLabel: hasActiveDiscord ? "Voice" : "Voice / Standby"
    };
}

function resolveDefaultMonitorDevice(): Promise<string> {
    return new Promise(resolve => {
        try {
            execFile(
                "pactl",
                ["get-default-sink"],
                { timeout: 1500, encoding: "utf8", env: C_LOCALE_ENV },
                (err, stdout) => {
                    if (err || typeof stdout !== "string") {
                        resolve("@DEFAULT_MONITOR@");
                        return;
                    }
                    const sink = stdout.trim();
                    resolve(sink.length > 0 ? `${sink}.monitor` : "@DEFAULT_MONITOR@");
                }
            );
        } catch {
            resolve("@DEFAULT_MONITOR@");
        }
    });
}

function trySpawnParec(
    targetArgs: string[],
    generation: number,
    onUnexpectedExit?: () => void
): Promise<{ ok: boolean; reason?: string; }> {
    return new Promise(resolve => {
        if (generation !== captureGeneration) {
            resolve({ ok: false, reason: "Capture cancelled." });
            return;
        }

        const args = [
            "--format=s16le",
            `--rate=${SAMPLE_RATE}`,
            "--channels=1",
            "--latency-msec=35",
            ...targetArgs
        ];

        let proc: ChildProcess;
        try {
            proc = spawn("parec", args, {
                stdio: ["ignore", "pipe", "pipe"]
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to spawn parec.";
            resolve({ ok: false, reason: msg });
            return;
        }

        let settled = false;
        let stderrText = "";

        const settle = (result: { ok: boolean; reason?: string; }) => {
            if (settled) return;
            settled = true;
            clearTimeout(probeTimer);
            resolve(result);
        };

        const cleanupIfCurrent = () => {
            if (parecProc === proc) {
                parecProc = null;
                resetDspState(true);
            }
        };

        proc.stderr?.on("data", (buf: Buffer) => {
            if (stderrText.length < 256) {
                stderrText += buf.toString("utf8");
            }
        });

        proc.stdout?.on("data", (chunk: Buffer) => {
            if (generation !== captureGeneration) {
                if (parecProc === proc) {
                    killParec();
                } else {
                    try {
                        proc.kill("SIGTERM");
                    } catch {
                        // Ignore
                    }
                }
                settle({ ok: false, reason: "Capture cancelled." });
                return;
            }
            if (!settled) {
                parecProc = proc;
                settle({ ok: true });
            }
            ingestPcmChunk(chunk);
        });

        proc.once("error", err => {
            cleanupIfCurrent();
            settle({
                ok: false,
                reason: err instanceof Error ? err.message : "parec failed to start."
            });
        });

        proc.once("exit", (code, signal) => {
            const wasActive = parecProc === proc;
            cleanupIfCurrent();
            if (!settled) {
                const detail = stderrText.trim() || `parec exited (${code ?? signal ?? "unknown"})`;
                settle({ ok: false, reason: detail });
            } else if (wasActive && generation === captureGeneration && linuxSessionActive) {
                onUnexpectedExit?.();
            }
        });

        const probeTimer = setTimeout(() => {
            if (settled) return;
            if (generation !== captureGeneration) {
                try {
                    proc.kill("SIGTERM");
                } catch {
                    // Ignore
                }
                settle({ ok: false, reason: "Capture cancelled." });
                return;
            }
            if (!proc.killed && proc.exitCode === null) {
                parecProc = proc;
                settle({ ok: true });
            } else {
                settle({ ok: false, reason: stderrText.trim() || "parec exited during startup." });
            }
        }, 220);
        probeTimer.unref?.();
    });
}

async function spawnLinuxMonitor(generation: number): Promise<{ ok: boolean; reason?: string; }> {
    const monitorDevice = await resolveDefaultMonitorDevice();
    if (generation !== captureGeneration) {
        return { ok: false, reason: "Capture superseded." };
    }

    const candidates: Array<string[]> = [
        ["--device", monitorDevice]
    ];
    if (monitorDevice !== "@DEFAULT_MONITOR@") {
        candidates.push(["--device", "@DEFAULT_MONITOR@"]);
    }
    candidates.push([]);

    let lastReason = "parec unavailable.";
    for (const candidateArgs of candidates) {
        if (generation !== captureGeneration) {
            return { ok: false, reason: "Capture superseded." };
        }
        const attempt = await trySpawnParec(candidateArgs, generation, scheduleQuickReconcile);
        if (attempt.ok) return { ok: true };
        if (attempt.reason) lastReason = attempt.reason;
        if (lastReason.includes("ENOENT")) break;
    }

    return { ok: false, reason: lastReason };
}

async function applyLinuxTarget(
    target: LinuxCaptureTarget,
    generation: number,
    preserveBars: boolean
): Promise<{ ok: boolean; reason?: string; }> {
    activeFocusSource = target.focusSource;
    activeFocusLabel = target.focusLabel;

    if (target.kind === "idle") {
        activeTargetKey = "idle";
        killParec(preserveBars);
        return { ok: true };
    }

    const parecRunning = Boolean(parecProc && !parecProc.killed && parecProc.exitCode === null);
    if (target.key === activeTargetKey && parecRunning) {
        return { ok: true };
    }

    killParec(preserveBars);

    if (target.kind === "stream" && target.streamId) {
        const streamAttempt = await trySpawnParec(
            ["--monitor-stream", target.streamId],
            generation,
            scheduleQuickReconcile
        );
        if (streamAttempt.ok) {
            activeTargetKey = target.key;
            return { ok: true };
        }
        if (generation !== captureGeneration) {
            return { ok: false, reason: "Capture superseded." };
        }
        if (streamAttempt.reason?.includes("ENOENT")) {
            return streamAttempt;
        }
        // If monitoring that specific stream failed (e.g. just closed), gracefully fall back to default monitor in smart mode
        if (currentFocusMode === "music") {
            activeTargetKey = "idle";
            activeFocusSource = "idle";
            activeFocusLabel = "";
            return { ok: true };
        }
    }

    const monAttempt = await spawnLinuxMonitor(generation);
    if (monAttempt.ok) {
        activeTargetKey = "monitor";
        if (currentFocusMode === "smart") {
            activeFocusSource = "voice";
            activeFocusLabel = "Voice";
        } else {
            activeFocusSource = "system";
            activeFocusLabel = "System";
        }
        return { ok: true };
    }

    activeTargetKey = "";
    return monAttempt;
}

function scheduleQuickReconcile() {
    if (!linuxSessionActive) return;
    activeTargetKey = "";
    if (reconcileTimer) clearTimeout(reconcileTimer);
    reconcileTimer = setTimeout(() => {
        reconcileTimer = null;
        void reconcileLinuxFocus();
    }, 220);
    reconcileTimer.unref?.();
}

function scheduleSubscribeReconcile() {
    if (!linuxSessionActive || currentFocusMode === "all") return;
    if (reconcileInFlight) {
        reconcilePending = true;
        return;
    }
    if (reconcileTimer) clearTimeout(reconcileTimer);
    reconcileTimer = setTimeout(() => {
        reconcileTimer = null;
        void reconcileLinuxFocus();
    }, SUBSCRIBE_DEBOUNCE_MS);
    reconcileTimer.unref?.();
}

function startPactlSubscribe(generation: number) {
    killSubscribeProc();
    if (!linuxSessionActive || currentFocusMode === "all") return;

    let proc: ChildProcess;
    try {
        proc = spawn("pactl", ["subscribe"], {
            stdio: ["ignore", "pipe", "ignore"],
            env: C_LOCALE_ENV
        });
    } catch {
        subscribeAlive = false;
        return;
    }

    subscribeProc = proc;
    subscribeAlive = true;
    subscribeLineBuf = "";

    proc.stdout?.on("data", (chunk: Buffer) => {
        if (subscribeProc !== proc || !linuxSessionActive || generation !== captureGeneration) {
            return;
        }
        subscribeLineBuf += chunk.toString("utf8");
        let nlIdx = subscribeLineBuf.indexOf("\n");
        let matched = false;
        while (nlIdx !== -1) {
            const line = subscribeLineBuf.slice(0, nlIdx).trim();
            subscribeLineBuf = subscribeLineBuf.slice(nlIdx + 1);
            if (SINK_INPUT_EVENT_RE.test(line)) {
                matched = true;
            }
            nlIdx = subscribeLineBuf.indexOf("\n");
        }
        if (subscribeLineBuf.length > 4096) {
            subscribeLineBuf = "";
        }
        if (matched) {
            scheduleSubscribeReconcile();
        }
    });

    proc.once("error", () => {
        if (subscribeProc === proc) {
            subscribeProc = null;
            subscribeAlive = false;
            subscribeLineBuf = "";
        }
    });

    proc.once("exit", () => {
        if (subscribeProc === proc) {
            subscribeProc = null;
            subscribeAlive = false;
            subscribeLineBuf = "";
        }
    });
}

async function reconcileLinuxFocus() {
    if (!linuxSessionActive) return;
    if (reconcileInFlight) {
        reconcilePending = true;
        return;
    }

    // Auto-stop if renderer has stopped polling frames (e.g. closed or crashed)
    if (lastFrameRequestAt > 0 && Date.now() - lastFrameRequestAt > IDLE_STALE_MS) {
        linuxSessionActive = false;
        captureGeneration++;
        clearFocusTimers();
        killParec();
        return;
    }

    reconcileInFlight = true;
    const generation = captureGeneration;
    try {
        const target = await resolveLinuxTarget(currentFocusMode);
        if (!linuxSessionActive || generation !== captureGeneration) return;
        await applyLinuxTarget(target, generation, true);
    } finally {
        reconcileInFlight = false;
        if (reconcilePending && linuxSessionActive && generation === captureGeneration) {
            reconcilePending = false;
            scheduleSubscribeReconcile();
        }
    }
}

function startFocusWatcher() {
    clearFocusTimers();
    if (!linuxSessionActive) return;

    const generation = captureGeneration;
    if (currentFocusMode !== "all") {
        startPactlSubscribe(generation);
    }

    staleCheckTimer = setInterval(() => {
        if (!linuxSessionActive) {
            clearFocusTimers();
            return;
        }
        // Auto-stop if renderer has stopped polling frames (e.g. closed or crashed)
        if (lastFrameRequestAt > 0 && Date.now() - lastFrameRequestAt > IDLE_STALE_MS) {
            linuxSessionActive = false;
            captureGeneration++;
            clearFocusTimers();
            killParec();
            return;
        }
        // Lightweight fallback reconcile ONLY when pactl subscribe is unavailable/exited
        if (currentFocusMode !== "all" && !subscribeAlive) {
            void reconcileLinuxFocus();
        }
    }, STALE_CHECK_MS);
    staleCheckTimer.unref?.();
}

export async function startAudioCapture(
    _event: IpcMainInvokeEvent,
    focusMode?: AudioFocusMode
): Promise<StartAudioCaptureResult> {
    ensureQuitCleanup();
    currentFocusMode = normalizeFocusMode(focusMode);

    if (process.platform === "win32") {
        try {
            const sources = await desktopCapturer.getSources({
                types: ["screen"],
                thumbnailSize: { width: 1, height: 1 },
                fetchWindowIcons: false
            });
            const primary = sources[0];
            if (!primary?.id) {
                return {
                    ok: false,
                    mode: "unavailable",
                    reason: "No desktop screen source available for audio loopback."
                };
            }
            return {
                ok: true,
                mode: "windows-loopback",
                sourceId: primary.id
            };
        } catch (err) {
            return {
                ok: false,
                mode: "unavailable",
                reason: err instanceof Error ? err.message : "Failed to query desktopCapturer sources."
            };
        }
    }

    if (process.platform !== "linux") {
        return {
            ok: false,
            mode: "unavailable",
            reason: `System audio capture is not supported on ${process.platform}.`
        };
    }

    const generation = ++captureGeneration;
    linuxSessionActive = true;
    activeTargetKey = "";
    lastFrameRequestAt = Date.now();
    clearFocusTimers();

    const target = await resolveLinuxTarget(currentFocusMode);
    if (generation !== captureGeneration) {
        return { ok: false, mode: "unavailable", reason: "Capture superseded." };
    }

    const result = await applyLinuxTarget(target, generation, false);
    if (!result.ok) {
        linuxSessionActive = false;
        return {
            ok: false,
            mode: "unavailable",
            reason: result.reason ?? "parec unavailable."
        };
    }

    lastFrameRequestAt = Date.now();
    startFocusWatcher();
    return { ok: true, mode: "linux-pulse" };
}

export async function setAudioFocus(
    _event: IpcMainInvokeEvent,
    focusMode: AudioFocusMode
): Promise<void> {
    const next = normalizeFocusMode(focusMode);
    if (next === currentFocusMode && linuxSessionActive) return;
    currentFocusMode = next;
    if (process.platform !== "linux" || !linuxSessionActive) return;

    startFocusWatcher();
    void reconcileLinuxFocus();
}

export async function stopAudioCapture(_event: IpcMainInvokeEvent): Promise<void> {
    linuxSessionActive = false;
    activeTargetKey = "";
    activeFocusSource = "idle";
    activeFocusLabel = "";
    captureGeneration++;
    clearFocusTimers();
    killParec();
}

export async function getAudioFrame(_event: IpcMainInvokeEvent): Promise<NativeAudioFrame | null> {
    if (process.platform !== "linux" || !linuxSessionActive) {
        return null;
    }

    const now = Date.now();
    lastFrameRequestAt = now;

    // When idle (e.g. music-only mode with no music playing) or PipeWire pauses during silence, decay smoothly
    const isIdleTarget = activeTargetKey === "idle" || !parecProc || parecProc.killed || parecProc.exitCode !== null;
    if ((isIdleTarget || (lastChunkAt > 0 && now - lastChunkAt > 85)) && currentEnergy > 0) {
        for (let i = 0; i < BAND_COUNT; i++) {
            const decayed = smoothedBars[i] * 0.78;
            smoothedBars[i] = decayed < 0.0025 ? 0 : decayed;
        }
        recomputeSummaryMetrics();
    }

    const active = !isIdleTarget && currentEnergy > 0.004 && now - lastNonSilentAt < SILENCE_HOLD_MS;
    const bars = new Array<number>(BAND_COUNT);
    for (let i = 0; i < BAND_COUNT; i++) {
        bars[i] = smoothedBars[i];
    }

    return {
        active,
        bars,
        bass: currentBass,
        mid: currentMid,
        treble: currentTreble,
        energy: currentEnergy,
        focusSource: activeFocusSource,
        focusLabel: activeFocusLabel
    };
}
