import "./style.css";

import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { Modal, openModal, showToast, useEffect, useState } from "@webpack/common";

const logger = new Logger("EGuncelleme");
const Native = EwogNative.pluginHelpers.EGuncelleme as PluginNative<typeof import("./native")>;

const LAST_CHECK_STORAGE_KEY = "ewog_last_update_check";
const STARTUP_CHECK_DELAY_MS = 6000;
const AUTO_CHECK_COOLDOWN_MS = 60 * 60 * 1000;
const UPDATE_MODAL_KEY = "vc-eguncelleme-modal";

type UpdateCheckResult = Awaited<ReturnType<typeof Native.checkUpdate>>;
type UpdateCheckSuccess = Extract<UpdateCheckResult, { ok: true; }>;

interface UpdaterState {
    checking: boolean;
    applying: boolean;
    appliedVersion: string | null;
    appliedCount: number;
    lastCheckedAt: number | null;
    result: UpdateCheckResult | null;
    applyError: string | null;
}

const currentVersionTag = `v${VERSION.replace(/^v/i, "")}`;

let startupTimer: ReturnType<typeof setTimeout> | undefined;
let checkPromise: Promise<UpdateCheckResult> | undefined;

let updaterState: UpdaterState = {
    checking: false,
    applying: false,
    appliedVersion: null,
    appliedCount: 0,
    lastCheckedAt: readStoredLastCheck(),
    result: null,
    applyError: null
};

const stateListeners = new Set<() => void>();

function readStoredLastCheck(): number | null {
    try {
        const raw = localStorage.getItem(LAST_CHECK_STORAGE_KEY);
        if (!raw) return null;
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
        return null;
    }
}

function writeStoredLastCheck(timestamp: number) {
    try {
        localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(timestamp));
    } catch {
        // Ignore storage quota or restricted context errors
    }
}

function updateState(patch: Partial<UpdaterState>) {
    updaterState = { ...updaterState, ...patch };
    for (const listener of stateListeners) {
        listener();
    }
}

function useUpdaterState(): UpdaterState {
    const [snapshot, setSnapshot] = useState(updaterState);

    useEffect(() => {
        const listener = () => setSnapshot(updaterState);
        stateListeners.add(listener);
        setSnapshot(updaterState);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    return snapshot;
}

function formatDateTime(value: number | string | null): string | null {
    if (value == null) return null;
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    try {
        return new Intl.DateTimeFormat("tr-TR", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }).format(date);
    } catch {
        return date.toLocaleString();
    }
}

const settings = definePluginSettings({
    autoCheck: {
        type: OptionType.BOOLEAN,
        description: "Açılışta yeni Ewog güncellemesi olup olmadığını otomatik kontrol et.",
        default: true
    },
    repo: {
        type: OptionType.STRING,
        description: "Güncellemelerin kontrol edileceği GitHub reposu (sahip/repo).",
        default: "Gorkem-Taha/Ewog",
        placeholder: "Gorkem-Taha/Ewog"
    },
    githubToken: {
        type: OptionType.STRING,
        description: "İsteğe bağlı GitHub erişim anahtarı (yalnızca repo özel/private ise gerekir).",
        default: "",
        placeholder: "ghp_... (isteğe bağlı)"
    },
    checkNow: {
        type: OptionType.COMPONENT,
        component: props => <UpdateSettingsPanel closePluginSettings={props.closePluginSettings} />
    }
});

async function runUpdateCheck(manual: boolean): Promise<UpdateCheckResult> {
    if (checkPromise) return checkPromise;

    updateState({ checking: true, applyError: null });

    const work = (async () => {
        try {
            const result = await Native.checkUpdate(
                currentVersionTag,
                settings.store.repo,
                settings.store.githubToken || undefined
            );
            const now = Date.now();
            if (result.ok) {
                writeStoredLastCheck(now);
            }
            updateState({
                checking: false,
                lastCheckedAt: result.ok ? now : updaterState.lastCheckedAt,
                result
            });

            if (manual) {
                if (!result.ok) {
                    showToast({ text: result.error, variant: "critical" });
                } else if (result.hasUpdate) {
                    showToast({
                        text: `Yeni Ewog sürümü bulundu: ${result.latestVersion}`,
                        variant: "success"
                    });
                    openUpdateModal();
                } else {
                    showToast({
                        text: `Ewog güncel (${result.currentVersion}).`,
                        variant: "success"
                    });
                }
            }
            return result;
        } catch (error) {
            const message = error instanceof Error ? error.message : "Güncelleme kontrolü başarısız oldu.";
            logger.warn("Güncelleme kontrolü hatası:", error);
            const fallback: UpdateCheckResult = {
                ok: false,
                error: message,
                currentVersion: currentVersionTag
            };
            updateState({
                checking: false,
                result: fallback
            });
            if (manual) {
                showToast({ text: message, variant: "critical" });
            }
            return fallback;
        }
    })().finally(() => {
        checkPromise = undefined;
    });

    checkPromise = work;
    return work;
}

async function runApplyUpdate() {
    if (updaterState.applying) return;

    updateState({ applying: true, applyError: null });
    try {
        const res = await Native.applyUpdate(
            settings.store.repo,
            settings.store.githubToken || undefined
        );
        if (!res.ok) {
            updateState({ applying: false, applyError: res.error });
            showToast({ text: res.error, variant: "critical" });
            return;
        }

        updateState({
            applying: false,
            appliedVersion: res.version,
            appliedCount: res.updatedCount,
            applyError: null
        });
        showToast({
            text: `Güncelleme hazır (${res.version}). Değişiklikler için yeniden başlatın.`,
            variant: "success"
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : "Güncelleme uygulanamadı.";
        logger.warn("Güncelleme uygulama hatası:", error);
        updateState({ applying: false, applyError: message });
        showToast({ text: message, variant: "critical" });
    }
}

function UpdateDownloadIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M12 3v12" />
            <path d="m7 10 5 5 5-5" />
            <path d="M5 19h14" />
        </svg>
    );
}

function UpdatePillBadge({ ready }: { ready: boolean; }) {
    return (
        <span className="vc-eguncelleme-pill-inner">
            <span className="vc-eguncelleme-pill-arrow" aria-hidden="true">
                {ready ? "↻" : "⬇"}
            </span>
            <span className="vc-eguncelleme-pill-text">
                {ready ? "Yeniden Başlat" : "Yeni Sürüm"}
            </span>
        </span>
    );
}

function UpdateAvailablePillIcon() {
    return <UpdatePillBadge ready={false} />;
}

function UpdateReadyPillIcon() {
    return <UpdatePillBadge ready />;
}

function UpdateHeaderButton() {
    const state = useUpdaterState();
    const readyToRestart = Boolean(state.appliedVersion);
    const hasUpdate = Boolean(state.result?.ok && state.result.hasUpdate);

    if (!readyToRestart && !hasUpdate) return null;

    const latestVersion = state.appliedVersion ?? (state.result?.ok ? state.result.latestVersion : "");
    const tooltip = readyToRestart
        ? `Ewog ${latestVersion} hazır — Yeniden başlatmak için tıkla`
        : `Yeni Ewog sürümü mevcut (${latestVersion}) — Güncellemek için tıkla`;

    return (
        <HeaderBarButton
            icon={readyToRestart ? UpdateReadyPillIcon : UpdateAvailablePillIcon}
            tooltip={tooltip}
            aria-label={tooltip}
            className={classes(
                "vc-eguncelleme-header-btn",
                readyToRestart && "vc-eguncelleme-header-btn-ready"
            )}
            onClick={() => openUpdateModal()}
        />
    );
}

function UpdateModalContent({ onClose, transitionState }: RenderModalProps) {
    const state = useUpdaterState();
    const info: UpdateCheckSuccess | null = state.result?.ok ? state.result : null;
    const readyToRestart = Boolean(state.appliedVersion);
    const publishedText = info ? formatDateTime(info.publishedAt) : null;

    const actions: ModalAction[] = [];

    if (info?.releaseUrl) {
        actions.push({
            text: "GitHub Release Sayfasını Aç",
            variant: "secondary",
            disabled: state.applying,
            onClick: () => {
                void Native.openReleasePage(info.releaseUrl);
            }
        });
    }

    if (readyToRestart) {
        actions.push({
            text: "Güncelleme Hazır — Yeniden Başlat",
            variant: "primary",
            onClick: () => {
                void Native.relaunchApp();
            }
        });
    } else if (info?.canDirectUpdate) {
        actions.push({
            text: state.applying ? "İndiriliyor ve Doğrulanıyor..." : "Şimdi Güncelle",
            variant: "primary",
            loading: state.applying,
            disabled: state.applying,
            onClick: () => {
                void runApplyUpdate();
            }
        });
    } else if (info?.installerUrl) {
        actions.push({
            text: "Kurucuyu İndir",
            variant: "primary",
            onClick: () => {
                void Native.openReleasePage(info.installerUrl!);
            }
        });
    } else {
        actions.push({
            text: "Kapat",
            variant: "primary",
            onClick: onClose
        });
    }

    const subtitle = info
        ? `${info.releaseName}${publishedText ? ` · ${publishedText}` : ""}`
        : `Mevcut sürüm: ${currentVersionTag}`;

    return (
        <Modal
            transitionState={transitionState}
            onClose={onClose}
            size="md"
            title={readyToRestart ? "Ewog Güncellemesi Hazır" : "Yeni Ewog Güncellemesi"}
            subtitle={subtitle}
            notice={state.applyError ? { message: state.applyError, type: "critical" } : undefined}
            actions={actions}
        >
            <div className="vc-eguncelleme-modal-body">
                <div className="vc-eguncelleme-version-strip">
                    <div className="vc-eguncelleme-version-box">
                        <span className="vc-eguncelleme-version-label">Mevcut Sürüm</span>
                        <span className="vc-eguncelleme-version-value">
                            {info?.currentVersion ?? currentVersionTag}
                        </span>
                    </div>
                    <span className="vc-eguncelleme-version-arrow" aria-hidden="true">→</span>
                    <div className="vc-eguncelleme-version-box vc-eguncelleme-version-box-new">
                        <span className="vc-eguncelleme-version-label">Yeni Sürüm</span>
                        <span className="vc-eguncelleme-version-value">
                            {state.appliedVersion ?? info?.latestVersion ?? currentVersionTag}
                        </span>
                    </div>
                </div>

                {state.applying && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-info">
                        Güncelleme dosyaları indiriliyor ve her dosya için SHA-256 güvenlik doğrulaması yapılıyor...
                    </div>
                )}

                {readyToRestart && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-success">
                        {state.appliedCount > 0
                            ? `${state.appliedCount} dosya doğrulandı ve güvenli biçimde uygulandı.`
                            : "Güncelleme dosyaları uygulandı."}{" "}
                        Yeni sürümün etkinleşmesi için uygulamayı yeniden başlatın.
                    </div>
                )}

                {!readyToRestart && info && !info.canDirectUpdate && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-info">
                        Bu sürüm için tek tıkla güncelleme manifesti bulunamadı. Kurucuyu indirerek veya GitHub sürüm sayfasından güncelleyebilirsiniz.
                    </div>
                )}

                {info && (
                    <div className="vc-eguncelleme-notes-section">
                        <div className="vc-eguncelleme-notes-header">
                            <span>Sürüm Notları</span>
                            {info.installerUrl && info.canDirectUpdate && !readyToRestart && (
                                <Button
                                    size="xs"
                                    variant="secondary"
                                    disabled={state.applying}
                                    onClick={() => void Native.openReleasePage(info.installerUrl!)}
                                >
                                    Kurucuyu İndir
                                </Button>
                            )}
                        </div>
                        <div className="vc-eguncelleme-notes-box">
                            {info.releaseNotes ? (
                                <pre className="vc-eguncelleme-notes-pre">{info.releaseNotes}</pre>
                            ) : (
                                <span className="vc-eguncelleme-notes-empty">
                                    Bu sürüm için sürüm notu paylaşılmamış.
                                </span>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </Modal>
    );
}

function openUpdateModal() {
    openModal(
        props => (
            <ErrorBoundary message="Güncelleme penceresi yüklenirken bir hata oluştu.">
                <UpdateModalContent {...props} />
            </ErrorBoundary>
        ),
        { modalKey: UPDATE_MODAL_KEY }
    );
}

function UpdateSettingsPanel({ closePluginSettings }: { closePluginSettings(): void; }) {
    const state = useUpdaterState();
    const lastCheckedLabel = formatDateTime(state.lastCheckedAt);
    const readyToRestart = Boolean(state.appliedVersion);
    const hasUpdate = Boolean(state.result?.ok && state.result.hasUpdate);

    let statusText = "Henüz kontrol edilmedi.";
    let statusTone: "neutral" | "positive" | "accent" | "danger" = "neutral";

    if (state.checking) {
        statusText = "GitHub Releases kontrol ediliyor...";
        statusTone = "accent";
    } else if (readyToRestart) {
        statusText = `Güncelleme uygulandı (${state.appliedVersion}). Yeniden başlatma bekleniyor.`;
        statusTone = "positive";
    } else if (state.result) {
        if (!state.result.ok) {
            statusText = state.result.error;
            statusTone = "danger";
        } else if (state.result.hasUpdate) {
            statusText = `Yeni sürüm mevcut: ${state.result.currentVersion} → ${state.result.latestVersion}`;
            statusTone = "accent";
        } else {
            statusText = `Ewog güncel (${state.result.currentVersion}).`;
            statusTone = "positive";
        }
    }

    return (
        <div className="vc-eguncelleme-settings-card">
            <div className="vc-eguncelleme-settings-top">
                <div className="vc-eguncelleme-settings-meta">
                    <span className="vc-eguncelleme-settings-title">Ewog Güncelleme Durumu</span>
                    <span className="vc-eguncelleme-settings-sub">
                        Mevcut sürüm: <strong>{currentVersionTag}</strong>
                        {lastCheckedLabel ? ` · Son kontrol: ${lastCheckedLabel}` : ""}
                    </span>
                </div>
                <span className={classes("vc-eguncelleme-status-pill", `vc-eguncelleme-status-${statusTone}`)}>
                    {readyToRestart
                        ? "Yeniden Başlat"
                        : hasUpdate
                            ? "Güncelleme Var"
                            : state.result?.ok
                                ? "Güncel"
                                : state.result && !state.result.ok
                                    ? "Hata"
                                    : "Hazır"}
                </span>
            </div>

            <div className={classes("vc-eguncelleme-settings-status", `vc-eguncelleme-text-${statusTone}`)}>
                {statusText}
            </div>

            <div className="vc-eguncelleme-settings-actions">
                <Button
                    size="small"
                    variant="primary"
                    disabled={state.checking || state.applying}
                    onClick={() => void runUpdateCheck(true)}
                >
                    {state.checking ? "Denetleniyor..." : "Güncellemeleri Şimdi Denetle"}
                </Button>

                {readyToRestart && (
                    <Button
                        size="small"
                        variant="positive"
                        onClick={() => void Native.relaunchApp()}
                    >
                        Güncelleme Hazır — Yeniden Başlat
                    </Button>
                )}

                {!readyToRestart && hasUpdate && (
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => {
                            closePluginSettings();
                            openUpdateModal();
                        }}
                    >
                        Güncelleme Penceresini Aç
                    </Button>
                )}
            </div>
        </div>
    );
}

export default definePlugin({
    name: "EGuncelleme",
    description: "GitHub Releases üzerinden yeni Ewog, eklenti ve tema güncellemelerini otomatik kontrol eder ve tek tıkla indirip uygular.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: UpdateDownloadIcon,
        priority: 100,
        render: () => <UpdateHeaderButton />
    },

    start() {
        if (!settings.store.autoCheck) return;

        const lastCheck = readStoredLastCheck();
        if (lastCheck && Date.now() - lastCheck < AUTO_CHECK_COOLDOWN_MS) return;

        startupTimer = setTimeout(() => {
            startupTimer = undefined;
            void runUpdateCheck(false);
        }, STARTUP_CHECK_DELAY_MS);
    },

    stop() {
        if (startupTimer) {
            clearTimeout(startupTimer);
            startupTimer = undefined;
        }
    }
});
