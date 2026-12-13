import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { isProtectedTarget, useConcealKey } from "@userplugins/privacyLock/state";
import { DateFilter } from "@userplugins/reportsHub/DateFilter";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { reportTime, useInbox } from "@userplugins/reportsHub/store";
import { VIEW_META } from "@userplugins/reportsHub/viewMeta";
import { classNameFactory } from "@utils/css";
import { ChannelStore, Clickable, GuildStore, moment, UserStore, useState } from "@webpack/common";

import { addTo, type Day, dayKey, emptyDay, formatVoice, fullDay, shortDuration, useDaily } from "./store";

const cl = classNameFactory("vc-edaily-");

const PERIODS = {
    today: { labelEn: "Today", labelTr: "Bugün", days: 1, offset: 0 },
    yesterday: { labelEn: "Yesterday", labelTr: "Dün", days: 1, offset: 1 },
    week: { labelEn: "Last 7 days", labelTr: "Son 7 gün", days: 7, offset: 0 },
    month: { labelEn: "Last 30 days", labelTr: "Son 30 gün", days: 30, offset: 0 }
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

function personName(key: string, lang: EwogLanguage) {
    const [kind, id] = key.split(":");
    if (kind === "u") {
        const user = UserStore.getUser(id);
        return user ? user.globalName ?? user.username : t("Unknown user", "Bilinmeyen kullanıcı", lang);
    }
    if (kind === "g") return GuildStore.getGuild(id)?.name ?? t("Unknown server", "Bilinmeyen sunucu", lang);
    return ChannelStore.getChannel(id)?.name || t("Group chat", "Grup sohbeti", lang);
}

const personKind = (key: string, lang: EwogLanguage) =>
    key.startsWith("u:") ? "DM" : key.startsWith("g:") ? t("Server", "Sunucu", lang) : t("Group", "Grup", lang);

function channelName(id: string, lang: EwogLanguage) {
    const channel = ChannelStore.getChannel(id);
    if (!channel) return t("Deleted channel", "Silinmiş kanal", lang);
    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined;
    return guild ? `${channel.name} · ${guild}` : channel.name || t("Private call", "Özel arama", lang);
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
    const lang = useEwogLanguage();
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
    const trendNames = trendKeys.map(k => keys.length > 7 ? moment(k).format("D") : k === dayKey() ? t("Today", "Bugün", lang) : moment(k).format("ddd D"));
    const hourNames = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
    const activeDays = trend.filter(d => d.messages || d.voice).length;
    const trendTitle = keys.length > 7 ? t("Last 30 days", "Son 30 gün", lang) : t("7-day overview", "7 günlük görünüm", lang);
    const pick = (i: number) => onPickDay(trendKeys[i]);
    const formatVoiceL = (ms: number) => formatVoice(ms, lang);
    const shortDurationL = (ms: number) => shortDuration(ms, lang);

    return (
        <div className={cl("content")}>
            <div className={cl("stats")}>
                <div className={cl("stat")}><b>{formatVoiceL(total.voice)}</b><span>{t("in voice", "seste", lang)}</span></div>
                <div className={cl("stat")}><b>{total.messages}</b><span>{t("messages sent", "mesaj gönderdin", lang)}</span></div>
                <div className={cl("stat")}><b>{formatVoiceL(played)}</b><span>{t("in games", "oyunda", lang)}</span></div>
                <div className={cl("stat")}><b>{mentions}</b><span>{t("mentions & keywords", "etiket ve kelime", lang)}</span></div>
                <div className={cl("stat")}>
                    <b>{hasHours ? `${String(busiestHour).padStart(2, "0")}:00` : "–"}</b>
                    <span>{t("busiest hour", "en çok yazdığın saat", lang)}</span>
                </div>
                {single
                    ? (
                        <div className={cl("stat")}>
                            <b>{single.first ? `${moment(single.first).format("HH:mm")} – ${moment(single.last).format("HH:mm")}` : "–"}</b>
                            <span>{t("first & last activity", "ilk ve son etkinlik", lang)}</span>
                        </div>
                    )
                    : (
                        <div className={cl("stat")}>
                            <b>{Math.round(total.messages / keys.length)}</b>
                            <span>{t(`avg daily messages · ${activeDays}/${keys.length} active days`, `günlük ortalama mesaj · ${activeDays}/${keys.length} gün aktif`, lang)}</span>
                        </div>
                    )}
            </div>
            <div className={cl("grid")}>
                <Columns title={t("Messages by hour", "Saatlere göre mesaj", lang)} values={total.hours} names={hourNames} label={String} highlight={hasHours ? busiestHour : undefined} />
                <Columns title={t("Voice by hour", "Saatlere göre ses", lang)} values={total.voiceHours} names={hourNames} label={shortDurationL} />
            </div>
            <div className={cl("grid")}>
                <Ranking
                    title={t("Most messaged", "En çok yazdıkların", lang)}
                    rows={top(total.people, 8)}
                    name={k => personName(k, lang)}
                    tag={k => personKind(k, lang)}
                    value={n => t(`${n} messages`, `${n} mesaj`, lang)}
                    empty={t("No messages sent in this period.", "Bu dönemde mesaj göndermedin.", lang)}
                />
                <Ranking
                    title={t("Top voice channels", "En çok kaldığın ses kanalları", lang)}
                    rows={top(total.channels, 8)}
                    name={id => channelName(id, lang)}
                    value={formatVoiceL}
                    empty={t("No voice activity in this period.", "Bu dönemde seste kalmadın.", lang)}
                />
            </div>
            <Ranking
                title={t("Games", "Oyunlar", lang)}
                rows={top(total.games, 8)}
                name={n => n}
                value={formatVoiceL}
                empty={t("No games detected in this period. Game detection relies on arRPC.", "Bu dönemde oyun algılanmadı. Oyun algılama arRPC ile çalışır.", lang)}
            />
            <div className={cl("grid")}>
                <Columns title={`${trendTitle} · ${t("voice", "ses", lang)}`} values={trend.map(d => d.voice)} names={trendNames} label={shortDurationL} highlight={single ? trendKeys.length - 1 : undefined} onPick={pick} />
                <Columns title={`${trendTitle} · ${t("messages", "mesaj", lang)}`} values={trend.map(d => d.messages)} names={trendNames} label={String} highlight={single ? trendKeys.length - 1 : undefined} onPick={pick} />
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
    const lang = useEwogLanguage();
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
            {!months.size ? (
                <div className={cl("empty")}>
                    {date
                        ? t("No activity recorded on this date.", "Bu tarihte etkinlik kaydı yok.", lang)
                        : t("No archived days yet. Days appear here as you chat, join voice, or play games.", "Arşivde henüz gün yok. Ses, mesaj ve oyun etkinliğin oldukça günler burada birikir.", lang)}
                </div>
            ) : null}
            {[...months].map(([month, list]) => {
                const total = sumDays(list.map(([, d]) => d));
                return (
                    <div key={month} className={cl("card")}>
                        <div className={cl("month")}>
                            <span className={cl("card-title")}>{moment(`${month}-01`).format("MMMM YYYY")}</span>
                            <small>
                                {t(
                                    `${list.length} days · ${formatVoice(total.voice, lang)} voice · ${total.messages} messages · ${formatVoice(sum(Object.values(total.games)), lang)} games`,
                                    `${list.length} gün · ${formatVoice(total.voice, lang)} seste · ${total.messages} mesaj · ${formatVoice(sum(Object.values(total.games)), lang)} oyunda`,
                                    lang
                                )}
                            </small>
                        </div>
                        {list.map(([key, d]) => {
                            const person = top(d.people, 1)[0];
                            const game = top(d.games, 1)[0];
                            return (
                                <Clickable key={key} className={cl("archive-row")} onClick={() => onPick(key)}>
                                    <span className={cl("archive-date")}>{moment(key).format("D MMMM dddd")}</span>
                                    <span className={cl("archive-stats")}>
                                        🔊 {formatVoice(d.voice, lang)} · 💬 {d.messages}
                                        {game ? ` · 🎮 ${game[0]}` : ""}
                                        {person ? ` · 👤 ${personName(person[0], lang)}` : ""}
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
    const lang = useEwogLanguage();
    const [view, setView] = useState<View>("today");
    const [date, setDate] = useState("");
    const days = useDaily(s => s.days);
    const dayView = view.startsWith("day:") ? view.slice(4) : undefined;
    const keys = isPeriod(view) ? periodKeys(view) : dayView ? [dayView] : [];
    const openDay = (key: string) => setView(key === dayKey() ? "today" : `day:${key}`);

    const subtitle = view === "archive"
        ? t("Past daily summaries", "Geçmiş günlerin özetleri", lang)
        : keys.length === 1 ? moment(keys[0]).format("D MMMM YYYY dddd") : `${moment(keys[0]).format("D MMM")} – ${moment(keys.at(-1)).format("D MMM")}`;
    const activeStreak = streak(days);

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon={VIEW_META.daily.icon}
                color={VIEW_META.daily.color}
                title={t("Daily Summary", VIEW_META.daily.name, lang)}
                subtitle={`${subtitle} · ${t(`${activeStreak}-day active streak`, `${activeStreak} gündür üst üste aktifsin`, lang)}`}
            >
                <div className={cl("tabs")}>
                    {dayView ? <Clickable className={cl("tab")} onClick={() => setView("archive")}>{t("← Archive", "← Arşiv", lang)}</Clickable> : null}
                    {(Object.keys(PERIODS) as Period[]).map(p => (
                        <Clickable key={p} className={cl("tab", { selected: p === view })} onClick={() => setView(p)}>
                            {t(PERIODS[p].labelEn, PERIODS[p].labelTr, lang)}
                        </Clickable>
                    ))}
                    <Clickable className={cl("tab", { selected: view === "archive" || Boolean(dayView) })} onClick={() => setView("archive")}>
                        {t("Archive", "Arşiv", lang)}
                    </Clickable>
                </div>
            </PaneHeader>
            {view === "archive" ? <Archive days={days} date={date} onDate={setDate} onPick={openDay} /> : <Summary keys={keys} days={days} onPickDay={openDay} />}
        </div>
    );
}
