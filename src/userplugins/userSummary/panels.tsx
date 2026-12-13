import { type EwogLanguage, getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { type FileKind, formatSize } from "@userplugins/metadataGuard/store";
import { recordMessageId, type WorkspaceKind, type WorkspaceRecord } from "@userplugins/reportsHub/records";
import { type Category, categoryOf, jumpTo } from "@userplugins/reportsHub/store";
import { WorkRow } from "@userplugins/reportsHub/WorkPane";
import { copyWithToast } from "@utils/discord";
import { moment, useState } from "@webpack/common";
import type { ReactNode } from "react";

import { type DmPeriod, groupDmDays, type UserSummary } from "./summary";

const PAGE = 20;
const FILE_KINDS: readonly FileKind[] = ["image", "video", "audio", "file"];
const TAB_KEYS = ["overview", "dm", "reports", "files"] as const;
type Tab = typeof TAB_KEYS[number];

function fileKindLabel(kind: FileKind, lang: EwogLanguage): string {
    switch (kind) {
        case "image": return t("Image", "Görsel", lang);
        case "video": return t("Video", "Video", lang);
        case "audio": return t("Audio", "Ses", lang);
        case "file": return t("Other file", "Diğer dosya", lang);
    }
}

function workspaceKindLabel(kind: WorkspaceKind, lang: EwogLanguage): string {
    return kind === "file" ? t("Files", "Dosyalar", lang) : t("Reports", "Raporlar", lang);
}

function tabLabel(tab: Tab, lang: EwogLanguage): string {
    switch (tab) {
        case "overview": return t("Overview", "Genel bakış", lang);
        case "dm": return t("DM activity", "DM etkinliği", lang);
        case "reports": return t("Reports", "Raporlar", lang);
        case "files": return t("Files", "Dosyalar", lang);
    }
}

export function dateLabel(day: string | undefined, lang?: EwogLanguage) {
    const active = lang ?? getEwogLanguage();
    return day ? moment(day, "YYYY-MM-DD").locale(active === "tr" ? "tr" : "en").format("D MMM YYYY") : "—";
}

function timeLabel(time: number | undefined, lang: EwogLanguage) {
    return time === undefined || !time ? "—" : moment(time).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm");
}

function Metrics({ items }: { items: { label: string; value: ReactNode; hint?: string; }[]; }) {
    return (
        <div className="vc-einbox-details-grid">
            {items.map(({ label, value, hint }) => <div className="vc-einbox-details-card" key={label}><small>{label}</small><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>)}
        </div>
    );
}

function More({ count, limit, setLimit }: { count: number; limit: number; setLimit(limit: number): void; }) {
    const lang = useEwogLanguage();
    return count > limit
        ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE)}>{t(`Show more · ${count - limit} records`, `Daha fazla göster · ${count - limit} kayıt`, lang)}</Button>
        : null;
}

function RecordCard({ record, association }: { record: WorkspaceRecord; association?: string; }) {
    const lang = useEwogLanguage();
    const { report } = record;
    const messageId = recordMessageId(record);
    const title = (report.title ?? report.text).replaceAll("**", "");
    const details = [...report.lines ?? [], ...report.members?.map(member => member.name) ?? []];
    const stamp = timeLabel(record.time, lang);

    return (
        <WorkRow title={title} meta={[record.label, stamp, association].filter(Boolean).join(" · ")}
            actions={<>
                {report.jump ? <Button size="small" variant="secondary" onClick={() => report.jump && jumpTo(report.jump)}>{t("Jump to source", "Kaynağa git", lang)}</Button> : null}
                {messageId ? <Button size="small" variant="secondary" onClick={() => copyWithToast(messageId, t("Message ID copied.", "Mesaj kimliği kopyalandı.", lang))}>{t("Message ID", "Mesaj ID’si", lang)}</Button> : null}
            </>}>
            {report.title && report.text !== record.label ? <p>{report.text.replaceAll("**", "")}</p> : null}
            {details.length ? <details className="vc-ekozeti-details"><summary>{t("Show details", "Ayrıntıları göster", lang)}</summary>
                <ul>{details.map((line, index) => <li key={index}>{line}</li>)}</ul>
            </details> : null}
        </WorkRow>
    );
}

function Overview({ summary, note }: { summary: UserSummary; note?: string; }) {
    const lang = useEwogLanguage();
    return (
        <>
            <Metrics items={[
                { label: t("Sent DMs", "Gönderilen DM", lang), value: summary.dm.total, hint: t(`${summary.dm.days.length} active DM days`, `${summary.dm.days.length} etkin DM günü`, lang) },
                { label: t("Related reports", "İlgili rapor", lang), value: summary.reports.length, hint: t(`${summary.reports.filter(entry => entry.record.report.starred).length} starred`, `${summary.reports.filter(entry => entry.record.report.starred).length} yıldızlı`, lang) },
                { label: t("Sent files", "Gönderilen dosya", lang), value: summary.files.length, hint: formatSize(summary.fileBytes) }
            ]} />
            <WorkRow title={t("Recorded time range", "Kayıtların zaman aralığı", lang)}
                meta={summary.activityDays.length
                    ? t(
                        `${dateLabel(summary.activityDays[0], lang)} – ${dateLabel(summary.activityDays.at(-1), lang)} · ${summary.activityDays.length} recorded days`,
                        `${dateLabel(summary.activityDays[0], lang)} – ${dateLabel(summary.activityDays.at(-1), lang)} · ${summary.activityDays.length} kayıtlı gün`,
                        lang
                    )
                    : t("No recorded activity in this period.", "Bu dönemde etkinlik kaydı yok.", lang)} />
            {note ? <WorkRow title={t("Local personal note", "Yerel kişi notu", lang)}><p>{note}</p></WorkRow> : null}
            <section className="vc-einbox-detail-section">
                <h3>{t("Recent records", "Son kayıtlar", lang)}</h3>
                {summary.recent.length ? summary.recent.slice(0, 6).map(record => <RecordCard key={record.key} record={record} association={workspaceKindLabel(record.kind, lang)} />)
                    : <p>{t("No source records to show in this date range.", "Bu tarih aralığında gösterilecek kaynak kaydı yok.", lang)}</p>}
            </section>
        </>
    );
}

function DmPanel({ summary }: { summary: UserSummary; }) {
    const lang = useEwogLanguage();
    const [period, setPeriod] = useState<DmPeriod>("day");
    const [bucket, setBucket] = useState("");
    const [limit, setLimit] = useState(PAGE);
    const { dm } = summary;
    const groups = groupDmDays(dm.days, period);
    const largest = groups.reduce((max, group) => Math.max(max, group.count), 1);
    const picked = groups.find(group => group.key === bucket);
    const delta = dm.previous ? dm.total - dm.previous.total : 0;

    function bucketName(key: string) {
        if (period === "month") return moment(key, "YYYY-MM").locale(lang === "tr" ? "tr" : "en").format("MMMM YYYY");
        if (period === "week") return t(`Week starting ${dateLabel(key, lang)}`, `${dateLabel(key, lang)} başlayan hafta`, lang);
        return dateLabel(key, lang);
    }

    const avgText = dm.days.length
        ? (lang === "tr" ? (dm.total / dm.days.length).toFixed(1).replace(".", ",") : (dm.total / dm.days.length).toFixed(1))
        : "—";

    return (
        <>
            <Metrics items={[
                { label: t("Sent DMs", "Gönderilen DM", lang), value: dm.total },
                { label: t("Active days", "Etkin gün", lang), value: dm.days.length },
                { label: t("Average per active day", "Etkin gün ortalaması", lang), value: avgText },
                { label: t("Busiest day", "En yoğun gün", lang), value: dm.peak?.count ?? "—", hint: dm.peak ? dateLabel(dm.peak.day, lang) : undefined }
            ]} />
            <small className="vc-ekozeti-muted">{t("Direct messages sent to this user recorded by DailySummary.", "Günlük’te bu kullanıcıya gönderildiği kaydedilen bire bir DM’ler.", lang)}</small>
            {dm.previous ? <WorkRow title={t("Comparison with previous equal period", "Önceki eşit dönemle karşılaştırma", lang)}
                meta={`${dateLabel(dm.previous.from, lang)} – ${dateLabel(dm.previous.to, lang)}`}>
                <p>{dm.previous.total} → {dm.total} {t("messages", "mesaj", lang)} · {delta > 0 ? `+${delta}` : delta}</p>
            </WorkRow> : null}
            <section className="vc-einbox-detail-section">
                <h3>{t("DM breakdown", "DM dağılımı", lang)}</h3>
                <div className="vc-einbox-detail-bar">
                    {([
                        ["day", t("Day", "Gün", lang)],
                        ["week", t("Week", "Hafta", lang)],
                        ["month", t("Month", "Ay", lang)]
                    ] as const).map(([key, label]) =>
                        <Button key={key} size="small" variant={period === key ? "primary" : "secondary"} aria-pressed={period === key}
                            onClick={() => { setPeriod(key); setLimit(PAGE); setBucket(""); }}>{label}</Button>)}
                </div>
                {groups.length ? <div className="vc-ekozeti-bars">
                    {groups.slice(0, limit).map(group => <div className="vc-ekozeti-bar" key={group.key}>
                        {period === "day" ? <span>{bucketName(group.key)}</span> : <Button size="small" variant={bucket === group.key ? "primary" : "secondary"}
                            aria-pressed={bucket === group.key} onClick={() => setBucket(bucket === group.key ? "" : group.key)}>{bucketName(group.key)}</Button>}
                        <meter min={0} max={largest} value={group.count} aria-label={t(`${bucketName(group.key)}, ${group.count} messages`, `${bucketName(group.key)}, ${group.count} mesaj`, lang)} />
                        <strong>{group.count}</strong>
                    </div>)}
                </div> : <p>{t("No sent DM records in this date range.", "Bu tarih aralığında gönderilen DM kaydı yok.", lang)}</p>}
                <More count={groups.length} limit={limit} setLimit={setLimit} />
            </section>
            {picked ? <section className="vc-einbox-detail-section">
                <h3>{t(`${bucketName(picked.key)} · daily breakdown`, `${bucketName(picked.key)} · günlük dağılım`, lang)}</h3>
                {picked.days.toReversed().map(entry => <WorkRow key={entry.day} title={dateLabel(entry.day, lang)} meta={t(`${entry.count} sent DMs`, `${entry.count} gönderilen DM`, lang)} />)}
            </section> : null}
        </>
    );
}

function ReportsPanel({ summary }: { summary: UserSummary; }) {
    const lang = useEwogLanguage();
    const [category, setCategory] = useState<Category | "all">("all");
    const [starred, setStarred] = useState(false);
    const [limit, setLimit] = useState(PAGE);
    const visible = summary.reports.filter(({ record }) => (category === "all" || categoryOf(record.report) === category) && (!starred || record.report.starred));
    return (
        <>
            <div className="vc-einbox-detail-bar">
                <label className="vc-einbox-detail-field">{t("Report type", "Rapor türü", lang)}<select value={category} onChange={event => {
                    const selected = summary.reportGroups.find(item => item.category === event.target.value);
                    setCategory(selected?.category ?? "all");
                    setLimit(PAGE);
                }}>
                    <option value="all">{t(`All types · ${summary.reports.length}`, `Tüm türler · ${summary.reports.length}`, lang)}</option>
                    {summary.reportGroups.map(group => <option key={group.category} value={group.category}>{group.name} · {group.count}</option>)}
                </select></label>
                <Button size="small" variant={starred ? "primary" : "secondary"} aria-pressed={starred} onClick={() => { setStarred(!starred); setLimit(PAGE); }}>{t("Starred only", "Yalnızca yıldızlılar", lang)}</Button>
            </div>
            {visible.length ? visible.slice(0, limit).map(({ record, association }) => <RecordCard key={record.key} record={record} association={association} />)
                : <p>{t("No reports match the selected filters.", "Seçilen filtrelerde rapor yok.", lang)}</p>}
            <More count={visible.length} limit={limit} setLimit={setLimit} />
        </>
    );
}

function FilesPanel({ summary }: { summary: UserSummary; }) {
    const lang = useEwogLanguage();
    const [kind, setKind] = useState<FileKind | "all">("all");
    const [limit, setLimit] = useState(PAGE);
    const files = summary.files.filter(entry => kind === "all" || entry.file.kind === kind);
    return (
        <>
            <Metrics items={[
                { label: t("Files", "Dosya", lang), value: summary.files.length },
                { label: t("Total size", "Toplam boyut", lang), value: formatSize(summary.fileBytes) },
                { label: t("Metadata stripped", "Meta verisi temizlenen", lang), value: summary.files.filter(item => item.file.removed?.length).length }
            ]} />
            <label className="vc-einbox-detail-field">{t("File type", "Dosya türü", lang)}<select value={kind} onChange={event => {
                setKind(FILE_KINDS.find(item => item === event.target.value) ?? "all");
                setLimit(PAGE);
            }}>
                <option value="all">{t("All files", "Tüm dosyalar", lang)}</option>
                {FILE_KINDS.map(type => <option key={type} value={type}>{fileKindLabel(type, lang)} · {summary.files.filter(entry => entry.file.kind === type).length}</option>)}
            </select></label>
            {files.length ? files.slice(0, limit).map(({ record, file }) => <RecordCard key={record.key} record={record}
                association={`${fileKindLabel(file.kind, lang)}${file.removed?.length ? t(" · Metadata stripped", " · Meta veri temizlendi", lang) : ""}`} />) : <p>{t("No file records of the selected type.", "Seçilen türde dosya kaydı yok.", lang)}</p>}
            <More count={files.length} limit={limit} setLimit={setLimit} />
        </>
    );
}

export function SummaryPanels({ summary, note }: { summary: UserSummary; note?: string; }) {
    const lang = useEwogLanguage();
    const [tab, setTab] = useState<Tab>("overview");
    const counts = { dm: summary.dm.total, reports: summary.reports.length, files: summary.files.length };

    return (
        <>
            <nav className="vc-einbox-detail-bar vc-ekozeti-tabs" aria-label={t("User summary sections", "Kullanıcı özeti bölümleri", lang)}>
                {TAB_KEYS.map(key => <Button key={key} size="small" variant={tab === key ? "primary" : "secondary"}
                    aria-pressed={tab === key} onClick={() => setTab(key)}>{tabLabel(key, lang)}{key !== "overview" ? ` · ${counts[key]}` : ""}</Button>)}
            </nav>
            {tab === "overview" ? <Overview summary={summary} note={note} /> : null}
            {tab === "dm" ? <DmPanel summary={summary} /> : null}
            {tab === "reports" ? <ReportsPanel summary={summary} /> : null}
            {tab === "files" ? <FilesPanel summary={summary} /> : null}
        </>
    );
}
