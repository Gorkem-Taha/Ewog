import { useInbox } from "@userplugins/eInbox/store";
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
}

function Columns({ title, values, names, label, highlight }: ColumnsProps) {
    const max = Math.max(1, ...values);
    const dense = values.length > 12;

    return (
        <div className={cl("card")}>
            <div className={cl("card-title")}>{title}</div>
            <div className={cl("bars", { dense })}>
                {values.map((value, i) => (
                    <div key={names[i]} className={cl("bar-col")} title={`${names[i]}: ${label(value)}`}>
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

export default function DailyView() {
    const [period, setPeriod] = useState<Period>("today");
    const days = useDaily(s => s.days);
    const keys = periodKeys(period);
    const from = moment(keys[0]).valueOf();
    const to = moment(keys.at(-1)).endOf("day").valueOf();
    const mentions = useInbox(s => s.reports.filter(r => r.category === "mention" && r.time >= from && r.time <= to).length);

    const total = sumDays(keys.map(k => fullDay(days[k])));
    const played = sum(Object.values(total.games));
    const hasHours = sum(total.hours) > 0;
    const busiestHour = total.hours.indexOf(Math.max(...total.hours));
    const single = keys.length === 1 ? fullDay(days[keys[0]]) : undefined;
    const trendKeys = keys.length === 1 ? periodKeys("week") : keys;
    const trend = trendKeys.map(k => fullDay(days[k]));
    const trendNames = trendKeys.map((k, i) => keys.length > 7 ? moment(k).format("D") : i === trendKeys.length - 1 && k === dayKey() ? "Bugün" : moment(k).format("ddd"));
    const hourNames = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
    const activeDays = trend.filter(d => d.messages || d.voice).length;

    return (
        <div className={cl("page")}>
            <div className={cl("header")}>
                <div className={cl("header-text")}>
                    <span className={cl("title")}>Günlük</span>
                    <small>{keys.length === 1 ? moment(keys[0]).format("D MMMM dddd") : `${moment(keys[0]).format("D MMM")} – ${moment(keys.at(-1)).format("D MMM")}`} · {streak(days)} gündür üst üste aktifsin</small>
                </div>
                <div className={cl("tabs")}>
                    {(Object.keys(PERIODS) as Period[]).map(p => (
                        <Clickable key={p} className={cl("tab", { selected: p === period })} onClick={() => setPeriod(p)}>
                            {PERIODS[p].label}
                        </Clickable>
                    ))}
                </div>
            </div>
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
                    <Columns title={`${keys.length > 7 ? "Son 30 gün" : "Son 7 gün"} · ses`} values={trend.map(d => d.voice)} names={trendNames} label={shortDuration} />
                    <Columns title={`${keys.length > 7 ? "Son 30 gün" : "Son 7 gün"} · mesaj`} values={trend.map(d => d.messages)} names={trendNames} label={String} />
                </div>
            </div>
        </div>
    );
}
