import { type ChildProcess, execFile, spawn } from "child_process";
import { app, desktopCapturer, type IpcMainInvokeEvent } from "electron";

export type AudioCaptureMode = "linux-pulse" | "windows-loopback" | "unavailable";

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
}

const SAMPLE_RATE = 16000;
const FFT_SIZE = 256;
const HALF_FFT = FFT_SIZE >> 1;
const BAND_COUNT = 24;
const NOISE_FLOOR = 0.0022;
const MIN_DB = -53;
const MAX_DB = -6;
const DB_RANGE = MAX_DB - MIN_DB;
const ATTACK_SMOOTH = 0.56;
const RELEASE_SMOOTH = 0.24;
const SILENCE_HOLD_MS = 1800;
const IDLE_STALE_MS = 15000;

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
let currentBass = 0;
let currentMid = 0;
let currentTreble = 0;
let currentEnergy = 0;
let lastNonSilentAt = 0;
let lastChunkAt = 0;
let lastFrameRequestAt = 0;

let parecProc: ChildProcess | null = null;
let captureGeneration = 0;
let quitHookRegistered = false;

function resetDspState() {
    ringBuf.fill(0);
    fftRe.fill(0);
    fftIm.fill(0);
    magnitudes.fill(0);
    smoothedBars.fill(0);
    ringWritePos = 0;
    samplesSinceFft = 0;
    carryByte = null;
    currentBass = 0;
    currentMid = 0;
    currentTreble = 0;
    currentEnergy = 0;
    lastNonSilentAt = 0;
    lastChunkAt = 0;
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
    // Load chronological ring buffer into bit-reversed FFT arrays with Hann window
    for (let i = 0; i < FFT_SIZE; i++) {
        const sample = ringBuf[(ringWritePos + i) & (FFT_SIZE - 1)];
        const rev = BIT_REV[i];
        fftRe[rev] = sample * HANN_WINDOW[i];
        fftIm[rev] = 0;
    }

    // Iterative Radix-2 Cooley-Tukey FFT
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

    // One-sided normalized magnitudes (coherent gain of Hann = 0.5, single-sided = 2x -> / (N * 0.25))
    const norm = 1 / (FFT_SIZE * 0.25);
    for (let k = 1; k < HALF_FFT; k++) {
        const re = fftRe[k];
        const im = fftIm[k];
        magnitudes[k] = Math.sqrt(re * re + im * im) * norm;
    }

    // Map bins into 24 logarithmic frequency bars
    for (let b = 0; b < BAND_COUNT; b++) {
        const lo = BAND_EDGES[b];
        const hi = BAND_EDGES[b + 1];
        const startBin = Math.floor(lo);
        const endBin = Math.min(HALF_FFT - 1, Math.ceil(hi));

        let bandMag = 0;
        if (endBin <= startBin) {
            const center = (lo + hi) * 0.5;
            const c0 = Math.max(1, Math.min(HALF_FFT - 2, Math.floor(center)));
            const frac = center - c0;
            bandMag = magnitudes[c0] * (1 - frac) + magnitudes[c0 + 1] * frac;
        } else {
            let sumSq = 0;
            let peak = 0;
            let count = 0;
            for (let k = Math.max(1, startBin); k <= endBin; k++) {
                const m = magnitudes[k];
                sumSq += m * m;
                if (m > peak) peak = m;
                count++;
            }
            const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
            bandMag = rms * 0.65 + peak * 0.35;
        }

        let target = 0;
        if (bandMag > NOISE_FLOOR) {
            const db = 20 * Math.log10(bandMag);
            const normalized = clamp01((db - MIN_DB) / DB_RANGE);
            const tiltBoost = 1 + (b / (BAND_COUNT - 1)) * 0.28;
            target = clamp01(Math.pow(normalized, 1.12) * tiltBoost);
        }

        const prev = smoothedBars[b];
        const factor = target > prev ? ATTACK_SMOOTH : RELEASE_SMOOTH;
        const next = prev + (target - prev) * factor;
        smoothedBars[b] = next < 0.0025 ? 0 : next;
    }

    recomputeSummaryMetrics();
    if (currentEnergy > 0.009) {
        lastNonSilentAt = Date.now();
    }
}

function ingestPcmChunk(chunk: Buffer) {
    if (!chunk || chunk.length === 0) return;

    const now = Date.now();
    lastChunkAt = now;

    // Safeguard: stop capture if renderer disappeared without calling stopAudioCapture
    if (lastFrameRequestAt > 0 && now - lastFrameRequestAt > IDLE_STALE_MS) {
        killParec();
        return;
    }

    let offset = 0;
    if (carryByte !== null) {
        const lo = carryByte;
        const hi = chunk[0];
        carryByte = null;
        offset = 1;
        let sample = lo | (hi << 8);
        if (sample >= 0x8000) sample -= 0x10000;
        ringBuf[ringWritePos] = sample / 32768;
        ringWritePos = (ringWritePos + 1) & (FFT_SIZE - 1);
        samplesSinceFft++;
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

function killParec() {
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

    resetDspState();
}

function ensureQuitCleanup() {
    if (quitHookRegistered) return;
    quitHookRegistered = true;
    app.once("will-quit", () => {
        captureGeneration++;
        killParec();
    });
}

function resolveDefaultMonitorDevice(): Promise<string> {
    return new Promise(resolve => {
        try {
            execFile(
                "pactl",
                ["get-default-sink"],
                { timeout: 1500, encoding: "utf8" },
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

function trySpawnParec(deviceArg: string | null, generation: number): Promise<{ ok: boolean; reason?: string; }> {
    return new Promise(resolve => {
        if (generation !== captureGeneration) {
            resolve({ ok: false, reason: "Capture cancelled." });
            return;
        }

        const args = [
            "--format=s16le",
            `--rate=${SAMPLE_RATE}`,
            "--channels=1",
            "--latency-msec=35"
        ];
        if (deviceArg) {
            args.push("--device", deviceArg);
        }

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
                resetDspState();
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
            cleanupIfCurrent();
            if (!settled) {
                const detail = stderrText.trim() || `parec exited (${code ?? signal ?? "unknown"})`;
                settle({ ok: false, reason: detail });
            }
        });

        // If parec stays alive for 220ms without exiting (e.g. monitor stream is idle/silent), accept it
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

export async function startAudioCapture(_event: IpcMainInvokeEvent): Promise<StartAudioCaptureResult> {
    ensureQuitCleanup();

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

    // If parec is already running cleanly, reuse it
    if (parecProc && !parecProc.killed && parecProc.exitCode === null) {
        lastFrameRequestAt = Date.now();
        return { ok: true, mode: "linux-pulse" };
    }

    const generation = ++captureGeneration;
    killParec();
    lastFrameRequestAt = Date.now();

    const monitorDevice = await resolveDefaultMonitorDevice();
    if (generation !== captureGeneration) {
        return { ok: false, mode: "unavailable", reason: "Capture superseded." };
    }

    const candidates: Array<string | null> = [monitorDevice];
    if (monitorDevice !== "@DEFAULT_MONITOR@") {
        candidates.push("@DEFAULT_MONITOR@");
    }
    candidates.push(null);

    let lastReason = "parec unavailable.";
    for (const candidate of candidates) {
        if (generation !== captureGeneration) {
            return { ok: false, mode: "unavailable", reason: "Capture superseded." };
        }
        const attempt = await trySpawnParec(candidate, generation);
        if (attempt.ok) {
            lastFrameRequestAt = Date.now();
            return { ok: true, mode: "linux-pulse" };
        }
        if (attempt.reason) lastReason = attempt.reason;
        // If parec binary itself is missing (ENOENT), do not retry other device args
        if (lastReason.includes("ENOENT")) break;
    }

    return {
        ok: false,
        mode: "unavailable",
        reason: lastReason
    };
}

export async function stopAudioCapture(_event: IpcMainInvokeEvent): Promise<void> {
    captureGeneration++;
    killParec();
}

export async function getAudioFrame(_event: IpcMainInvokeEvent): Promise<NativeAudioFrame | null> {
    if (process.platform !== "linux" || !parecProc || parecProc.killed || parecProc.exitCode !== null) {
        return null;
    }

    const now = Date.now();
    lastFrameRequestAt = now;

    // When PipeWire/PulseAudio pauses monitor delivery during total silence, decay bars cleanly to 0
    if (lastChunkAt > 0 && now - lastChunkAt > 85 && currentEnergy > 0) {
        for (let i = 0; i < BAND_COUNT; i++) {
            const decayed = smoothedBars[i] * 0.78;
            smoothedBars[i] = decayed < 0.0025 ? 0 : decayed;
        }
        recomputeSummaryMetrics();
    }

    const active = currentEnergy > 0.004 && now - lastNonSilentAt < SILENCE_HOLD_MS;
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
        energy: currentEnergy
    };
}
