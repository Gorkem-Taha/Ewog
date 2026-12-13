import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { saveFile } from "@utils/web";
import {
    ChannelStore,
    Clickable,
    GuildStore,
    IconUtils,
    moment,
    React,
    showToast,
    Tooltip,
    useEffect,
    useMemo,
    useRef,
    useState
} from "@webpack/common";
import type { ChangeEvent, DragEvent } from "react";

import {
    analyzeIndexedPackage,
    type ChannelRankItem,
    clearSavedWrappedReport,
    loadSavedWrappedReport,
    type ParseProgress,
    saveWrappedReport,
    type WrappedReport
} from "./analyzer";
import { indexFolderPackage, indexZipPackage } from "./zipReader";

const cl = classNameFactory("vc-ewrapped-");
const logger = new Logger("DataPackageWrapped");

type TopListMode = "dm" | "all";

function formatNumber(n: number, lang: EwogLanguage): string {
    return n.toLocaleString(lang === "tr" ? "tr-TR" : "en-US");
}

function formatDateShort(ms: number | null, lang: EwogLanguage): string {
    if (ms === null) return "—";
    return moment(ms).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY");
}

function formatCurrency(currency: string, amount: number, lang: EwogLanguage): string {
    try {
        return new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US", {
            style: "currency",
            currency,
            maximumFractionDigits: 2
        }).format(amount);
    } catch {
        return `${amount.toFixed(2)} ${currency}`;
    }
}

function getWeekdayLabels(lang: EwogLanguage): string[] {
    if (lang === "tr") return ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
    return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
}

function describeChronotype(peakHour: number, lang: EwogLanguage): string {
    if (peakHour >= 22 || peakHour <= 3) return t("Night Owl", "Gece Kuşu", lang);
    if (peakHour >= 4 && peakHour <= 10) return t("Early Bird", "Erkenci", lang);
    if (peakHour >= 11 && peakHour <= 16) return t("Daytime Chatter", "Gündüz Aktif", lang);
    return t("Evening Regular", "Akşam Müdavimi", lang);
}

function phaseLabel(phase: ParseProgress["phase"], lang: EwogLanguage): string {
    switch (phase) {
        case "indexing": return t("Reading archive index...", "Arşiv dizini okunuyor...", lang);
        case "metadata": return t("Loading account & channel metadata...", "Hesap ve kanal bilgileri okunuyor...", lang);
        case "messages": return t("Analyzing message history...", "Mesaj geçmişi analiz ediliyor...", lang);
        case "finalizing": return t("Building your Wrapped summary...", "Özet raporun hazırlanıyor...", lang);
    }
}

function isConcealedWrappedItem(item: ChannelRankItem, hiddenGuildNames: Set<string>): boolean {
    if (isHiddenChannel(item.id)) return true;
    const channel = ChannelStore.getBasicChannel(item.id);
    if (channel) {
        if (isHiddenGuild(channel.guild_id)) return true;
        if (channel.type === ChannelType.DM) {
            const recipientId = channel.getRecipientId();
            if (recipientId && isHiddenUser(recipientId)) return true;
        } else if (channel.type === ChannelType.GROUP_DM) {
            if ((channel.recipients ?? []).some(uid => isHiddenUser(uid))) return true;
        }
    }
    if (item.guildName && hiddenGuildNames.has(item.guildName)) return true;
    return false;
}

function WrappedViewInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const [report, setReport] = useState<WrappedReport | null>(null);
    const [loadingSaved, setLoadingSaved] = useState(true);
    const [showUploader, setShowUploader] = useState(false);
    const [isParsing, setIsParsing] = useState(false);
    const [progress, setProgress] = useState<ParseProgress | null>(null);
    const [errorText, setErrorText] = useState<string | null>(null);
    const [dragActive, setDragActive] = useState(false);
    const [topMode, setTopMode] = useState<TopListMode>("dm");

    const zipInputRef = useRef<HTMLInputElement | null>(null);
    const folderInputRef = useRef<HTMLInputElement | null>(null);
    const cancelRef = useRef(false);

    useEffect(() => {
        let active = true;
        void loadSavedWrappedReport().then(saved => {
            if (!active) return;
            if (saved) setReport(saved);
            setLoadingSaved(false);
        });
        return () => {
            active = false;
            cancelRef.current = true;
        };
    }, []);

    useEffect(() => {
        const el = folderInputRef.current;
        if (!el) return;
        el.setAttribute("webkitdirectory", "");
        el.setAttribute("directory", "");
    }, [showUploader, report, loadingSaved]);

    async function runAnalysis(mode: "zip", file: File): Promise<void>;
    async function runAnalysis(mode: "folder", files: FileList | File[]): Promise<void>;
    async function runAnalysis(mode: "zip" | "folder", input: File | FileList | File[]): Promise<void> {
        if (isParsing) return;
        cancelRef.current = false;
        setIsParsing(true);
        setErrorText(null);
        setProgress({
            phase: "indexing",
            current: 0,
            total: 1,
            currentFile: mode === "zip" ? (input as File).name : ""
        });

        try {
            const indexed = mode === "zip"
                ? await indexZipPackage(input as File)
                : indexFolderPackage(input as FileList | File[]);

            if (indexed.entries.length === 0) {
                throw new Error(t(
                    "No Discord Data Package files (account/user.json or messages/) were found in this selection.",
                    "Bu seçimde Discord Veri Paketi dosyaları (account/user.json veya messages/) bulunamadı.",
                    lang
                ));
            }

            const result = await analyzeIndexedPackage(
                indexed,
                nextProgress => setProgress(nextProgress),
                () => cancelRef.current
            );

            await saveWrappedReport(result);
            setReport(result);
            setShowUploader(false);
            showToast({
                text: t(
                    `Wrapped ready! Parsed ${formatNumber(result.totalMessages, lang)} messages locally.`,
                    `Özet hazır! ${formatNumber(result.totalMessages, lang)} mesaj yerel olarak işlendi.`,
                    lang
                ),
                variant: "success"
            });
        } catch (err) {
            if (cancelRef.current) return;
            const message = err instanceof Error ? err.message : String(err);
            logger.error("Failed to analyze Discord Data Package", err);
            setErrorText(message);
            showToast({
                text: t("Could not parse Discord Data Package.", "Discord Veri Paketi ayrıştırılamadı.", lang),
                variant: "critical"
            });
        } finally {
            setIsParsing(false);
            setProgress(null);
            if (zipInputRef.current) zipInputRef.current.value = "";
            if (folderInputRef.current) folderInputRef.current.value = "";
        }
    }

    function handleZipInputChange(e: ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        if (file) void runAnalysis("zip", file);
    }

    function handleFolderInputChange(e: ChangeEvent<HTMLInputElement>) {
        const { files } = e.target;
        if (files && files.length > 0) void runAnalysis("folder", files);
    }

    function handleDragOver(e: DragEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        if (!dragActive) setDragActive(true);
    }

    function handleDragLeave(e: DragEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);
    }

    function handleDrop(e: DragEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);
        const { files } = e.dataTransfer;
        if (!files || files.length === 0) return;
        const first = files[0];
        if (first && first.name.toLowerCase().endsWith(".zip")) {
            void runAnalysis("zip", first);
        } else {
            void runAnalysis("folder", files);
        }
    }

    const hiddenGuildNames = useMemo(() => {
        void concealKey;
        const names = new Set<string>();
        for (const guild of GuildStore.getGuildsArray()) {
            if (isHiddenGuild(guild.id) && guild.name) names.add(guild.name);
        }
        return names;
    }, [concealKey]);

    function handleExportJson() {
        if (!report) return;
        const safeReport: WrappedReport = {
            ...report,
            topChannels: report.topChannels.filter(item => !isConcealedWrappedItem(item, hiddenGuildNames)),
            topDmPartners: report.topDmPartners.filter(item => !isConcealedWrappedItem(item, hiddenGuildNames))
        };
        const stamp = moment(report.generatedAt).format("YYYY-MM-DD");
        const blob = new File(
            [JSON.stringify(safeReport, null, 2)],
            `ewog-discord-wrapped-${stamp}.json`,
            { type: "application/json" }
        );
        saveFile(blob);
        showToast({
            text: t("Exported Wrapped summary JSON.", "Özet JSON dosyası dışa aktarıldı.", lang),
            variant: "success"
        });
    }

    async function handleClearSaved() {
        await clearSavedWrappedReport();
        setReport(null);
        setShowUploader(true);
        setErrorText(null);
        showToast({
            text: t("Saved Wrapped data cleared.", "Kayıtlı özet verisi temizlendi.", lang),
            variant: "default"
        });
    }

    const derived = useMemo(() => {
        void concealKey;
        if (!report) return null;

        let maxHour = 1;
        let peakHour = 0;
        for (let h = 0; h < report.hourlyCounts.length; h++) {
            const c = report.hourlyCounts[h];
            if (c > maxHour) maxHour = c;
            if (c > report.hourlyCounts[peakHour]) peakHour = h;
        }

        let maxWeekday = 1;
        let peakWeekday = 0;
        for (let d = 0; d < report.weekdayCounts.length; d++) {
            const c = report.weekdayCounts[d];
            if (c > maxWeekday) maxWeekday = c;
            if (c > report.weekdayCounts[peakWeekday]) peakWeekday = d;
        }

        let maxMonth = 1;
        for (const m of report.monthlyTimeline) {
            if (m.count > maxMonth) maxMonth = m.count;
        }

        const visibleTopDms = report.topDmPartners.filter(item => !isConcealedWrappedItem(item, hiddenGuildNames));
        const visibleTopChannels = report.topChannels.filter(item => !isConcealedWrappedItem(item, hiddenGuildNames));
        const topList = topMode === "dm" && report.topDmPartners.length > 0
            ? visibleTopDms
            : visibleTopChannels;
        const maxChannelCount = topList[0]?.count || 1;
        const maxWordCount = report.topWords[0]?.count || 1;

        return {
            maxHour,
            peakHour,
            maxWeekday,
            peakWeekday,
            maxMonth,
            topList,
            maxChannelCount,
            maxWordCount
        };
    }, [report, topMode, concealKey, hiddenGuildNames]);

    const progressPct = progress && progress.total > 0
        ? Math.min(100, Math.round((progress.current / progress.total) * 100))
        : 0;

    const weekdayLabels = getWeekdayLabels(lang);

    return (
        <div className={cl("page")}>
            <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className={cl("hidden-input")}
                onChange={handleZipInputChange}
            />
            <input
                ref={folderInputRef}
                type="file"
                multiple
                className={cl("hidden-input")}
                onChange={handleFolderInputChange}
            />

            <PaneHeader
                icon="🎁"
                color="#ec4899"
                title={t("Discord Wrapped", "Discord Özeti", lang)}
                subtitle={report
                    ? `${report.sourceLabel} · ${formatDateShort(report.firstMessageAt, lang)} → ${formatDateShort(report.lastMessageAt, lang)}`
                    : t("100% offline local Discord Data Package analyzer", "%100 çevrimdışı yerel Discord Veri Paketi analizcisi", lang)}
            >
                {report ? (
                    <>
                        <Button
                            size="small"
                            variant="secondary"
                            disabled={isParsing}
                            onClick={() => setShowUploader(v => !v)}
                        >
                            {showUploader
                                ? t("Hide Importer", "Yükleyiciyi Gizle", lang)
                                : t("Load New Package", "Yeni Paket Yükle", lang)}
                        </Button>
                        <Button size="small" variant="secondary" onClick={handleExportJson}>
                            {t("Export Summary JSON", "Özet JSON Dışa Aktar", lang)}
                        </Button>
                        <Button size="small" variant="dangerSecondary" onClick={() => void handleClearSaved()}>
                            {t("Clear Saved Data", "Kayıtlı Veriyi Sil", lang)}
                        </Button>
                    </>
                ) : null}
            </PaneHeader>

            <div className={cl("scroll")}>
                {loadingSaved ? (
                    <div className={cl("empty")}>{t("Loading saved Wrapped report...", "Kayıtlı özet raporu yükleniyor...", lang)}</div>
                ) : null}

                {!loadingSaved && (!report || showUploader || isParsing) ? (
                    <section className={cl("uploader-wrap")}>
                        <div
                            className={cl("dropzone", { dragging: dragActive })}
                            onDragOver={handleDragOver}
                            onDragLeave={handleDragLeave}
                            onDrop={handleDrop}
                        >
                            <div className={cl("drop-icon")}>📦</div>
                            <h3 className={cl("drop-title")}>
                                {t("Drop your Discord package.zip here", "Discord package.zip dosyanı buraya bırak", lang)}
                            </h3>
                            <p className={cl("drop-desc")}>
                                {t(
                                    "Everything is parsed locally inside your client. Attachments and media are skipped automatically so even large packages finish quickly.",
                                    "Her şey tamamen cihazında yerel olarak işlenir. Ekler ve medya otomatik atlandığı için büyük paketler bile hızlıca tamamlanır.",
                                    lang
                                )}
                            </p>

                            <div className={cl("drop-actions")}>
                                <Button
                                    size="medium"
                                    variant="primary"
                                    disabled={isParsing}
                                    onClick={() => zipInputRef.current?.click()}
                                >
                                    {t("Select package.zip", "package.zip Seç", lang)}
                                </Button>
                                <Button
                                    size="medium"
                                    variant="secondary"
                                    disabled={isParsing}
                                    onClick={() => folderInputRef.current?.click()}
                                >
                                    {t("Select Extracted Folder", "Çıkarılmış Klasör Seç", lang)}
                                </Button>
                            </div>

                            <div className={cl("privacy-note")}>
                                {t(
                                    "Privacy: No message contents are ever uploaded or stored. Only aggregated statistics are saved locally.",
                                    "Gizlilik: Hiçbir mesaj içeriği yüklenmez veya kaydedilmez. Yalnızca özet istatistikler yerel olarak saklanır.",
                                    lang
                                )}
                            </div>
                        </div>

                        {isParsing && progress ? (
                            <div className={cl("progress-card")}>
                                <div className={cl("progress-head")}>
                                    <span>{phaseLabel(progress.phase, lang)}</span>
                                    <span className={cl("progress-pct")}>{progressPct}%</span>
                                </div>
                                <div className={cl("progress-track")}>
                                    <div className={cl("progress-fill")} style={{ width: `${progressPct}%` }} />
                                </div>
                                <div className={cl("progress-meta")}>
                                    <span>{progress.current} / {progress.total}</span>
                                    {progress.currentFile ? <span className={cl("progress-file")}>{progress.currentFile}</span> : null}
                                </div>
                            </div>
                        ) : null}

                        {errorText ? (
                            <div className={cl("error-banner")}>{errorText}</div>
                        ) : null}
                    </section>
                ) : null}

                {report && derived ? (
                    <>
                        <section className={cl("hero-card")}>
                            <div className={cl("hero-main")}>
                                <span className={cl("hero-kicker")}>
                                    {t("YOUR DISCORD WRAPPED", "SENİN DISCORD ÖZETİN", lang)}
                                </span>
                                <h2 className={cl("hero-title")}>
                                    {report.accountSummary?.globalName ?? report.accountSummary?.username
                                        ? t(
                                            `${report.accountSummary.globalName ?? report.accountSummary.username}'s Archive`,
                                            `${report.accountSummary.globalName ?? report.accountSummary.username} Arşivi`,
                                            lang
                                        )
                                        : report.sourceLabel}
                                </h2>
                                <p className={cl("hero-sub")}>
                                    {t(
                                        `${formatDateShort(report.firstMessageAt, lang)} — ${formatDateShort(report.lastMessageAt, lang)} · ${formatNumber(report.activeDaysCount, lang)} active days · Longest streak: ${report.longestStreakDays} days`,
                                        `${formatDateShort(report.firstMessageAt, lang)} — ${formatDateShort(report.lastMessageAt, lang)} · ${formatNumber(report.activeDaysCount, lang)} aktif gün · En uzun seri: ${report.longestStreakDays} gün`,
                                        lang
                                    )}
                                </p>
                            </div>
                            <div className={cl("hero-badges")}>
                                <div className={cl("hero-badge")}>
                                    <span className={cl("hero-badge-label")}>{t("Chronotype", "Aktiflik Tipi", lang)}</span>
                                    <strong>{describeChronotype(derived.peakHour, lang)} ({String(derived.peakHour).padStart(2, "0")}:00)</strong>
                                </div>
                                {report.busiestDay ? (
                                    <div className={cl("hero-badge")}>
                                        <span className={cl("hero-badge-label")}>{t("Busiest Day", "En Yoğun Gün", lang)}</span>
                                        <strong>
                                            {report.busiestDay.date} · {formatNumber(report.busiestDay.count, lang)}
                                        </strong>
                                    </div>
                                ) : null}
                            </div>
                        </section>

                        <section className={cl("kpi-grid")}>
                            <div className={cl("kpi-card", "kpi-pink")}>
                                <span className={cl("kpi-label")}>{t("Total Messages", "Toplam Mesaj", lang)}</span>
                                <strong className={cl("kpi-val")}>{formatNumber(report.totalMessages, lang)}</strong>
                            </div>
                            <div className={cl("kpi-card", "kpi-cyan")}>
                                <span className={cl("kpi-label")}>{t("Channels / DMs", "Kanal / DM", lang)}</span>
                                <strong className={cl("kpi-val")}>
                                    {formatNumber(report.totalChannels, lang)}
                                    <small className={cl("kpi-sub")}> ({report.totalDmChannels} DM)</small>
                                </strong>
                            </div>
                            <div className={cl("kpi-card", "kpi-violet")}>
                                <span className={cl("kpi-label")}>{t("Total Words", "Toplam Kelime", lang)}</span>
                                <strong className={cl("kpi-val")}>{formatNumber(report.totalWords, lang)}</strong>
                            </div>
                            <div className={cl("kpi-card", "kpi-emerald")}>
                                <span className={cl("kpi-label")}>{t("Avg Message Length", "Ort. Mesaj Uzunluğu", lang)}</span>
                                <strong className={cl("kpi-val")}>
                                    {report.averageMessageLength} {t("chars", "karakter", lang)}
                                </strong>
                            </div>
                            <div className={cl("kpi-card", "kpi-amber")}>
                                <span className={cl("kpi-label")}>{t("Attachments", "Ek Dosya", lang)}</span>
                                <strong className={cl("kpi-val")}>{formatNumber(report.totalAttachments, lang)}</strong>
                            </div>
                            <div className={cl("kpi-card", "kpi-sky")}>
                                <span className={cl("kpi-label")}>{t("Links Shared", "Paylaşılan Link", lang)}</span>
                                <strong className={cl("kpi-val")}>{formatNumber(report.totalLinks, lang)}</strong>
                            </div>
                        </section>

                        <section className={cl("grid-2")}>
                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <div>
                                        <h3 className={cl("card-title")}>
                                            {topMode === "dm"
                                                ? t("Top 15 DM Partners", "İlk 15 DM Sohbeti", lang)
                                                : t("Top 15 Channels", "İlk 15 Kanal", lang)}
                                        </h3>
                                        <span className={cl("card-sub")}>
                                            {t("Ranked by total messages sent", "Gönderilen toplam mesaja göre sıralandı", lang)}
                                        </span>
                                    </div>
                                    <div className={cl("seg-tabs")}>
                                        <Clickable
                                            className={cl("seg-tab", { selected: topMode === "dm" })}
                                            onClick={() => setTopMode("dm")}
                                        >
                                            {t("DM Partners", "DM'ler", lang)}
                                        </Clickable>
                                        <Clickable
                                            className={cl("seg-tab", { selected: topMode === "all" })}
                                            onClick={() => setTopMode("all")}
                                        >
                                            {t("All Channels", "Tüm Kanallar", lang)}
                                        </Clickable>
                                    </div>
                                </div>

                                {derived.topList.length === 0 ? (
                                    <div className={cl("empty-compact")}>
                                        {t("No channel message data found.", "Kanal mesaj verisi bulunamadı.", lang)}
                                    </div>
                                ) : (
                                    <div className={cl("rank-list")}>
                                        {derived.topList.map((item, idx) => {
                                            const widthPct = Math.max(2, (item.count / derived.maxChannelCount) * 100);
                                            return (
                                                <div key={item.id} className={cl("rank-row")}>
                                                    <span className={cl("rank-num")}>#{idx + 1}</span>
                                                    <div className={cl("rank-body")}>
                                                        <div className={cl("rank-top")}>
                                                            <span className={cl("rank-name")} title={item.name}>
                                                                {item.name}
                                                                {item.guildName ? <small className={cl("rank-guild")}> · {item.guildName}</small> : null}
                                                            </span>
                                                            <span className={cl("rank-count")}>
                                                                {formatNumber(item.count, lang)} ({(item.share * 100).toFixed(1)}%)
                                                            </span>
                                                        </div>
                                                        <div className={cl("bar-track")}>
                                                            <div
                                                                className={cl("bar-fill", item.isDm ? "bar-pink" : "bar-cyan")}
                                                                style={{ width: `${widthPct.toFixed(1)}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className={cl("stack")}>
                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <div>
                                            <h3 className={cl("card-title")}>
                                                {t("24-Hour Activity Heatmap", "24 Saatlik Aktivite Haritası", lang)}
                                            </h3>
                                            <span className={cl("card-sub")}>
                                                {t(
                                                    `Peak hour: ${String(derived.peakHour).padStart(2, "0")}:00 (${formatNumber(report.hourlyCounts[derived.peakHour], lang)} msgs)`,
                                                    `En yoğun saat: ${String(derived.peakHour).padStart(2, "0")}:00 (${formatNumber(report.hourlyCounts[derived.peakHour], lang)} mesaj)`,
                                                    lang
                                                )}
                                            </span>
                                        </div>
                                    </div>

                                    <div className={cl("heatmap-grid")}>
                                        {report.hourlyCounts.map((count, hour) => {
                                            const intensity = derived.maxHour > 0 ? count / derived.maxHour : 0;
                                            const alpha = count === 0 ? 0.05 : 0.14 + intensity * 0.78;
                                            return (
                                                <Tooltip
                                                    key={hour}
                                                    text={`${String(hour).padStart(2, "0")}:00 — ${formatNumber(count, lang)} ${t("messages", "mesaj", lang)}`}
                                                >
                                                    {tooltipProps => (
                                                        <div
                                                            {...tooltipProps}
                                                            className={cl("heat-cell")}
                                                            style={{ backgroundColor: `rgba(236, 72, 153, ${alpha.toFixed(2)})` }}
                                                        >
                                                            <span className={cl("heat-hour")}>{String(hour).padStart(2, "0")}</span>
                                                        </div>
                                                    )}
                                                </Tooltip>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <div>
                                            <h3 className={cl("card-title")}>
                                                {t("Day of Week Distribution", "Haftanın Günlerine Göre Dağılım", lang)}
                                            </h3>
                                            <span className={cl("card-sub")}>
                                                {t(
                                                    `Most active day: ${weekdayLabels[derived.peakWeekday]}`,
                                                    `En aktif gün: ${weekdayLabels[derived.peakWeekday]}`,
                                                    lang
                                                )}
                                            </span>
                                        </div>
                                    </div>

                                    <div className={cl("weekday-list")}>
                                        {report.weekdayCounts.map((count, idx) => {
                                            const pct = Math.max(2, (count / derived.maxWeekday) * 100);
                                            return (
                                                <div key={weekdayLabels[idx]} className={cl("weekday-row")}>
                                                    <span className={cl("weekday-name")}>{weekdayLabels[idx]}</span>
                                                    <div className={cl("bar-track")}>
                                                        <div
                                                            className={cl("bar-fill", idx === derived.peakWeekday ? "bar-pink" : "bar-violet")}
                                                            style={{ width: `${pct.toFixed(1)}%` }}
                                                        />
                                                    </div>
                                                    <span className={cl("weekday-val")}>{formatNumber(count, lang)}</span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </section>

                        {report.monthlyTimeline.length > 0 ? (
                            <section className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <div>
                                        <h3 className={cl("card-title")}>
                                            {t("Monthly Timeline", "Aylık Mesaj Zaman Çizelgesi", lang)}
                                        </h3>
                                        <span className={cl("card-sub")}>
                                            {t(
                                                `${report.monthlyTimeline.length} active months tracked`,
                                                `${report.monthlyTimeline.length} aktif ay kaydedildi`,
                                                lang
                                            )}
                                        </span>
                                    </div>
                                </div>

                                <div className={cl("timeline-scroll")}>
                                    <div className={cl("timeline-bars")}>
                                        {report.monthlyTimeline.map(point => {
                                            const heightPct = Math.max(4, Math.round((point.count / derived.maxMonth) * 100));
                                            return (
                                                <Tooltip
                                                    key={point.month}
                                                    text={`${point.month}: ${formatNumber(point.count, lang)} ${t("messages", "mesaj", lang)}`}
                                                >
                                                    {tooltipProps => (
                                                        <div {...tooltipProps} className={cl("month-col")}>
                                                            <div className={cl("month-bar-wrap")}>
                                                                <div
                                                                    className={cl("month-bar")}
                                                                    style={{ height: `${heightPct}%` }}
                                                                />
                                                            </div>
                                                            <span className={cl("month-label")}>{point.month.slice(2)}</span>
                                                        </div>
                                                    )}
                                                </Tooltip>
                                            );
                                        })}
                                    </div>
                                </div>
                            </section>
                        ) : null}

                        <section className={cl("grid-2")}>
                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <div>
                                        <h3 className={cl("card-title")}>
                                            {t("Top 25 Most-Used Words", "En Çok Kullanılan 25 Kelime", lang)}
                                        </h3>
                                        <span className={cl("card-sub")}>
                                            {t("Filtered with EN + TR stopwords", "EN + TR bağlaç/dolgu kelimeleri filtrelendi", lang)}
                                        </span>
                                    </div>
                                </div>

                                {report.topWords.length === 0 ? (
                                    <div className={cl("empty-compact")}>
                                        {t("Not enough text to rank words.", "Kelime sıralamak için yeterli metin yok.", lang)}
                                    </div>
                                ) : (
                                    <div className={cl("word-cloud")}>
                                        {report.topWords.map((item, idx) => {
                                            const ratio = item.count / derived.maxWordCount;
                                            return (
                                                <div
                                                    key={item.word}
                                                    className={cl("word-chip", { "word-top": idx < 5 })}
                                                    style={{ opacity: 0.65 + ratio * 0.35 }}
                                                >
                                                    <span className={cl("word-rank")}>#{idx + 1}</span>
                                                    <span className={cl("word-text")}>{item.word}</span>
                                                    <span className={cl("word-count")}>{formatNumber(item.count, lang)}</span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <div>
                                        <h3 className={cl("card-title")}>
                                            {t("Top 20 Emojis", "En Çok Kullanılan 20 Emoji", lang)}
                                        </h3>
                                        <span className={cl("card-sub")}>
                                            {t("Unicode and custom Discord emojis", "Unicode ve özel Discord emojileri", lang)}
                                        </span>
                                    </div>
                                </div>

                                {report.topEmojis.length === 0 ? (
                                    <div className={cl("empty-compact")}>
                                        {t("No emojis detected in messages.", "Mesajlarda emoji tespit edilmedi.", lang)}
                                    </div>
                                ) : (
                                    <div className={cl("emoji-grid")}>
                                        {report.topEmojis.map((emoji, idx) => (
                                            <div key={emoji.key} className={cl("emoji-card")}>
                                                <span className={cl("emoji-rank")}>#{idx + 1}</span>
                                                {emoji.isCustom && emoji.customId ? (
                                                    <img
                                                        className={cl("emoji-img")}
                                                        src={IconUtils.getEmojiURL({
                                                            id: emoji.customId,
                                                            animated: emoji.animated,
                                                            size: 32
                                                        })}
                                                        alt={emoji.label}
                                                        loading="lazy"
                                                    />
                                                ) : (
                                                    <span className={cl("emoji-glyph")}>{emoji.label}</span>
                                                )}
                                                <span className={cl("emoji-label")} title={emoji.label}>{emoji.label}</span>
                                                <strong className={cl("emoji-count")}>{formatNumber(emoji.count, lang)}</strong>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </section>

                        {report.accountSummary ? (
                            <section className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <div>
                                        <h3 className={cl("card-title")}>
                                            {t("Account & Package Summary", "Hesap ve Paket Özeti", lang)}
                                        </h3>
                                        <span className={cl("card-sub")}>
                                            {t("Extracted from account/user.json and servers/index.json", "account/user.json ve servers/index.json dosyalarından okundu", lang)}
                                        </span>
                                    </div>
                                </div>

                                <div className={cl("account-grid")}>
                                    {report.accountSummary.username ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Username", "Kullanıcı Adı", lang)}</span>
                                            <strong className={cl("acc-val")}>@{report.accountSummary.username}</strong>
                                        </div>
                                    ) : null}
                                    {report.accountSummary.serverCount > 0 ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Servers in Package", "Paketteki Sunucu", lang)}</span>
                                            <strong className={cl("acc-val")}>{formatNumber(report.accountSummary.serverCount, lang)}</strong>
                                        </div>
                                    ) : null}
                                    {report.accountSummary.connectionCount > 0 ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Connected Accounts", "Bağlı Hesaplar", lang)}</span>
                                            <strong className={cl("acc-val")}>{formatNumber(report.accountSummary.connectionCount, lang)}</strong>
                                        </div>
                                    ) : null}
                                    {report.accountSummary.relationshipCount > 0 ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Saved Relationships", "Kayıtlı İlişkiler", lang)}</span>
                                            <strong className={cl("acc-val")}>{formatNumber(report.accountSummary.relationshipCount, lang)}</strong>
                                        </div>
                                    ) : null}
                                    {report.accountSummary.paymentCount > 0 ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Recorded Payments", "Kayıtlı Ödeme", lang)}</span>
                                            <strong className={cl("acc-val")}>
                                                {report.accountSummary.paymentsByCurrency.length > 0
                                                    ? report.accountSummary.paymentsByCurrency
                                                        .map(p => formatCurrency(p.currency, p.amount, lang))
                                                        .join(" · ")
                                                    : formatNumber(report.accountSummary.paymentCount, lang)}
                                            </strong>
                                        </div>
                                    ) : null}
                                    {report.accountSummary.activityFilesCount > 0 ? (
                                        <div className={cl("acc-item")}>
                                            <span className={cl("acc-label")}>{t("Activity Files Found", "Bulunan Aktivite Dosyası", lang)}</span>
                                            <strong className={cl("acc-val")}>{formatNumber(report.accountSummary.activityFilesCount, lang)}</strong>
                                        </div>
                                    ) : null}
                                </div>
                            </section>
                        ) : null}
                    </>
                ) : null}
            </div>
        </div>
    );
}

export const WrappedView = ErrorBoundary.wrap(WrappedViewInner);
