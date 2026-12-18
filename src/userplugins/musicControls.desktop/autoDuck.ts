import type { VoiceState } from "@ewog/discord-types";
import type { PluginNative } from "@utils/types";
import {
    RTCConnectionStore,
    SelectedChannelStore,
    UserStore,
    VoiceStateStore
} from "@webpack/common";

import { SpotifyStore } from "./spotifyStore";

export type AutoDuckTrigger = "others" | "anyone" | "self";

export interface AutoDuckConfig {
    enabled: boolean;
    level: number;
    trigger: AutoDuckTrigger;
    releaseMs: number;
    preferSpotifyConnect: boolean;
}

export interface SpeakingEventPayload {
    userId?: string;
    speakingFlags?: number;
}

export interface VoiceChannelSelectPayload {
    channelId?: string | null;
}

export interface RtcConnectionStatePayload {
    state?: string;
    channelId?: string | null;
}

export interface VoiceStateUpdatesPayload {
    voiceStates?: VoiceState[];
}

type DuckedTarget =
    | { kind: "spotify"; savedVolume: number; duckedVolume: number; }
    | { kind: "mpris"; busName: string; savedVolume: number; duckedVolume: number; };

type ResolvedVolumeTarget =
    | { kind: "spotify"; currentVolume: number; }
    | { kind: "mpris"; busName: string; currentVolume: number; };

const SPOTIFY_MIN_CALL_INTERVAL_MS = 350;
const MIN_RELEASE_MS = 250;
const MAX_RELEASE_MS = 10000;

const DEFAULT_CONFIG: AutoDuckConfig = {
    enabled: false,
    level: 30,
    trigger: "others",
    releaseMs: 1500,
    preferSpotifyConnect: true
};

function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value)));
}

function clampReleaseMs(value: number): number {
    if (!Number.isFinite(value)) return DEFAULT_CONFIG.releaseMs;
    return Math.max(MIN_RELEASE_MS, Math.min(MAX_RELEASE_MS, Math.round(value)));
}

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return typeof EwogNative !== "undefined"
        ? EwogNative.pluginHelpers?.MusicControls as PluginNative<typeof import("./native")> | undefined
        : undefined;
}

function getConnectedVoiceChannelId(): string | null {
    if (!RTCConnectionStore?.isConnected?.()) return null;
    return RTCConnectionStore.getChannelId?.() ?? SelectedChannelStore?.getVoiceChannelId?.() ?? null;
}

function matchesTrigger(userId: string, trigger: AutoDuckTrigger): boolean {
    if (trigger === "anyone") return true;
    const myId = UserStore?.getCurrentUser?.()?.id;
    if (!myId) return false;
    return trigger === "self" ? userId === myId : userId !== myId;
}

function isUserVoiceMuted(state: VoiceState | undefined): boolean {
    if (!state) return true;
    return Boolean(state.selfMute || state.mute || state.suppress);
}

function tryResolveSpotifyTarget(): ResolvedVolumeTarget | null {
    try {
        if (!SpotifyStore?.hasActiveSession?.()) return null;
        if (!SpotifyStore.isPlaying) return null;
        const vol = SpotifyStore.volume;
        if (typeof vol !== "number" || !Number.isFinite(vol)) return null;
        return {
            kind: "spotify",
            currentVolume: clampPercent(vol)
        };
    } catch {
        return null;
    }
}

async function tryResolveNativeTarget(): Promise<ResolvedVolumeTarget | null> {
    const native = getNative();
    if (!native?.pollState || !native?.setVolume) return null;

    try {
        const state = await native.pollState();
        if (!state?.available || !Array.isArray(state.players) || state.players.length === 0) {
            return null;
        }

        let candidate = state.active && state.active.status === "Playing" && state.active.volume >= 0
            ? state.active
            : null;

        if (!candidate) {
            candidate = state.players.find(p => p.status === "Playing" && p.volume >= 0) ?? null;
        }

        if (!candidate || !Number.isFinite(candidate.volume)) return null;

        return {
            kind: "mpris",
            busName: candidate.busName,
            currentVolume: clampPercent(candidate.volume * 100)
        };
    } catch {
        return null;
    }
}

async function resolveActiveVolumeTarget(preferSpotifyConnect: boolean): Promise<ResolvedVolumeTarget | null> {
    if (preferSpotifyConnect) {
        const spotify = tryResolveSpotifyTarget();
        if (spotify) return spotify;
    }

    const nativeTarget = await tryResolveNativeTarget();
    if (nativeTarget) return nativeTarget;

    if (!preferSpotifyConnect) {
        return tryResolveSpotifyTarget();
    }

    return null;
}

export class AutoDuckController {
    private getConfig: () => AutoDuckConfig = () => DEFAULT_CONFIG;
    private running = false;
    private activeChannelId: string | null = null;
    private readonly activeSpeakers = new Set<string>();
    private releaseTimer: ReturnType<typeof setTimeout> | null = null;
    private backoffTimer: ReturnType<typeof setTimeout> | null = null;
    private backoffResolve: (() => void) | null = null;
    private desiredDucked = false;
    private duckedTarget: DuckedTarget | null = null;
    private isSyncing = false;
    private pendingSync = false;
    private immediateRestore = false;
    private lastSpotifyCallAt = 0;

    public start(getConfig: () => AutoDuckConfig) {
        this.getConfig = getConfig;
        this.running = true;
        this.activeChannelId = getConnectedVoiceChannelId();
    }

    public stop() {
        this.running = false;
        this.resetAndRestore();
    }

    public isDucked(): boolean {
        return this.duckedTarget !== null;
    }

    public resetAndRestore() {
        this.clearReleaseTimer();
        this.clearBackoffTimer();
        this.activeSpeakers.clear();
        this.activeChannelId = null;

        const needsSync = this.desiredDucked || this.duckedTarget !== null || this.isSyncing;
        this.desiredDucked = false;

        if (needsSync) {
            this.scheduleSync(true);
        }
    }

    public handleTriggerChange() {
        if (!this.running) return;
        const config = this.getConfig();
        if (!config.enabled) {
            this.resetAndRestore();
            return;
        }

        for (const speakerId of Array.from(this.activeSpeakers)) {
            if (!matchesTrigger(speakerId, config.trigger)) {
                this.activeSpeakers.delete(speakerId);
            }
        }

        if (this.activeSpeakers.size === 0 && (this.desiredDucked || this.duckedTarget !== null)) {
            this.clearReleaseTimer();
            this.desiredDucked = false;
            this.scheduleSync(true);
        }
    }

    public handleVoiceChannelSelect(payload: VoiceChannelSelectPayload) {
        if (!this.running) return;
        const nextChannelId = payload?.channelId ?? null;
        if (!nextChannelId) {
            this.resetAndRestore();
            return;
        }
        if (this.activeChannelId && nextChannelId !== this.activeChannelId) {
            this.resetAndRestore();
        }
        this.activeChannelId = nextChannelId;
    }

    public handleRtcConnectionState(payload: RtcConnectionStatePayload) {
        if (!this.running) return;
        const state = payload?.state;
        if (state === "DISCONNECTED" || state === "RTC_DISCONNECTED") {
            if (!RTCConnectionStore?.isConnected?.()) {
                this.resetAndRestore();
            }
            return;
        }
        if (state === "RTC_CONNECTED") {
            const nextChannelId = payload?.channelId ?? getConnectedVoiceChannelId();
            if (this.activeChannelId && nextChannelId && nextChannelId !== this.activeChannelId) {
                this.resetAndRestore();
            }
            this.activeChannelId = nextChannelId;
        }
    }

    public handleVoiceStateUpdates(payload: VoiceStateUpdatesPayload) {
        if (!this.running) return;
        const voiceStates = payload?.voiceStates;
        if (!Array.isArray(voiceStates) || voiceStates.length === 0) return;

        const myId = UserStore?.getCurrentUser?.()?.id;

        for (const state of voiceStates) {
            const userId = state?.userId;
            if (!userId) continue;

            if (myId && userId === myId) {
                const nextChannelId = state.channelId ?? null;
                if (!nextChannelId) {
                    this.resetAndRestore();
                    return;
                }
                if (this.activeChannelId && nextChannelId !== this.activeChannelId) {
                    this.resetAndRestore();
                }
                this.activeChannelId = nextChannelId;

                if ((state.selfDeaf || state.deaf) && this.activeSpeakers.size > 0) {
                    let removed = false;
                    for (const speakerId of Array.from(this.activeSpeakers)) {
                        if (speakerId !== myId) {
                            this.activeSpeakers.delete(speakerId);
                            removed = true;
                        }
                    }
                    if (removed && this.activeSpeakers.size === 0 && this.desiredDucked) {
                        this.scheduleRelease();
                    }
                }
                continue;
            }

            if (!this.activeSpeakers.has(userId)) continue;

            const leftChannel = !this.activeChannelId || state.channelId !== this.activeChannelId;
            if (leftChannel || isUserVoiceMuted(state)) {
                this.activeSpeakers.delete(userId);
                if (this.activeSpeakers.size === 0 && this.desiredDucked) {
                    this.scheduleRelease();
                }
            }
        }
    }

    public handleSpeaking(payload: SpeakingEventPayload) {
        if (!this.running) return;

        const config = this.getConfig();
        if (!config.enabled) {
            if (this.desiredDucked || this.duckedTarget !== null || this.activeSpeakers.size > 0 || this.releaseTimer !== null) {
                this.resetAndRestore();
            }
            return;
        }

        const userId = payload?.userId;
        if (!userId) return;

        const isSpeaking = typeof payload.speakingFlags === "number" && payload.speakingFlags > 0;
        if (!isSpeaking) {
            if (this.activeSpeakers.delete(userId) && this.activeSpeakers.size === 0 && this.desiredDucked) {
                this.scheduleRelease();
            }
            return;
        }

        const channelId = getConnectedVoiceChannelId();
        if (!channelId) {
            if (this.desiredDucked || this.duckedTarget !== null || this.activeSpeakers.size > 0) {
                this.resetAndRestore();
            }
            return;
        }

        if (this.activeChannelId && this.activeChannelId !== channelId) {
            this.clearReleaseTimer();
            this.activeSpeakers.clear();
        }
        this.activeChannelId = channelId;

        const speakerState = VoiceStateStore?.getVoiceStateForChannel?.(channelId, userId);
        if (!speakerState || isUserVoiceMuted(speakerState)) {
            if (this.activeSpeakers.delete(userId) && this.activeSpeakers.size === 0 && this.desiredDucked) {
                this.scheduleRelease();
            }
            return;
        }

        if (!matchesTrigger(userId, config.trigger)) return;

        const myId = UserStore?.getCurrentUser?.()?.id;
        if (myId && userId !== myId) {
            const myState = VoiceStateStore?.getVoiceStateForChannel?.(channelId, myId);
            if (myState?.selfDeaf || myState?.deaf) return;
        }

        this.activeSpeakers.add(userId);
        this.clearReleaseTimer();

        if (!this.desiredDucked) {
            this.desiredDucked = true;
            this.scheduleSync(false);
        }
    }

    private clearReleaseTimer() {
        if (this.releaseTimer !== null) {
            clearTimeout(this.releaseTimer);
            this.releaseTimer = null;
        }
    }

    private clearBackoffTimer() {
        if (this.backoffTimer !== null) {
            clearTimeout(this.backoffTimer);
            this.backoffTimer = null;
        }
        if (this.backoffResolve) {
            const resolve = this.backoffResolve;
            this.backoffResolve = null;
            resolve();
        }
    }

    private waitBackoff(ms: number): Promise<void> {
        this.clearBackoffTimer();
        return new Promise(resolve => {
            this.backoffResolve = resolve;
            this.backoffTimer = setTimeout(() => {
                this.backoffTimer = null;
                this.backoffResolve = null;
                resolve();
            }, ms);
        });
    }

    private scheduleRelease() {
        this.clearReleaseTimer();
        const delayMs = clampReleaseMs(this.getConfig().releaseMs);
        this.releaseTimer = setTimeout(() => {
            this.releaseTimer = null;
            if (this.activeSpeakers.size > 0) return;
            if (!this.desiredDucked && this.duckedTarget === null) return;
            this.desiredDucked = false;
            this.scheduleSync(false);
        }, delayMs);
    }

    private scheduleSync(immediate: boolean) {
        if (immediate) {
            this.immediateRestore = true;
            this.clearBackoffTimer();
        }
        this.pendingSync = true;
        if (this.isSyncing) return;

        this.isSyncing = true;
        void this.runSyncLoop();
    }

    private async runSyncLoop(): Promise<void> {
        try {
            while (this.pendingSync || (!this.desiredDucked && this.duckedTarget !== null)) {
                this.pendingSync = false;
                const immediate = this.immediateRestore;
                this.immediateRestore = false;

                if (this.desiredDucked && this.duckedTarget === null) {
                    await this.duckActivePlayer();
                } else if (!this.desiredDucked && this.duckedTarget !== null) {
                    await this.restoreTarget(this.duckedTarget, immediate);
                }
            }
        } catch {
            // Never surface unhandled promise rejections from background audio ducking
        } finally {
            this.isSyncing = false;
            if (this.pendingSync || (!this.desiredDucked && this.duckedTarget !== null)) {
                this.scheduleSync(this.immediateRestore);
            }
        }
    }

    private async duckActivePlayer(): Promise<void> {
        const config = this.getConfig();
        if (!this.running || !config.enabled || !this.desiredDucked) return;

        const targetLevel = clampPercent(config.level);
        const resolved = await resolveActiveVolumeTarget(config.preferSpotifyConnect);
        if (!resolved || !this.running || !this.desiredDucked || !this.getConfig().enabled) return;

        // Never increase volume when ducking
        if (resolved.currentVolume <= targetLevel) return;

        if (resolved.kind === "spotify") {
            const elapsed = Date.now() - this.lastSpotifyCallAt;
            if (elapsed < SPOTIFY_MIN_CALL_INTERVAL_MS) {
                await this.waitBackoff(SPOTIFY_MIN_CALL_INTERVAL_MS - elapsed);
                if (!this.running || !this.desiredDucked || !this.getConfig().enabled) return;
            }

            if (!SpotifyStore?.hasActiveSession?.() || !SpotifyStore.isPlaying) return;
            const latestVol = typeof SpotifyStore.volume === "number" && Number.isFinite(SpotifyStore.volume)
                ? clampPercent(SpotifyStore.volume)
                : resolved.currentVolume;
            if (latestVol <= targetLevel) return;

            this.lastSpotifyCallAt = Date.now();
            try {
                await SpotifyStore.setVolume(targetLevel);
                this.duckedTarget = {
                    kind: "spotify",
                    savedVolume: latestVol,
                    duckedVolume: targetLevel
                };
            } catch {
                // Spotify disconnected or unavailable
            }
            return;
        }

        const native = getNative();
        if (!native?.setVolume) return;
        try {
            const ok = await native.setVolume(resolved.busName, targetLevel / 100);
            if (ok) {
                this.duckedTarget = {
                    kind: "mpris",
                    busName: resolved.busName,
                    savedVolume: resolved.currentVolume,
                    duckedVolume: targetLevel
                };
            }
        } catch {
            // Native media player closed or IPC unavailable
        }
    }

    private async restoreTarget(target: DuckedTarget, immediate: boolean): Promise<void> {
        if (target.kind === "spotify") {
            if (!immediate) {
                const elapsed = Date.now() - this.lastSpotifyCallAt;
                if (elapsed < SPOTIFY_MIN_CALL_INTERVAL_MS) {
                    await this.waitBackoff(SPOTIFY_MIN_CALL_INTERVAL_MS - elapsed);
                    if (this.desiredDucked && !this.immediateRestore && this.running && this.getConfig().enabled) {
                        return;
                    }
                }
            }

            this.lastSpotifyCallAt = Date.now();
            try {
                if (SpotifyStore?.hasActiveSession?.()) {
                    await SpotifyStore.setVolume(target.savedVolume);
                }
            } catch {
                // Spotify disconnected or unavailable
            }
            this.duckedTarget = null;
            return;
        }

        const native = getNative();
        try {
            if (native?.setVolume) {
                await native.setVolume(target.busName, target.savedVolume / 100);
            }
        } catch {
            // Native media player closed or IPC unavailable
        }
        this.duckedTarget = null;
    }
}

export const autoDuckController = new AutoDuckController();
