export const BAND_COUNT = 24;

export type AudioFocusSource = "music" | "voice" | "system" | "rhythmic" | "idle";

export interface AudioSpectrumFrame {
    bars: Float32Array;
    bass: number;
    mid: number;
    treble: number;
    energy: number;
    active: boolean;
    auroraBoost: number;
    focusSource: AudioFocusSource;
    focusLabel: string;
    updatedAt: number;
}

export const audioSpectrumBus: AudioSpectrumFrame = {
    bars: new Float32Array(BAND_COUNT),
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    active: false,
    auroraBoost: 0,
    focusSource: "idle",
    focusLabel: "",
    updatedAt: 0
};

export function resetAudioSpectrumBus() {
    audioSpectrumBus.bars.fill(0);
    audioSpectrumBus.bass = 0;
    audioSpectrumBus.mid = 0;
    audioSpectrumBus.treble = 0;
    audioSpectrumBus.energy = 0;
    audioSpectrumBus.active = false;
    audioSpectrumBus.auroraBoost = 0;
    audioSpectrumBus.focusSource = "idle";
    audioSpectrumBus.focusLabel = "";
    audioSpectrumBus.updatedAt = 0;
}

/**
 * Lightweight zero-allocation getter called from CustomBackground's WebGL AuroraShader.
 * Returns 0 when AudioVisualizer is disabled, sleeping, or Aurora sync is off.
 */
export function getAuroraAudioBoost(): number {
    if (!audioSpectrumBus.active) return 0;
    if (performance.now() - audioSpectrumBus.updatedAt > 600) return 0;
    return audioSpectrumBus.auroraBoost;
}
