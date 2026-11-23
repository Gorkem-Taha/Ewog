import "./style.css";

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey, formatVoice, fullDay } from "@userplugins/eDaily/store";
import { jumpTo, reportTime } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { moment, useState } from "@webpack/common";

const WEEKDAYS = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];

interface CalendarEntry {
    id: string;
    title: string;
    type: string;
    jump?: string;
    time?: number;
}

function Calendar() {
    const [day, setDay] = useState(() => dayKey());
    const [month, setMonth] = useState(() => dayKey().slice(0, 7));
    const data = useWorkspace();
    const entries = new Map<string, CalendarEntry[]>();

    function add(key: string, entry: CalendarEntry) {
        const bucket = entries.get(key) ?? [];
        bucket.push(entry);
        entries.set(key, bucket);
    }

    for (const task of data.tasks) if (task.due) add(task.due, { id: task.messageId, title: task.title, type: task.done ? "Tamamlanan görev" : "Görev", jump: task.jump });
    for (const item of data.tracking) add(dayKey(item.closed ?? item.due), { id: item.messageId, title: item.place, type: item.closed ? "Yanıtlanan takip" : "Cevap takibi", jump: item.reply ?? item.jump, time: item.closed ?? item.due });
    for (const reminder of data.reminders) add(dayKey(reminder.due), { id: reminder.id, title: reminder.snippet, type: "Hatırlatıcı", jump: reminder.jump, time: reminder.due });
    for (const report of data.reports) {
        const time = reportTime(report);
        add(dayKey(time), { id: report.id, title: report.title ?? report.text.replaceAll("**", ""), type: "Rapor", jump: report.jump, time });
    }

    const first = moment(month, "YYYY-MM", true).startOf("month");
    const offset = (first.day() + 6) % 7;
    const cells = Array.from({ length: Math.ceil((offset + first.daysInMonth()) / 7) * 7 }, (_, i) => first.clone().add(i - offset, "days"));
    const picked = entries.get(day)?.toSorted((a, b) => (a.time ?? 0) - (b.time ?? 0)) ?? [];
    const stats = data.dayStats[day] && fullDay(data.dayStats[day]);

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
        <WorkPane title="Takvim" icon="▦" color="#5966c7" count={1} empty="">
            <div className="vc-etakvim-calendar">
                <div className="vc-etakvim-month">
                    <Button size="small" variant="secondary" aria-label="Önceki ay" onClick={() => changeMonth(-1)}>‹</Button>
                    <strong aria-live="polite">{first.clone().locale("tr").format("MMMM YYYY")}</strong>
                    <Button size="small" variant="secondary" aria-label="Sonraki ay" onClick={() => changeMonth(1)}>›</Button>
                    <Button size="small" variant="secondary" onClick={() => pick(dayKey())}>Bugün</Button>
                    <input type="month" aria-label="Yıl ve ay" value={month} onChange={event => {
                        if (moment(event.target.value, "YYYY-MM", true).isValid()) pick(event.target.value + "-01");
                    }} />
                </div>
                <div className="vc-etakvim-grid">
                    {WEEKDAYS.map(name => <small key={name}>{name}</small>)}
                    {cells.map(cell => {
                        const key = cell.format("YYYY-MM-DD");
                        const count = entries.get(key)?.length ?? 0;
                        return (
                            <Button key={key} size="small" variant={key === day ? "primary" : "secondary"} aria-pressed={key === day}
                                data-outside={!key.startsWith(month)} aria-label={`${cell.clone().locale("tr").format("D MMMM YYYY")}, ${count} kayıt`}
                                onClick={() => pick(key)}>{cell.date()}{count ? <small>{count}</small> : null}</Button>
                        );
                    })}
                </div>
            </div>
            <h3>{moment(day, "YYYY-MM-DD").locale("tr").format("D MMMM YYYY dddd")}</h3>
            {stats ? <p>{stats.messages} mesaj · {formatVoice(stats.voice)} seste · {formatVoice(Object.values(stats.games).reduce((sum, time) => sum + time, 0))} oyunda</p> : null}
            {picked.length ? picked.map(entry => (
                <WorkRow key={`${entry.type}-${entry.id}`} title={entry.title}
                    meta={entry.time ? `${entry.type} · ${moment(entry.time).format("HH:mm")}` : entry.type}
                    actions={entry.jump ? <Button size="small" onClick={() => entry.jump && jumpTo(entry.jump)}>Kaynağa git</Button> : null} />
            )) : <p>Bu günde görev, hatırlatıcı, takip veya rapor yok.</p>}
        </WorkPane>
    );
}

export const CalendarView = ErrorBoundary.wrap(Calendar);

export default definePlugin({
    name: "ETakvim",
    description: "Görevleri, hatırlatıcıları, takipleri ve günlük raporları EInbox takviminde bir araya getirir.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["EInbox"]
});
