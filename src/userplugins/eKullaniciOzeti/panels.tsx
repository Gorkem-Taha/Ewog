import { Button } from "@components/Button";
import { recordMessageId, WORKSPACE_LABELS, type WorkspaceRecord } from "@userplugins/eInbox/records";
import { type Category, categoryOf, jumpTo } from "@userplugins/eInbox/store";
import { WorkRow } from "@userplugins/eInbox/WorkPane";
import { type FileKind, formatSize } from "@userplugins/eMetadata/store";
import { copyWithToast } from "@utils/discord";
import { moment, useState } from "@webpack/common";
import type { ReactNode } from "react";

import { type DmPeriod, type FollowUpStatus, groupDmDays, type UserSummary } from "./summary";

const PAGE = 20;
const FILES = { image: "Görsel", video: "Video", audio: "Ses", file: "Diğer dosya" } as const;
const FILE_KINDS = Object.keys(FILES) as FileKind[];
const TRACKING: Record<FollowUpStatus, string> = {
    awaiting: "Yanıt bekleniyor",
    overdue: "Süresi geçti",
    answered: "Yanıt alındı",
    closed: "Elle kapatıldı"
};

const TABS = {
    overview: "Genel bakış",
    dm: "DM etkinliği",
    reports: "Raporlar",
    tracking: "Cevap takibi",
    work: "Görev ve kararlar",
    files: "Dosyalar"
} as const;
type Tab = keyof typeof TABS;

export function dateLabel(day: string | undefined) {
    return day ? moment(day, "YYYY-MM-DD").locale("tr").format("D MMM YYYY") : "—";
}

function timeLabel(time: number | undefined) {
    return time === undefined || !time ? "—" : moment(time).locale("tr").format("D MMM YYYY HH:mm");
}

export function responseLabel(value: number | undefined) {
    if (value === undefined) return "—";
    const seconds = Math.floor(value / 1000);
    if (seconds < 60) return seconds < 1 ? "1 sn’den az" : `${seconds} sn`;
    const minutes = Math.floor(seconds / 60);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    return [days ? `${days} gün` : "", hours ? `${hours} sa` : "", minutes % 60 ? `${minutes % 60} dk` : ""].filter(Boolean).join(" ");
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
    const stamp = record.time ? record.kind === "task" ? dateLabel(moment(record.time).format("YYYY-MM-DD")) : timeLabel(record.time) : "Son tarih yok";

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
    const open = summary.tasks.filter(entry => entry.state !== "done").length;
    return (
        <>
            <Metrics items={[
                { label: "Gönderilen DM", value: summary.dm.total, hint: `${summary.dm.days.length} etkin DM günü` },
                { label: "İlgili rapor", value: summary.reports.length, hint: `${summary.reports.filter(entry => entry.record.report.starred).length} yıldızlı` },
                { label: "Açık görev", value: open, hint: `${summary.tasks.filter(entry => entry.state === "overdue").length} gecikmiş` },
                { label: "Bekleyen takip", value: summary.awaiting, hint: `${summary.overdue} süresi geçmiş` },
                { label: "Karar", value: summary.decisions.length },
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

function TrackingPanel({ summary }: { summary: UserSummary; }) {
    const [filter, setFilter] = useState<FollowUpStatus | "all">("all");
    const [limit, setLimit] = useState(PAGE);
    const visible = summary.tracking.filter(entry => filter === "all" || entry.state === filter);
    return (
        <>
            <Metrics items={[
                { label: "Bekleyen", value: summary.awaiting, hint: `${summary.overdue} süresi geçmiş` },
                { label: "Dönemde alınan yanıt", value: summary.answered },
                { label: "Ortalama yanıt süresi", value: responseLabel(summary.averageResponse), hint: `${summary.responseCount} ölçülebilen yanıt` },
                { label: "Ortanca yanıt süresi", value: responseLabel(summary.medianResponse) }
            ]} />
            <small className="vc-ekozeti-muted">Takip durumları dönem sonuna, dönem sürüyorsa bugüne göre gösterilir. Süre, takibe alma ile doğrudan yanıt arasındadır.</small>
            <label className="vc-einbox-detail-field">Takip durumu<select value={filter} onChange={event => {
                const selected = (Object.keys(TRACKING) as FollowUpStatus[]).find(key => key === event.target.value);
                setFilter(selected ?? "all");
                setLimit(PAGE);
            }}>
                <option value="all">Tüm takipler</option>
                {(Object.keys(TRACKING) as FollowUpStatus[]).map(status => <option key={status} value={status}>{TRACKING[status]}</option>)}
            </select></label>
            {visible.length ? visible.slice(0, limit).map(({ item, state }) => {
                const completed = state === "answered" || state === "closed";
                const duration = state === "answered" && item.closed !== undefined && item.closed >= item.created
                    ? ` · ${responseLabel(item.closed - item.created)}` : "";
                return <WorkRow key={item.messageId} title={item.place} meta={`${TRACKING[state]}${duration}`}
                    actions={<>
                        <Button size="small" variant="secondary" onClick={() => jumpTo(item.jump)}>Asıl mesaj</Button>
                        {completed && item.reply ? <Button size="small" variant="secondary" onClick={() => item.reply && jumpTo(item.reply)}>Yanıta git</Button> : null}
                    </>}>
                    <small>Takibe alındı {timeLabel(item.created)} · Hatırlatma {timeLabel(item.due)}{completed ? ` · Kapandı ${timeLabel(item.closed)}` : ""}</small>
                </WorkRow>;
            }) : <p>Seçilen filtrelerde takip yok.</p>}
            <More count={visible.length} limit={limit} setLimit={setLimit} />
        </>
    );
}

function WorkPanel({ summary }: { summary: UserSummary; }) {
    const [limit, setLimit] = useState(PAGE);
    const [onlyOpen, setOnlyOpen] = useState(false);
    const tasks = summary.tasks.filter(entry => !onlyOpen || entry.state !== "done");
    return (
        <>
            <Metrics items={[
                { label: "Açık görev", value: summary.tasks.filter(entry => entry.state !== "done").length },
                { label: "Tamamlandı", value: summary.tasks.filter(entry => entry.state === "done").length },
                { label: "Karar", value: summary.decisions.length },
                { label: "Bekleyen hatırlatıcı", value: summary.reminders.length }
            ]} />
            <section className="vc-einbox-detail-section">
                <div className="vc-einbox-detail-bar">
                    <h3>Görevler</h3>
                    <Button size="small" variant={onlyOpen ? "primary" : "secondary"} aria-pressed={onlyOpen} onClick={() => { setOnlyOpen(!onlyOpen); setLimit(PAGE); }}>Yalnızca açıklar</Button>
                </div>
                <small className="vc-ekozeti-muted">Görev tarih filtresi son tarihe göre çalışır. Tarihsiz görevler ve görevlerin bugünkü durumu ayrıca gösterilir.</small>
                {tasks.length ? tasks.slice(0, limit).map(({ record, state, pinned }) =>
                    <RecordCard key={record.key} record={record} association={[state === "overdue" ? "Gecikti" : "", pinned ? "Kişi notuna bağlı" : ""].filter(Boolean).join(" · ")} />)
                    : <p>Bu kapsamda görev yok.</p>}
            </section>
            <section className="vc-einbox-detail-section">
                <h3>Kararlar</h3>
                {summary.decisions.length ? summary.decisions.slice(0, limit).map(({ record, pinned }) =>
                    <RecordCard key={record.key} record={record} association={pinned ? "Kişi notuna bağlı" : undefined} />) : <p>Bu aralıkta karar yok.</p>}
            </section>
            <section className="vc-einbox-detail-section">
                <h3>Bekleyen hatırlatıcılar</h3>
                {summary.reminders.length ? summary.reminders.slice(0, limit).map(item => (
                    <WorkRow key={item.id} title={item.snippet} meta={`${timeLabel(item.due)} · ${item.place}`}
                        actions={<Button size="small" variant="secondary" onClick={() => jumpTo(item.jump)}>Mesaja git</Button>} />
                )) : <p>Bu aralıkta kayıtlı hatırlatıcı yok.</p>}
            </section>
            <More count={Math.max(tasks.length, summary.decisions.length, summary.reminders.length)} limit={limit} setLimit={setLimit} />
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
                { label: "Sürüm kaydı olan", value: summary.files.filter(item => item.version).length },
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
    const counts = { dm: summary.dm.total, reports: summary.reports.length, tracking: summary.tracking.length, work: summary.tasks.length + summary.decisions.length + summary.reminders.length, files: summary.files.length };

    return (
        <>
            <nav className="vc-einbox-detail-bar vc-ekozeti-tabs" aria-label="Kullanıcı özeti bölümleri">
                {(Object.keys(TABS) as Tab[]).map(key => <Button key={key} size="small" variant={tab === key ? "primary" : "secondary"}
                    aria-pressed={tab === key} onClick={() => setTab(key)}>{TABS[key]}{key !== "overview" ? ` · ${counts[key]}` : ""}</Button>)}
            </nav>
            {tab === "overview" ? <Overview summary={summary} note={note} /> : null}
            {tab === "dm" ? <DmPanel summary={summary} /> : null}
            {tab === "reports" ? <ReportsPanel summary={summary} /> : null}
            {tab === "tracking" ? <TrackingPanel summary={summary} /> : null}
            {tab === "work" ? <WorkPanel summary={summary} /> : null}
            {tab === "files" ? <FilesPanel summary={summary} /> : null}
        </>
    );
}
