import { Button } from "@components/Button";
import { recordMessageId, WORKSPACE_LABELS, type WorkspaceRecord } from "@userplugins/eInbox/records";
import { type Category, categoryOf, jumpTo } from "@userplugins/eInbox/store";
import { WorkRow } from "@userplugins/eInbox/WorkPane";
import { type FileKind, formatSize } from "@userplugins/eMetadata/store";
import { copyWithToast } from "@utils/discord";
import { moment, useState } from "@webpack/common";
import type { ReactNode } from "react";

import { type DmPeriod, groupDmDays, type UserSummary } from "./summary";

const PAGE = 20;
const FILES = { image: "Görsel", video: "Video", audio: "Ses", file: "Diğer dosya" } as const;
const FILE_KINDS = Object.keys(FILES) as FileKind[];

const TABS = {
    overview: "Genel bakış",
    dm: "DM etkinliği",
    reports: "Raporlar",
    files: "Dosyalar"
} as const;
type Tab = keyof typeof TABS;

export function dateLabel(day: string | undefined) {
    return day ? moment(day, "YYYY-MM-DD").locale("tr").format("D MMM YYYY") : "—";
}

function timeLabel(time: number | undefined) {
    return time === undefined || !time ? "—" : moment(time).locale("tr").format("D MMM YYYY HH:mm");
}

function Metrics({ items }: { items: { label: string; value: ReactNode; hint?: string; }[]; }) {
    return (
        <div className="vc-einbox-details-grid">
            {items.map(({ label, value, hint }) => <div className="vc-einbox-details-card" key={label}><small>{label}</small><strong>{value}</strong>{hint ? <small>{hint}</small> : null}</div>)}
        </div>
    );
}

function More({ count, limit, setLimit }: { count: number; limit: number; setLimit(limit: number): void; }) {
    return count > limit ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE)}>Daha fazla göster · {count - limit} kayıt</Button> : null;
}

function RecordCard({ record, association }: { record: WorkspaceRecord; association?: string; }) {
    const { report } = record;
    const messageId = recordMessageId(record);
    const title = (report.title ?? report.text).replaceAll("**", "");
    const details = [...report.lines ?? [], ...report.members?.map(member => member.name) ?? []];
    const stamp = timeLabel(record.time);

    return (
        <WorkRow title={title} meta={[record.label, stamp, association].filter(Boolean).join(" · ")}
            actions={<>
                {report.jump ? <Button size="small" variant="secondary" onClick={() => report.jump && jumpTo(report.jump)}>Kaynağa git</Button> : null}
                {messageId ? <Button size="small" variant="secondary" onClick={() => copyWithToast(messageId, "Mesaj kimliği kopyalandı.")}>Mesaj ID’si</Button> : null}
            </>}>
            {report.title && report.text !== record.label ? <p>{report.text.replaceAll("**", "")}</p> : null}
            {details.length ? <details className="vc-ekozeti-details"><summary>Ayrıntıları göster</summary>
                <ul>{details.map((line, index) => <li key={index}>{line}</li>)}</ul>
            </details> : null}
        </WorkRow>
    );
}

function Overview({ summary, note }: { summary: UserSummary; note?: string; }) {
    return (
        <>
            <Metrics items={[
                { label: "Gönderilen DM", value: summary.dm.total, hint: `${summary.dm.days.length} etkin DM günü` },
                { label: "İlgili rapor", value: summary.reports.length, hint: `${summary.reports.filter(entry => entry.record.report.starred).length} yıldızlı` },
                { label: "Gönderilen dosya", value: summary.files.length, hint: formatSize(summary.fileBytes) }
            ]} />
            <WorkRow title="Kayıtların zaman aralığı"
                meta={summary.activityDays.length
                    ? `${dateLabel(summary.activityDays[0])} – ${dateLabel(summary.activityDays.at(-1))} · ${summary.activityDays.length} kayıtlı gün`
                    : "Bu dönemde etkinlik kaydı yok."} />
            {note ? <WorkRow title="Yerel kişi notu"><p>{note}</p></WorkRow> : null}
            <section className="vc-einbox-detail-section">
                <h3>Son kayıtlar</h3>
                {summary.recent.length ? summary.recent.slice(0, 6).map(record => <RecordCard key={record.key} record={record} association={WORKSPACE_LABELS[record.kind]} />)
                    : <p>Bu tarih aralığında gösterilecek kaynak kaydı yok.</p>}
            </section>
        </>
    );
}

function DmPanel({ summary }: { summary: UserSummary; }) {
    const [period, setPeriod] = useState<DmPeriod>("day");
    const [bucket, setBucket] = useState("");
    const [limit, setLimit] = useState(PAGE);
    const { dm } = summary;
    const groups = groupDmDays(dm.days, period);
    const largest = groups.reduce((max, group) => Math.max(max, group.count), 1);
    const picked = groups.find(group => group.key === bucket);
    const delta = dm.previous ? dm.total - dm.previous.total : 0;

    function bucketName(key: string) {
        if (period === "month") return moment(key, "YYYY-MM").locale("tr").format("MMMM YYYY");
        if (period === "week") return `${dateLabel(key)} başlayan hafta`;
        return dateLabel(key);
    }

    return (
        <>
            <Metrics items={[
                { label: "Gönderilen DM", value: dm.total },
                { label: "Etkin gün", value: dm.days.length },
                { label: "Etkin gün ortalaması", value: dm.days.length ? (dm.total / dm.days.length).toFixed(1).replace(".", ",") : "—" },
                { label: "En yoğun gün", value: dm.peak?.count ?? "—", hint: dm.peak ? dateLabel(dm.peak.day) : undefined }
            ]} />
            <small className="vc-ekozeti-muted">Günlük’te bu kullanıcıya gönderildiği kaydedilen bire bir DM’ler.</small>
            {dm.previous ? <WorkRow title="Önceki eşit dönemle karşılaştırma"
                meta={`${dateLabel(dm.previous.from)} – ${dateLabel(dm.previous.to)}`}>
                <p>{dm.previous.total} → {dm.total} mesaj · {delta > 0 ? `+${delta}` : delta}</p>
            </WorkRow> : null}
            <section className="vc-einbox-detail-section">
                <h3>DM dağılımı</h3>
                <div className="vc-einbox-detail-bar">
                    {([["day", "Gün"], ["week", "Hafta"], ["month", "Ay"]] as const).map(([key, label]) =>
                        <Button key={key} size="small" variant={period === key ? "primary" : "secondary"} aria-pressed={period === key}
                            onClick={() => { setPeriod(key); setLimit(PAGE); setBucket(""); }}>{label}</Button>)}
                </div>
                {groups.length ? <div className="vc-ekozeti-bars">
                    {groups.slice(0, limit).map(group => <div className="vc-ekozeti-bar" key={group.key}>
                        {period === "day" ? <span>{bucketName(group.key)}</span> : <Button size="small" variant={bucket === group.key ? "primary" : "secondary"}
                            aria-pressed={bucket === group.key} onClick={() => setBucket(bucket === group.key ? "" : group.key)}>{bucketName(group.key)}</Button>}
                        <meter min={0} max={largest} value={group.count} aria-label={`${bucketName(group.key)}, ${group.count} mesaj`} />
                        <strong>{group.count}</strong>
                    </div>)}
                </div> : <p>Bu tarih aralığında gönderilen DM kaydı yok.</p>}
                <More count={groups.length} limit={limit} setLimit={setLimit} />
            </section>
            {picked ? <section className="vc-einbox-detail-section">
                <h3>{bucketName(picked.key)} · günlük dağılım</h3>
                {picked.days.toReversed().map(entry => <WorkRow key={entry.day} title={dateLabel(entry.day)} meta={`${entry.count} gönderilen DM`} />)}
            </section> : null}
        </>
    );
}

function ReportsPanel({ summary }: { summary: UserSummary; }) {
    const [category, setCategory] = useState<Category | "all">("all");
    const [starred, setStarred] = useState(false);
    const [limit, setLimit] = useState(PAGE);
    const visible = summary.reports.filter(({ record }) => (category === "all" || categoryOf(record.report) === category) && (!starred || record.report.starred));
    return (
        <>
            <div className="vc-einbox-detail-bar">
                <label className="vc-einbox-detail-field">Rapor türü<select value={category} onChange={event => {
                    const selected = summary.reportGroups.find(item => item.category === event.target.value);
                    setCategory(selected?.category ?? "all");
                    setLimit(PAGE);
                }}>
                    <option value="all">Tüm türler · {summary.reports.length}</option>
                    {summary.reportGroups.map(group => <option key={group.category} value={group.category}>{group.name} · {group.count}</option>)}
                </select></label>
                <Button size="small" variant={starred ? "primary" : "secondary"} aria-pressed={starred} onClick={() => { setStarred(!starred); setLimit(PAGE); }}>Yalnızca yıldızlılar</Button>
            </div>
            {visible.length ? visible.slice(0, limit).map(({ record, association }) => <RecordCard key={record.key} record={record} association={association} />)
                : <p>Seçilen filtrelerde rapor yok.</p>}
            <More count={visible.length} limit={limit} setLimit={setLimit} />
        </>
    );
}

function FilesPanel({ summary }: { summary: UserSummary; }) {
    const [kind, setKind] = useState<FileKind | "all">("all");
    const [limit, setLimit] = useState(PAGE);
    const files = summary.files.filter(entry => kind === "all" || entry.file.kind === kind);
    return (
        <>
            <Metrics items={[
                { label: "Dosya", value: summary.files.length },
                { label: "Toplam boyut", value: formatSize(summary.fileBytes) },
                { label: "Meta verisi temizlenen", value: summary.files.filter(item => item.file.removed?.length).length }
            ]} />
            <label className="vc-einbox-detail-field">Dosya türü<select value={kind} onChange={event => {
                setKind(FILE_KINDS.find(item => item === event.target.value) ?? "all");
                setLimit(PAGE);
            }}>
                <option value="all">Tüm dosyalar</option>
                {FILE_KINDS.map(type => <option key={type} value={type}>{FILES[type]} · {summary.files.filter(entry => entry.file.kind === type).length}</option>)}
            </select></label>
            {files.length ? files.slice(0, limit).map(({ record, file }) => <RecordCard key={record.key} record={record}
                association={`${FILES[file.kind]}${file.removed?.length ? " · Meta veri temizlendi" : ""}`} />) : <p>Seçilen türde dosya kaydı yok.</p>}
            <More count={files.length} limit={limit} setLimit={setLimit} />
        </>
    );
}

export function SummaryPanels({ summary, note }: { summary: UserSummary; note?: string; }) {
    const [tab, setTab] = useState<Tab>("overview");
    const counts = { dm: summary.dm.total, reports: summary.reports.length, files: summary.files.length };

    return (
        <>
            <nav className="vc-einbox-detail-bar vc-ekozeti-tabs" aria-label="Kullanıcı özeti bölümleri">
                {(Object.keys(TABS) as Tab[]).map(key => <Button key={key} size="small" variant={tab === key ? "primary" : "secondary"}
                    aria-pressed={tab === key} onClick={() => setTab(key)}>{TABS[key]}{key !== "overview" ? ` · ${counts[key]}` : ""}</Button>)}
            </nav>
            {tab === "overview" ? <Overview summary={summary} note={note} /> : null}
            {tab === "dm" ? <DmPanel summary={summary} /> : null}
            {tab === "reports" ? <ReportsPanel summary={summary} /> : null}
            {tab === "files" ? <FilesPanel summary={summary} /> : null}
        </>
    );
}
