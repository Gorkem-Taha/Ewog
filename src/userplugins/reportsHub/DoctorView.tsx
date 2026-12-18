import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { type FaultPhase, getPluginFaults, type PluginFault } from "@api/PluginHealth";
import { isPluginEnabled, plugins } from "@api/PluginManager";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { IS_LINUX, IS_MAC, IS_WINDOWS } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { Alerts, moment, React, showToast, useCallback, useMemo, useState } from "@webpack/common";
import { patches } from "@webpack/patcher";

import { PaneHeader } from "./PaneHeader";

const cl = classNameFactory("vc-einbox-");

interface PerformanceMemoryInfo {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
}

interface PerformanceWithMemory extends Performance {
    memory?: PerformanceMemoryInfo;
}

interface HeapSnapshot {
    usedBytes: number;
    totalBytes: number;
    limitBytes: number;
    percent: number;
}

interface PendingPatchGroup {
    plugin: string;
    totalCount: number;
    allFlagCount: number;
    hasPatchFault: boolean;
}

interface SelectorSpec {
    id: string;
    selector: string;
    labelEn: string;
    labelTr: string;
    critical: boolean;
    okHintEn: string;
    okHintTr: string;
    missingHintEn: string;
    missingHintTr: string;
}

interface SelectorCheckResult {
    spec: SelectorSpec;
    count: number;
    found: boolean;
}

type OverallHealth = "healthy" | "warnings" | "issues";

interface DiagnosticSnapshot {
    checkedAt: number;
    ewogVersion: string;
    buildTimestamp: number | null;
    clientFlavor: string;
    discordBuild: string;
    releaseChannel: string;
    platform: string;
    electronVersion: string | null;
    chromiumVersion: string | null;
    enabledPlugins: number;
    totalPlugins: number;
    heap: HeapSnapshot | null;
    faults: PluginFault[];
    patchFaultCount: number;
    totalFaultEvents: number;
    faultyPluginCount: number;
    pendingPatchTotal: number;
    pendingAllPatchCount: number;
    pendingPatchGroups: PendingPatchGroup[];
    selectorChecks: SelectorCheckResult[];
    criticalSelectorsMissing: number;
    overall: OverallHealth;
}

const SELECTOR_SPECS: readonly SelectorSpec[] = [
    {
        id: "window-chrome",
        selector: '[data-window-chrome="true"]',
        labelEn: "Discord Window Chrome Anchor",
        labelTr: "Discord Pencere Çerçevesi Kökü",
        critical: !IS_WEB,
        okHintEn: "Root window chrome attribute is active.",
        okHintTr: "Ana pencere çerçevesi özniteliği aktif.",
        missingHintEn: "Not found in DOM (normal on browser web builds; unexpected on desktop).",
        missingHintTr: "DOM içinde bulunamadı (web sürümünde normal; masaüstünde beklenmedik)."
    },
    {
        id: "sidebar",
        selector: '[class*="sidebar_"]',
        labelEn: "Channel / DM Sidebar Container",
        labelTr: "Kanal / DM Kenar Çubuğu",
        critical: true,
        okHintEn: "Sidebar container anchor detected.",
        okHintTr: "Kenar çubuğu kapsayıcısı algılandı.",
        missingHintEn: "Sidebar anchor missing — a Discord layout change may have renamed this class.",
        missingHintTr: "Kenar çubuğu bulunamadı — bir Discord arayüz güncellemesi sınıf adını değiştirmiş olabilir."
    },
    {
        id: "chat-content",
        selector: '[class*="chatContent_"]',
        labelEn: "Chat Content Area",
        labelTr: "Sohbet İçerik Alanı",
        critical: false,
        okHintEn: "Main chat pane anchor is mounted.",
        okHintTr: "Ana sohbet paneli bağlantısı aktif.",
        missingHintEn: "Not currently mounted while viewing ReportsHub (normal outside a channel).",
        missingHintTr: "ReportsHub açıkken DOM'da olmaması normaldir (yalnızca sohbet kanalında yüklenir)."
    },
    {
        id: "members-wrap",
        selector: '[class*="membersWrap_"]',
        labelEn: "Server Member List Container",
        labelTr: "Sunucu Üye Listesi Alanı",
        critical: false,
        okHintEn: "Member list container is mounted.",
        okHintTr: "Üye listesi kapsayıcısı aktif.",
        missingHintEn: "Not currently mounted (only present inside a server channel with member list visible).",
        missingHintTr: "Şu an DOM'da değil (yalnızca üye listesi açık bir sunucu kanalında görünür)."
    },
    {
        id: "fix-discord-css",
        selector: "#vc-fix-discord-css",
        labelEn: "Ewog Core CSS Fix Style Tag",
        labelTr: "Ewog Temel CSS Düzeltme Etiketi",
        critical: true,
        okHintEn: "Core compatibility stylesheet is injected.",
        okHintTr: "Temel uyumluluk stil etiketi başarıyla enjekte edilmiş.",
        missingHintEn: "Core style tag missing — core CSS fixes may not be active.",
        missingHintTr: "Temel stil etiketi bulunamadı — çekirdek CSS düzeltmeleri etkin olmayabilir."
    }
];

const PHASE_META: Record<FaultPhase, readonly [en: string, tr: string, severity: "danger" | "warn"]> = {
    patch: ["Patch", "Yama", "danger"],
    start: ["Start", "Başlatma", "danger"],
    stop: ["Stop", "Durdurma", "warn"],
    event: ["Event", "Olay", "warn"],
    command: ["Command", "Komut", "warn"],
    runtime: ["Runtime", "Çalışma Zamanı", "danger"]
};

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function detectPlatform(): string {
    if (IS_WINDOWS) return "Windows";
    if (IS_MAC) return "macOS";
    if (IS_LINUX) return "Linux";
    return "Unknown";
}

function detectClientFlavor(): string {
    if (typeof IS_EWOG_DESKTOP !== "undefined" && IS_EWOG_DESKTOP) return "Ewog Desktop";
    if (typeof IS_VESKTOP !== "undefined" && IS_VESKTOP) return "Vesktop";
    if (typeof IS_DISCORD_DESKTOP !== "undefined" && IS_DISCORD_DESKTOP) return "Discord Desktop";
    if (typeof IS_WEB !== "undefined" && IS_WEB) return "Web";
    return "Desktop";
}

function parseEngineVersions(): { electron: string | null; chromium: string | null; } {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const electronMatch = /Electron\/([\d.]+)/i.exec(ua);
    const chromeMatch = /(?:Chrome|Chromium)\/([\d.]+)/i.exec(ua);
    return {
        electron: electronMatch?.[1] ?? null,
        chromium: chromeMatch?.[1] ?? null
    };
}

function readDiscordBuild(): { buildNumber: string; releaseChannel: string; } {
    const env = typeof window !== "undefined"
        ? window.GLOBAL_ENV as { BUILD_NUMBER?: string | number; RELEASE_CHANNEL?: string; } | undefined
        : undefined;
    const rawBuild = env?.BUILD_NUMBER;
    const buildNumber = rawBuild != null && String(rawBuild).trim() ? String(rawBuild).trim() : "unknown";
    const rawChannel = env?.RELEASE_CHANNEL;
    const releaseChannel = typeof rawChannel === "string" && rawChannel.trim() ? rawChannel.trim() : "unknown";
    return { buildNumber, releaseChannel };
}

function readHeapSnapshot(): HeapSnapshot | null {
    if (typeof performance === "undefined") return null;
    const mem = (performance as PerformanceWithMemory).memory;
    if (!mem || !Number.isFinite(mem.jsHeapSizeLimit) || mem.jsHeapSizeLimit <= 0) return null;
    const percent = Math.min(100, Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100));
    return {
        usedBytes: mem.usedJSHeapSize,
        totalBytes: mem.totalJSHeapSize,
        limitBytes: mem.jsHeapSizeLimit,
        percent
    };
}

function runSelectorProbes(): SelectorCheckResult[] {
    if (typeof document === "undefined") {
        return SELECTOR_SPECS.map(spec => ({ spec, count: 0, found: false }));
    }
    return SELECTOR_SPECS.map(spec => {
        try {
            const count = document.querySelectorAll(spec.selector).length;
            return { spec, count, found: count > 0 };
        } catch {
            return { spec, count: 0, found: false };
        }
    });
}

function collectDiagnostics(): DiagnosticSnapshot {
    const checkedAt = Date.now();
    const ewogVersion = typeof VERSION !== "undefined" && VERSION ? VERSION : "unknown";
    const buildTimestamp = typeof BUILD_TIMESTAMP !== "undefined" && Number.isFinite(BUILD_TIMESTAMP)
        ? BUILD_TIMESTAMP
        : null;
    const clientFlavor = detectClientFlavor();
    const { buildNumber: discordBuild, releaseChannel } = readDiscordBuild();
    const platform = detectPlatform();
    const { electron: electronVersion, chromium: chromiumVersion } = parseEngineVersions();

    const pluginNames = Object.keys(plugins);
    let enabledPlugins = 0;
    for (const name of pluginNames) {
        if (isPluginEnabled(name)) enabledPlugins++;
    }

    const heap = readHeapSnapshot();
    const faults = getPluginFaults();
    const patchFaultPlugins = new Set<string>();
    const faultyPlugins = new Set<string>();
    let totalFaultEvents = 0;
    let patchFaultCount = 0;

    for (const fault of faults) {
        totalFaultEvents += fault.count;
        faultyPlugins.add(fault.plugin);
        if (fault.phase === "patch") {
            patchFaultCount += fault.count;
            patchFaultPlugins.add(fault.plugin);
        }
    }

    const groupMap = new Map<string, PendingPatchGroup>();
    let pendingAllPatchCount = 0;
    for (const patch of patches) {
        const pluginName = patch.plugin || "Unknown";
        let group = groupMap.get(pluginName);
        if (!group) {
            group = {
                plugin: pluginName,
                totalCount: 0,
                allFlagCount: 0,
                hasPatchFault: patchFaultPlugins.has(pluginName)
            };
            groupMap.set(pluginName, group);
        }
        group.totalCount++;
        if (patch.all) {
            group.allFlagCount++;
            pendingAllPatchCount++;
        }
    }

    const pendingPatchGroups = [...groupMap.values()].sort(
        (a, b) => Number(b.hasPatchFault) - Number(a.hasPatchFault) || b.totalCount - a.totalCount || a.plugin.localeCompare(b.plugin)
    );

    const selectorChecks = runSelectorProbes();
    const criticalSelectorsMissing = selectorChecks.filter(item => item.spec.critical && !item.found).length;

    let overall: OverallHealth = "healthy";
    if (faults.length > 0) {
        overall = "issues";
    } else if (criticalSelectorsMissing > 0 || (heap !== null && heap.percent >= 85)) {
        overall = "warnings";
    }

    return {
        checkedAt,
        ewogVersion,
        buildTimestamp,
        clientFlavor,
        discordBuild,
        releaseChannel,
        platform,
        electronVersion,
        chromiumVersion,
        enabledPlugins,
        totalPlugins: pluginNames.length,
        heap,
        faults,
        patchFaultCount,
        totalFaultEvents,
        faultyPluginCount: faultyPlugins.size,
        pendingPatchTotal: patches.length,
        pendingAllPatchCount,
        pendingPatchGroups,
        selectorChecks,
        criticalSelectorsMissing,
        overall
    };
}

function overallLabel(status: OverallHealth, lang: EwogLanguage): string {
    switch (status) {
        case "healthy":
            return t("Healthy", "Sağlıklı", lang);
        case "warnings":
            return t("Warnings", "Uyarılar", lang);
        case "issues":
            return t("Issues Detected", "Sorun Tespit Edildi", lang);
    }
}

function buildSanitizedReport(snapshot: DiagnosticSnapshot): string {
    const engineParts: string[] = [];
    if (snapshot.electronVersion) engineParts.push(`Electron ${snapshot.electronVersion}`);
    if (snapshot.chromiumVersion) engineParts.push(`Chromium ${snapshot.chromiumVersion}`);
    const engineSummary = engineParts.length > 0 ? engineParts.join(" / ") : "Unknown";

    const heapSummary = snapshot.heap
        ? `${formatBytes(snapshot.heap.usedBytes)} / ${formatBytes(snapshot.heap.limitBytes)} (${snapshot.heap.percent}%)`
        : "Unavailable";

    const healthText = snapshot.overall === "healthy"
        ? "Healthy"
        : snapshot.overall === "warnings"
            ? "Warnings"
            : "Issues Detected";

    const lines: string[] = [
        "### Ewog Doctor — Sanitized Diagnostics",
        `- **Generated (UTC):** ${new Date(snapshot.checkedAt).toISOString()}`,
        `- **Overall Health:** ${healthText}`,
        `- **Ewog Version:** v${snapshot.ewogVersion} (${snapshot.clientFlavor})`,
        `- **Discord Build:** #${snapshot.discordBuild} (${snapshot.releaseChannel})`,
        `- **OS / Engine:** ${snapshot.platform} · ${engineSummary}`,
        `- **Active Plugins:** ${snapshot.enabledPlugins} / ${snapshot.totalPlugins}`,
        `- **JS Heap Memory:** ${heapSummary}`,
        `- **Pending / Lazy Patches:** ${snapshot.pendingPatchTotal} across ${snapshot.pendingPatchGroups.length} plugins (${snapshot.pendingAllPatchCount} multi-module)`,
        "",
        "#### Runtime Plugin Faults"
    ];

    if (snapshot.faults.length === 0) {
        lines.push("- None (0 runtime faults recorded in this session)");
    } else {
        for (const fault of snapshot.faults) {
            lines.push(`- \`${fault.plugin}\` [${fault.phase}] ×${fault.count}`);
        }
    }

    lines.push("", "#### DOM & CSS Selector Health Check");
    for (const check of snapshot.selectorChecks) {
        const tag = check.found
            ? "OK"
            : check.spec.critical
                ? "MISSING (critical)"
                : "NOT MOUNTED (route-scoped)";
        lines.push(`- [${tag}] \`${check.spec.selector}\` (${check.count} matches)`);
    }

    lines.push("", "_Privacy check: Contains zero tokens, user IDs, usernames, server/DM names, or local file paths._");
    return lines.join("\n");
}

function DoctorViewInner() {
    const lang = useEwogLanguage();
    const [snapshot, setSnapshot] = useState<DiagnosticSnapshot>(() => collectDiagnostics());
    const [showAllPending, setShowAllPending] = useState(false);
    const [showExportPreview, setShowExportPreview] = useState(false);

    const handleRerun = useCallback(() => {
        const next = collectDiagnostics();
        setSnapshot(next);
        showToast({
            text: t("Diagnostics refreshed.", "Tanılama kontrolleri yenilendi.", lang),
            variant: "success"
        });
    }, [lang]);

    const sanitizedReport = useMemo(() => buildSanitizedReport(snapshot), [snapshot]);

    const handleCopyDiagnostics = useCallback(() => {
        void copyWithToast(
            sanitizedReport,
            t("Sanitized diagnostics copied to clipboard.", "Arındırılmış tanılama raporu panoya kopyalandı.", lang)
        );
    }, [sanitizedReport, lang]);

    const handleReloadClient = useCallback(() => {
        Alerts.show({
            title: t("Reload Discord Client?", "Discord İstemcisi Yeniden Yüklensin mi?", lang),
            body: t(
                "This reloads the Discord window immediately (equivalent to Ctrl+R). Active voice calls may reconnect.",
                "Bu işlem Discord penceresini hemen yeniden yükler (Ctrl+R ile aynıdır). Aktif sesli aramalar yeniden bağlanabilir.",
                lang
            ),
            confirmText: t("Reload Now", "Şimdi Yeniden Yükle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => location.reload()
        });
    }, [lang]);

    const checkedTimeLabel = moment(snapshot.checkedAt).format("HH:mm:ss");
    const statusText = overallLabel(snapshot.overall, lang);
    const foundSelectorCount = snapshot.selectorChecks.filter(c => c.found).length;

    const heapToneClass = snapshot.heap && snapshot.heap.percent >= 85
        ? "doc-bar-danger"
        : snapshot.heap && snapshot.heap.percent >= 65
            ? "doc-bar-warn"
            : "doc-bar-ok";

    const engineSubtitle = useMemo(() => {
        const parts: string[] = [];
        if (snapshot.electronVersion) parts.push(`Electron ${snapshot.electronVersion}`);
        if (snapshot.chromiumVersion) parts.push(`Chromium ${snapshot.chromiumVersion}`);
        return parts.length > 0 ? parts.join(" · ") : t("Browser engine", "Tarayıcı motoru", lang);
    }, [snapshot.electronVersion, snapshot.chromiumVersion, lang]);

    const buildDateSubtitle = useMemo(() => {
        if (!snapshot.buildTimestamp) return snapshot.clientFlavor;
        const formatted = moment(snapshot.buildTimestamp).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY");
        return `${snapshot.clientFlavor} · ${formatted}`;
    }, [snapshot.buildTimestamp, snapshot.clientFlavor, lang]);

    const visiblePendingGroups = showAllPending
        ? snapshot.pendingPatchGroups
        : snapshot.pendingPatchGroups.slice(0, 12);

    return (
        <div className={cl("doc-page")}>
            <PaneHeader
                icon="🩺"
                color="#10b981"
                title={t("Ewog Doctor", "Ewog Doktoru", lang)}
                subtitle={t(
                    `${statusText} · Checked ${checkedTimeLabel}`,
                    `${statusText} · Son kontrol ${checkedTimeLabel}`,
                    lang
                )}
            >
                <span className={cl("doc-status-pill", `doc-status-${snapshot.overall}`)}>
                    <span className={cl("doc-status-dot")} />
                    {statusText}
                </span>
                <Button size="small" variant="secondary" onClick={handleRerun}>
                    {t("Re-run Diagnostics", "Tanılamayı Yeniden Çalıştır", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("doc-scroll")}>
                {/* Section 1: System & Client Health Summary Cards */}
                <section className={cl("doc-hero", `doc-hero-${snapshot.overall}`)}>
                    <div className={cl("doc-hero-main")}>
                        <div className={cl("doc-hero-top")}>
                            <span className={cl("doc-status-pill", `doc-status-${snapshot.overall}`)}>
                                <span className={cl("doc-status-dot")} />
                                {statusText}
                            </span>
                            <span className={cl("doc-hero-time")}>
                                {t(`Last scanned at ${checkedTimeLabel}`, `Son tarama: ${checkedTimeLabel}`, lang)}
                            </span>
                        </div>
                        <p className={cl("doc-hero-desc")}>
                            {snapshot.overall === "healthy"
                                ? t(
                                    "All core Ewog checks look healthy. Zero runtime plugin faults have been recorded in this session.",
                                    "Tüm temel Ewog kontrolleri sağlıklı görünüyor. Bu oturumda hiçbir eklenti hatası kaydedilmedi.",
                                    lang
                                )
                                : snapshot.overall === "warnings"
                                    ? t(
                                        "Zero plugin faults recorded, but a critical DOM/CSS anchor or memory threshold needs attention.",
                                        "Eklenti hatası kaydedilmedi ancak kritik bir DOM/CSS bağlantısı veya bellek eşiği kontrol gerektiriyor.",
                                        lang
                                    )
                                    : t(
                                        `${snapshot.totalFaultEvents} runtime fault(s) detected across ${snapshot.faultyPluginCount} plugin(s). Review the faults list below or copy a sanitized report.`,
                                        `${snapshot.faultyPluginCount} eklentide toplam ${snapshot.totalFaultEvents} çalışma zamanı hatası tespit edildi. Aşağıdaki listeyi inceleyin veya arındırılmış rapor kopyalayın.`,
                                        lang
                                    )}
                        </p>
                    </div>
                    <div className={cl("doc-hero-actions")}>
                        <Button size="small" variant="primary" onClick={handleCopyDiagnostics}>
                            {t("Copy Sanitized Diagnostics", "Arındırılmış Tanılamayı Kopyala", lang)}
                        </Button>
                        <Button size="small" variant="secondary" onClick={handleRerun}>
                            {t("Re-run Diagnostics", "Yeniden Tara", lang)}
                        </Button>
                    </div>
                </section>

                <section className={cl("doc-summary-grid")}>
                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("Ewog Version", "Ewog Sürümü", lang)}</span>
                        <strong className={cl("doc-stat-value")}>v{snapshot.ewogVersion}</strong>
                        <span className={cl("doc-stat-sub")}>{buildDateSubtitle}</span>
                    </div>

                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("Discord Build", "Discord Yapı No", lang)}</span>
                        <strong className={cl("doc-stat-value")}>
                            {snapshot.discordBuild !== "unknown" ? `#${snapshot.discordBuild}` : t("Unknown", "Bilinmiyor", lang)}
                        </strong>
                        <span className={cl("doc-stat-sub")}>
                            {t("Channel:", "Kanal:", lang)} {snapshot.releaseChannel.toUpperCase()}
                        </span>
                    </div>

                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("Platform & Engine", "Platform ve Motor", lang)}</span>
                        <strong className={cl("doc-stat-value")}>{snapshot.platform}</strong>
                        <span className={cl("doc-stat-sub")} title={engineSubtitle}>{engineSubtitle}</span>
                    </div>

                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("Active Plugins", "Aktif Eklentiler", lang)}</span>
                        <strong className={cl("doc-stat-value")}>
                            {snapshot.enabledPlugins} <span className={cl("doc-stat-dim")}>/ {snapshot.totalPlugins}</span>
                        </strong>
                        <span className={cl("doc-stat-sub")}>
                            {snapshot.faultyPluginCount > 0
                                ? t(`${snapshot.faultyPluginCount} with recorded faults`, `${snapshot.faultyPluginCount} eklentide hata kaydı`, lang)
                                : t("No plugin faults recorded", "Hata kaydı olan eklenti yok", lang)}
                        </span>
                    </div>

                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("JS Heap Memory", "JS Yığın Belleği", lang)}</span>
                        <strong className={cl("doc-stat-value")}>
                            {snapshot.heap ? formatBytes(snapshot.heap.usedBytes) : t("N/A", "Yok", lang)}
                        </strong>
                        {snapshot.heap ? (
                            <div className={cl("doc-mini-bar")}>
                                <div
                                    className={cl("doc-mini-bar-fill", heapToneClass)}
                                    style={{ width: `${Math.max(3, snapshot.heap.percent)}%` }}
                                />
                            </div>
                        ) : null}
                        <span className={cl("doc-stat-sub")}>
                            {snapshot.heap
                                ? t(
                                    `${snapshot.heap.percent}% of ${formatBytes(snapshot.heap.limitBytes)} limit`,
                                    `${formatBytes(snapshot.heap.limitBytes)} sınırının %${snapshot.heap.percent}'i`,
                                    lang
                                )
                                : t("performance.memory unavailable", "performance.memory desteklenmiyor", lang)}
                        </span>
                    </div>

                    <div className={cl("doc-stat-card")}>
                        <span className={cl("doc-stat-label")}>{t("Selector & Fault Check", "Seçici ve Hata Özeti", lang)}</span>
                        <strong className={cl("doc-stat-value")}>
                            {foundSelectorCount} <span className={cl("doc-stat-dim")}>/ {snapshot.selectorChecks.length}</span>
                        </strong>
                        <span className={cl("doc-stat-sub")}>
                            {snapshot.criticalSelectorsMissing > 0
                                ? t(`${snapshot.criticalSelectorsMissing} critical missing`, `${snapshot.criticalSelectorsMissing} kritik seçici eksik`, lang)
                                : t("All critical anchors present", "Tüm kritik bağlantılar mevcut", lang)}
                        </span>
                    </div>
                </section>

                {/* Section 2: Runtime Plugin Faults */}
                <section className={cl("doc-section")}>
                    <div className={cl("doc-section-head")}>
                        <div>
                            <h3 className={cl("doc-section-title")}>
                                {t("Runtime Plugin Faults", "Çalışma Zamanı Eklenti Hataları", lang)}
                            </h3>
                            <p className={cl("doc-section-sub")}>
                                {t(
                                    "Live faults tracked by PluginHealth across patch, start, stop, event, command, and runtime phases.",
                                    "PluginHealth tarafından yama, başlatma, durdurma, olay, komut ve çalışma zamanı aşamalarında izlenen canlı hatalar.",
                                    lang
                                )}
                            </p>
                        </div>
                        <span className={cl("doc-chip", snapshot.faults.length === 0 ? "doc-chip-ok" : "doc-chip-danger")}>
                            {snapshot.faults.length === 0
                                ? t("0 Faults", "0 Hata", lang)
                                : t(`${snapshot.totalFaultEvents} fault(s)`, `${snapshot.totalFaultEvents} hata`, lang)}
                        </span>
                    </div>

                    {snapshot.faults.length === 0 ? (
                        <div className={cl("doc-healthy-card")}>
                            <span className={cl("doc-healthy-icon")} aria-hidden="true">✓</span>
                            <div>
                                <strong>{t("Zero runtime faults recorded in this session", "Bu oturumda hiçbir çalışma zamanı hatası kaydedilmedi", lang)}</strong>
                                <p>
                                    {t(
                                        "No plugin has thrown a patch, start, stop, event, command, or runtime error since Discord loaded.",
                                        "Discord açıldığından beri hiçbir eklenti yama, başlatma, durdurma, olay, komut veya çalışma zamanı hatası vermedi.",
                                        lang
                                    )}
                                </p>
                            </div>
                        </div>
                    ) : (
                        <div className={cl("doc-list")}>
                            {snapshot.faults.map(fault => {
                                const [enPhase, trPhase, severity] = PHASE_META[fault.phase];
                                const timeText = moment(fault.last)
                                    .locale(lang === "tr" ? "tr" : "en")
                                    .format("D MMM HH:mm:ss");
                                return (
                                    <div key={`${fault.plugin}/${fault.phase}`} className={cl("doc-fault-row")}>
                                        <div className={cl("doc-fault-main")}>
                                            <strong className={cl("doc-fault-plugin")}>{fault.plugin}</strong>
                                            <span className={cl("doc-chip", severity === "danger" ? "doc-chip-danger" : "doc-chip-warn")}>
                                                {t(enPhase, trPhase, lang)} ({fault.phase})
                                            </span>
                                        </div>
                                        <div className={cl("doc-fault-meta")}>
                                            <span className={cl("doc-chip", "doc-chip-neutral")}>×{fault.count}</span>
                                            <span className={cl("doc-fault-time")}>{timeText}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                {/* Section 3: Webpack Patch & Live DOM Selector Health Check */}
                <section className={cl("doc-grid-2")}>
                    {/* 3A: Webpack Patch Health */}
                    <div className={cl("doc-section")}>
                        <div className={cl("doc-section-head")}>
                            <div>
                                <h3 className={cl("doc-section-title")}>
                                    {t("Webpack Patch Health", "Webpack Yama Sağlığı", lang)}
                                </h3>
                                <p className={cl("doc-section-sub")}>
                                    {t(
                                        "Separates real patch faults from normal pending / lazy-chunk patches.",
                                        "Gerçek yama hatalarını normal bekleyen / geç yüklenen (lazy) yamalardan ayırır.",
                                        lang
                                    )}
                                </p>
                            </div>
                        </div>

                        <div className={cl("doc-patch-pills")}>
                            <div className={cl("doc-mini-metric", snapshot.patchFaultCount > 0 ? "doc-metric-danger" : "doc-metric-ok")}>
                                <span>{t("Actual Patch Faults", "Gerçek Yama Hataları", lang)}</span>
                                <strong>{snapshot.patchFaultCount}</strong>
                            </div>
                            <div className={cl("doc-mini-metric", "doc-metric-info")}>
                                <span>{t("Pending / Lazy Patches", "Bekleyen / Lazy Yamalar", lang)}</span>
                                <strong>{snapshot.pendingPatchTotal}</strong>
                            </div>
                        </div>

                        <div className={cl("doc-note-box")}>
                            {t(
                                "Pending / lazy patches wait for unopened Discord modals or lazy chunks (and multi-module `all: true` patches stay registered). They are completely normal unless a plugin also shows a Patch Fault.",
                                "Bekleyen / lazy yamalar henüz açılmamış Discord pencerelerini veya geç yüklenen parçaları bekler (`all: true` çoklu yamalar da listede kalır). Eklentide ayrıca Gerçek Yama Hatası yoksa bu tamamen normaldir.",
                                lang
                            )}
                        </div>

                        {snapshot.pendingPatchGroups.length === 0 ? (
                            <div className={cl("doc-empty-note")}>
                                {t("No pending webpack patches remaining in queue.", "Kuyrukta bekleyen webpack yaması yok.", lang)}
                            </div>
                        ) : (
                            <>
                                <div className={cl("doc-patch-list")}>
                                    {visiblePendingGroups.map(group => (
                                        <div
                                            key={group.plugin}
                                            className={cl("doc-patch-row", group.hasPatchFault ? "doc-patch-row-fault" : undefined)}
                                        >
                                            <div className={cl("doc-patch-name")}>
                                                <strong>{group.plugin}</strong>
                                                {group.hasPatchFault ? (
                                                    <span className={cl("doc-chip", "doc-chip-danger")}>
                                                        {t("Patch Fault", "Yama Hatası", lang)}
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className={cl("doc-patch-counts")}>
                                                <span className={cl("doc-chip", "doc-chip-neutral")}>
                                                    {t(`${group.totalCount} pending`, `${group.totalCount} bekliyor`, lang)}
                                                </span>
                                                {group.allFlagCount > 0 ? (
                                                    <span className={cl("doc-chip", "doc-chip-info")}>
                                                        {group.allFlagCount} all
                                                    </span>
                                                ) : null}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {snapshot.pendingPatchGroups.length > 12 ? (
                                    <div className={cl("doc-list-footer")}>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setShowAllPending(prev => !prev)}
                                        >
                                            {showAllPending
                                                ? t("Show fewer", "Daha az göster", lang)
                                                : t(
                                                    `Show all ${snapshot.pendingPatchGroups.length} plugins`,
                                                    `Tüm ${snapshot.pendingPatchGroups.length} eklentiyi göster`,
                                                    lang
                                                )}
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </div>

                    {/* 3B: Live DOM & CSS Selector Health Check */}
                    <div className={cl("doc-section")}>
                        <div className={cl("doc-section-head")}>
                            <div>
                                <h3 className={cl("doc-section-title")}>
                                    {t("DOM & CSS Selector Health Check", "DOM ve CSS Seçici Sağlık Kontrolü", lang)}
                                </h3>
                                <p className={cl("doc-section-sub")}>
                                    {t(
                                        "Verifies key Discord layout anchors and core Ewog style injection live.",
                                        "Temel Discord yerleşim bağlantılarını ve Ewog çekirdek stil enjeksiyonunu canlı doğrular.",
                                        lang
                                    )}
                                </p>
                            </div>
                            <Button size="small" variant="secondary" onClick={handleRerun}>
                                {t("Re-run Diagnostics", "Yeniden Kontrol Et", lang)}
                            </Button>
                        </div>

                        <div className={cl("doc-list")}>
                            {snapshot.selectorChecks.map(({ spec, count, found }) => (
                                <div
                                    key={spec.id}
                                    className={cl("doc-selector-row", found ? "doc-selector-ok" : "doc-selector-warn")}
                                >
                                    <div className={cl("doc-selector-head")}>
                                        <div className={cl("doc-selector-title")}>
                                            <span className={cl("doc-indicator", found ? "doc-indicator-ok" : "doc-indicator-warn")} />
                                            <strong>{t(spec.labelEn, spec.labelTr, lang)}</strong>
                                        </div>
                                        <span className={cl("doc-chip", found ? "doc-chip-ok" : "doc-chip-warn")}>
                                            {found
                                                ? t(`OK · ${count}`, `Tamam · ${count}`, lang)
                                                : spec.critical
                                                    ? t("Missing", "Eksik", lang)
                                                    : t("Inactive on route", "Sekmede pasif", lang)}
                                        </span>
                                    </div>
                                    <code className={cl("doc-code-chip")}>{spec.selector}</code>
                                    <div className={cl("doc-selector-hint")}>
                                        {found
                                            ? t(spec.okHintEn, spec.okHintTr, lang)
                                            : t(spec.missingHintEn, spec.missingHintTr, lang)}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Section 4: Recovery Tools & Sanitized Bug Report Export */}
                <section className={cl("doc-section")}>
                    <div className={cl("doc-section-head")}>
                        <div>
                            <h3 className={cl("doc-section-title")}>
                                {t("Recovery Tools & Sanitized Bug Report", "Kurtarma Araçları ve Arındırılmış Hata Raporu", lang)}
                            </h3>
                            <p className={cl("doc-section-sub")}>
                                {t(
                                    "Export safe diagnostic data for bug reports (strictly zero tokens, IDs, usernames, or server/DM names) or recover quickly from a broken update.",
                                    "Hata bildirimleri için güvenli tanılama raporu kopyalayın (token, ID, kullanıcı adı, sunucu veya DM adı kesinlikle içermez) ya da sorunlu güncellemeden hızlıca kurtulun.",
                                    lang
                                )}
                            </p>
                        </div>
                        <span className={cl("doc-chip", "doc-chip-ok")}>
                            {t("Privacy-Safe Export", "Gizlilik Güvenli Çıktı", lang)}
                        </span>
                    </div>

                    <div className={cl("doc-action-bar")}>
                        <Button size="small" variant="primary" onClick={handleCopyDiagnostics}>
                            {t("Copy Sanitized Diagnostics", "Arındırılmış Tanılamayı Kopyala", lang)}
                        </Button>
                        <Button size="small" variant="secondary" onClick={() => setShowExportPreview(prev => !prev)}>
                            {showExportPreview
                                ? t("Hide Export Preview", "Rapor Önizlemesini Gizle", lang)
                                : t("Preview Sanitized Report", "Raporu Önizle", lang)}
                        </Button>
                        <Button size="small" variant="dangerSecondary" onClick={handleReloadClient}>
                            {t("Reload Client", "İstemciyi Yeniden Başlat", lang)}
                        </Button>
                    </div>

                    {showExportPreview ? (
                        <pre className={cl("doc-export-preview")}>{sanitizedReport}</pre>
                    ) : null}

                    <div className={cl("doc-recovery-box")}>
                        <div className={cl("doc-recovery-title")}>
                            {t(
                                "Safe / Vanilla Mode Recovery Guide (If a Discord update breaks a plugin)",
                                "Güvenli / Vanilla Mod Kurtarma Rehberi (Discord güncellemesi bir eklentiyi bozarsa)",
                                lang
                            )}
                        </div>
                        <ol className={cl("doc-recovery-steps")}>
                            <li>
                                {t(
                                    "Check Runtime Plugin Faults above, then open Settings → Ewog → Plugins to disable only the failing plugin and press Reload Client (or Ctrl+R / Cmd+R).",
                                    "Yukarıdaki Çalışma Zamanı Eklenti Hataları bölümüne bakın, ardından Ayarlar → Ewog → Eklentiler kısmından yalnızca sorunlu eklentiyi kapatıp İstemciyi Yeniden Başlat'a (veya Ctrl+R / Cmd+R) basın.",
                                    lang
                                )}
                            </li>
                            <li>
                                {t(
                                    "To start vanilla Discord without Ewog: quit Discord completely from the system tray, launch EwogInstaller, and click Uninstall / Repair to restore stock Discord cleanly until an Ewog update is released.",
                                    "Discord'u Ewog olmadan (vanilla) başlatmak için: Discord'u sistem tepsisinden tamamen kapatın, EwogInstaller'ı açın ve yeni Ewog güncellemesi gelene kadar saf Discord'a dönmek için Kaldır / Onar seçeneğini kullanın.",
                                    lang
                                )}
                            </li>
                            <li>
                                {t(
                                    "If you only want to reset broken plugin toggles while keeping Ewog installed, back up and temporarily rename settings.json inside your Ewog config folder, then restart Discord.",
                                    "Ewog kurulu kalırken yalnızca eklenti ayarlarını varsayılana döndürmek için Ewog yapılandırma klasöründeki settings.json dosyasını yedekleyip geçici olarak yeniden adlandırın ve Discord'u yeniden başlatın.",
                                    lang
                                )}
                            </li>
                        </ol>
                    </div>
                </section>
            </div>
        </div>
    );
}

export const DoctorView = ErrorBoundary.wrap(DoctorViewInner);
