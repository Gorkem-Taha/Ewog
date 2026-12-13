import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { VIEW_META } from "@userplugins/reportsHub/viewMeta";
import { classNameFactory } from "@utils/css";
import type { PluginNative } from "@utils/types";
import { Alerts, Clickable, Modal, moment, openModal, showToast, useCallback, useEffect, useMemo, useState } from "@webpack/common";

import type { CaptureItem, CaptureKind } from "./native";

const cl = classNameFactory("vc-eseskayit-");

type CaptureFilter = "all" | "image" | "video";

export interface CapturesSnapshot {
    isRecording: boolean;
    isFinalizing: boolean;
    isCapturingScreenshot: boolean;
    recordingStartedAt: number | null;
    capturesRevision: number;
}

export interface CapturesViewProps {
    snapshot: CapturesSnapshot;
    native: PluginNative<typeof import("./native")>;
    onTakeScreenshot: () => Promise<void>;
    onToggleRecording: () => Promise<void>;
}

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCaptureDate(mtimeMs: number, lang: EwogLanguage): string {
    const day = moment(mtimeMs);
    if (day.isSame(moment(), "day")) return `${t("Today", "Bugün", lang)}, ${day.format("HH:mm")}`;
    if (day.isSame(moment().subtract(1, "day"), "day")) return `${t("Yesterday", "Dün", lang)}, ${day.format("HH:mm")}`;
    return day.locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY, HH:mm");
}

function formatElapsed(startedAt: number | null, now: number): string {
    if (!startedAt) return "00:00";
    const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");
    return hours > 0 ? `${String(hours).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

function CopyIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.9" />
            <path
                d="M5 15H4.5C3.67 15 3 14.33 3 13.5V4.5C3 3.67 3.67 3 4.5 3H13.5C14.33 3 15 3.67 15 4.5V5"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
            />
        </svg>
    );
}

function FolderIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M3.5 6.8C3.5 5.97 4.17 5.3 5 5.3H9.2L11 7.4H19C19.83 7.4 20.5 8.07 20.5 8.9V17.4C20.5 18.23 19.83 18.9 19 18.9H5C4.17 18.9 3.5 18.23 3.5 17.4V6.8Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function TrashSmallIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M4.5 7H19.5M9.5 7V5.2C9.5 4.54 10.04 4 10.7 4H13.3C13.96 4 14.5 4.54 14.5 5.2V7M6.8 7L7.6 18.6C7.66 19.39 8.31 20 9.1 20H14.9C15.69 20 16.34 19.39 16.4 18.6L17.2 7"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function ExpandIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 3H21V9M9 21H3V15M21 3L14 10M3 21L10 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

interface CaptureLightboxProps extends RenderModalProps {
    item: CaptureItem;
    onCopy: (item: CaptureItem) => Promise<void>;
    onReveal: (item: CaptureItem) => Promise<void>;
    onDelete: (item: CaptureItem, onDeleted?: () => void) => void;
}

function CaptureLightboxModal({ item, onCopy, onReveal, onDelete, ...modalProps }: CaptureLightboxProps) {
    const lang = useEwogLanguage();
    const [copying, setCopying] = useState(false);

    async function handleCopy() {
        if (copying) return;
        setCopying(true);
        try {
            await onCopy(item);
        } finally {
            setCopying(false);
        }
    }

    const actions: ModalAction[] = [
        {
            text: copying ? t("Copying...", "Kopyalanıyor...", lang) : t("Copy to Clipboard", "Panoya Kopyala", lang),
            variant: "primary",
            loading: copying,
            disabled: copying,
            onClick: () => void handleCopy()
        },
        {
            text: t("Show in Folder", "Klasörde Göster", lang),
            variant: "secondary",
            onClick: () => void onReveal(item)
        },
        {
            text: t("Delete", "Sil", lang),
            variant: "critical-primary",
            onClick: () => onDelete(item, () => modalProps.onClose())
        }
    ];

    return (
        <Modal
            {...modalProps}
            size="lg"
            title={item.filename}
            subtitle={`${formatCaptureDate(item.mtimeMs, lang)} · ${formatBytes(item.size)}`}
            actions={actions}
        >
            <div className={cl("lightbox")}>
                <img className={cl("lightbox-img")} src={item.url} alt={item.filename} />
            </div>
        </Modal>
    );
}

interface CaptureCardProps {
    item: CaptureItem;
    onPreview: (item: CaptureItem) => void;
    onCopy: (item: CaptureItem) => Promise<void>;
    onReveal: (item: CaptureItem) => Promise<void>;
    onDelete: (item: CaptureItem) => void;
}

function CaptureCard({ item, onPreview, onCopy, onReveal, onDelete }: CaptureCardProps) {
    const lang = useEwogLanguage();
    const [copying, setCopying] = useState(false);

    async function handleCopy() {
        if (copying) return;
        setCopying(true);
        try {
            await onCopy(item);
        } finally {
            setCopying(false);
        }
    }

    return (
        <article className={cl("card")}>
            <div className={cl("card-media")}>
                {item.mediaType === "image" ? (
                    <Clickable
                        className={cl("card-image-btn")}
                        onClick={() => onPreview(item)}
                        aria-label={t(`Enlarge preview of ${item.filename}`, `${item.filename} önizlemesini büyüt`, lang)}
                    >
                        <img className={cl("card-img")} src={item.url} alt={item.filename} loading="lazy" />
                        <span className={cl("card-zoom-hint")} aria-hidden="true">
                            <ExpandIcon />
                        </span>
                    </Clickable>
                ) : (
                    <video
                        className={cl("card-video")}
                        src={item.url}
                        controls
                        preload="metadata"
                        playsInline
                        aria-label={item.filename}
                    />
                )}
                <span className={cl("card-badge", item.mediaType === "video" ? "card-badge-video" : "card-badge-image")}>
                    {item.mediaType === "video" ? t("Recording", "Kayıt", lang) : t("Screenshot", "Görüntü", lang)}
                </span>
            </div>

            <div className={cl("card-body")}>
                <div className={cl("card-name")} title={item.filename}>
                    {item.filename}
                </div>
                <div className={cl("card-meta")}>
                    <span>{formatCaptureDate(item.mtimeMs, lang)}</span>
                    <span>·</span>
                    <span>{formatBytes(item.size)}</span>
                </div>

                <div className={cl("card-actions")}>
                    {item.mediaType === "image" && (
                        <button
                            type="button"
                            className={cl("card-btn", "card-btn-primary")}
                            disabled={copying}
                            onClick={() => void handleCopy()}
                        >
                            <CopyIcon />
                            <span>{copying ? t("Copying...", "Kopyalanıyor...", lang) : t("Copy to Clipboard", "Panoya Kopyala", lang)}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className={cl("card-btn")}
                        onClick={() => void onReveal(item)}
                    >
                        <FolderIcon />
                        <span>{t("Show in Folder", "Klasörde Göster", lang)}</span>
                    </button>
                    <button
                        type="button"
                        className={cl("card-btn", "card-btn-danger")}
                        onClick={() => onDelete(item)}
                    >
                        <TrashSmallIcon />
                        <span>{t("Delete", "Sil", lang)}</span>
                    </button>
                </div>
            </div>
        </article>
    );
}

export function CapturesViewContent({ snapshot, native, onTakeScreenshot, onToggleRecording }: CapturesViewProps) {
    const lang = useEwogLanguage();
    const [items, setItems] = useState<CaptureItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<CaptureFilter>("all");
    const [refreshTick, setRefreshTick] = useState(0);
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        if (!snapshot.isRecording) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [snapshot.isRecording]);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);

        void native.listCaptures()
            .then(result => {
                if (!active) return;
                if (!result.ok) {
                    setError(result.error);
                    setItems([]);
                    return;
                }
                setItems(result.items);
                setError(null);
            })
            .catch(() => {
                if (!active) return;
                setError(t("Failed to load screenshots and recordings.", "Ekran görüntüleri ve kayıtlar yüklenemedi."));
                setItems([]);
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [native, snapshot.capturesRevision, refreshTick]);

    const { imageCount, videoCount, totalBytes } = useMemo(() => {
        let images = 0;
        let videos = 0;
        let bytes = 0;
        for (const item of items) {
            if (item.mediaType === "image") images += 1;
            else videos += 1;
            bytes += item.size;
        }
        return { imageCount: images, videoCount: videos, totalBytes: bytes };
    }, [items]);

    const filteredItems = useMemo(() => {
        if (filter === "all") return items;
        return items.filter(item => item.mediaType === filter);
    }, [items, filter]);

    const handleRefresh = useCallback(() => {
        setRefreshTick(n => n + 1);
    }, []);

    const handleOpenFolder = useCallback(async (kind: CaptureKind) => {
        try {
            const res = await native.openCapturesFolder(kind);
            if (!res.ok) showToast({ text: res.error, variant: "critical" });
        } catch {
            showToast({ text: t("Could not open folder.", "Klasör açılamadı."), variant: "critical" });
        }
    }, [native]);

    const handleCopy = useCallback(async (item: CaptureItem) => {
        try {
            const res = await native.copyScreenshotFile(item.filename);
            if (!res.ok) {
                showToast({ text: res.error, variant: "critical" });
                return;
            }
            showToast({ text: t("Screenshot copied to clipboard.", "Ekran görüntüsü panoya kopyalandı."), variant: "success" });
        } catch {
            showToast({ text: t("Failed to copy screenshot to clipboard.", "Ekran görüntüsü panoya kopyalanamadı."), variant: "critical" });
        }
    }, [native]);

    const handleReveal = useCallback(async (item: CaptureItem) => {
        try {
            const res = await native.revealFile(item.filePath);
            if (!res.ok) showToast({ text: res.error, variant: "critical" });
        } catch {
            showToast({ text: t("Could not reveal file in folder.", "Dosya klasörde gösterilemedi."), variant: "critical" });
        }
    }, [native]);

    const handleDelete = useCallback((item: CaptureItem, onDeleted?: () => void) => {
        const isVideo = item.mediaType === "video";
        Alerts.show({
            title: isVideo
                ? t("Delete screen recording?", "Ekran kaydı silinsin mi?")
                : t("Delete screenshot?", "Ekran görüntüsü silinsin mi?"),
            body: t(`${item.filename} will be permanently deleted from disk.`, `${item.filename} diskten kalıcı olarak silinecek.`),
            confirmText: t("Delete", "Sil"),
            cancelText: t("Cancel", "Vazgeç"),
            onConfirm: async () => {
                try {
                    const res = await native.deleteCapture(item.kind, item.filename);
                    if (!res.ok) {
                        showToast({ text: res.error, variant: "critical" });
                        return;
                    }
                    setItems(prev => prev.filter(entry => entry.id !== item.id));
                    showToast({
                        text: isVideo
                            ? t("Screen recording deleted.", "Ekran kaydı silindi.")
                            : t("Screenshot deleted.", "Ekran görüntüsü silindi."),
                        variant: "success"
                    });
                    onDeleted?.();
                } catch {
                    showToast({ text: t("Failed to delete file.", "Dosya silinemedi."), variant: "critical" });
                }
            }
        });
    }, [native]);

    const handlePreview = useCallback((item: CaptureItem) => {
        openModal(modalProps => (
            <CaptureLightboxModal
                {...modalProps}
                item={item}
                onCopy={handleCopy}
                onReveal={handleReveal}
                onDelete={handleDelete}
            />
        ));
    }, [handleCopy, handleReveal, handleDelete]);

    const subtitle = loading && items.length === 0
        ? t("Loading...", "Yükleniyor...", lang)
        : items.length > 0
            ? t(
                `${imageCount} screenshots · ${videoCount} recordings · ${formatBytes(totalBytes)}`,
                `${imageCount} görüntü · ${videoCount} kayıt · ${formatBytes(totalBytes)}`,
                lang
            )
            : t("No screenshots or recordings yet", "Henüz ekran görüntüsü veya kayıt yok", lang);

    return (
        <div className={cl("gallery")}>
            <PaneHeader
                icon={VIEW_META.captures.icon}
                color={VIEW_META.captures.color}
                title={t(VIEW_META.captures.name, VIEW_META.captures.nameTr, lang)}
                subtitle={subtitle}
            >
                <Button
                    size="small"
                    variant="primary"
                    disabled={snapshot.isCapturingScreenshot}
                    onClick={() => void onTakeScreenshot()}
                >
                    {snapshot.isCapturingScreenshot ? t("Capturing...", "Görüntü Alınıyor...", lang) : t("Take Screenshot", "Ekran Görüntüsü Al", lang)}
                </Button>
                <Button
                    size="small"
                    variant={snapshot.isRecording ? "dangerPrimary" : "secondary"}
                    disabled={snapshot.isFinalizing}
                    onClick={() => void onToggleRecording()}
                >
                    {snapshot.isRecording ? (
                        <span className={cl("gallery-rec-btn-inner")}>
                            <span className={cl("rec-dot")} />
                            <span>{t("Stop Recording", "Kaydı Durdur", lang)} · {formatElapsed(snapshot.recordingStartedAt, now)}</span>
                        </span>
                    ) : snapshot.isFinalizing
                        ? t("Saving...", "Kaydediliyor...", lang)
                        : t("Start Recording", "Kayıt Başlat", lang)}
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    disabled={loading}
                    onClick={handleRefresh}
                >
                    {loading ? t("Refreshing...", "Yenileniyor...", lang) : t("Refresh", "Yenile", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("gallery-toolbar")}>
                <div className={cl("gallery-tabs")} role="tablist" aria-label={t("Capture filter", "Yakalama filtresi", lang)}>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={filter === "all"}
                        className={cl("gallery-tab", { selected: filter === "all" })}
                        onClick={() => setFilter("all")}
                    >
                        <span>{t("All", "Tümü", lang)}</span>
                        <span className={cl("gallery-tab-count")}>{items.length}</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={filter === "image"}
                        className={cl("gallery-tab", { selected: filter === "image" })}
                        onClick={() => setFilter("image")}
                    >
                        <span>{t("Screenshots", "Ekran Görüntüleri", lang)}</span>
                        <span className={cl("gallery-tab-count")}>{imageCount}</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={filter === "video"}
                        className={cl("gallery-tab", { selected: filter === "video" })}
                        onClick={() => setFilter("video")}
                    >
                        <span>{t("Recordings", "Ekran Kayıtları", lang)}</span>
                        <span className={cl("gallery-tab-count")}>{videoCount}</span>
                    </button>
                </div>

                <div className={cl("gallery-folders")}>
                    <button
                        type="button"
                        className={cl("folder-chip")}
                        onClick={() => void handleOpenFolder("pictures")}
                    >
                        <FolderIcon />
                        <span>{t("Screenshots Folder", "Görüntüler Klasörü", lang)}</span>
                    </button>
                    <button
                        type="button"
                        className={cl("folder-chip")}
                        onClick={() => void handleOpenFolder("videos")}
                    >
                        <FolderIcon />
                        <span>{t("Recordings Folder", "Kayıtlar Klasörü", lang)}</span>
                    </button>
                </div>
            </div>

            <div className={cl("gallery-content")}>
                {error ? (
                    <div className={cl("gallery-empty")} role="status">
                        <p>{error}</p>
                        <Button size="small" variant="secondary" onClick={handleRefresh}>{t("Try Again", "Tekrar Dene", lang)}</Button>
                    </div>
                ) : loading && items.length === 0 ? (
                    <div className={cl("gallery-empty")} role="status">
                        <p>{t("Loading screenshots and recordings...", "Ekran görüntüleri ve kayıtlar yükleniyor...", lang)}</p>
                    </div>
                ) : filteredItems.length === 0 ? (
                    <div className={cl("gallery-empty")} role="status">
                        <p>
                            {items.length === 0
                                ? t(
                                    "No screenshots or recordings yet. Use Alt+Shift+S for a screenshot or Alt+Shift+R to record your screen.",
                                    "Henüz ekran görüntüsü veya kayıt yok. Sesteyken Alt+Shift+S ile ekran görüntüsü, Alt+Shift+R ile ekran kaydı alabilirsin.",
                                    lang
                                )
                                : filter === "image"
                                    ? t("No screenshots yet.", "Henüz ekran görüntüsü yok.", lang)
                                    : t("No screen recordings yet.", "Henüz ekran kaydı yok.", lang)}
                        </p>
                    </div>
                ) : (
                    <div className={cl("gallery-grid")}>
                        {filteredItems.map(item => (
                            <CaptureCard
                                key={item.id}
                                item={item}
                                onPreview={handlePreview}
                                onCopy={handleCopy}
                                onReveal={handleReveal}
                                onDelete={handleDelete}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
