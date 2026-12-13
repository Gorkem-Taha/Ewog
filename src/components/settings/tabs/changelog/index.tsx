import "./styles.css";

import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { Divider } from "@components/Divider";
import { ErrorCard } from "@components/ErrorCard";
import { Heading } from "@components/Heading";
import { DeleteIcon } from "@components/Icons";
import { Link } from "@components/Link";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { HashLink } from "@components/settings/tabs/updater/Components";
import { Margins } from "@utils/margins";
import { useAwaiter } from "@utils/react";
import { getRepo, UpdateLogger } from "@utils/updater";
import { Alerts, React, showToast } from "@webpack/common";

import gitHash from "~git-hash";

import {
    ChangelogEntry,
    ChangelogHistory,
    clearChangelogHistory,
    clearIndividualLog,
    formatTimestamp,
    getChangelogHistory,
    getCommitsSinceLastSeen,
    getLastRepositoryCheckHash,
    getNewPlugins,
    getNewSettings,
    getNewSettingsEntries,
    getNewSettingsSize,
    getUpdatedPlugins,
    initializeChangelog,
    saveUpdateSession,
    UpdateSession,
} from "./changelogManager";
import { NewPluginsCompact, NewPluginsSection } from "./NewPluginsSection";

function ChangelogCard({
    entry,
    repo,
    repoPending,
}: {
    entry: ChangelogEntry;
    repo: string;
    repoPending: boolean;
}) {
    const lang = useEwogLanguage();

    return (
        <Card className="vc-changelog-entry">
            <div
                style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.25em",
                }}
            >
                <div className="vc-changelog-entry-header">
                    <code className="vc-changelog-entry-hash">
                        <HashLink
                            repo={repo}
                            hash={entry.hash}
                            disabled={repoPending}
                        />
                    </code>
                    <span className="vc-changelog-entry-author">
                        {t(`by ${entry.author}`, `${entry.author} tarafından`, lang)}
                    </span>
                </div>
                <div className="vc-changelog-entry-message">
                    {entry.message}
                </div>
            </div>
        </Card>
    );
}

function UpdateLogCard({
    log,
    repo,
    repoPending,
    isExpanded,
    onToggleExpand,
    onClearLog,
}: {
    log: UpdateSession;
    repo: string;
    repoPending: boolean;
    isExpanded: boolean;
    onToggleExpand: () => void;
    onClearLog: (logId: string) => void;
}) {
    const lang = useEwogLanguage();
    const isRepositoryFetch =
        log.type === "repository_fetch" ||
        (log.type === undefined &&
            log.fromHash === log.toHash &&
            log.commits.length === 0);
    const isUpToDate = log.fromHash === log.toHash;
    const newSettingsCount = log.newSettings && getNewSettingsSize(log.newSettings) > 0
        ? getNewSettingsEntries(log.newSettings).reduce((sum, [, arr]) => sum + arr.length, 0)
        : 0;

    return (
        <Card className="vc-changelog-log">
            <div className="vc-changelog-log-header" onClick={onToggleExpand}>
                <div className="vc-changelog-log-info">
                    <div className="vc-changelog-log-title">
                        <span>
                            {isRepositoryFetch
                                ? isUpToDate
                                    ? t(
                                        `Repository check: ${log.fromHash.slice(0, 7)} (up to date)`,
                                        `Depo kontrolü: ${log.fromHash.slice(0, 7)} (güncel)`,
                                        lang
                                    )
                                    : t(
                                        `Repository check: ${log.fromHash.slice(0, 7)} → ${log.toHash.slice(0, 7)}`,
                                        `Depo kontrolü: ${log.fromHash.slice(0, 7)} → ${log.toHash.slice(0, 7)}`,
                                        lang
                                    )
                                : t(
                                    `Update: ${log.fromHash.slice(0, 7)} → ${log.toHash.slice(0, 7)}`,
                                    `Güncelleme: ${log.fromHash.slice(0, 7)} → ${log.toHash.slice(0, 7)}`,
                                    lang
                                )}
                        </span>
                        <Button
                            size="min"
                            variant="secondary"
                            className="vc-changelog-delete-button"
                            style={{
                                padding: "4px",
                                color: "var(--status-danger)",
                                opacity: 0.6,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                            }}
                            onClick={e => {
                                e.stopPropagation();
                                onClearLog(log.id);
                            }}
                        >
                            <DeleteIcon width={16} height={16} />
                        </Button>
                    </div>
                    <div className="vc-changelog-log-meta">
                        {formatTimestamp(log.timestamp)}
                        {log.commits.length > 0 &&
                            t(` • ${log.commits.length} commits available`, ` • ${log.commits.length} commit mevcut`, lang)}
                        {log.commits.length === 0 && t(" • No new commits", " • Yeni commit yok", lang)}
                        {log.newPlugins.length > 0 &&
                            t(` • ${log.newPlugins.length} new plugins`, ` • ${log.newPlugins.length} yeni eklenti`, lang)}
                        {log.updatedPlugins.length > 0 &&
                            t(` • ${log.updatedPlugins.length} updated plugins`, ` • ${log.updatedPlugins.length} güncellenen eklenti`, lang)}
                        {newSettingsCount > 0 &&
                            t(` • ${newSettingsCount} new settings`, ` • ${newSettingsCount} yeni ayar`, lang)}
                    </div>
                </div>
                <div
                    className={`vc-changelog-log-toggle ${isExpanded ? "expanded" : ""}`}
                >
                    ▼
                </div>
            </div>

            {isExpanded && (
                <div className="vc-changelog-log-content">
                    {log.newPlugins.length > 0 && (
                        <div className="vc-changelog-log-plugins">
                            <NewPluginsCompact
                                newPlugins={log.newPlugins}
                                maxDisplay={50}
                            />
                        </div>
                    )}

                    {log.updatedPlugins.length > 0 && (
                        <div className="vc-changelog-log-plugins">
                            <Heading className={Margins.bottom8}>
                                {t("Updated Plugins", "Güncellenen Eklentiler", lang)}
                            </Heading>
                            <NewPluginsCompact
                                newPlugins={log.updatedPlugins}
                                maxDisplay={50}
                            />
                        </div>
                    )}

                    {log.newSettings &&
                        getNewSettingsSize(log.newSettings) > 0 && (
                            <div className="vc-changelog-log-plugins">
                                <Heading className={Margins.bottom8}>
                                    {t("New Settings", "Yeni Ayarlar", lang)}
                                </Heading>
                                <div className="vc-changelog-new-plugins-list">
                                    {getNewSettingsEntries(log.newSettings).map(
                                        ([pluginName, settings]) =>
                                            settings.map(setting => (
                                                <span
                                                    key={`${pluginName}-${setting}`}
                                                    className="vc-changelog-new-plugin-tag"
                                                    title={t(`New setting in ${pluginName}`, `${pluginName} içinde yeni ayar`, lang)}
                                                >
                                                    {pluginName}.{setting}
                                                </span>
                                            )),
                                    )}
                                </div>
                            </div>
                        )}

                    {log.commits.length > 0 && (
                        <div className="vc-changelog-log-commits">
                            <div className="vc-changelog-log-commits-list">
                                {log.commits.map(entry => (
                                    <ChangelogCard
                                        key={entry.hash}
                                        entry={entry}
                                        repo={repo}
                                        repoPending={repoPending}
                                    />
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </Card>
    );
}

function ChangelogContent() {
    const lang = useEwogLanguage();
    const [repo, repoErr, repoPending] = useAwaiter(getRepo, {
        fallbackValue: "Loading...",
    });
    const [changelog, setChangelog] = React.useState<ChangelogEntry[]>([]);
    const [changelogHistory, setChangelogHistory] =
        React.useState<ChangelogHistory>([]);
    const [newPlugins, setNewPlugins] = React.useState<string[]>([]);
    const [updatedPlugins, setUpdatedPlugins] = React.useState<string[]>([]);
    const [isLoading, setIsLoading] = React.useState(true);
    const [error, setError] = React.useState<string | null>(null);
    const [expandedLogs, setExpandedLogs] = React.useState<Set<string>>(
        new Set(),
    );
    const [showHistory, setShowHistory] = React.useState(false);
    const [recentlyChecked, setRecentlyChecked] = React.useState(false);

    React.useEffect(() => {
        const init = async () => {
            try {
                await initializeChangelog();
                await loadChangelogHistory();
            } catch (err) {
                console.error("Failed to initialize changelog:", err);
            }
        };
        init();
    }, []);

    React.useEffect(() => {
        if (repoErr) {
            UpdateLogger.error("Failed to retrieve repo", repoErr);
            setError(t("Failed to retrieve repository information", "Depo bilgileri alınamadı", getEwogLanguage()));
        }
    }, [repoErr]);

    const loadChangelogHistory = React.useCallback(async () => {
        try {
            const history = await getChangelogHistory();
            setChangelogHistory(history);
        } catch (err) {
            console.error("Failed to load changelog history:", err);
        }
    }, []);

    const loadNewPlugins = React.useCallback(async () => {
        try {
            const newPlgs = await getNewPlugins();
            const updatedPlgs = await getUpdatedPlugins();
            setNewPlugins(newPlgs);
            setUpdatedPlugins(updatedPlgs);
        } catch (err) {
            console.error("Failed to load new plugins:", err);
        }
    }, []);

    const ensureLocalUpdateLogged = React.useCallback(async () => {
        if (repoPending || repoErr) return false;
        const repoUrl = repo;
        if (!repoUrl) return false;

        try {
            const commits = await getCommitsSinceLastSeen(repoUrl);
            if (commits.length === 0) return false;

            const newPlgs = await getNewPlugins();
            const updatedPlgs = await getUpdatedPlugins();
            const newSettings = await getNewSettings();

            await saveUpdateSession(commits, newPlgs, updatedPlgs, newSettings);

            setChangelog(commits);
            setNewPlugins(newPlgs);
            setUpdatedPlugins(updatedPlgs);
            await loadChangelogHistory();
            return true;
        } catch (err) {
            console.error("Failed to log local update:", err);
            return false;
        }
    }, [repo, repoErr, repoPending, loadChangelogHistory]);

    // check if the repository was recently refreshed
    React.useEffect(() => {
        const checkRecentStatus = async () => {
            try {
                const lastRepoCheck = await getLastRepositoryCheckHash();
                const updates = await EwogNative.updater.getUpdates();

                if (updates.ok) {
                    const currentRepoHash =
                        updates.value.length > 0
                            ? updates.value[0].hash
                            : gitHash;
                    setRecentlyChecked(lastRepoCheck === currentRepoHash);
                }
            } catch (err) {
                // ignore errors (hopefully there are none lol)
                setRecentlyChecked(false);
            }
        };

        if (!repoPending && !repoErr) {
            checkRecentStatus();
        }
    }, [repoPending, repoErr]);

    const fetchChangelog = React.useCallback(async () => {
        if (repoPending || repoErr) return;

        setIsLoading(true);
        setError(null);

        try {
            // check if the repository was recently refreshed and that nothing has changed
            const updates = await EwogNative.updater.getUpdates();
            const lastRepoCheck = await getLastRepositoryCheckHash();
            const currentRepoHash =
                updates.ok && updates.value.length > 0
                    ? updates.value[0].hash
                    : gitHash;

            // If repository state hasn't changed since last check
            if (lastRepoCheck === currentRepoHash) {
                setIsLoading(false);
                setRecentlyChecked(true);
                const logged = await ensureLocalUpdateLogged();
                if (!logged) {
                    setChangelog([]);
                    showToast({
                        text: t("Already up to date with repository", "Depo ile zaten güncel", getEwogLanguage()),
                        position: "bottom"
                    });
                }
                return;
            }

            if (updates.ok && updates.value) {
                if (updates.value.length > 0) {
                    setChangelog(updates.value);

                    const newPlgs = await getNewPlugins();
                    const updatedPlgs = await getUpdatedPlugins();
                    const newSettings = await getNewSettings();
                    setNewPlugins(newPlgs);
                    setUpdatedPlugins(updatedPlgs);

                    await saveUpdateSession(
                        updates.value,
                        newPlgs,
                        updatedPlgs,
                        newSettings,
                        true,
                    );
                    await loadChangelogHistory();
                    setRecentlyChecked(true);

                    showToast({
                        text: t(
                            `Found ${updates.value.length} commit${updates.value.length === 1 ? "" : "s"} from repository`,
                            `Depodan ${updates.value.length} commit bulundu`,
                            getEwogLanguage()
                        ),
                        variant: "success",
                        position: "bottom"
                    });
                } else {
                    const logged = await ensureLocalUpdateLogged();
                    setRecentlyChecked(true);
                    const currentLang = getEwogLanguage();
                    showToast({
                        text: logged
                            ? t("Logged commits from your latest update", "Son güncellemenizdeki commit'ler kaydedildi", currentLang)
                            : t("Repository is up to date with your local copy", "Depo yerel kopyanızla güncel", currentLang),
                        variant: logged ? "success" : "default",
                        position: "bottom"
                    });
                    if (!logged) {
                        setChangelog([]);
                    }
                }
            } else if (!updates.ok) {
                throw new Error(
                    updates.error?.message || t("Failed to fetch from repository", "Depodan veriler alınamadı", getEwogLanguage()),
                );
            }
        } catch (err: any) {
            UpdateLogger.error("Failed to fetch commits from repository", err);
            const currentLang = getEwogLanguage();
            const errorMessage =
                err?.message ||
                t("Failed to connect to repository. Check your internet connection.", "Depoya bağlanılamadı. İnternet bağlantınızı kontrol edin.", currentLang);
            setError(errorMessage);

            // funny little error toast hopefully doesn't happen!
            showToast({
                text: t("Could not fetch commits from repository", "Depodan commit'ler alınamadı", currentLang),
                variant: "critical",
                position: "bottom"
            });
        } finally {
            setIsLoading(false);
        }
    }, [repoPending, repoErr, loadNewPlugins, loadChangelogHistory]);

    React.useEffect(() => {
        const loadInitialData = async () => {
            if (!repoPending && !repoErr) {
                await loadNewPlugins();
                const logged = await ensureLocalUpdateLogged();
                if (!logged) {
                    await fetchChangelog();
                } else {
                    setIsLoading(false);
                }
            } else if (!repoPending) {
                // perseverance
                await loadNewPlugins();
                setIsLoading(false);
            }
        };
        loadInitialData();
    }, [
        repoPending,
        repoErr,
        fetchChangelog,
        loadNewPlugins,
        ensureLocalUpdateLogged,
    ]);

    const toggleLogExpanded = (logId: string) => {
        const newExpanded = new Set(expandedLogs);
        if (newExpanded.has(logId)) {
            newExpanded.delete(logId);
        } else {
            newExpanded.add(logId);
        }
        setExpandedLogs(newExpanded);
    };

    const hasCurrentChanges =
        changelog.length > 0 ||
        newPlugins.length > 0 ||
        updatedPlugins.length > 0;

    return (
        <>
            <Heading className={Margins.top16}>{t("Fetch Changes", "Değişiklikleri Getir", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Check the repository for new commits, plugin updates, and code changes. This will compare your current version with the latest available and show you what's new.",
                    "Yeni commit'ler, eklenti güncellemeleri ve kod değişiklikleri için depoyu kontrol edin. Bu işlem mevcut sürümünüzü en son sürümle karşılaştırır ve yenilikleri gösterir.",
                    lang
                )}
            </Paragraph>

            <div className="vc-changelog-controls">
                <Button
                    size="small"
                    disabled={isLoading || repoPending || !!repoErr}
                    onClick={fetchChangelog}
                    variant={recentlyChecked ? "positive" : "primary"}
                >
                    {isLoading
                        ? t("Loading...", "Yükleniyor...", lang)
                        : recentlyChecked
                            ? t("Repository Up to Date", "Depo Güncel", lang)
                            : t("Fetch from Repository", "Depodan Getir", lang)}
                </Button>

                {changelogHistory.length > 0 && (
                    <>
                        <Button
                            size="small"
                            variant={showHistory ? "primary" : "secondary"}
                            onClick={() => setShowHistory(!showHistory)}
                            style={{ marginLeft: "8px" }}
                        >
                            {showHistory ? t("Hide Logs", "Kayıtları Gizle", lang) : t("Show Logs", "Kayıtları Göster", lang)}
                        </Button>
                        <Button
                            size="small"
                            variant="dangerPrimary"
                            onClick={() => {
                                const currentLang = getEwogLanguage();
                                Alerts.show({
                                    title: t("Clear All Logs", "Tüm Kayıtları Temizle", currentLang),
                                    body: t("Are you sure you would like to clear all logs? This can't be undone.", "Tüm kayıtları temizlemek istediğinizden emin misiniz? Bu işlem geri alınamaz.", currentLang),
                                    confirmText: t("Clear All", "Tümünü Temizle", currentLang),
                                    confirmColor: "danger",
                                    cancelText: t("Cancel", "İptal", currentLang),
                                    onConfirm: async () => {
                                        await clearChangelogHistory();
                                        await loadChangelogHistory();
                                        setShowHistory(false);
                                        showToast({
                                            text: t("All logs have been cleared", "Tüm kayıtlar temizlendi", getEwogLanguage()),
                                            variant: "success",
                                            position: "bottom"
                                        });
                                    },
                                });
                            }}
                            style={{ marginLeft: "8px" }}
                        >
                            {t("Clear All Logs", "Tüm Kayıtları Temizle", lang)}
                        </Button>
                    </>
                )}
            </div>

            {error && (
                <ErrorCard style={{ padding: "1em", marginTop: "1em" }}>
                    <Paragraph>{error}</Paragraph>
                    <Paragraph color="text-subtle" style={{ marginTop: "0.5em" }}>
                        {t("Make sure you have an internet connection and try again.", "İnternet bağlantınız olduğundan emin olun ve tekrar deneyin.", lang)}
                    </Paragraph>
                </ErrorCard>
            )}

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>{t("Repository", "Depo", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>
                {t("This is the GitHub repository where Ewog fetches updates from.", "Ewog'un güncellemeleri aldığı GitHub deposudur.", lang)}
            </Paragraph>
            <Paragraph color="text-subtle">
                {repoPending ? (
                    t("Loading...", "Yükleniyor...", lang)
                ) : repoErr ? (
                    t("Failed to retrieve - check console", "Alınamadı - konsolu kontrol edin", lang)
                ) : (
                    <Link href={repo}>
                        {repo.split("/").slice(-2).join("/")}
                    </Link>
                )}
                {" "}(<HashLink repo={repo} hash={gitHash} disabled={repoPending} />)
            </Paragraph>

            {hasCurrentChanges && (
                <>
                    <Divider className={Margins.top20} />

                    <Heading className={Margins.top20}>{t("Recent Changes", "Son Değişiklikler", lang)}</Heading>
                    <Paragraph className={Margins.bottom16}>
                        {t(
                            "These are the new commits and plugin updates since your last version. You can see what features were added, bugs were fixed, and which plugins received updates.",
                            "Bunlar son sürümünüzden bu yana eklenen yeni commit'ler ve eklenti güncellemeleridir. Hangi özelliklerin eklendiğini, hangi hataların giderildiğini ve hangi eklentilerin güncellendiğini görebilirsiniz.",
                            lang
                        )}
                    </Paragraph>

                    {newPlugins.length > 0 && (
                        <div className={Margins.bottom16}>
                            <NewPluginsSection
                                newPlugins={newPlugins}
                                onPluginToggle={() => { }}
                            />
                        </div>
                    )}

                    {updatedPlugins.length > 0 && (
                        <div className={Margins.bottom16}>
                            <Heading className={Margins.bottom8}>
                                {t(`Updated Plugins (${updatedPlugins.length})`, `Güncellenen Eklentiler (${updatedPlugins.length})`, lang)}
                            </Heading>
                            <NewPluginsCompact newPlugins={updatedPlugins} />
                        </div>
                    )}

                    {changelog.length > 0 && (
                        <div>
                            <Heading className={Margins.bottom8}>
                                {t(
                                    `Code Changes (${changelog.length} ${changelog.length === 1 ? "commit" : "commits"})`,
                                    `Kod Değişiklikleri (${changelog.length} commit)`,
                                    lang
                                )}
                            </Heading>
                            <div className="vc-changelog-commits-list">
                                {changelog.map(entry => (
                                    <ChangelogCard
                                        key={entry.hash}
                                        entry={entry}
                                        repo={repo}
                                        repoPending={repoPending}
                                    />
                                ))}
                            </div>
                        </div>
                    )}
                </>
            )}

            {!hasCurrentChanges && !isLoading && !error && (
                <>
                    <Divider className={Margins.top20} />
                    <Heading className={Margins.top20}>{t("Recent Changes", "Son Değişiklikler", lang)}</Heading>
                    <Paragraph color="text-subtle">
                        {t(
                            'No commits available ahead of your current version. Click "Fetch from Repository" to check for new changes.',
                            'Mevcut sürümünüzün ilerisinde commit bulunmuyor. Yeni değişiklikleri kontrol etmek için "Depodan Getir" düğmesine tıklayın.',
                            lang
                        )}
                    </Paragraph>
                </>
            )}

            {showHistory && changelogHistory.length > 0 && (
                <>
                    <Divider className={Margins.top20} />

                    <Heading className={Margins.top20}>
                        {t(
                            `Update Logs (${changelogHistory.length} ${changelogHistory.length === 1 ? "log" : "logs"})`,
                            `Güncelleme Kayıtları (${changelogHistory.length} kayıt)`,
                            lang
                        )}
                    </Heading>
                    <Paragraph className={Margins.bottom16}>
                        {t(
                            "A history of your previous update sessions with their commit history and plugin changes. Click on a log to expand it and see the details.",
                            "Önceki güncelleme oturumlarınızın commit geçmişi ve eklenti değişiklikleriyle birlikte bir dökümü. Ayrıntıları görmek için bir kayda tıklayıp genişletin.",
                            lang
                        )}
                    </Paragraph>

                    <div className="vc-changelog-history-list">
                        {changelogHistory.map(log => (
                            <UpdateLogCard
                                key={log.id}
                                log={log}
                                repo={repo}
                                repoPending={repoPending}
                                isExpanded={expandedLogs.has(log.id)}
                                onToggleExpand={() => toggleLogExpanded(log.id)}
                                onClearLog={logId => {
                                    const currentLang = getEwogLanguage();
                                    Alerts.show({
                                        title: t("Clear Log", "Kaydı Temizle", currentLang),
                                        body: t("Are you sure you would like to clear this log? This can't be undone.", "Bu kaydı temizlemek istediğinizden emin misiniz? Bu işlem geri alınamaz.", currentLang),
                                        confirmText: t("Clear Log", "Kaydı Temizle", currentLang),
                                        confirmColor: "danger",
                                        cancelText: t("Cancel", "İptal", currentLang),
                                        onConfirm: async () => {
                                            await clearIndividualLog(logId);
                                            await loadChangelogHistory();
                                            setExpandedLogs(
                                                new Set(
                                                    Array.from(expandedLogs).filter(id => id !== logId),
                                                ),
                                            );
                                            showToast({
                                                text: t("Log has been cleared", "Kayıt temizlendi", getEwogLanguage()),
                                                variant: "success",
                                                position: "bottom"
                                            });
                                        },
                                    });
                                }}
                            />
                        ))}
                    </div>
                </>
            )}
        </>
    );
}

function ChangelogTab() {
    return (
        <SettingsTab>
            <ChangelogContent />
        </SettingsTab>
    );
}

export default wrapTab(ChangelogTab, "Changelog");
