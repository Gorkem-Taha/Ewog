import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import {
    React,
    ReactDOM,
    SelectedChannelStore,
    Tooltip,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

import {
    type BuiltinDspPresetId,
    DSP_PRESET_ORDER,
    DSP_PRESETS,
    type DspParams,
    type DspPresetId,
    type DspSliderValues,
    getAttachedStreamCount,
    getLiveReductionDb,
    scanAudioElements,
    setDspVoiceConnected,
    startDspEngine,
    stopDspEngine,
    subscribeAttachedStreamCount,
    updateDspParams
} from "./dsp";

const cl = classNameFactory("vc-voicedsp-");

const VIEWPORT_MARGIN = 12;
const POPOVER_WIDTH = 332;
const METER_POLL_MS = 120;

const SETTING_KEYS: [
    "active",
    "preset",
    "limiterThreshold",
    "limiterRatio",
    "bassDb",
    "midDb",
    "trebleDb",
    "makeupGain"
] = [
    "active",
    "preset",
    "limiterThreshold",
    "limiterRatio",
    "bassDb",
    "midDb",
    "trebleDb",
    "makeupGain"
];

let applyingPreset = false;

function isBuiltinPreset(value: unknown): value is BuiltinDspPresetId {
    return value === "balanced" || value === "anti-scream" || value === "clarity" || value === "warm";
}

function normalizePreset(value: unknown): DspPresetId {
    return isBuiltinPreset(value) ? value : "custom";
}

function getCurrentVoiceChannelId(): string {
    const selected = SelectedChannelStore?.getVoiceChannelId?.();
    if (selected) return selected;
    const myId = UserStore?.getCurrentUser?.()?.id;
    if (!myId) return "";
    return VoiceStateStore?.getVoiceStateForUser?.(myId)?.channelId ?? "";
}

function readCurrentParams(): DspParams {
    const p = settings.plain;
    return {
        active: Boolean(p.active),
        preset: normalizePreset(p.preset),
        limiterThreshold: Number(p.limiterThreshold),
        limiterRatio: Number(p.limiterRatio),
        bassDb: Number(p.bassDb),
        midDb: Number(p.midDb),
        trebleDb: Number(p.trebleDb),
        makeupGain: Number(p.makeupGain)
    };
}

function syncParamsToDsp() {
    updateDspParams(readCurrentParams());
}

function applyBuiltinPreset(id: BuiltinDspPresetId) {
    const preset = DSP_PRESETS[id];
    applyingPreset = true;
    try {
        settings.store.preset = id;
        settings.store.limiterThreshold = preset.limiterThreshold;
        settings.store.limiterRatio = preset.limiterRatio;
        settings.store.bassDb = preset.bassDb;
        settings.store.midDb = preset.midDb;
        settings.store.trebleDb = preset.trebleDb;
        settings.store.makeupGain = preset.makeupGain;
    } finally {
        applyingPreset = false;
    }
    syncParamsToDsp();
}

function resetToDefaults() {
    applyingPreset = true;
    try {
        settings.store.active = true;
        settings.store.preset = "balanced";
        settings.store.limiterThreshold = -18;
        settings.store.limiterRatio = 4;
        settings.store.bassDb = 0;
        settings.store.midDb = 2;
        settings.store.trebleDb = 0;
        settings.store.makeupGain = 1.15;
    } finally {
        applyingPreset = false;
    }
    syncParamsToDsp();
}

function setSliderValue(key: keyof DspSliderValues, value: number) {
    applyingPreset = true;
    try {
        settings.store[key] = value;
        if (settings.plain.preset !== "custom") {
            settings.store.preset = "custom";
        }
    } finally {
        applyingPreset = false;
    }
    syncParamsToDsp();
}

const settings = definePluginSettings({
    active: {
        type: OptionType.BOOLEAN,
        description: "Enable real-time Voice DSP processing.",
        default: true,
        onChange() {
            syncParamsToDsp();
        }
    },
    preset: {
        type: OptionType.SELECT,
        description: "Audio processing preset for voice dynamics and 3-band EQ.",
        options: [
            { label: "Balanced Normalizer", value: "balanced", default: true },
            { label: "Anti-Scream Limiter", value: "anti-scream" },
            { label: "Voice Clarity", value: "clarity" },
            { label: "Warm / Podcast", value: "warm" },
            { label: "Custom", value: "custom" }
        ],
        onChange(value) {
            if (applyingPreset) return;
            if (isBuiltinPreset(value)) {
                applyBuiltinPreset(value);
            } else {
                syncParamsToDsp();
            }
        }
    },
    limiterThreshold: {
        type: OptionType.SLIDER,
        description: "Compressor threshold in dB where loud peaks start being limited.",
        markers: [-40, -30, -24, -18, -12, -6, 0],
        default: -18,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    },
    limiterRatio: {
        type: OptionType.SLIDER,
        description: "Compression ratio applied to audio above the threshold.",
        markers: [1, 2, 4, 8, 12, 20],
        default: 4,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    },
    bassDb: {
        type: OptionType.SLIDER,
        description: "Low-shelf EQ gain at 120 Hz in dB.",
        markers: [-12, -6, 0, 6, 12],
        default: 0,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    },
    midDb: {
        type: OptionType.SLIDER,
        description: "Voice clarity peaking EQ gain at 1800 Hz in dB.",
        markers: [-12, -6, 0, 6, 12],
        default: 2,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    },
    trebleDb: {
        type: OptionType.SLIDER,
        description: "High-shelf EQ gain at 6500 Hz in dB.",
        markers: [-12, -6, 0, 6, 12],
        default: 0,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    },
    makeupGain: {
        type: OptionType.SLIDER,
        description: "Output makeup gain multiplier after limiting (capped safely at 1.8x).",
        markers: [0.5, 0.8, 1, 1.2, 1.5, 1.8],
        default: 1.15,
        stickToMarkers: false,
        onChange() {
            if (!applyingPreset) syncParamsToDsp();
        }
    }
});

function getPresetChipLabel(preset: BuiltinDspPresetId, lang: EwogLanguage): string {
    switch (preset) {
        case "balanced":
            return t("Balanced", "Dengeli", lang);
        case "anti-scream":
            return t("Anti-Scream", "Çığlık Engel", lang);
        case "clarity":
            return t("Voice Clarity", "Konuşma Netliği", lang);
        case "warm":
            return t("Podcast Warm", "Sıcak / Podcast", lang);
    }
}

function getPresetDisplayName(preset: DspPresetId, lang: EwogLanguage): string {
    if (preset === "custom") return t("Custom", "Özel", lang);
    return getPresetChipLabel(preset, lang);
}

function formatSignedDb(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    const prefix = rounded > 0 ? "+" : "";
    return `${prefix}${rounded.toFixed(rounded % 1 === 0 ? 0 : 1)} dB`;
}

function formatGainLabel(gain: number): string {
    const db = 20 * Math.log10(Math.max(0.01, gain));
    const sign = db >= 0.05 ? "+" : "";
    return `${gain.toFixed(2)}× (${sign}${db.toFixed(1)} dB)`;
}

function DspIcon({ width = 15, height = 15 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="4" y1="21" x2="4" y2="14" />
            <line x1="4" y1="10" x2="4" y2="3" />
            <line x1="12" y1="21" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12" y2="3" />
            <line x1="20" y1="21" x2="20" y2="16" />
            <line x1="20" y1="12" x2="20" y2="3" />
            <line x1="1" y1="14" x2="7" y2="14" />
            <line x1="9" y1="8" x2="15" y2="8" />
            <line x1="17" y1="16" x2="23" y2="16" />
        </svg>
    );
}

interface SliderRowProps {
    label: string;
    displayValue: string;
    value: number;
    min: number;
    max: number;
    step: number;
    onChange(next: number): void;
}

function SliderRow({ label, displayValue, value, min, max, step, onChange }: SliderRowProps) {
    return (
        <label className={cl("slider-row")}>
            <span className={cl("slider-head")}>
                <span className={cl("slider-lbl")}>{label}</span>
                <span className={cl("slider-val")}>{displayValue}</span>
            </span>
            <input
                type="range"
                className={cl("range")}
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
            />
        </label>
    );
}

interface PopoverProps {
    anchorRect: DOMRect;
    streamCount: number;
    onClose(): void;
}

const VoiceAudioDspPopover = ErrorBoundary.wrap(({ anchorRect, streamCount, onClose }: PopoverProps) => {
    const lang = useEwogLanguage();
    const s = settings.use(SETTING_KEYS);
    const popoverRef = useRef<HTMLDivElement>(null);
    const [reductionDb, setReductionDb] = useState(0);
    const [pos, setPos] = useState<{ top: number; left: number; }>(() => ({
        top: Math.round(anchorRect.bottom + 8),
        left: Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN, Math.round(anchorRect.right - POPOVER_WIDTH)))
    }));

    const active = Boolean(s.active);
    const preset = normalizePreset(s.preset);

    useEffect(() => {
        if (!active) {
            setReductionDb(0);
            return;
        }
        setReductionDb(getLiveReductionDb());
        const id = setInterval(() => {
            setReductionDb(getLiveReductionDb());
        }, METER_POLL_MS);
        return () => clearInterval(id);
    }, [active]);

    useLayoutEffect(() => {
        const updatePos = () => {
            const width = popoverRef.current?.offsetWidth ?? POPOVER_WIDTH;
            const height = popoverRef.current?.offsetHeight ?? 440;
            const left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - width - VIEWPORT_MARGIN, Math.round(anchorRect.right - width)));
            const top = Math.max(VIEWPORT_MARGIN, Math.min(window.innerHeight - height - VIEWPORT_MARGIN, Math.round(anchorRect.bottom + 8)));
            setPos({ top, left });
        };
        updatePos();
        window.addEventListener("resize", updatePos);
        return () => window.removeEventListener("resize", updatePos);
    }, [anchorRect]);

    useEffect(() => {
        const onPointerDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (popoverRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest(`.${cl("pill")}`)) return;
            onClose();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [onClose]);

    const meterPct = Math.min(100, Math.max(0, (Math.abs(reductionDb) / 24) * 100));
    const meterText = reductionDb < -0.05 ? `${reductionDb.toFixed(1)} dB` : "-0.0 dB";
    const meterTone = reductionDb <= -12 ? "clip" : reductionDb <= -4 ? "hot" : "";
    const style: CSSProperties = { top: `${pos.top}px`, left: `${pos.left}px` };

    const streamLabel = streamCount > 0
        ? t(`${streamCount} ${streamCount === 1 ? "stream" : "streams"}`, `${streamCount} akış`, lang)
        : t("Standby", "Beklemede", lang);

    return ReactDOM.createPortal(
        <div
            ref={popoverRef}
            className={cl("popover")}
            style={style}
            role="dialog"
            aria-label={t("Voice Audio DSP", "Ses İşleme (DSP)", lang)}
        >
            <div className={cl("head")}>
                <div className={cl("head-left")}>
                    <div className={cl("title-row")}>
                        <span className={cl("title")}>{t("Voice Audio DSP", "Ses İşleme (DSP)", lang)}</span>
                        <span className={classes(cl("stream-badge"), streamCount === 0 && cl("stream-badge-idle"))}>
                            {streamLabel}
                        </span>
                    </div>
                    <div className={cl("sub")}>
                        {active
                            ? t(`Active · ${getPresetDisplayName(preset, lang)}`, `Aktif · ${getPresetDisplayName(preset, lang)}`, lang)
                            : t("Bypassed (transparent audio)", "Devre dışı (doğrudan ses)", lang)}
                    </div>
                </div>
                <Switch
                    checked={active}
                    onChange={checked => { settings.store.active = checked; }}
                />
            </div>

            <div className={cl("meter-box")}>
                <div className={cl("meter-head")}>
                    <span>{t("Gain Reduction", "Kazanç Düşürme", lang)}</span>
                    <span
                        className={classes(
                            cl("meter-val"),
                            meterTone === "hot" && cl("meter-val-hot"),
                            meterTone === "clip" && cl("meter-val-clip")
                        )}
                    >
                        {meterText}
                    </span>
                </div>
                <div className={cl("meter-track")} aria-hidden="true">
                    <div className={cl("meter-fill")} style={{ width: `${meterPct}%` }} />
                </div>
                <div className={cl("meter-scale")} aria-hidden="true">
                    <span>0 dB</span>
                    <span>-6</span>
                    <span>-12</span>
                    <span>-18</span>
                    <span>-24 dB</span>
                </div>
            </div>

            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-lbl")}>{t("Presets", "Hazır Profiller", lang)}</span>
                    {preset === "custom" ? (
                        <span className={cl("custom-tag")}>{t("Custom", "Özel", lang)}</span>
                    ) : null}
                </div>
                <div className={cl("chips")}>
                    {DSP_PRESET_ORDER.map(id => (
                        <button
                            key={id}
                            type="button"
                            className={classes(cl("chip"), preset === id && cl("chip-active"))}
                            onClick={() => applyBuiltinPreset(id)}
                        >
                            {getPresetChipLabel(id, lang)}
                        </button>
                    ))}
                </div>
            </div>

            <div className={classes(cl("sliders"), !active && cl("sliders-dim"))}>
                <SliderRow
                    label={t("Threshold", "Eşik", lang)}
                    displayValue={`${Math.round(Number(s.limiterThreshold))} dB`}
                    value={Number(s.limiterThreshold)}
                    min={-40}
                    max={0}
                    step={1}
                    onChange={v => setSliderValue("limiterThreshold", v)}
                />
                <SliderRow
                    label={t("Ratio", "Sıkıştırma Oranı", lang)}
                    displayValue={`${Number(s.limiterRatio).toFixed(Number(s.limiterRatio) % 1 === 0 ? 0 : 1)}:1`}
                    value={Number(s.limiterRatio)}
                    min={1}
                    max={20}
                    step={0.5}
                    onChange={v => setSliderValue("limiterRatio", v)}
                />
                <SliderRow
                    label={t("Bass (120 Hz)", "Bas (120 Hz)", lang)}
                    displayValue={formatSignedDb(Number(s.bassDb))}
                    value={Number(s.bassDb)}
                    min={-12}
                    max={12}
                    step={0.5}
                    onChange={v => setSliderValue("bassDb", v)}
                />
                <SliderRow
                    label={t("Mid / Clarity (1.8 kHz)", "Orta / Netlik (1.8 kHz)", lang)}
                    displayValue={formatSignedDb(Number(s.midDb))}
                    value={Number(s.midDb)}
                    min={-12}
                    max={12}
                    step={0.5}
                    onChange={v => setSliderValue("midDb", v)}
                />
                <SliderRow
                    label={t("Treble (6.5 kHz)", "Tiz (6.5 kHz)", lang)}
                    displayValue={formatSignedDb(Number(s.trebleDb))}
                    value={Number(s.trebleDb)}
                    min={-12}
                    max={12}
                    step={0.5}
                    onChange={v => setSliderValue("trebleDb", v)}
                />
                <SliderRow
                    label={t("Output Gain", "Çıkış Kazancı", lang)}
                    displayValue={formatGainLabel(Number(s.makeupGain))}
                    value={Number(s.makeupGain)}
                    min={0.5}
                    max={1.8}
                    step={0.05}
                    onChange={v => setSliderValue("makeupGain", v)}
                />
            </div>

            <div className={cl("foot")}>
                <span className={cl("foot-hint")}>
                    {t("Zero-pop Web Audio limiter & EQ", "Kesintisiz Web Audio sınırlayıcı ve EQ", lang)}
                </span>
                <Button size="small" variant="secondary" onClick={resetToDefaults}>
                    {t("Reset", "Sıfırla", lang)}
                </Button>
            </div>
        </div>,
        document.body
    );
}, { noop: true });

const PILL_SETTING_KEYS: ["active", "preset"] = ["active", "preset"];

function VoiceAudioDspHeaderButtonInner() {
    const lang = useEwogLanguage();
    const s = settings.use(PILL_SETTING_KEYS);
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const [streamCount, setStreamCount] = useState(() => getAttachedStreamCount());
    const btnRef = useRef<HTMLDivElement>(null);

    const voiceStores = useMemo(
        () => [SelectedChannelStore, VoiceStateStore, UserStore].filter(Boolean),
        []
    );
    const voiceChannelId = useStateFromStores(
        voiceStores,
        () => getCurrentVoiceChannelId()
    );
    const inVoice = voiceChannelId.length > 0;

    useEffect(() => {
        setDspVoiceConnected(inVoice);
        if (!inVoice) setOpen(false);
    }, [inVoice]);

    useEffect(() => {
        if (!inVoice) return;
        setStreamCount(getAttachedStreamCount());
        return subscribeAttachedStreamCount(setStreamCount);
    }, [inVoice]);

    if (!inVoice) return null;

    const active = Boolean(s.active);
    const preset = normalizePreset(s.preset);
    const isAntiScream = active && preset === "anti-scream";
    const pillLabel = isAntiScream
        ? t("Anti-Scream", "Çığlık Engel", lang)
        : "DSP";

    const tooltipText = active
        ? t(
            `Voice Audio DSP: ${getPresetDisplayName(preset, lang)} (${streamCount} ${streamCount === 1 ? "stream" : "streams"})`,
            `Ses İşleme (DSP): ${getPresetDisplayName(preset, lang)} (${streamCount} akış)`,
            lang
        )
        : t("Voice Audio DSP: Bypassed", "Ses İşleme (DSP): Devre dışı", lang);

    function handleToggle(e: ReactMouseEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        if (open) {
            setOpen(false);
            return;
        }
        const rect = btnRef.current?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(true);
    }

    return (
        <>
            <Tooltip text={tooltipText}>
                {tooltipProps => (
                    <div
                        {...tooltipProps}
                        ref={btnRef}
                        role="button"
                        tabIndex={0}
                        className={classes(
                            cl("pill"),
                            isAntiScream && cl("pill-scream"),
                            !active && cl("pill-bypass")
                        )}
                        aria-expanded={open}
                        aria-label={tooltipText}
                        onClick={handleToggle}
                        onKeyDown={e => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                const rect = btnRef.current?.getBoundingClientRect();
                                if (rect) {
                                    setAnchorRect(rect);
                                    setOpen(prev => !prev);
                                }
                            }
                        }}
                    >
                        <span className={cl("pill-dot")} aria-hidden="true" />
                        <span className={cl("pill-ico")} aria-hidden="true">🎚️</span>
                        <span>{pillLabel}</span>
                    </div>
                )}
            </Tooltip>
            {open && anchorRect ? (
                <VoiceAudioDspPopover
                    anchorRect={anchorRect}
                    streamCount={streamCount}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    );
}

const VoiceAudioDspHeaderButton = ErrorBoundary.wrap(VoiceAudioDspHeaderButtonInner, { noop: true });

export default definePlugin({
    name: "VoiceAudioDSP",
    description: "Real-time voice audio dynamics limiter, loudness normalizer, and 3-band EQ that prevents sudden loud screaming while keeping quiet voices clear.",
    tags: ["Voice", "Media", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: DspIcon,
        render: () => <VoiceAudioDspHeaderButton />,
        priority: 7
    },

    flux: {
        VOICE_CHANNEL_SELECT({ channelId }: { channelId?: string | null; }) {
            setDspVoiceConnected(Boolean(channelId));
        },

        VOICE_STATE_UPDATES() {
            setDspVoiceConnected(Boolean(getCurrentVoiceChannelId()));
        },

        RTC_CONNECTION_STATE({ state }: { state?: string; }) {
            if (state === "RTC_CONNECTED") {
                setDspVoiceConnected(true);
                scanAudioElements();
            } else if (state === "DISCONNECTED") {
                setDspVoiceConnected(Boolean(getCurrentVoiceChannelId()));
            }
        }
    },

    start() {
        startDspEngine(Boolean(getCurrentVoiceChannelId()), readCurrentParams());
    },

    stop() {
        stopDspEngine();
    }
});
