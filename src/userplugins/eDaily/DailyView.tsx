import { useInbox } from "@userplugins/eInbox/store";
import { classNameFactory } from "@utils/css";
import { ChannelStore, GuildStore, moment, UserStore } from "@webpack/common";

import { type Day, dayKey, emptyDay, formatVoice, useDaily } from "./store";

const cl = classNameFactory("vc-edaily-");

function personName(key: string) {
    const [kind, id] = key.split(":");
    if (kind === "u") {
        const user = UserStore.getUser(id);
        return user ? user.globalName ?? user.username : "Bilinmeyen kullanıcı";
    }
    if (kind === "g") return GuildStore.getGuild(id)?.name ?? "Bilinmeyen sunucu";
    return ChannelStore.getChannel(id)?.name || "Grup sohbeti";
}

function personKind(key: string) {
    return key.startsWith("u:") ? "DM" : key.startsWith("g:") ? "Sunucu" : "Grup";
}

function Bars({ title, week, value, label }: { title: string; week: { name: string; day: Day; }[]; value(day: Day): number; label(day: Day): string; }) {
    const max = Math.max(1, ...week.map(w => value(w.day)));

    return (
        <div className={cl("card")}>
            <div className={cl("card-title")}>{title}</div>
            <div className={cl("bars")}>
                {week.map(({ name, day }) => (
                    <div key={name} className={cl("bar-col")}>
                        <span className={cl("bar-value")}>{value(day) ? label(day) : ""}</span>
                        <div className={cl("bar-track")}>
                            <div className={cl("bar")} style={{ height: `${value(day) / max * 100}%` }} />
                        </div>
                        <span className={cl("bar-name")}>{name}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

export default function DailyView() {
    const days = useDaily(s => s.days);
    const mentions = useInbox(s => s.reports.filter(r => r.category === "mention" && moment(r.time).isSame(moment(), "day")).length);
    const today = days[dayKey()] ?? emptyDay();
    const top = Object.entries(today.people).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const week = Array.from({ length: 7 }, (_, i) => {
        const time = moment().subtract(6 - i, "days");
        return { name: i === 6 ? "Bugün" : time.format("ddd"), day: days[time.format("YYYY-MM-DD")] ?? emptyDay() };
    });

    return (
        <div className={cl("page")}>
            <div className={cl("header")}>
                <span className={cl("title")}>Günlük</span>
                <small>{moment().format("D MMMM dddd")}</small>
            </div>
            <div className={cl("content")}>
                <div className={cl("stats")}>
                    <div className={cl("stat")}><b>{formatVoice(today.voice)}</b><span>seste</span></div>
                    <div className={cl("stat")}><b>{today.messages}</b><span>mesaj gönderdin</span></div>
                    <div className={cl("stat")}><b>{mentions}</b><span>etiket ve kelime</span></div>
                </div>
                <div className={cl("card")}>
                    <div className={cl("card-title")}>Bugün en çok yazdıkların</div>
                    {top.length
                        ? top.map(([key, count]) => (
                            <div key={key} className={cl("person")}>
                                <span className={cl("person-kind")}>{personKind(key)}</span>
                                <span className={cl("person-name")}>{personName(key)}</span>
                                <span className={cl("person-count")}>{count} mesaj</span>
                            </div>
                        ))
                        : <div className={cl("empty")}>Bugün henüz mesaj göndermedin.</div>}
                </div>
                <Bars title="Son 7 gün · ses" week={week} value={d => d.voice} label={d => d.voice < 3_600_000 ? `${Math.floor(d.voice / 60_000)}dk` : `${(d.voice / 3_600_000).toFixed(1)}sa`} />
                <Bars title="Son 7 gün · gönderilen mesaj" week={week} value={d => d.messages} label={d => String(d.messages)} />
            </div>
        </div>
    );
}
