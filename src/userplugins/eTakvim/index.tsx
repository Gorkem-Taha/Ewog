import "@userplugins/eInbox/details.css";
import "./style.css";

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey, formatVoice, fullDay, useDaily } from "@userplugins/eDaily/store";
import { type WorkspaceKind, workspaceRecords } from "@userplugins/eInbox/records";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { moment, useState } from "@webpack/common";

const WEEKDAYS = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
const TYPES = {
    task: "Görev",
    reminder: "Hatırlatıcı",
    tracking: "Takip",
    decision: "Karar",
    file: "Dosya",
    report: "Rapor"
} as const;
type Kind = WorkspaceKind | "tracking" | "reminder";
const KINDS = Object.keys(TYPES) as Kind[];

interface CalendarEntry {
    id: string;
    title: string;
    kind: Kind;
    jump?: string;
    time?: number;
    detail?: string;
}

function buildEntries(data: ReturnType<typeof useWorkspace>, min: string, max: string) {
    const entries = new Map<string, CalendarEntry[]>();

    function add(key: string, entry: CalendarEntry) {
        if (key < min || key > max) return;
        const bucket = entries.get(key) ?? [];
        bucket.push(entry);
        entries.set(key, bucket);
    }

    for (const { kind, report, label, time, key } of workspaceRecords(data)) {
        if (!time) continue;
        const title = (report.title ?? report.text).replaceAll("**", "");
        add(dayKey(time), { id: key, kind, title, jump: report.jump, time: kind === "task" ? undefined : time, detail: label });
    }
    for (const item of data.tracking) {
        const time = item.closed ?? item.due;
        add(dayKey(time), { id: item.messageId, title: item.place, kind: "tracking", jump: item.reply ?? item.jump, time, detail: item.closed ? "Yanıtlandı" : "Yanıt bekleniyor" });
    }
    for (const reminder of data.reminders) {
        add(dayKey(reminder.due), { id: reminder.id, title: reminder.snippet, kind: "reminder", jump: reminder.jump, time: reminder.due, detail: reminder.place });
    }
    for (const list of entries.values()) list.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    return entries;
}

function DayDetails({ day, entries, filter, compact }: {
    day: string;
    entries: CalendarEntry[];
    filter: Kind | "all";
    compact?: boolean;
}) {
    const raw = useDaily(s => s.days[day]);
    const stats = raw && fullDay(raw);
    const visible = entries.filter(entry => filter === "all" || filter === entry.kind);
    const active = KINDS.filter(kind => visible.some(entry => entry.kind === kind));
    const games = stats ? Object.values(stats.games).reduce((sum, time) => sum + time, 0) : 0;
    const stamp = moment(day, "YYYY-MM-DD").locale("tr");
    return (
        <section className="vc-etakvim-day">
            <header className="vc-etakvim-day-header">
                <h3>{stamp.format(compact ? "D MMMM dddd" : "D MMMM YYYY dddd")}</h3>
                <small>{visible.length} kayıt</small>
            </header>
            {stats ? <div className="vc-etakvim-stats">
                <span><b>{stats.messages}</b> gönderilen mesaj</span>
                <span><b>{formatVoice(stats.voice)}</b> sesli kanal</span>
                <span><b>{formatVoice(games)}</b> oyun</span>
            </div> : null}
            {active.length ? active.map(kind => (
                <section className="vc-einbox-detail-section" key={kind}>
                    <h4 className="vc-etakvim-kind" data-kind={kind}>{TYPES[kind]} · {visible.filter(entry => entry.kind === kind).length}</h4>
                    {visible.filter(entry => entry.kind === kind).map(entry => (
                        <WorkRow key={entry.id} title={entry.title}
                            meta={[entry.time && moment(entry.time).format("HH:mm"), entry.detail].filter(Boolean).join(" · ")}
                            actions={entry.jump ? <Button size="small" variant="secondary" onClick={() => entry.jump && jumpTo(entry.jump)}>Kaynağa git</Button> : null} />
                    ))}
                </section>
            )) : <p>Bu gün için seçili türde kayıt yok.</p>}
        </section>
    );
}

function Calendar() {
    const [day, setDay] = useState(() => dayKey());
    const [month, setMonth] = useState(() => dayKey().slice(0, 7));
    const [view, setView] = useState<"month" | "agenda">("month");
    const [filter, setFilter] = useState<Kind | "all">("all");
    const data = useWorkspace();

    const first = moment(month, "YYYY-MM", true).startOf("month");
    const offset = (first.day() + 6) % 7;
    const cells = Array.from({ length: Math.ceil((offset + first.daysInMonth()) / 7) * 7 }, (_, i) => first.clone().add(i - offset, "days"));
    const entries = buildEntries(data, cells[0].format("YYYY-MM-DD"), cells[cells.length - 1].format("YYYY-MM-DD"));
    const monthDays = cells.filter(date => date.format("YYYY-MM") === month).map(date => date.format("YYYY-MM-DD"));
    const agendaDays = monthDays.filter(key => (filter === "all" && data.dayStats[key]) || entries.get(key)?.some(entry => filter === "all" || entry.kind === filter));

    function pick(key: string) {
        setDay(key);
        setMonth(key.slice(0, 7));
    }

    function changeMonth(delta: number) {
        const next = first.clone().add(delta, "month");
        next.date(Math.min(moment(day, "YYYY-MM-DD").date(), next.daysInMonth()));
        pick(next.format("YYYY-MM-DD"));
    }

    return (
        <WorkPane title="Takvim" icon="▦" color="#5966c7" count={1} empty=""
            controls={<div className="vc-etakvim-controls">
                <div className="vc-einbox-detail-bar">
                    <Button size="small" variant="secondary" aria-label="Önceki ay" onClick={() => changeMonth(-1)}>‹</Button>
                    <strong aria-live="polite">{first.clone().locale("tr").format("MMMM YYYY")}</strong>
                    <Button size="small" variant="secondary" aria-label="Sonraki ay" onClick={() => changeMonth(1)}>›</Button>
                    <Button size="small" variant="secondary" onClick={() => pick(dayKey())}>Bugün</Button>
                    <label className="vc-einbox-detail-field">Yıl ve ay<input type="month" value={month} onChange={event => {
                        if (moment(event.target.value, "YYYY-MM", true).isValid()) pick(event.target.value + "-01");
                    }} /></label>
                    <Button size="small" variant={view === "month" ? "primary" : "secondary"} aria-pressed={view === "month"} onClick={() => setView("month")}>Ay</Button>
                    <Button size="small" variant={view === "agenda" ? "primary" : "secondary"} aria-pressed={view === "agenda"} onClick={() => setView("agenda")}>Ajanda</Button>
                </div>
                <div className="vc-einbox-detail-bar" aria-label="Takvim kayıt filtresi">
                    <Button size="small" variant={filter === "all" ? "primary" : "secondary"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Tümü</Button>
                    {KINDS.map(kind => <Button key={kind} size="small" variant={filter === kind ? "primary" : "secondary"} aria-pressed={filter === kind}
                        onClick={() => setFilter(kind)}><span className="vc-etakvim-dot" data-kind={kind} aria-hidden />{TYPES[kind]}</Button>)}
                </div>
            </div>}>
            <div className="vc-etakvim-shell">
                {view === "month" ? (
                    <div className="vc-etakvim-layout">
                        <div className="vc-etakvim-grid">
                            {WEEKDAYS.map(name => <small key={name}>{name}</small>)}
                            {cells.map(cell => {
                                const key = cell.format("YYYY-MM-DD");
                                const list = entries.get(key)?.filter(entry => filter === "all" || filter === entry.kind) ?? [];
                                const kindCounts = KINDS.map(kind => ({ kind, count: list.filter(entry => entry.kind === kind).length })).filter(item => item.count);
                                return (
                                    <Button key={key} size="small" variant={key === day ? "primary" : "secondary"} aria-pressed={key === day}
                                        aria-current={key === dayKey() ? "date" : undefined} data-outside={!key.startsWith(month)}
                                        aria-label={`${cell.clone().locale("tr").format("D MMMM YYYY")}, ${list.length} kayıt${data.dayStats[key] ? ", günlük istatistik var" : ""}`}
                                        onClick={() => pick(key)}>
                                        <span>{cell.date()}</span>
                                        <span className="vc-etakvim-cell-dots">{kindCounts.map(({ kind, count }) =>
                                            <span key={kind} className="vc-etakvim-dot" data-kind={kind} title={`${count} ${TYPES[kind]}`} aria-hidden />)}</span>
                                    </Button>
                                );
                            })}
                        </div>
                        <DayDetails day={day} entries={entries.get(day) ?? []} filter={filter} />
                    </div>
                ) : (
                    <div className="vc-etakvim-agenda">
                        <small>{agendaDays.length} günde kayıt var</small>
                        {agendaDays.length ? agendaDays.map(key => <DayDetails key={key} day={key} entries={entries.get(key) ?? []} filter={filter} compact />)
                            : <p>Bu ayda seçili türde kayıt yok.</p>}
                    </div>
                )}
            </div>
        </WorkPane>
    );
}

export const CalendarView = ErrorBoundary.wrap(Calendar);

export default definePlugin({
    name: "ETakvim",
    description: "Görevleri, hatırlatıcıları, takipleri ve günlük raporları ay ve ajanda görünümlerinde toplar.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["EInbox"]
});
