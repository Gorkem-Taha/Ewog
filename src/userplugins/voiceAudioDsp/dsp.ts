import { Logger } from "@utils/Logger";

const logger = new Logger("VoiceAudioDSP");

export type BuiltinDspPresetId = "balanced" | "anti-scream" | "clarity" | "warm";
export type DspPresetId = BuiltinDspPresetId | "custom";

export interface DspSliderValues {
    limiterThreshold: number;
    limiterRatio: number;
    bassDb: number;
    midDb: number;
    trebleDb: number;
    makeupGain: number;
}

export interface DspParams extends DspSliderValues {
    active: boolean;
    preset: DspPresetId;
}

export interface DspPresetDefinition extends DspSliderValues {
    id: BuiltinDspPresetId;
    attack: number;
    release: number;
    knee: number;
}

export const DSP_PRESETS: Record<BuiltinDspPresetId, DspPresetDefinition> = {
    balanced: {
        id: "balanced",
        limiterThreshold: -18,
        limiterRatio: 4,
        attack: 0.008,
        release: 0.18,
        knee: 14,
        bassDb: 0,
        midDb: 2,
        trebleDb: 0,
        makeupGain: 1.25
    },
    "anti-scream": {
        id: "anti-scream",
        limiterThreshold: -24,
        limiterRatio: 12,
        attack: 0.003,
        release: 0.12,
        knee: 4,
        bassDb: -1,
        midDb: 1,
        trebleDb: -1,
        makeupGain: 1.4
    },
    clarity: {
        id: "clarity",
        limiterThreshold: -16,
        limiterRatio: 3.5,
        attack: 0.01,
        release: 0.2,
        knee: 16,
        bassDb: -3,
        midDb: 4,
        trebleDb: 2,
        makeupGain: 1.15
    },
    warm: {
        id: "warm",
        limiterThreshold: -18,
        limiterRatio: 4,
        attack: 0.012,
        release: 0.22,
        knee: 18,
        bassDb: 3,
        midDb: 1.5,
        trebleDb: -1,
        makeupGain: 1.15
    }
};

export const DSP_PRESET_ORDER: readonly BuiltinDspPresetId[] = [
    "balanced",
    "anti-scream",
    "clarity",
    "warm"
];

interface AttachedChain {
    source: MediaElementAudioSourceNode;
    lowShelf: BiquadFilterNode;
    midPeak: BiquadFilterNode;
    highShelf: BiquadFilterNode;
    compressor: DynamicsCompressorNode;
    makeup: GainNode;
}

interface DynamicsProfile {
    attack: number;
    release: number;
    knee: number;
}

const CUSTOM_DYNAMICS: DynamicsProfile = {
    attack: 0.006,
    release: 0.16,
    knee: 10
};

const RAMP_TC_SECONDS = 0.015;
const SCAN_DEBOUNCE_MS = 120;
const FOLLOWUP_SCAN_MS = 600;

let audioCtx: AudioContext | null = null;
let observer: MutationObserver | null = null;
let playListenerActive = false;
let scanTimer: ReturnType<typeof setTimeout> | undefined;
let followupTimer: ReturnType<typeof setTimeout> | undefined;

let engineRunning = false;
let inVoice = false;
let currentParams: DspParams = {
    active: true,
    preset: "balanced",
    limiterThreshold: -18,
    limiterRatio: 4,
    bassDb: 0,
    midDb: 2,
    trebleDb: 0,
    makeupGain: 1.15
};

const attachedMap = new WeakMap<HTMLAudioElement, AttachedChain>();
const failedElements = new WeakSet<HTMLAudioElement>();
const trackedElements = new Set<HTMLAudioElement>();
const countListeners = new Set<(count: number) => void>();

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function getDynamicsProfile(preset: DspPresetId): DynamicsProfile {
    if (preset === "custom") return CUSTOM_DYNAMICS;
    return DSP_PRESETS[preset] ?? CUSTOM_DYNAMICS;
}

function notifyCountListeners() {
    const count = trackedElements.size;
    for (const listener of countListeners) {
        listener(count);
    }
}

function isVoiceMediaElement(el: HTMLAudioElement): boolean {
    return typeof MediaStream !== "undefined" && el.srcObject instanceof MediaStream;
}

function isProcessingEnabled(): boolean {
    return engineRunning && inVoice && currentParams.active;
}

function ensureAudioContext(): AudioContext | null {
    if (audioCtx && audioCtx.state !== "closed") return audioCtx;
    const win = window as Window & { webkitAudioContext?: typeof AudioContext; };
    const AudioCtxCtor = window.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtxCtor) {
        logger.warn("Web Audio API is unavailable in this environment.");
        return null;
    }
    try {
        audioCtx = new AudioCtxCtor();
        return audioCtx;
    } catch (error) {
        logger.warn("Failed to initialize AudioContext.", error);
        return null;
    }
}

function applyParamsToChain(chain: AttachedChain, ctx: AudioContext, params: DspParams, bypass: boolean) {
    const now = ctx.currentTime;
    if (bypass) {
        chain.lowShelf.gain.setTargetAtTime(0, now, RAMP_TC_SECONDS);
        chain.midPeak.gain.setTargetAtTime(0, now, RAMP_TC_SECONDS);
        chain.highShelf.gain.setTargetAtTime(0, now, RAMP_TC_SECONDS);
        chain.compressor.threshold.setTargetAtTime(0, now, RAMP_TC_SECONDS);
        chain.compressor.ratio.setTargetAtTime(1, now, RAMP_TC_SECONDS);
        chain.compressor.knee.setTargetAtTime(0, now, RAMP_TC_SECONDS);
        chain.makeup.gain.setTargetAtTime(1, now, RAMP_TC_SECONDS);
        return;
    }

    const profile = getDynamicsProfile(params.preset);
    chain.lowShelf.gain.setTargetAtTime(clamp(params.bassDb, -12, 12), now, RAMP_TC_SECONDS);
    chain.midPeak.gain.setTargetAtTime(clamp(params.midDb, -12, 12), now, RAMP_TC_SECONDS);
    chain.highShelf.gain.setTargetAtTime(clamp(params.trebleDb, -12, 12), now, RAMP_TC_SECONDS);
    chain.compressor.threshold.setTargetAtTime(clamp(params.limiterThreshold, -40, 0), now, RAMP_TC_SECONDS);
    chain.compressor.ratio.setTargetAtTime(clamp(params.limiterRatio, 1, 20), now, RAMP_TC_SECONDS);
    chain.compressor.attack.setTargetAtTime(profile.attack, now, RAMP_TC_SECONDS);
    chain.compressor.release.setTargetAtTime(profile.release, now, RAMP_TC_SECONDS);
    chain.compressor.knee.setTargetAtTime(profile.knee, now, RAMP_TC_SECONDS);
    chain.makeup.gain.setTargetAtTime(clamp(params.makeupGain, 0.5, 1.8), now, RAMP_TC_SECONDS);
}

function pruneDisconnectedElements(): boolean {
    let changed = false;
    for (const el of trackedElements) {
        if (!el.isConnected || !isVoiceMediaElement(el)) {
            trackedElements.delete(el);
            changed = true;
        }
    }
    if (changed) notifyCountListeners();
    return changed;
}

function attachElement(el: HTMLAudioElement, ctx: AudioContext): boolean {
    if (!el.isConnected || !isVoiceMediaElement(el) || failedElements.has(el)) return false;

    const existing = attachedMap.get(el);
    if (existing) {
        const added = !trackedElements.has(el);
        trackedElements.add(el);
        applyParamsToChain(existing, ctx, currentParams, !isProcessingEnabled());
        if (added) notifyCountListeners();
        return true;
    }

    try {
        const source = ctx.createMediaElementSource(el);

        const lowShelf = ctx.createBiquadFilter();
        lowShelf.type = "lowshelf";
        lowShelf.frequency.value = 120;

        const midPeak = ctx.createBiquadFilter();
        midPeak.type = "peaking";
        midPeak.frequency.value = 1800;
        midPeak.Q.value = 1.1;

        const highShelf = ctx.createBiquadFilter();
        highShelf.type = "highshelf";
        highShelf.frequency.value = 6500;

        const compressor = ctx.createDynamicsCompressor();
        const makeup = ctx.createGain();

        source.connect(lowShelf);
        lowShelf.connect(midPeak);
        midPeak.connect(highShelf);
        highShelf.connect(compressor);
        compressor.connect(makeup);
        makeup.connect(ctx.destination);

        const chain: AttachedChain = {
            source,
            lowShelf,
            midPeak,
            highShelf,
            compressor,
            makeup
        };

        attachedMap.set(el, chain);
        trackedElements.add(el);
        applyParamsToChain(chain, ctx, currentParams, !isProcessingEnabled());
        notifyCountListeners();
        return true;
    } catch (error) {
        failedElements.add(el);
        logger.warn("Could not attach Web Audio DSP to a voice element; falling back to native playback.", error);
        return false;
    }
}

function applyAllTrackedChains(bypass: boolean) {
    if (!audioCtx || audioCtx.state === "closed") return;
    for (const el of trackedElements) {
        const chain = attachedMap.get(el);
        if (chain) {
            applyParamsToChain(chain, audioCtx, currentParams, bypass);
        }
    }
}

export function scanAudioElements() {
    pruneDisconnectedElements();
    if (!isProcessingEnabled()) return;

    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
        void ctx.resume().catch(error => logger.debug("Failed to resume AudioContext.", error));
    }

    const elements = document.querySelectorAll("audio");
    for (const el of elements) {
        if (isVoiceMediaElement(el)) {
            attachElement(el, ctx);
        }
    }
}

function scheduleScan() {
    if (scanTimer !== undefined) return;
    scanTimer = setTimeout(() => {
        scanTimer = undefined;
        scanAudioElements();
    }, SCAN_DEBOUNCE_MS);
}

function nodeHasAudio(node: Node): boolean {
    if (node instanceof HTMLAudioElement) return true;
    if (node instanceof Element) return node.querySelector("audio") !== null;
    return false;
}

function handleDocumentAudioPlay(e: Event) {
    if (!isProcessingEnabled()) return;
    const { target } = e;
    if (!(target instanceof HTMLAudioElement) || !isVoiceMediaElement(target)) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
        void ctx.resume().catch(error => logger.debug("Failed to resume AudioContext on play.", error));
    }
    attachElement(target, ctx);
}

function startObserving() {
    if (!playListenerActive) {
        document.addEventListener("play", handleDocumentAudioPlay, true);
        playListenerActive = true;
    }

    if (!observer && document.body) {
        observer = new MutationObserver(mutations => {
            if (!isProcessingEnabled()) return;
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (nodeHasAudio(node)) {
                        scheduleScan();
                        return;
                    }
                }
                for (const node of mutation.removedNodes) {
                    if (nodeHasAudio(node)) {
                        scheduleScan();
                        return;
                    }
                }
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    scanAudioElements();

    if (followupTimer !== undefined) clearTimeout(followupTimer);
    followupTimer = setTimeout(() => {
        followupTimer = undefined;
        scanAudioElements();
    }, FOLLOWUP_SCAN_MS);
}

function stopObserving() {
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    if (playListenerActive) {
        document.removeEventListener("play", handleDocumentAudioPlay, true);
        playListenerActive = false;
    }
    if (scanTimer !== undefined) {
        clearTimeout(scanTimer);
        scanTimer = undefined;
    }
    if (followupTimer !== undefined) {
        clearTimeout(followupTimer);
        followupTimer = undefined;
    }
}

function reconcileEngine() {
    pruneDisconnectedElements();

    if (isProcessingEnabled()) {
        const ctx = ensureAudioContext();
        if (ctx && ctx.state === "suspended") {
            void ctx.resume().catch(error => logger.debug("Failed to resume AudioContext.", error));
        }
        startObserving();
        applyAllTrackedChains(false);
        return;
    }

    stopObserving();
    applyAllTrackedChains(true);

    if (!inVoice && trackedElements.size === 0 && audioCtx && audioCtx.state === "running") {
        void audioCtx.suspend().catch(error => logger.debug("Failed to suspend idle AudioContext.", error));
    }
}

export function startDspEngine(initialVoiceConnected: boolean, params: DspParams) {
    engineRunning = true;
    inVoice = initialVoiceConnected;
    currentParams = { ...params };
    reconcileEngine();
}

export function stopDspEngine() {
    engineRunning = false;
    inVoice = false;
    stopObserving();
    applyAllTrackedChains(true);
    pruneDisconnectedElements();
    if (trackedElements.size === 0 && audioCtx && audioCtx.state === "running") {
        void audioCtx.suspend().catch(error => logger.debug("Failed to suspend AudioContext on stop.", error));
    }
}

export function setDspVoiceConnected(connected: boolean) {
    if (inVoice === connected) {
        if (connected && isProcessingEnabled()) scheduleScan();
        return;
    }
    inVoice = connected;
    reconcileEngine();
}

export function updateDspParams(params: DspParams) {
    currentParams = { ...params };
    reconcileEngine();
}

export function getAttachedStreamCount(): number {
    pruneDisconnectedElements();
    return trackedElements.size;
}

export function subscribeAttachedStreamCount(listener: (count: number) => void): () => void {
    countListeners.add(listener);
    return () => {
        countListeners.delete(listener);
    };
}

export function getLiveReductionDb(): number {
    if (!isProcessingEnabled() || !audioCtx || audioCtx.state !== "running") return 0;

    pruneDisconnectedElements();
    let deepest = 0;
    for (const el of trackedElements) {
        const chain = attachedMap.get(el);
        if (!chain) continue;
        const { reduction } = chain.compressor;
        if (Number.isFinite(reduction) && reduction < deepest) {
            deepest = reduction;
        }
    }
    return clamp(deepest, -24, 0);
}
