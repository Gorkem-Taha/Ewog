import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import { showToast, useEffect, useMemo, useState } from "@webpack/common";
import type { ReactNode } from "react";

import {
    datetimeLocalToUnixSeconds,
    DISCORD_DEV_PORTAL_URL,
    formatDurationClock,
    getPreviewImageUrl,
    getSessionStartMs,
    isValidHttpUrl,
    isValidSnowflake,
    isValidStreamUrl,
    msToDatetimeLocalValue,
    parsePartySize,
    parseUnixTimestampMs,
    QUICK_TEMPLATES,
    QUICK_TIMESTAMPS,
    type RpcActivityType,
    type RpcConfig,
    type RpcPreset,
    type RpcTemplate,
    type RpcTimestampMode
} from "./rpcEngine";

const cl = classNameFactory("ewog-rpc-");

export interface RpcEditorProps {
    config: RpcConfig;
    rpcEnabled: boolean;
    isApplying: boolean;
    presets: RpcPreset[];
    onUpdateConfig: (patch: Partial<RpcConfig>) => void;
    onToggleEnabled: () => void;
    onApply: () => void;
    onClear: () => void;
    onSavePresets: (presets: RpcPreset[]) => void;
}

const ACTIVITY_TYPE_OPTIONS: ReadonlyArray<{
    type: RpcActivityType;
    en: string;
    tr: string;
}> = [
    { type: 0, en: "Playing", tr: "Oynuyor" },
    { type: 1, en: "Streaming", tr: "Yayın Yapıyor" },
    { type: 2, en: "Listening", tr: "Dinliyor" },
    { type: 3, en: "Watching", tr: "İzliyor" },
    { type: 5, en: "Competing", tr: "Yarışıyor" }
];

function ActivityGlyph({ type, size = 14 }: { type: RpcActivityType; size?: number; }) {
    switch (type) {
        case 0:
            return (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                        d="M6.5 9.5h11a4 4 0 0 1 3.87 5l-.66 2.52a2.6 2.6 0 0 1-4.38 1.15l-1.6-1.67H9.27l-1.6 1.67a2.6 2.6 0 0 1-4.38-1.15L2.63 14.5a4 4 0 0 1 3.87-5Z"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinejoin="round"
                    />
                    <path d="M8.5 12v3M7 13.5h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    <circle cx="15.5" cy="12.6" r="1" fill="currentColor" />
                    <circle cx="17.3" cy="14.4" r="1" fill="currentColor" />
                </svg>
            );
        case 1:
            return (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle cx="12" cy="12" r="3" fill="currentColor" />
                    <path
                        d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case 2:
            return (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                        d="M4 13a8 8 0 0 1 16 0v5a2 2 0 0 1-2 2h-1.5v-7H20M4 13h3.5v7H6a2 2 0 0 1-2-2v-5Z"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                    />
                </svg>
            );
        case 3:
            return (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="2.5" y="4.5" width="19" height="13" rx="2.4" stroke="currentColor" strokeWidth="1.9" />
                    <path d="M10.2 8.7 15 11l-4.8 2.3V8.7Z" fill="currentColor" />
                    <path d="M8.5 20.5h7" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
            );
        case 5:
            return (
                <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                        d="M7 4.5h10v4a5 5 0 0 1-10 0v-4ZM7 6.5H4.5a1.5 1.5 0 0 0-1.5 1.5v1a3 3 0 0 0 3 3H7M17 6.5h2.5a1.5 1.5 0 0 1 1.5 1.5v1a3 3 0 0 1-3 3H17M12 13.5v4.5M8.5 20h7"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            );
    }
}

function getActivityHeaderText(type: RpcActivityType, name: string, lang: EwogLanguage): string {
    const display = name.trim() || t("Custom Activity", "Özel Etkinlik", lang);
    switch (type) {
        case 0:
            return lang === "tr" ? `${display} oynuyor` : `Playing ${display}`;
        case 1:
            return lang === "tr" ? `${display} yayını yapıyor` : `Streaming ${display}`;
        case 2:
            return lang === "tr" ? `${display} dinliyor` : `Listening to ${display}`;
        case 3:
            return lang === "tr" ? `${display} izliyor` : `Watching ${display}`;
        case 5:
            return lang === "tr" ? `${display} yarışıyor` : `Competing in ${display}`;
    }
}

function getActivityTypeLabel(type: RpcActivityType, lang: EwogLanguage): string {
    const found = ACTIVITY_TYPE_OPTIONS.find(item => item.type === type);
    return found ? t(found.en, found.tr, lang) : t("Playing", "Oynuyor", lang);
}

function getAccentClass(type: RpcActivityType): string {
    switch (type) {
        case 1:
            return cl("accent-streaming");
        case 2:
            return cl("accent-listening");
        case 3:
            return cl("accent-watching");
        case 5:
            return cl("accent-competing");
        default:
            return cl("accent-playing");
    }
}

function PreviewImage({
    src,
    alt,
    fallback,
    className
}: {
    src: string | null;
    alt: string;
    fallback: ReactNode;
    className: string;
}) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [src]);

    if (!src || failed) {
        return <div className={classes(className, cl("img-fallback"))} title={alt || undefined}>{fallback}</div>;
    }

    return (
        <img
            src={src}
            alt={alt}
            title={alt || undefined}
            className={className}
            onError={() => setFailed(true)}
        />
    );
}

export function RpcEditor({
    config,
    rpcEnabled,
    isApplying,
    presets,
    onUpdateConfig,
    onToggleEnabled,
    onApply,
    onClear,
    onSavePresets
}: RpcEditorProps) {
    const lang = useEwogLanguage();
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [presetName, setPresetName] = useState("");

    useEffect(() => {
        const timer = window.setInterval(() => {
            setNowMs(Date.now());
        }, 1000);
        return () => window.clearInterval(timer);
    }, []);

    const appIdTrimmed = config.applicationId.trim();
    const appIdValid = isValidSnowflake(appIdTrimmed);
    const streamUrlValid = config.activityType !== 1 || isValidStreamUrl(config.streamUrl);

    const parsedStartMs = useMemo(() => {
        if (config.timestampMode === "none") return undefined;
        if (config.timestampMode === "now") return getSessionStartMs();
        return parseUnixTimestampMs(config.startTimestamp);
    }, [config.timestampMode, config.startTimestamp]);

    const parsedEndMs = useMemo(() => {
        if (config.timestampMode !== "custom") return undefined;
        return parseUnixTimestampMs(config.endTimestamp);
    }, [config.timestampMode, config.endTimestamp]);

    const timerPreview = useMemo(() => {
        if (config.timestampMode === "none") return null;
        if (parsedEndMs !== undefined && parsedEndMs > nowMs && (parsedStartMs === undefined || parsedStartMs <= nowMs)) {
            const remaining = Math.max(0, Math.floor((parsedEndMs - nowMs) / 1000));
            return {
                text: `${formatDurationClock(remaining)} ${t("left", "kaldı", lang)}`,
                isCountdown: true
            };
        }
        if (parsedStartMs !== undefined) {
            const elapsed = Math.max(0, Math.floor((nowMs - parsedStartMs) / 1000));
            return {
                text: formatDurationClock(elapsed),
                isCountdown: false
            };
        }
        return null;
    }, [config.timestampMode, parsedStartMs, parsedEndMs, nowMs, lang]);

    const customStartSummary = useMemo(() => {
        const ms = parseUnixTimestampMs(config.startTimestamp);
        if (ms === undefined) return null;
        const date = new Date(ms);
        if (Number.isNaN(date.getTime())) return null;
        const diffHours = Math.floor(Math.abs(nowMs - ms) / 3600000);
        const formattedDate = date.toLocaleString(lang === "tr" ? "tr-TR" : "en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
        return `${formattedDate} (~${diffHours.toLocaleString(lang === "tr" ? "tr-TR" : "en-US")} ${t("hrs", "saat", lang)})`;
    }, [config.startTimestamp, nowMs, lang]);

    const partyTuple = useMemo(
        () => parsePartySize(config.partySize, config.partyMax),
        [config.partySize, config.partyMax]
    );

    const previewButtons = useMemo(() => {
        const out: Array<{ label: string; url: string; }> = [];
        if (config.button1Label.trim() && isValidHttpUrl(config.button1Url)) {
            out.push({ label: config.button1Label.trim().slice(0, 32), url: config.button1Url.trim() });
        }
        if (config.button2Label.trim() && isValidHttpUrl(config.button2Url)) {
            out.push({ label: config.button2Label.trim().slice(0, 32), url: config.button2Url.trim() });
        }
        return out;
    }, [config.button1Label, config.button1Url, config.button2Label, config.button2Url]);

    const largePreviewUrl = getPreviewImageUrl(config.largeImage, config.applicationId);
    const smallPreviewUrl = getPreviewImageUrl(config.smallImage, config.applicationId);
    const showSmallBadge = Boolean(config.smallImage.trim() || config.smallText.trim());

    const previewHeader = getActivityHeaderText(config.activityType, config.name, lang);
    const primaryLine = config.details.trim() || config.name.trim() || t("Untitled Activity", "İsimsiz Etkinlik", lang);
    const partySuffix = partyTuple
        ? (lang === "tr" ? `(${partyTuple[1]} kişiden ${partyTuple[0]})` : `(${partyTuple[0]} of ${partyTuple[1]})`)
        : "";
    const stateLine = [config.state.trim(), partySuffix].filter(Boolean).join(" ");

    const handleLoadTemplate = (tpl: RpcTemplate) => {
        onUpdateConfig({
            ...tpl.patch,
            applicationId: config.applicationId
        });
        showToast({
            text: t(
                `Template "${tpl.enTitle}" loaded! Click Apply to publish.`,
                `"${tpl.trTitle}" şablonu yüklendi! Yayınlamak için Uygula'ya tıkla.`,
                lang
            ),
            variant: "default"
        });
    };

    const handleSavePreset = () => {
        const cleanTitle = presetName.trim() || config.name.trim() || t("Custom Preset", "Özel Ön Ayar", lang);
        const next: RpcPreset = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: cleanTitle.slice(0, 48),
            savedAt: Date.now(),
            config: { ...config }
        };
        onSavePresets([next, ...presets].slice(0, 24));
        setPresetName("");
        showToast({
            text: t(`Saved preset "${next.title}".`, `"${next.title}" ön ayarı kaydedildi.`, lang),
            variant: "success"
        });
    };

    const handleLoadPreset = (preset: RpcPreset) => {
        onUpdateConfig({
            ...preset.config,
            applicationId: preset.config.applicationId.trim() || config.applicationId
        });
        showToast({
            text: t(
                `Loaded "${preset.title}". Click Apply to publish.`,
                `"${preset.title}" yüklendi. Yayınlamak için Uygula'ya tıkla.`,
                lang
            ),
            variant: "default"
        });
    };

    const handleDeletePreset = (preset: RpcPreset) => {
        onSavePresets(presets.filter(item => item.id !== preset.id));
        showToast({
            text: t(`Deleted preset "${preset.title}".`, `"${preset.title}" ön ayarı silindi.`, lang),
            variant: "default"
        });
    };

    const handleOpenDevPortal = () => {
        window.open(DISCORD_DEV_PORTAL_URL, "_blank", "noopener,noreferrer");
    };

    return (
        <div className={cl("root")}>
            {/* Top Action Bar */}
            <div className={cl("topbar")}>
                <div className={cl("topbar-left")}>
                    <button
                        type="button"
                        className={classes(cl("status-pill"), rpcEnabled && cl("status-on"))}
                        onClick={onToggleEnabled}
                        aria-pressed={rpcEnabled}
                    >
                        <span className={cl("status-dot")} />
                        <span>
                            {rpcEnabled
                                ? t("RPC Active", "RPC Aktif", lang)
                                : t("RPC Paused", "RPC Duraklatıldı", lang)}
                        </span>
                    </button>
                    <span className={cl("topbar-sub")}>
                        {t("Live Discord Rich Presence Studio", "Canlı Discord Rich Presence Stüdyosu", lang)}
                    </span>
                </div>
                <div className={cl("topbar-actions")}>
                    <button
                        type="button"
                        className={classes(cl("btn"), cl("btn-ghost"))}
                        onClick={onClear}
                        disabled={isApplying}
                    >
                        {t("Clear", "Temizle", lang)}
                    </button>
                    <button
                        type="button"
                        className={classes(cl("btn"), cl("btn-primary"))}
                        onClick={onApply}
                        disabled={isApplying}
                    >
                        {isApplying
                            ? t("Applying...", "Uygulanıyor...", lang)
                            : t("Apply RPC", "RPC Uygula", lang)}
                    </button>
                </div>
            </div>

            {/* Live Discord Activity Card Preview */}
            <div className={classes(cl("preview-shell"), getAccentClass(config.activityType))}>
                <div className={cl("preview-caption-row")}>
                    <span className={cl("preview-caption")}>
                        {t("LIVE PROFILE PREVIEW", "CANLI PROFİL ÖNİZLEMESİ", lang)}
                    </span>
                    <span className={cl("preview-live-tag")}>
                        <span className={cl("live-pulse")} />
                        <span>{t("Real-time", "Anlık", lang)}</span>
                    </span>
                </div>

                <div className={cl("preview-card")}>
                    <div className={cl("preview-header")}>
                        <span className={cl("preview-header-text")}>{previewHeader}</span>
                        {config.activityType === 1 && (
                            <span className={cl("live-pill")}>LIVE</span>
                        )}
                    </div>

                    <div className={cl("preview-body")}>
                        <div className={cl("preview-art")}>
                            <PreviewImage
                                src={largePreviewUrl}
                                alt={config.largeText.trim() || config.name.trim()}
                                className={cl("preview-large-img")}
                                fallback={<ActivityGlyph type={config.activityType} size={30} />}
                            />
                            {showSmallBadge && (
                                <div
                                    className={cl("preview-small-wrap")}
                                    title={config.smallText.trim() || undefined}
                                >
                                    <PreviewImage
                                        src={smallPreviewUrl}
                                        alt={config.smallText.trim()}
                                        className={cl("preview-small-img")}
                                        fallback={<ActivityGlyph type={config.activityType} size={13} />}
                                    />
                                </div>
                            )}
                        </div>

                        <div className={cl("preview-meta")}>
                            <div className={cl("preview-title")}>{primaryLine}</div>
                            {stateLine && <div className={cl("preview-line")}>{stateLine}</div>}
                            {timerPreview && (
                                <div className={classes(cl("preview-timer"), getAccentClass(config.activityType))}>
                                    <span className={cl("preview-timer-icon")}>
                                        <ActivityGlyph type={config.activityType} size={13} />
                                    </span>
                                    <span className={cl("preview-timer-digits")}>{timerPreview.text}</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {previewButtons.length > 0 && (
                        <div className={cl("preview-buttons")}>
                            {previewButtons.map((btn, idx) => (
                                <button
                                    key={`${idx}-${btn.label}`}
                                    type="button"
                                    className={cl("preview-action-btn")}
                                    title={btn.url}
                                    onClick={() => window.open(btn.url, "_blank", "noopener,noreferrer")}
                                >
                                    {btn.label}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Quick Setup Helper Banner + Application ID */}
            <div className={cl("setup-card")}>
                <div className={cl("setup-banner")}>
                    <span className={cl("setup-tip")}>
                        {t(
                            "Need an Application ID? Create a free app in Discord Developer Portal and paste its 17–20 digit ID below.",
                            "Application ID lazım mı? Discord Developer Portal'da ücretsiz bir uygulama oluşturup 17–20 haneli ID'sini aşağıya yapıştır.",
                            lang
                        )}
                    </span>
                    <button
                        type="button"
                        className={classes(cl("btn"), cl("btn-subtle"))}
                        onClick={handleOpenDevPortal}
                    >
                        {t("Developer Portal ↗", "Geliştirici Portalı ↗", lang)}
                    </button>
                </div>

                <div className={cl("field")}>
                    <div className={cl("label-row")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-app-id">
                            {t("Application ID", "Uygulama ID (Application ID)", lang)}
                        </label>
                        {appIdValid ? (
                            <span className={classes(cl("badge"), cl("badge-ok"))}>
                                ✓ {t("Valid ID", "Geçerli ID", lang)}
                            </span>
                        ) : appIdTrimmed ? (
                            <span className={classes(cl("badge"), cl("badge-warn"))}>
                                ! {t("Must be 17–20 digits", "17–20 rakam olmalı", lang)}
                            </span>
                        ) : (
                            <span className={classes(cl("badge"), cl("badge-muted"))}>
                                {t("Required", "Gerekli", lang)}
                            </span>
                        )}
                    </div>
                    <input
                        id="ewog-rpc-app-id"
                        type="text"
                        inputMode="numeric"
                        className={classes(
                            cl("input"),
                            cl("mono"),
                            appIdValid && cl("input-valid"),
                            Boolean(appIdTrimmed) && !appIdValid && cl("input-invalid")
                        )}
                        placeholder="1234567890123456789"
                        value={config.applicationId}
                        onChange={e => onUpdateConfig({ applicationId: e.target.value })}
                    />
                </div>
            </div>

            {/* 1-Click Quick Templates */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Quick Templates", "Hızlı Şablonlar", lang)}
                    </span>
                    <span className={cl("section-hint")}>
                        {t("1-click fill (keeps your App ID)", "Tek tıkla doldur (App ID korunur)", lang)}
                    </span>
                </div>
                <div className={cl("template-grid")}>
                    {QUICK_TEMPLATES.map(tpl => (
                        <button
                            key={tpl.id}
                            type="button"
                            className={cl("template-card")}
                            onClick={() => handleLoadTemplate(tpl)}
                        >
                            <div className={cl("template-top")}>
                                <span className={cl("template-tag")}>
                                    {t(tpl.enTag, tpl.trTag, lang)}
                                </span>
                            </div>
                            <div className={cl("template-title")}>
                                {t(tpl.enTitle, tpl.trTitle, lang)}
                            </div>
                            <div className={cl("template-sub")}>
                                {tpl.patch.name}
                                {tpl.patch.details ? ` · ${tpl.patch.details}` : ""}
                            </div>
                        </button>
                    ))}
                </div>
            </div>

            {/* Core Activity Fields */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Activity Details", "Etkinlik Bilgileri", lang)}
                    </span>
                </div>

                <div className={cl("type-grid")}>
                    {ACTIVITY_TYPE_OPTIONS.map(opt => {
                        const selected = config.activityType === opt.type;
                        return (
                            <button
                                key={opt.type}
                                type="button"
                                className={classes(cl("type-chip"), selected && cl("selected"))}
                                onClick={() => onUpdateConfig({ activityType: opt.type })}
                                aria-pressed={selected}
                            >
                                <ActivityGlyph type={opt.type} size={14} />
                                <span>{t(opt.en, opt.tr, lang)}</span>
                            </button>
                        );
                    })}
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-name">
                            {t("Activity Name", "Etkinlik Adı", lang)}
                        </label>
                        <input
                            id="ewog-rpc-name"
                            type="text"
                            maxLength={128}
                            className={cl("input")}
                            placeholder={t("e.g. swarlex or Ewog Studio", "örn. swarlex veya Ewog Studio", lang)}
                            value={config.name}
                            onChange={e => onUpdateConfig({ name: e.target.value })}
                        />
                    </div>

                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-details">
                            {t("Details (Line 1)", "Detaylar (1. Satır)", lang)}
                        </label>
                        <input
                            id="ewog-rpc-details"
                            type="text"
                            maxLength={128}
                            className={cl("input")}
                            placeholder={t("e.g. Watching you / Building cool stuff", "örn. seni izliyor / Kod yazıyor", lang)}
                            value={config.details}
                            onChange={e => onUpdateConfig({ details: e.target.value })}
                        />
                    </div>
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-state">
                            {t("State (Line 2)", "Durum (2. Satır)", lang)}
                        </label>
                        <input
                            id="ewog-rpc-state"
                            type="text"
                            maxLength={128}
                            className={cl("input")}
                            placeholder={t("Optional second line", "İsteğe bağlı ikinci satır", lang)}
                            value={config.state}
                            onChange={e => onUpdateConfig({ state: e.target.value })}
                        />
                    </div>

                    <div className={cl("field")}>
                        <label className={cl("label")}>
                            {t("Party Size (Optional)", "Parti Boyutu (İsteğe Bağlı)", lang)}
                        </label>
                        <div className={cl("party-row")}>
                            <input
                                type="number"
                                min={1}
                                className={cl("input")}
                                placeholder={t("Current (1)", "Mevcut (1)", lang)}
                                value={config.partySize}
                                onChange={e => onUpdateConfig({ partySize: e.target.value })}
                            />
                            <span className={cl("party-sep")}>/</span>
                            <input
                                type="number"
                                min={1}
                                className={cl("input")}
                                placeholder={t("Max (4)", "Maks (4)", lang)}
                                value={config.partyMax}
                                onChange={e => onUpdateConfig({ partyMax: e.target.value })}
                            />
                        </div>
                    </div>
                </div>

                {config.activityType === 1 && (
                    <div className={cl("field")}>
                        <div className={cl("label-row")}>
                            <label className={cl("label")} htmlFor="ewog-rpc-stream-url">
                                {t("Stream URL (Twitch or YouTube)", "Yayın URL'si (Twitch veya YouTube)", lang)}
                            </label>
                            {!streamUrlValid && (
                                <span className={classes(cl("badge"), cl("badge-warn"))}>
                                    {t("Twitch / YouTube required", "Twitch / YouTube gerekli", lang)}
                                </span>
                            )}
                        </div>
                        <input
                            id="ewog-rpc-stream-url"
                            type="url"
                            className={classes(cl("input"), !streamUrlValid && Boolean(config.streamUrl.trim()) && cl("input-invalid"))}
                            placeholder="https://twitch.tv/yourchannel"
                            value={config.streamUrl}
                            onChange={e => onUpdateConfig({ streamUrl: e.target.value })}
                        />
                    </div>
                )}
            </div>

            {/* Timestamp Studio */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Timestamp & Giant Hour Counter", "Zaman Damgası ve Dev Saat Sayacı", lang)}
                    </span>
                </div>

                <div className={cl("segment-row")}>
                    {([
                        { id: "none", en: "No Timer", tr: "Sayaç Yok" },
                        { id: "now", en: "Elapsed (Now)", tr: "Şimdiden İtibaren" },
                        { id: "custom", en: "Custom / Retro", tr: "Özel / Retro" }
                    ] as ReadonlyArray<{ id: RpcTimestampMode; en: string; tr: string; }>).map(item => {
                        const selected = config.timestampMode === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={classes(cl("segment-btn"), selected && cl("selected"))}
                                onClick={() => onUpdateConfig({ timestampMode: item.id })}
                                aria-pressed={selected}
                            >
                                {t(item.en, item.tr, lang)}
                            </button>
                        );
                    })}
                </div>

                <div className={cl("quick-ts-row")}>
                    {QUICK_TIMESTAMPS.map(preset => {
                        const activePreset =
                            preset.mode === "now"
                                ? config.timestampMode === "now"
                                : config.timestampMode === "custom" && config.startTimestamp.trim() === preset.unixSeconds;
                        return (
                            <button
                                key={preset.id}
                                type="button"
                                className={classes(cl("chip-btn"), activePreset && cl("selected"))}
                                onClick={() => {
                                    if (preset.mode === "now") {
                                        onUpdateConfig({ timestampMode: "now" });
                                    } else {
                                        onUpdateConfig({
                                            timestampMode: "custom",
                                            startTimestamp: preset.unixSeconds ?? "",
                                            endTimestamp: ""
                                        });
                                    }
                                }}
                            >
                                {t(preset.enLabel, preset.trLabel, lang)}
                            </button>
                        );
                    })}
                </div>

                {config.timestampMode === "custom" && (
                    <div className={cl("ts-custom-box")}>
                        <div className={cl("grid-2")}>
                            <div className={cl("field")}>
                                <label className={cl("label")} htmlFor="ewog-rpc-ts-start">
                                    {t("Start Timestamp (Unix sec or ms)", "Başlangıç Zamanı (Unix sn veya ms)", lang)}
                                </label>
                                <input
                                    id="ewog-rpc-ts-start"
                                    type="text"
                                    inputMode="numeric"
                                    className={classes(cl("input"), cl("mono"))}
                                    placeholder="1000000000"
                                    value={config.startTimestamp}
                                    onChange={e => onUpdateConfig({ startTimestamp: e.target.value })}
                                />
                            </div>

                            <div className={cl("field")}>
                                <label className={cl("label")} htmlFor="ewog-rpc-ts-start-dt">
                                    {t("Pick Start Date / Time", "Başlangıç Tarihi / Saati Seç", lang)}
                                </label>
                                <input
                                    id="ewog-rpc-ts-start-dt"
                                    type="datetime-local"
                                    className={cl("input")}
                                    value={msToDatetimeLocalValue(parseUnixTimestampMs(config.startTimestamp))}
                                    onChange={e => {
                                        const unixSec = datetimeLocalToUnixSeconds(e.target.value);
                                        if (unixSec) onUpdateConfig({ startTimestamp: unixSec });
                                    }}
                                />
                            </div>
                        </div>

                        {customStartSummary && (
                            <div className={cl("helper-note")}>
                                {t("Parsed start:", "Hesaplanan başlangıç:", lang)} <strong>{customStartSummary}</strong>
                            </div>
                        )}

                        <div className={cl("grid-2")}>
                            <div className={cl("field")}>
                                <label className={cl("label")} htmlFor="ewog-rpc-ts-end">
                                    {t("End Timestamp (Optional)", "Bitiş Zamanı (İsteğe Bağlı)", lang)}
                                </label>
                                <input
                                    id="ewog-rpc-ts-end"
                                    type="text"
                                    inputMode="numeric"
                                    className={classes(cl("input"), cl("mono"))}
                                    placeholder={t("Optional countdown target", "İsteğe bağlı geri sayım hedefi", lang)}
                                    value={config.endTimestamp}
                                    onChange={e => onUpdateConfig({ endTimestamp: e.target.value })}
                                />
                            </div>

                            <div className={cl("field")}>
                                <label className={cl("label")} htmlFor="ewog-rpc-ts-end-dt">
                                    {t("Pick End Date / Time", "Bitiş Tarihi / Saati Seç", lang)}
                                </label>
                                <input
                                    id="ewog-rpc-ts-end-dt"
                                    type="datetime-local"
                                    className={cl("input")}
                                    value={msToDatetimeLocalValue(parseUnixTimestampMs(config.endTimestamp))}
                                    onChange={e => {
                                        const unixSec = datetimeLocalToUnixSeconds(e.target.value);
                                        onUpdateConfig({ endTimestamp: unixSec });
                                    }}
                                />
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Images & Hover Text */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Images & Tooltips", "Görseller ve İpuçları", lang)}
                    </span>
                    <span className={cl("section-hint")}>
                        {t("Supports https:// URLs, mp: keys & Dev Portal assets", "https:// URL, mp: anahtarı ve Portal görsellerini destekler", lang)}
                    </span>
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-lg-img">
                            {t("Large Image URL / Asset Key", "Büyük Görsel URL / Anahtar", lang)}
                        </label>
                        <input
                            id="ewog-rpc-lg-img"
                            type="text"
                            className={cl("input")}
                            placeholder="https://example.com/banner.png"
                            value={config.largeImage}
                            onChange={e => onUpdateConfig({ largeImage: e.target.value })}
                        />
                    </div>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-lg-txt">
                            {t("Large Image Hover Text", "Büyük Görsel Üstü Yazı", lang)}
                        </label>
                        <input
                            id="ewog-rpc-lg-txt"
                            type="text"
                            maxLength={128}
                            className={cl("input")}
                            placeholder={t("Tooltip on hover", "Üzerine gelince görünen yazı", lang)}
                            value={config.largeText}
                            onChange={e => onUpdateConfig({ largeText: e.target.value })}
                        />
                    </div>
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-sm-img">
                            {t("Small Badge URL / Asset Key", "Küçük Rozet Görsel URL / Anahtar", lang)}
                        </label>
                        <input
                            id="ewog-rpc-sm-img"
                            type="text"
                            className={cl("input")}
                            placeholder="https://example.com/icon.png"
                            value={config.smallImage}
                            onChange={e => onUpdateConfig({ smallImage: e.target.value })}
                        />
                    </div>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-sm-txt">
                            {t("Small Badge Hover Text", "Küçük Rozet Üstü Yazı", lang)}
                        </label>
                        <input
                            id="ewog-rpc-sm-txt"
                            type="text"
                            maxLength={128}
                            className={cl("input")}
                            placeholder={t("Badge tooltip", "Rozet ipucu metni", lang)}
                            value={config.smallText}
                            onChange={e => onUpdateConfig({ smallText: e.target.value })}
                        />
                    </div>
                </div>
            </div>

            {/* Optional Custom Buttons */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Custom Buttons (Up to 2)", "Özel Butonlar (En Fazla 2)", lang)}
                    </span>
                    <span className={cl("section-hint")}>
                        {t("Visible to other users on your profile", "Profilinde diğer kullanıcılara görünür", lang)}
                    </span>
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-b1-label">
                            {t("Button 1 Label", "1. Buton Metni", lang)}
                        </label>
                        <input
                            id="ewog-rpc-b1-label"
                            type="text"
                            maxLength={32}
                            className={cl("input")}
                            placeholder={t("e.g. Visit Website", "örn. Siteyi Ziyaret Et", lang)}
                            value={config.button1Label}
                            onChange={e => onUpdateConfig({ button1Label: e.target.value })}
                        />
                    </div>
                    <div className={cl("field")}>
                        <div className={cl("label-row")}>
                            <label className={cl("label")} htmlFor="ewog-rpc-b1-url">
                                {t("Button 1 URL", "1. Buton Bağlantısı", lang)}
                            </label>
                            {Boolean(config.button1Url.trim()) && !isValidHttpUrl(config.button1Url) && (
                                <span className={classes(cl("badge"), cl("badge-warn"))}>http(s)://</span>
                            )}
                        </div>
                        <input
                            id="ewog-rpc-b1-url"
                            type="url"
                            className={classes(
                                cl("input"),
                                Boolean(config.button1Url.trim()) && !isValidHttpUrl(config.button1Url) && cl("input-invalid")
                            )}
                            placeholder="https://example.com"
                            value={config.button1Url}
                            onChange={e => onUpdateConfig({ button1Url: e.target.value })}
                        />
                    </div>
                </div>

                <div className={cl("grid-2")}>
                    <div className={cl("field")}>
                        <label className={cl("label")} htmlFor="ewog-rpc-b2-label">
                            {t("Button 2 Label", "2. Buton Metni", lang)}
                        </label>
                        <input
                            id="ewog-rpc-b2-label"
                            type="text"
                            maxLength={32}
                            className={cl("input")}
                            placeholder={t("Optional second button", "İsteğe bağlı ikinci buton", lang)}
                            value={config.button2Label}
                            onChange={e => onUpdateConfig({ button2Label: e.target.value })}
                        />
                    </div>
                    <div className={cl("field")}>
                        <div className={cl("label-row")}>
                            <label className={cl("label")} htmlFor="ewog-rpc-b2-url">
                                {t("Button 2 URL", "2. Buton Bağlantısı", lang)}
                            </label>
                            {Boolean(config.button2Url.trim()) && !isValidHttpUrl(config.button2Url) && (
                                <span className={classes(cl("badge"), cl("badge-warn"))}>http(s)://</span>
                            )}
                        </div>
                        <input
                            id="ewog-rpc-b2-url"
                            type="url"
                            className={classes(
                                cl("input"),
                                Boolean(config.button2Url.trim()) && !isValidHttpUrl(config.button2Url) && cl("input-invalid")
                            )}
                            placeholder="https://github.com/..."
                            value={config.button2Url}
                            onChange={e => onUpdateConfig({ button2Url: e.target.value })}
                        />
                    </div>
                </div>
            </div>

            {/* Saved Presets */}
            <div className={cl("section")}>
                <div className={cl("section-head")}>
                    <span className={cl("section-title")}>
                        {t("Saved Presets", "Kayıtlı Ön Ayarlar", lang)}
                    </span>
                    <span className={cl("section-hint")}>
                        {presets.length > 0
                            ? `${presets.length} ${t("saved", "kayıtlı", lang)}`
                            : t("Save your favorite RPC setups", "Favori RPC ayarlarını kaydet", lang)}
                    </span>
                </div>

                <div className={cl("preset-save-row")}>
                    <input
                        type="text"
                        maxLength={48}
                        className={cl("input")}
                        placeholder={t("Preset name (e.g. Retro Watch)", "Ön ayar adı (örn. Retro İzleme)", lang)}
                        value={presetName}
                        onChange={e => setPresetName(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                handleSavePreset();
                            }
                        }}
                    />
                    <button
                        type="button"
                        className={classes(cl("btn"), cl("btn-subtle"))}
                        onClick={handleSavePreset}
                    >
                        {t("Save Current", "Mevcutu Kaydet", lang)}
                    </button>
                </div>

                {presets.length > 0 && (
                    <div className={cl("preset-list")}>
                        {presets.map(preset => (
                            <div key={preset.id} className={cl("preset-item")}>
                                <div className={cl("preset-info")}>
                                    <div className={cl("preset-title-row")}>
                                        <span className={cl("preset-title")}>{preset.title}</span>
                                        <span className={cl("preset-type-pill")}>
                                            {getActivityTypeLabel(preset.config.activityType, lang)}
                                        </span>
                                    </div>
                                    <div className={cl("preset-meta")}>
                                        {preset.config.name || t("Unnamed", "İsimsiz", lang)}
                                        {preset.config.details ? ` · ${preset.config.details}` : ""}
                                    </div>
                                </div>
                                <div className={cl("preset-actions")}>
                                    <button
                                        type="button"
                                        className={classes(cl("btn"), cl("btn-sm"), cl("btn-subtle"))}
                                        onClick={() => handleLoadPreset(preset)}
                                    >
                                        {t("Load", "Yükle", lang)}
                                    </button>
                                    <button
                                        type="button"
                                        className={classes(cl("btn"), cl("btn-sm"), cl("btn-danger"))}
                                        onClick={() => handleDeletePreset(preset)}
                                    >
                                        {t("Delete", "Sil", lang)}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
