import { DateFilter } from "@userplugins/eInbox/DateFilter";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { reportTime, useInbox } from "@userplugins/eInbox/store";
import { VIEW_META } from "@userplugins/eInbox/viewMeta";
import { isProtectedTarget, useConcealKey } from "@userplugins/eLock/state";
import { classNameFactory } from "@utils/css";
import { ChannelStore, Clickable, GuildStore, moment, UserStore, useState } from "@webpack/common";

import { addTo, type Day, dayKey, emptyDay, formatVoice, fullDay, shortDuration, useDaily } from "./store";

const cl = classNameFactory("vc-edaily-");

const PERIODS = {
    today: { label: "Bugün", days: 1, offset: 0 },
    yesterday: { label: "Dün", days: 1, offset: 1 },
    week: { label: "Son 7 gün", days: 7, offset: 0 },
    month: { label: "Son 30 gün", days: 30, offset: 0 }
} as const;

type Period = keyof typeof PERIODS;

function periodKeys(period: Period) {
    const { days, offset } = PERIODS[period];
    return Array.from({ length: days }, (_, i) => dayKey(moment().subtract(offset + days - 1 - i, "days").valueOf()));
}

function sumDays(days: Day[]) {
    const total = emptyDay();
    for (const day of days) {
        total.voice += day.voice;
        total.messages += day.messages;
        day.hours.forEach((v, h) => total.hours[h] += v);
        day.voiceHours.forEach((v, h) => total.voiceHours[h] += v);
        for (const [k, v] of Object.entries(day.people)) addTo(total.people, k, v);
        for (const [k, v] of Object.entries(day.channels)) addTo(total.channels, k, v);
        for (const [k, v] of Object.entries(day.games)) addTo(total.games, k, v);
    }
    return total;
}

const top = (record: Record<string, number>, count: number) => Object.entries(record).sort((a, b) => b[1] - a[1]).slice(0, count);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function personName(key: string) {
    const [kind, id] = key.split(":");
    if (kind === "u") {
        const user = UserStore.getUser(id);
        return user ? user.globalName ?? user.username : "Bilinmeyen kullanıcı";
    }
    if (kind === "g") return GuildStore.getGuild(id)?.name ?? "Bilinmeyen sunucu";
    return ChannelStore.getChannel(id)?.name || "Grup sohbeti";
}

const personKind = (key: string) => key.startsWith("u:") ? "DM" : key.startsWith("g:") ? "Sunucu" : "Grup";

function channelName(id: string) {
    const channel = ChannelStore.getChannel(id);
    if (!channel) return "Silinmiş kanal";
    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined;
    return guild ? `${channel.name} · ${guild}` : channel.name || "Özel arama";
}

function streak(days: Record<string, Partial<Day>>) {
    let count = 0;
    const active = (i: number) => {
        const day = days[dayKey(moment().subtract(i, "days").valueOf())];
        return Boolean(day?.messages || day?.voice);
    };
    for (let i = active(0) ? 0 : 1; active(i); i++) count++;
    return count;
}

interface ColumnsProps {
    title: string;
    values: number[];
    names: string[];
    label(value: number): string;
    highlight?: number;
    onPick?(index: number): void;
}

function Columns({ title, values, names, label, highlight, onPick }: ColumnsProps) {
    const max = Math.max(1, ...values);
    const dense = values.length > 12;

    return (
        <div className={cl("card")}>
            <div className={cl("card-title")}>{title}</div>
            <div className={cl("bars", { dense })}>
                {values.map((value, i) => (
                    <div key={names[i]} className={cl("bar-col", { pickable: Boolean(onPick) })} title={`${names[i]}: ${label(value)}`} onClick={onPick ? () => onPick(i) : undefined}>
                        {dense ? null : <span className={cl("bar-value")}>{value ? label(value) : ""}</span>}
                        <div className={cl("bar-track")}>
                            <div className={cl("bar", { highlight: i === highlight })} style={{ height: `${value / max * 100}%` }} />
                        </div>
                        <span className={cl("bar-name")}>{!dense || i % 3 === 0 ? names[i] : ""}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

interface RankingProps {
    title: string;
    rows: [string, number][];
    name(key: string): string;
    value(amount: number): string;
    tag?(key: string): string;
    empty: string;
}

function Ranking({ title, rows, name, value, tag, empty }: RankingProps) {
    const max = Math.max(1, ...rows.map(r => r[1]));

    return (
        <div className={cl("card")}>
            <div className={cl("card-title")}>{title}</div>
            {rows.length
                ? rows.map(([key, amount]) => (
                    <div key={key} className={cl("row")}>
                        {tag ? <span className={cl("tag")}>{tag(key)}</span> : null}
                        <span className={cl("row-name")}>{name(key)}</span>
                        <span className={cl("row-value")}>{value(amount)}</span>
                        <div className={cl("row-bar")} style={{ width: `${amount / max * 100}%` }} />
                    </div>
                ))
                : <div className={cl("empty")}>{empty}</div>}
        </div>
    );
}

type View = Period | "archive" | `day:${string}`;

const isPeriod = (view: View): view is Period => view in PERIODS;
const weekEnding = (key: string) => Array.from({ length: 7 }, (_, i) => dayKey(moment(key).subtract(6 - i, "days").valueOf()));

function Summary({ keys, days, onPickDay }: { keys: string[]; days: Record<string, Partial<Day>>; onPickDay(key: string): void; }) {
    const from = moment(keys[0]).valueOf();
    const to = moment(keys.at(-1)).endOf("day").valueOf();
    useConcealKey();
    const mentions = useInbox(s => s.reports.filter(r => r.category === "mention" && reportTime(r) >= from && reportTime(r) <= to && !isProtectedTarget(r)).length);

    const total = sumDays(keys.map(k => fullDay(days[k])));
    const played = sum(Object.values(total.games));
    const hasHours = sum(total.hours) > 0;
    const busiestHour = total.hours.indexOf(Math.max(...total.hours));
    const single = keys.length === 1 ? fullDay(days[keys[0]]) : undefined;
    const trendKeys = keys.length === 1 ? weekEnding(keys[0]) : keys;
    const trend = trendKeys.map(k => fullDay(days[k]));
    const trendNames = trendKeys.map(k => keys.length > 7 ? moment(k).format("D") : k === dayKey() ? "Bugün" : moment(k).format("ddd D"));
    const hourNames = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
    const activeDays = trend.filter(d => d.messages || d.voice).length;
    const trendTitle = keys.length > 7 ? "Son 30 gün" : "7 günlük görünüm";
    const pick = (i: number) => onPickDay(trendKeys[i]);

    return (
        <div className={cl("content")}>
            <div className={cl("stats")}>
                <div className={cl("stat")}><b>{formatVoice(total.voice)}</b><span>seste</span></div>
                <div className={cl("stat")}><b>{total.messages}</b><span>mesaj gönderdin</span></div>
                <div className={cl("stat")}><b>{formatVoice(played)}</b><span>oyunda</span></div>
                <div className={cl("stat")}><b>{mentions}</b><span>etiket ve kelime</span></div>
                <div className={cl("stat")}>
                    <b>{hasHours ? `${String(busiestHour).padStart(2, "0")}:00` : "–"}</b>
                    <span>en çok yazdığın saat</span>
                </div>
                {single
                    ? (
                        <div className={cl("stat")}>
                            <b>{single.first ? `${moment(single.first).format("HH:mm")} – ${moment(single.last).format("HH:mm")}` : "–"}</b>
                            <span>ilk ve son etkinlik</span>
                        </div>
                    )
                    : (
                        <div className={cl("stat")}>
                            <b>{Math.round(total.messages / keys.length)}</b>
                            <span>günlük ortalama mesaj · {activeDays}/{keys.length} gün aktif</span>
                        </div>
                    )}
            </div>
            <div className={cl("grid")}>
                <Columns title="Saatlere göre mesaj" values={total.hours} names={hourNames} label={String} highlight={hasHours ? busiestHour : undefined} />
                <Columns title="Saatlere göre ses" values={total.voiceHours} names={hourNames} label={shortDuration} />
            </div>
            <div className={cl("grid")}>
                <Ranking title="En çok yazdıkların" rows={top(total.people, 8)} name={personName} tag={personKind} value={n => `${n} mesaj`} empty="Bu dönemde mesaj göndermedin." />
                <Ranking title="En çok kaldığın ses kanalları" rows={top(total.channels, 8)} name={channelName} value={formatVoice} empty="Bu dönemde seste kalmadın." />
            </div>
            <Ranking title="Oyunlar" rows={top(total.games, 8)} name={n => n} value={formatVoice} empty="Bu dönemde oyun algılanmadı. Oyun algılama arRPC ile çalışır." />
            <div className={cl("grid")}>
                <Columns title={`${trendTitle} · ses`} values={trend.map(d => d.voice)} names={trendNames} label={shortDuration} highlight={single ? trendKeys.length - 1 : undefined} onPick={pick} />
                <Columns title={`${trendTitle} · mesaj`} values={trend.map(d => d.messages)} names={trendNames} label={String} highlight={single ? trendKeys.length - 1 : undefined} onPick={pick} />
            </div>
        </div>
    );
}

function Archive({ days, date, onDate, onPick }: {
    days: Record<string, Partial<Day>>;
    date: string;
    onDate(value: string): void;
    onPick(key: string): void;
}) {
    const entries = Object.entries(days)
        .map(([key, raw]) => [key, fullDay(raw)] as const)
        .filter(([, d]) => d.messages || d.voice || sum(Object.values(d.games)))
        .sort((a, b) => b[0].localeCompare(a[0]));

    const months = new Map<string, (typeof entries)[number][]>();
    for (const entry of entries) {
        if (date && !entry[0].startsWith(date)) continue;
        const month = entry[0].slice(0, 7);
        months.set(month, [...months.get(month) ?? [], entry]);
    }

    return (
        <div className={cl("content")}>
            <DateFilter dates={entries.map(([key]) => key)} value={date} onChange={value => {
                onDate(value);
                if (value.length === 10) onPick(value);
            }} />
            {!months.size ? <div className={cl("empty")}>{date ? "Bu tarihte etkinlik kaydı yok." : "Arşivde henüz gün yok. Ses, mesaj ve oyun etkinliğin oldukça günler burada birikir."}</div> : null}
            {[...months].map(([month, list]) => {
                const total = sumDays(list.map(([, d]) => d));
                return (
                    <div key={month} className={cl("card")}>
                        <div className={cl("month")}>
                            <span className={cl("card-title")}>{moment(`${month}-01`).format("MMMM YYYY")}</span>
                            <small>{list.length} gün · {formatVoice(total.voice)} seste · {total.messages} mesaj · {formatVoice(sum(Object.values(total.games)))} oyunda</small>
                        </div>
                        {list.map(([key, d]) => {
                            const person = top(d.people, 1)[0];
                            const game = top(d.games, 1)[0];
                            return (
                                <Clickable key={key} className={cl("archive-row")} onClick={() => onPick(key)}>
                                    <span className={cl("archive-date")}>{moment(key).format("D MMMM dddd")}</span>
                                    <span className={cl("archive-stats")}>
                                        🔊 {formatVoice(d.voice)} · 💬 {d.messages}
                                        {game ? ` · 🎮 ${game[0]}` : ""}
                                        {person ? ` · 👤 ${personName(person[0])}` : ""}
                                    </span>
                                </Clickable>
                            );
                        })}
                    </div>
                );
            })}
        </div>
    );
}

export default function DailyView() {
    const [view, setView] = useState<View>("today");
    const [date, setDate] = useState("");
    const days = useDaily(s => s.days);
    const dayView = view.startsWith("day:") ? view.slice(4) : undefined;
    const keys = isPeriod(view) ? periodKeys(view) : dayView ? [dayView] : [];
    const openDay = (key: string) => setView(key === dayKey() ? "today" : `day:${key}`);

    const subtitle = view === "archive"
        ? "Geçmiş günlerin özetleri"
        : keys.length === 1 ? moment(keys[0]).format("D MMMM YYYY dddd") : `${moment(keys[0]).format("D MMM")} – ${moment(keys.at(-1)).format("D MMM")}`;

    return (
        <div className={cl("page")}>
            <PaneHeader icon={VIEW_META.daily.icon} color={VIEW_META.daily.color} title={VIEW_META.daily.name} subtitle={`${subtitle} · ${streak(days)} gündür üst üste aktifsin`}>
                <div className={cl("tabs")}>
                    {dayView ? <Clickable className={cl("tab")} onClick={() => setView("archive")}>← Arşiv</Clickable> : null}
                    {(Object.keys(PERIODS) as Period[]).map(p => (
                        <Clickable key={p} className={cl("tab", { selected: p === view })} onClick={() => setView(p)}>
                            {PERIODS[p].label}
                        </Clickable>
                    ))}
                    <Clickable className={cl("tab", { selected: view === "archive" || Boolean(dayView) })} onClick={() => setView("archive")}>Arşiv</Clickable>
                </div>
            </PaneHeader>
            {view === "archive" ? <Archive days={days} date={date} onDate={setDate} onPick={openDay} /> : <Summary keys={keys} days={days} onPickDay={openDay} />}
        </div>
    );
}
