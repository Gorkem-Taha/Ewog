import {
    getChameleonSwatch,
    getCurrentPalette,
    type PaletteId,
    setPalette,
    subscribePaletteChange
} from "@userplugins/eTemaPaleti";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import { ReactDOM, useEffect, useLayoutEffect, useRef, useState } from "@webpack/common";
import type { CSSProperties, FormEvent } from "react";

import { AURORA_PRESET_ORDER, AURORA_PRESETS, type AuroraPresetId } from "./AuroraShader";

const cl = classNameFactory("vc-earkaplan-");
let previousNonChameleonPalette: PaletteId = "default";

export type BackgroundMode = "default" | "aurora" | "desktop" | "custom";
export type MediaKind = "video" | "gif" | "image";
export type BackgroundFit = "cover" | "contain" | "fill";

export interface BackgroundConfig {
    mode: BackgroundMode;
    customPath: string;
    customUrl: string;
    dim: number;
    blur: number;
    brightness: number;
    saturation: number;
    fit: BackgroundFit;
    videoPaused: boolean;
    videoSpeed: number;
    videoLoop: boolean;
    autoPauseOnBlur: boolean;
    autoPauseOnStream: boolean;
    desktopSyncIntervalSec: number;
    auroraPreset: AuroraPresetId;
    auroraSpeed: number;
    auroraIntensity: number;
}

export interface ResolvedMedia {
    url: string;
    kind: MediaKind;
    name: string;
    source: string;
    path?: string;
    mtimeMs?: number;
}

export interface BackgroundPanelProps {
    anchorRect: DOMRect | null;
    config: BackgroundConfig;
    media: ResolvedMedia | null;
    busy: boolean;
    error: string | null;
    autoPausedReason: string | null;
    onClose: () => void;
    onSetMode: (mode: BackgroundMode) => void;
    onRefreshDesktop: () => void;
    onPickCustomFile: () => void;
    onApplyCustomUrl: (url: string) => void;
    onUpdateConfig: (patch: Partial<BackgroundConfig>, immediatePersist?: boolean) => void;
    onResetVisuals: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

const FIT_OPTIONS: readonly { value: BackgroundFit; label: string; }[] = [
    { value: "cover", label: "Kapla" },
    { value: "contain", label: "Sığdır" },
    { value: "fill", label: "Doldur" }
];

const MODE_TABS: readonly { id: BackgroundMode; label: string; }[] = [
    { id: "default", label: "Varsayılan" },
    { id: "aurora", label: "Aurora GPU" },
    { id: "desktop", label: "Masaüstü" },
    { id: "custom", label: "Özel Dosya" }
];

function getFormatBadge(media: ResolvedMedia): string {
    const cleanName = media.name.split("?")[0].split("#")[0];
    const dotIdx = cleanName.lastIndexOf(".");
    if (dotIdx >= 0 && dotIdx < cleanName.length - 1) {
        const ext = cleanName.slice(dotIdx + 1).toUpperCase();
        if (ext.length <= 5) return ext === "JPEG" ? "JPG" : ext;
    }
    if (media.kind === "video") return "VIDEO";
    if (media.kind === "gif") return "GIF";
    return "IMG";
}

export function WallpaperIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect
                x="3"
                y="4.5"
                width="18"
                height="15"
                rx="2.6"
                stroke="currentColor"
                strokeWidth="1.8"
            />
            <circle cx="8.6" cy="9.6" r="1.55" fill="currentColor" />
            <path
                d="M4.2 17.6L9.4 12.6C9.9 12.1 10.7 12.1 11.2 12.6L13.8 15.1L16.2 12.9C16.7 12.4 17.5 12.4 18 12.9L20.3 15.2"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function PlayIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7.5 5.25L18.5 12L7.5 18.75V5.25Z" />
        </svg>
    );
}

function PauseIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
            <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
        </svg>
    );
}

function RefreshIcon({ spinning }: { spinning?: boolean; }) {
    return (
        <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            className={spinning ? cl("spin") : undefined}
            aria-hidden="true"
        >
            <path
                d="M20 11A8 8 0 1 0 18.3 16M20 11V5.5M20 11H14.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function UploadIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M12 15.5V4.5M12 4.5L7.5 9M12 4.5L16.5 9M4.5 15.5V17.5C4.5 18.6 5.4 19.5 6.5 19.5H17.5C18.6 19.5 19.5 18.6 19.5 17.5V15.5"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function CloseIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
            />
        </svg>
    );
}

interface SliderRowProps {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    unit: string;
    onChange: (next: number) => void;
}

function SliderRow({ label, value, min, max, step = 1, unit, onChange }: SliderRowProps) {
    return (
        <label className={cl("slider-row")}>
            <span className={cl("slider-head")}>
                <span className={cl("slider-label")}>{label}</span>
                <span className={cl("slider-val")}>{value}{unit}</span>
            </span>
            <input
                type="range"
                className={cl("slider")}
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
            />
        </label>
    );
}

interface ToggleRowProps {
    label: string;
    checked: boolean;
    onChange: (next: boolean) => void;
}

function ToggleRow({ label, checked, onChange }: ToggleRowProps) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            className={cl("toggle-row")}
            onClick={() => onChange(!checked)}
        >
            <span className={cl("toggle-label")}>{label}</span>
            <span className={checked ? `${cl("switch")} ${cl("switch-on")}` : cl("switch")}>
                <span className={cl("switch-knob")} />
            </span>
        </button>
    );
}

export function BackgroundPanel(props: BackgroundPanelProps) {
    const {
        anchorRect,
        config,
        media,
        busy,
        error,
        autoPausedReason,
        onClose,
        onSetMode,
        onRefreshDesktop,
        onPickCustomFile,
        onApplyCustomUrl,
        onUpdateConfig,
        onResetVisuals
    } = props;

    const panelRef = useRef<HTMLDivElement>(null);
    const [urlDraft, setUrlDraft] = useState(config.customUrl);
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: 16 });
    const [, setPaletteTick] = useState(0);

    useEffect(() => {
        return subscribePaletteChange(() => setPaletteTick(n => n + 1));
    }, []);

    useEffect(() => {
        setUrlDraft(config.customUrl);
    }, [config.customUrl]);

    useLayoutEffect(() => {
        const panelWidth = 340;
        const margin = 12;
        const panelHeight = panelRef.current?.offsetHeight ?? 420;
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
    }, [anchorRect, config.mode, media?.kind, Boolean(error)]);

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

    function handleUrlSubmit(event: FormEvent) {
        event.preventDefault();
        onApplyCustomUrl(urlDraft);
    }

    const popoverStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    const modeStatusLabel = config.mode === "default"
        ? "Varsayılan"
        : config.mode === "aurora"
            ? `Aurora GPU · ${AURORA_PRESETS[config.auroraPreset].label}`
            : config.mode === "desktop"
                ? (media?.source || "Masaüstü")
                : "Özel";

    const showVideoCard = config.mode !== "default" && config.mode !== "aurora" && media?.kind === "video";
    const showVisualCard = config.mode !== "default";
    const currentPalette = getCurrentPalette();
    const chameleonActive = currentPalette.id === "chameleon";
    const chameleonSwatch = getChameleonSwatch();

    function handleToggleChameleon() {
        if (chameleonActive) {
            const restoreTarget = previousNonChameleonPalette !== "chameleon" ? previousNonChameleonPalette : "default";
            setPalette(restoreTarget);
        } else {
            previousNonChameleonPalette = currentPalette.id;
            setPalette("chameleon");
        }
    }

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
            className={cl("popover")}
            style={popoverStyle}
            role="dialog"
            aria-label="Ewog Arka Plan Kontrolleri"
        >
            <div className={cl("header")}>
                <div className={cl("header-left")}>
                    <span className={cl("header-icon")}>
                        <WallpaperIcon width={16} height={16} />
                    </span>
                    <div className={cl("header-titles")}>
                        <span className={cl("title")}>Arka Plan</span>
                        <span className={cl("subtitle")}>{modeStatusLabel}</span>
                    </div>
                </div>
                <button
                    type="button"
                    className={cl("close-btn")}
                    onClick={onClose}
                    aria-label="Kapat"
                    title="Kapat"
                >
                    <CloseIcon />
                </button>
            </div>

            <div className={cl("tabs")} role="tablist" aria-label="Arka plan modu">
                {MODE_TABS.map(tab => {
                    const active = config.mode === tab.id;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className={active ? `${cl("tab")} ${cl("tab-active")}` : cl("tab")}
                            onClick={() => onSetMode(tab.id)}
                        >
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            <div className={cl("body")}>
                {config.mode === "default" && (
                    <div className={cl("card")}>
                        <p className={cl("hint")}>
                            OWog tema arka planı korunuyor. Masaüstü duvar kağıdını otomatik eşitleyebilir veya kendi video/resmini seçebilirsin.
                        </p>
                        <div className={cl("quick-actions")}>
                            <button
                                type="button"
                                className={cl("btn-primary")}
                                disabled={busy}
                                onClick={() => onSetMode("desktop")}
                            >
                                Masaüstü Duvar Kağıdı
                            </button>
                            <button
                                type="button"
                                className={cl("btn-secondary")}
                                disabled={busy}
                                onClick={onPickCustomFile}
                            >
                                <UploadIcon />
                                <span>Dosya Seç</span>
                            </button>
                        </div>
                    </div>
                )}

                {config.mode === "aurora" && (
                    <div className={cl("card")}>
                        <div className={cl("card-head")}>
                            <span className={cl("card-title")}>Aurora GPU</span>
                            {autoPausedReason ? (
                                <span className={classes(cl("pill"), cl("pill-warn"))}>{autoPausedReason}</span>
                            ) : (
                                <span className={classes(cl("pill"), cl("pill-live"))}>WebGL GPU • Ultra Hafif (~5 MB)</span>
                            )}
                        </div>

                        <div className={cl("sub-block")}>
                            <span className={cl("sub-label")}>Renk Paleti</span>
                            <div className={cl("aurora-presets")}>
                                {AURORA_PRESET_ORDER.map(presetId => {
                                    const preset = AURORA_PRESETS[presetId];
                                    const active = config.auroraPreset === presetId;
                                    const [r, g, b] = preset.rgb;
                                    return (
                                        <button
                                            key={presetId}
                                            type="button"
                                            className={active ? classes(cl("preset-btn"), cl("preset-btn-active")) : cl("preset-btn")}
                                            onClick={() => onUpdateConfig({ auroraPreset: presetId }, true)}
                                        >
                                            <span
                                                className={cl("preset-dot")}
                                                style={{
                                                    background: `rgb(${r}, ${g}, ${b})`,
                                                    boxShadow: `0 0 8px rgba(${r}, ${g}, ${b}, 0.65)`
                                                }}
                                            />
                                            <span className={cl("preset-name")}>{preset.label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className={cl("sliders")}>
                            <SliderRow
                                label="Akış Hızı"
                                value={config.auroraSpeed}
                                min={0.25}
                                max={2}
                                step={0.05}
                                unit="x"
                                onChange={auroraSpeed => onUpdateConfig({ auroraSpeed })}
                            />
                            <SliderRow
                                label="Yoğunluk"
                                value={config.auroraIntensity}
                                min={20}
                                max={100}
                                step={5}
                                unit="%"
                                onChange={auroraIntensity => onUpdateConfig({ auroraIntensity })}
                            />
                        </div>

                        <div className={cl("toggles")}>
                            <ToggleRow
                                label="Pencere arka plandayken duraklat"
                                checked={config.autoPauseOnBlur}
                                onChange={next => onUpdateConfig({ autoPauseOnBlur: next }, true)}
                            />
                            <ToggleRow
                                label="Yayın yaparken duraklat"
                                checked={config.autoPauseOnStream}
                                onChange={next => onUpdateConfig({ autoPauseOnStream: next }, true)}
                            />
                        </div>
                    </div>
                )}

                {config.mode === "desktop" && (
                    <div className={cl("card")}>
                        <div className={cl("card-head")}>
                            <span className={cl("card-title")}>Masaüstü Senkronizasyonu</span>
                            <span className={cl("pill")}>{media?.source ?? "Aranıyor"}</span>
                        </div>

                        {media ? (
                            <div className={cl("media-row")} title={media.path ?? media.url}>
                                <span className={cl("media-name")}>{media.name}</span>
                                <span className={cl("badge")}>{getFormatBadge(media)}</span>
                            </div>
                        ) : (
                            <div className={cl("muted-line")}>
                                {busy ? "Masaüstü duvar kağıdı taranıyor..." : "Henüz duvar kağıdı algılanmadı."}
                            </div>
                        )}

                        {error && <div className={cl("error-box")}>{error}</div>}

                        <div className={cl("row-between")}>
                            <span className={cl("meta")}>
                                Otomatik kontrol: {config.desktopSyncIntervalSec} sn
                            </span>
                            <button
                                type="button"
                                className={cl("btn-secondary")}
                                disabled={busy}
                                onClick={onRefreshDesktop}
                            >
                                <RefreshIcon spinning={busy} />
                                <span>Şimdi Yenile</span>
                            </button>
                        </div>
                    </div>
                )}

                {config.mode === "custom" && (
                    <div className={cl("card")}>
                        <button
                            type="button"
                            className={`${cl("btn-primary")} ${cl("btn-full")}`}
                            disabled={busy}
                            onClick={onPickCustomFile}
                        >
                            <UploadIcon />
                            <span>Dosya Seç (.mp4, .webm, .gif, .png, .jpg)</span>
                        </button>

                        <form className={cl("url-form")} onSubmit={handleUrlSubmit}>
                            <input
                                type="url"
                                className={cl("url-input")}
                                value={urlDraft}
                                onChange={e => setUrlDraft(e.target.value)}
                                placeholder="veya https://... medya bağlantısı"
                                spellCheck={false}
                            />
                            <button
                                type="submit"
                                className={cl("btn-secondary")}
                                disabled={busy || !urlDraft.trim()}
                            >
                                Uygula
                            </button>
                        </form>

                        {media && (
                            <div className={cl("media-row")} title={media.path ?? media.url}>
                                <span className={cl("media-name")}>{media.name}</span>
                                <span className={cl("badge")}>{getFormatBadge(media)}</span>
                            </div>
                        )}

                        {error && <div className={cl("error-box")}>{error}</div>}
                    </div>
                )}

                {showVisualCard && (
                    <button
                        type="button"
                        role="switch"
                        aria-checked={chameleonActive}
                        className={chameleonActive ? `${cl("chameleon-row")} ${cl("chameleon-row-active")}` : cl("chameleon-row")}
                        onClick={handleToggleChameleon}
                    >
                        <span className={cl("chameleon-left")}>
                            <span
                                className={cl("chameleon-swatch")}
                                style={{
                                    backgroundColor: chameleonSwatch,
                                    boxShadow: `0 0 10px ${chameleonSwatch}`
                                }}
                            />
                            <span className={cl("chameleon-texts")}>
                                <span className={cl("chameleon-title")}>Bukalemun Tema Uyumu</span>
                                <span className={cl("chameleon-desc")}>
                                    {chameleonActive
                                        ? "Duvar kağıdı rengi arayüze uygulanıyor"
                                        : "Arayüz rengini duvar kağıdına uydur"}
                                </span>
                            </span>
                        </span>
                        <span className={chameleonActive ? `${cl("switch")} ${cl("switch-on")}` : cl("switch")}>
                            <span className={cl("switch-knob")} />
                        </span>
                    </button>
                )}

                {showVideoCard && (
                    <div className={cl("card")}>
                        <div className={cl("card-head")}>
                            <span className={cl("card-title")}>Video Ayarları</span>
                            {autoPausedReason ? (
                                <span className={`${cl("pill")} ${cl("pill-warn")}`}>{autoPausedReason}</span>
                            ) : config.videoPaused ? (
                                <span className={cl("pill")}>Duraklatıldı</span>
                            ) : (
                                <span className={`${cl("pill")} ${cl("pill-live")}`}>Oynatılıyor</span>
                            )}
                        </div>

                        <div className={cl("video-controls")}>
                            <button
                                type="button"
                                className={config.videoPaused ? cl("btn-primary") : cl("btn-secondary")}
                                onClick={() => onUpdateConfig({ videoPaused: !config.videoPaused }, true)}
                            >
                                {config.videoPaused ? <PlayIcon /> : <PauseIcon />}
                                <span>{config.videoPaused ? "Oynat" : "Duraklat"}</span>
                            </button>

                            <button
                                type="button"
                                className={config.videoLoop ? `${cl("chip")} ${cl("chip-active")}` : cl("chip")}
                                onClick={() => onUpdateConfig({ videoLoop: !config.videoLoop }, true)}
                            >
                                Döngü: {config.videoLoop ? "Açık" : "Kapalı"}
                            </button>
                        </div>

                        <div className={cl("sub-block")}>
                            <span className={cl("sub-label")}>Oynatma Hızı</span>
                            <div className={cl("chips")}>
                                {SPEED_OPTIONS.map(speed => {
                                    const active = Math.abs(config.videoSpeed - speed) < 0.01;
                                    return (
                                        <button
                                            key={speed}
                                            type="button"
                                            className={active ? `${cl("chip")} ${cl("chip-active")}` : cl("chip")}
                                            onClick={() => onUpdateConfig({ videoSpeed: speed }, true)}
                                        >
                                            {speed}x
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className={cl("toggles")}>
                            <ToggleRow
                                label="Pencere arka plandayken duraklat"
                                checked={config.autoPauseOnBlur}
                                onChange={next => onUpdateConfig({ autoPauseOnBlur: next }, true)}
                            />
                            <ToggleRow
                                label="Yayın yaparken duraklat"
                                checked={config.autoPauseOnStream}
                                onChange={next => onUpdateConfig({ autoPauseOnStream: next }, true)}
                            />
                        </div>
                    </div>
                )}

                {showVisualCard && (
                    <div className={cl("card")}>
                        <div className={cl("card-head")}>
                            <span className={cl("card-title")}>Görünüm Ayarları</span>
                            <button
                                type="button"
                                className={cl("link-btn")}
                                onClick={onResetVisuals}
                            >
                                Sıfırla
                            </button>
                        </div>

                        <div className={cl("sliders")}>
                            <SliderRow
                                label="Karartma"
                                value={config.dim}
                                min={0}
                                max={90}
                                step={1}
                                unit="%"
                                onChange={dim => onUpdateConfig({ dim })}
                            />
                            <SliderRow
                                label="Bulanıklık"
                                value={config.blur}
                                min={0}
                                max={20}
                                step={1}
                                unit="px"
                                onChange={blur => onUpdateConfig({ blur })}
                            />
                            <SliderRow
                                label="Parlaklık"
                                value={config.brightness}
                                min={30}
                                max={150}
                                step={5}
                                unit="%"
                                onChange={brightness => onUpdateConfig({ brightness })}
                            />
                            <SliderRow
                                label="Doygunluk"
                                value={config.saturation}
                                min={0}
                                max={200}
                                step={5}
                                unit="%"
                                onChange={saturation => onUpdateConfig({ saturation })}
                            />
                        </div>

                        {config.mode !== "aurora" && (
                            <div className={cl("sub-block")}>
                                <span className={cl("sub-label")}>Sığdırma</span>
                                <div className={cl("fit-group")}>
                                    {FIT_OPTIONS.map(opt => {
                                        const active = config.fit === opt.value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                className={active ? `${cl("chip")} ${cl("chip-active")}` : cl("chip")}
                                                onClick={() => onUpdateConfig({ fit: opt.value }, true)}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>,
        document.body
    );
}
