import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { Modal, openModal, showToast, TextInput, useEffect, useState } from "@webpack/common";
import type { KeyboardEvent } from "react";

const logger = new Logger("AutoUpdater");
const Native = EwogNative.pluginHelpers.AutoUpdater as PluginNative<typeof import("./native")>;

const LAST_CHECK_STORAGE_KEY = "ewog_last_update_check";
const STARTUP_CHECK_DELAY_MS = 6000;
const AUTO_CHECK_COOLDOWN_MS = 60 * 60 * 1000;
const UPDATE_MODAL_KEY = "vc-eguncelleme-modal";

type UpdateCheckResult = Awaited<ReturnType<typeof Native.checkUpdate>>;
type UpdateCheckSuccess = Extract<UpdateCheckResult, { ok: true; }>;
type GithubTokenStatus = Awaited<ReturnType<typeof Native.hasGithubToken>>;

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
let tokenMigrationPromise: Promise<void> | undefined;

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

function formatDateTime(value: number | string | null, lang: EwogLanguage): string | null {
    if (value == null) return null;
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    try {
        return new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-US", {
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
        description: "Automatically check for new Ewog updates on startup.",
        default: true
    },
    repo: {
        type: OptionType.STRING,
        description: "Update source. Only the official Gorkem-Taha/Ewog repository is accepted.",
        default: "Gorkem-Taha/Ewog",
        placeholder: "Gorkem-Taha/Ewog"
    },
    githubToken: {
        type: OptionType.STRING,
        description: "Legacy GitHub access token migrated to OS keyring.",
        default: "",
        hidden: true
    },
    githubTokenStore: {
        type: OptionType.COMPONENT,
        component: () => <GithubTokenSettingsCard />
    },
    checkNow: {
        type: OptionType.COMPONENT,
        component: props => <UpdateSettingsPanel closePluginSettings={props.closePluginSettings} />
    }
});

function migrateLegacyGithubToken(): Promise<void> {
    const legacy = settings.store.githubToken.trim();
    if (!legacy) return Promise.resolve();
    if (tokenMigrationPromise) return tokenMigrationPromise;

    tokenMigrationPromise = Native.setGithubToken(legacy)
        .then(result => {
            if (result.ok) {
                settings.store.githubToken = "";
            }
        })
        .catch(error => {
            logger.warn("Failed to migrate legacy GitHub token to OS keyring.", error);
        })
        .finally(() => {
            tokenMigrationPromise = undefined;
        });

    return tokenMigrationPromise;
}

async function runUpdateCheck(manual: boolean): Promise<UpdateCheckResult> {
    if (checkPromise) return checkPromise;

    updateState({ checking: true, applyError: null });

    const work = (async () => {
        try {
            await migrateLegacyGithubToken();
            const result = await Native.checkUpdate(
                currentVersionTag,
                settings.store.repo,
                settings.store.githubToken.trim()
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
                        text: t(`New Ewog version available: ${result.latestVersion}`, `Yeni Ewog sürümü bulundu: ${result.latestVersion}`),
                        variant: "success"
                    });
                    openUpdateModal();
                } else {
                    showToast({
                        text: t(`Ewog is up to date (${result.currentVersion}).`, `Ewog güncel (${result.currentVersion}).`),
                        variant: "success"
                    });
                }
            }
            return result;
        } catch (error) {
            const message = error instanceof Error ? error.message : t("Update check failed.", "Güncelleme kontrolü başarısız oldu.");
            logger.warn("Update check failed:", error);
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
        await migrateLegacyGithubToken();
        const res = await Native.applyUpdate(
            settings.store.repo,
            settings.store.githubToken.trim()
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
            text: t(
                `Update ready (${res.version}). Restart to apply changes.`,
                `Güncelleme hazır (${res.version}). Değişiklikler için yeniden başlatın.`
            ),
            variant: "success"
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : t("Failed to apply update.", "Güncelleme uygulanamadı.");
        logger.warn("Failed to apply update:", error);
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
    const lang = useEwogLanguage();
    return (
        <span className="vc-eguncelleme-pill-inner">
            <span className="vc-eguncelleme-pill-arrow" aria-hidden="true">
                {ready ? "↻" : "⬇"}
            </span>
            <span className="vc-eguncelleme-pill-text">
                {ready ? t("Restart", "Yeniden Başlat", lang) : t("Update", "Yeni Sürüm", lang)}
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
    const lang = useEwogLanguage();
    const state = useUpdaterState();
    const readyToRestart = Boolean(state.appliedVersion);
    const hasUpdate = Boolean(state.result?.ok && state.result.hasUpdate);

    if (!readyToRestart && !hasUpdate) return null;

    const latestVersion = state.appliedVersion ?? (state.result?.ok ? state.result.latestVersion : "");
    const tooltip = readyToRestart
        ? t(`Ewog ${latestVersion} is ready. Click to restart.`, `Ewog ${latestVersion} hazır. Yeniden başlatmak için tıkla.`, lang)
        : t(`New Ewog version available (${latestVersion}). Click to update.`, `Yeni Ewog sürümü mevcut (${latestVersion}). Güncellemek için tıkla.`, lang);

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
    const lang = useEwogLanguage();
    const state = useUpdaterState();
    const info: UpdateCheckSuccess | null = state.result?.ok ? state.result : null;
    const readyToRestart = Boolean(state.appliedVersion);
    const publishedText = info ? formatDateTime(info.publishedAt, lang) : null;
    const installerUrl = info?.installerUrl ?? null;

    const actions: ModalAction[] = [];

    if (info?.releaseUrl) {
        actions.push({
            text: t("Open GitHub Release Page", "GitHub Release Sayfasını Aç", lang),
            variant: "secondary",
            disabled: state.applying,
            onClick: () => {
                void Native.openReleasePage(info.releaseUrl);
            }
        });
    }

    if (readyToRestart) {
        actions.push({
            text: t("Update Ready — Restart", "Güncelleme Hazır — Yeniden Başlat", lang),
            variant: "primary",
            onClick: () => {
                void Native.relaunchApp();
            }
        });
    } else if (info?.canDirectUpdate) {
        actions.push({
            text: state.applying
                ? t("Downloading & Verifying...", "İndiriliyor ve Doğrulanıyor...", lang)
                : t("Update Now", "Şimdi Güncelle", lang),
            variant: "primary",
            loading: state.applying,
            disabled: state.applying,
            onClick: () => {
                void runApplyUpdate();
            }
        });
    } else if (installerUrl) {
        actions.push({
            text: t("Download Installer", "Kurucuyu İndir", lang),
            variant: "primary",
            onClick: () => {
                void Native.openReleasePage(installerUrl);
            }
        });
    } else {
        actions.push({
            text: t("Close", "Kapat", lang),
            variant: "primary",
            onClick: onClose
        });
    }

    const subtitle = info
        ? `${info.releaseName}${publishedText ? ` · ${publishedText}` : ""}`
        : t(`Current version: ${currentVersionTag}`, `Mevcut sürüm: ${currentVersionTag}`, lang);

    return (
        <Modal
            transitionState={transitionState}
            onClose={onClose}
            size="md"
            title={readyToRestart ? t("Ewog Update Ready", "Ewog Güncellemesi Hazır", lang) : t("New Ewog Update", "Yeni Ewog Güncellemesi", lang)}
            subtitle={subtitle}
            notice={state.applyError ? { message: state.applyError, type: "critical" } : undefined}
            actions={actions}
        >
            <div className="vc-eguncelleme-modal-body">
                <div className="vc-eguncelleme-version-strip">
                    <div className="vc-eguncelleme-version-box">
                        <span className="vc-eguncelleme-version-label">{t("Current Version", "Mevcut Sürüm", lang)}</span>
                        <span className="vc-eguncelleme-version-value">
                            {info?.currentVersion ?? currentVersionTag}
                        </span>
                    </div>
                    <span className="vc-eguncelleme-version-arrow" aria-hidden="true">→</span>
                    <div className="vc-eguncelleme-version-box vc-eguncelleme-version-box-new">
                        <span className="vc-eguncelleme-version-label">{t("New Version", "Yeni Sürüm", lang)}</span>
                        <span className="vc-eguncelleme-version-value">
                            {state.appliedVersion ?? info?.latestVersion ?? currentVersionTag}
                        </span>
                    </div>
                </div>

                {state.applying && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-info">
                        {t(
                            "Downloading update files and verifying SHA-256 checksums for every file...",
                            "Güncelleme dosyaları indiriliyor ve her dosya için SHA-256 güvenlik doğrulaması yapılıyor...",
                            lang
                        )}
                    </div>
                )}

                {readyToRestart && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-success">
                        {state.appliedCount > 0
                            ? t(
                                `${state.appliedCount} files verified and applied safely.`,
                                `${state.appliedCount} dosya doğrulandı ve güvenli biçimde uygulandı.`,
                                lang
                            )
                            : t("Update files applied.", "Güncelleme dosyaları uygulandı.", lang)}{" "}
                        {t("Restart the app to activate the new version.", "Yeni sürümün etkinleşmesi için uygulamayı yeniden başlatın.", lang)}
                    </div>
                )}

                {!readyToRestart && info && !info.canDirectUpdate && (
                    <div className="vc-eguncelleme-banner vc-eguncelleme-banner-info">
                        {t(
                            "No direct update manifest was found for this release. You can update using the installer or from the GitHub release page.",
                            "Bu sürüm için tek tıkla güncelleme manifesti bulunamadı. Kurucuyu indirerek veya GitHub sürüm sayfasından güncelleyebilirsiniz.",
                            lang
                        )}
                    </div>
                )}

                {info && (
                    <div className="vc-eguncelleme-notes-section">
                        <div className="vc-eguncelleme-notes-header">
                            <span>{t("Release Notes", "Sürüm Notları", lang)}</span>
                            {installerUrl && info.canDirectUpdate && !readyToRestart && (
                                <Button
                                    size="xs"
                                    variant="secondary"
                                    disabled={state.applying}
                                    onClick={() => void Native.openReleasePage(installerUrl)}
                                >
                                    {t("Download Installer", "Kurucuyu İndir", lang)}
                                </Button>
                            )}
                        </div>
                        <div className="vc-eguncelleme-notes-box">
                            {info.releaseNotes ? (
                                <pre className="vc-eguncelleme-notes-pre">{info.releaseNotes}</pre>
                            ) : (
                                <span className="vc-eguncelleme-notes-empty">
                                    {t("No release notes were provided for this version.", "Bu sürüm için sürüm notu paylaşılmamış.", lang)}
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
            <ErrorBoundary message={t("Failed to load the update dialog.", "Güncelleme penceresi yüklenirken bir hata oluştu.")}>
                <UpdateModalContent {...props} />
            </ErrorBoundary>
        ),
        { modalKey: UPDATE_MODAL_KEY }
    );
}

const GITHUB_TOKEN_SETTING_KEYS: ["githubToken"] = ["githubToken"];

function GithubTokenSettingsCard() {
    const lang = useEwogLanguage();
    const { githubToken: legacyToken } = settings.use(GITHUB_TOKEN_SETTING_KEYS);
    const [status, setStatus] = useState<GithubTokenStatus | null>(null);
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let alive = true;

        void (async () => {
            await migrateLegacyGithubToken();
            const current = await Native.hasGithubToken();
            if (alive) setStatus(current);
        })().catch(error => {
            logger.warn("Failed to read GitHub token status.", error);
        });

        return () => {
            alive = false;
        };
    }, []);

    async function refreshStatus() {
        const current = await Native.hasGithubToken();
        setStatus(current);
    }

    async function handleSave() {
        const trimmed = draft.trim();
        if (busy || !trimmed) return;

        setBusy(true);
        try {
            const result = await Native.setGithubToken(trimmed);
            if (!result.ok) {
                showToast({ text: result.error, variant: "critical" });
                return;
            }
            settings.store.githubToken = "";
            setDraft("");
            await refreshStatus();
            showToast({
                text: t(
                    "GitHub token encrypted and saved in OS keyring.",
                    "GitHub belirteci işletim sistemi anahtarlığına şifreli olarak kaydedildi.",
                    lang
                ),
                variant: "success"
            });
        } catch {
            showToast({
                text: t("Could not save GitHub token.", "GitHub belirteci kaydedilemedi.", lang),
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    }

    async function handleClear() {
        if (busy) return;

        setBusy(true);
        try {
            const result = await Native.clearGithubToken();
            if (!result.ok) {
                showToast({ text: result.error, variant: "critical" });
                return;
            }
            settings.store.githubToken = "";
            setDraft("");
            await refreshStatus();
            showToast({
                text: t("GitHub token cleared.", "GitHub belirteci temizlendi.", lang),
                variant: "success"
            });
        } catch {
            showToast({
                text: t("Could not clear GitHub token.", "GitHub belirteci temizlenemedi.", lang),
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    }

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "Enter" && draft.trim() && status?.available && !busy) {
            event.preventDefault();
            void handleSave();
        }
    }

    const canClear = Boolean(status?.configured || legacyToken.trim());
    const keyringUnavailable = Boolean(status && !status.available);

    let badgeLabel = t("Checking...", "Kontrol ediliyor...", lang);
    let badgeTone: "neutral" | "positive" | "danger" = "neutral";

    if (keyringUnavailable) {
        badgeLabel = t("OS keyring unavailable", "Sistem anahtarlığı kullanılamıyor", lang);
        badgeTone = "danger";
    } else if (status?.configured) {
        badgeLabel = t("Encrypted & saved in OS keyring", "İşletim sistemi anahtarlığında şifreli kayıtlı", lang);
        badgeTone = "positive";
    } else if (status) {
        badgeLabel = t("Not set", "Ayarlı değil", lang);
        badgeTone = "neutral";
    }

    return (
        <div className="vc-eguncelleme-settings-card">
            <div className="vc-eguncelleme-settings-top">
                <div className="vc-eguncelleme-settings-meta">
                    <span className="vc-eguncelleme-settings-title">
                        {t("GitHub Access Token (Optional)", "GitHub Erişim Belirteci (İsteğe Bağlı)", lang)}
                    </span>
                    <span className="vc-eguncelleme-settings-sub">
                        {t(
                            "Not needed for normal use; it only raises the GitHub API rate limit. Stored encrypted in your OS keyring.",
                            "Normal kullanımda gerekmez; yalnızca GitHub API istek limitini yükseltir. İşletim sistemi anahtarlığında şifreli saklanır.",
                            lang
                        )}
                    </span>
                </div>
                <span className={classes("vc-eguncelleme-status-pill", `vc-eguncelleme-status-${badgeTone}`)}>
                    {badgeLabel}
                </span>
            </div>

            {keyringUnavailable ? (
                <div className={classes("vc-eguncelleme-settings-status", "vc-eguncelleme-text-danger")}>
                    {t(
                        "OS secure keyring storage (safeStorage) is unavailable on this system. Enable or unlock a system keyring (such as GNOME Keyring or KWallet on Linux) to store encrypted tokens.",
                        "İşletim sistemi güvenli anahtarlığı (safeStorage) bu sistemde kullanılamıyor. Şifreli belirteç kaydetmek için sistem anahtarlığını (Linux'ta GNOME Keyring veya KWallet gibi) etkinleştirin.",
                        lang
                    )}
                    {status?.backend ? ` (${status.backend})` : ""}
                </div>
            ) : null}

            <TextInput
                type="password"
                autoComplete="off"
                value={draft}
                onChange={setDraft}
                onKeyDown={handleKeyDown}
                disabled={busy || !status?.available}
                maxLength={512}
                placeholder={status?.configured
                    ? t("Enter a new GitHub token to replace the saved one", "Kayıtlı belirteci değiştirmek için yeni GitHub belirteci gir", lang)
                    : t("ghp_... (optional)", "ghp_... (isteğe bağlı)", lang)}
                aria-label={t("GitHub Access Token", "GitHub Erişim Belirteci", lang)}
            />

            <div className="vc-eguncelleme-settings-actions">
                <Button
                    size="small"
                    variant="primary"
                    disabled={busy || !status?.available || !draft.trim()}
                    onClick={() => void handleSave()}
                >
                    {t("Save", "Kaydet", lang)}
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    disabled={busy || !canClear}
                    onClick={() => void handleClear()}
                >
                    {t("Clear", "Temizle", lang)}
                </Button>
            </div>
        </div>
    );
}

function UpdateSettingsPanel({ closePluginSettings }: { closePluginSettings(): void; }) {
    const lang = useEwogLanguage();
    const state = useUpdaterState();
    const lastCheckedLabel = formatDateTime(state.lastCheckedAt, lang);
    const readyToRestart = Boolean(state.appliedVersion);
    const hasUpdate = Boolean(state.result?.ok && state.result.hasUpdate);

    let statusText = t("Not checked yet.", "Henüz kontrol edilmedi.", lang);
    let statusTone: "neutral" | "positive" | "accent" | "danger" = "neutral";

    if (state.checking) {
        statusText = t("Checking GitHub Releases...", "GitHub Releases kontrol ediliyor...", lang);
        statusTone = "accent";
    } else if (readyToRestart) {
        statusText = t(
            `Update applied (${state.appliedVersion}). Waiting for restart.`,
            `Güncelleme uygulandı (${state.appliedVersion}). Yeniden başlatma bekleniyor.`,
            lang
        );
        statusTone = "positive";
    } else if (state.result) {
        if (!state.result.ok) {
            statusText = state.result.error;
            statusTone = "danger";
        } else if (state.result.hasUpdate) {
            statusText = t(
                `New version available: ${state.result.currentVersion} → ${state.result.latestVersion}`,
                `Yeni sürüm mevcut: ${state.result.currentVersion} → ${state.result.latestVersion}`,
                lang
            );
            statusTone = "accent";
        } else {
            statusText = t(
                `Ewog is up to date (${state.result.currentVersion}).`,
                `Ewog güncel (${state.result.currentVersion}).`,
                lang
            );
            statusTone = "positive";
        }
    }

    return (
        <div className="vc-eguncelleme-settings-card">
            <div className="vc-eguncelleme-settings-top">
                <div className="vc-eguncelleme-settings-meta">
                    <span className="vc-eguncelleme-settings-title">{t("Ewog Update Status", "Ewog Güncelleme Durumu", lang)}</span>
                    <span className="vc-eguncelleme-settings-sub">
                        {t("Current version:", "Mevcut sürüm:", lang)} <strong>{currentVersionTag}</strong>
                        {lastCheckedLabel ? ` · ${t("Last checked:", "Son kontrol:", lang)} ${lastCheckedLabel}` : ""}
                    </span>
                </div>
                <span className={classes("vc-eguncelleme-status-pill", `vc-eguncelleme-status-${statusTone}`)}>
                    {readyToRestart
                        ? t("Restart", "Yeniden Başlat", lang)
                        : hasUpdate
                            ? t("Update Available", "Güncelleme Var", lang)
                            : state.result?.ok
                                ? t("Up to Date", "Güncel", lang)
                                : state.result && !state.result.ok
                                    ? t("Error", "Hata", lang)
                                    : t("Ready", "Hazır", lang)}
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
                    {state.checking ? t("Checking...", "Denetleniyor...", lang) : t("Check for Updates Now", "Güncellemeleri Şimdi Denetle", lang)}
                </Button>

                {readyToRestart && (
                    <Button
                        size="small"
                        variant="positive"
                        onClick={() => void Native.relaunchApp()}
                    >
                        {t("Update Ready — Restart", "Güncelleme Hazır — Yeniden Başlat", lang)}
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
                        {t("Open Update Dialog", "Güncelleme Penceresini Aç", lang)}
                    </Button>
                )}
            </div>
        </div>
    );
}

export default definePlugin({
    name: "AutoUpdater",
    description: "Automatically checks GitHub Releases for Ewog updates and installs verified packages directly in the app.",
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
        void migrateLegacyGithubToken();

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
