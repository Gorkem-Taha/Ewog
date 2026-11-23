import "@userplugins/eInbox/details.css";
import "./style.css";

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey } from "@userplugins/eDaily/store";
import { addReport, jumpTo } from "@userplugins/eInbox/store";
import { WorkPane } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { personNotes } from "@userplugins/eKisiNotlari";
import { isHiddenUser } from "@userplugins/eLock/state";
import { formatSize } from "@userplugins/eMetadata/store";
import { EwogDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { ChannelStore, moment, showToast, TextInput, useEffect, UserStore, useState } from "@webpack/common";

import { dateLabel, responseLabel, SummaryPanels } from "./panels";
import { buildUserSummary, parseUserId, type SummaryRequest, type UserSummary } from "./summary";

const logger = new Logger("EKullaniciOzeti");
const PRESETS = [7, 30, 90];

function dateRange(days: number) {
    return { start: dayKey(moment().subtract(days - 1, "days").valueOf()), end: dayKey() };
}

function periodLabel(request: SummaryRequest) {
    if (!request.start && !request.end) return "Tüm geçmiş";
    return `${request.start ? dateLabel(request.start) : "İlk kayıt"} – ${request.end ? dateLabel(request.end) : "Son kayıt"}`;
}

function summaryLines(summary: UserSummary) {
    const open = summary.tasks.filter(entry => entry.state !== "done").length;
    const late = summary.tasks.filter(entry => entry.state === "overdue").length;
    const first = summary.activityDays[0];
    const last = summary.activityDays.at(-1);
    const { dm } = summary;
    return [
        `Gönderilen DM · ${dm.total} mesaj, ${dm.days.length} etkin gün`,
        ...(dm.peak ? [`En yoğun DM günü · ${dateLabel(dm.peak.day)}, ${dm.peak.count} mesaj`] : []),
        ...(dm.previous ? [`Önceki eşit dönem · ${dm.previous.total} → ${dm.total} DM`] : []),
        ...(first && last ? [`Kayıtlı etkinlik · ${dateLabel(first)} – ${dateLabel(last)}, ${summary.activityDays.length} gün`] : []),
        `İlgili rapor · ${summary.reports.length}`,
        ...summary.reportGroups.map(group => `${group.name} · ${group.count}`),
        `Cevap takibi · ${summary.awaiting} bekliyor, ${summary.overdue} süresi geçmiş, ${summary.answered} yanıt alındı`,
        ...(summary.responseCount ? [`Yanıt süresi · Ortalama ${responseLabel(summary.averageResponse)}, ortanca ${responseLabel(summary.medianResponse)} (${summary.responseCount} yanıt)`] : []),
        `Görevler · ${open} açık, ${late} gecikmiş, ${summary.tasks.length - open} tamamlanmış`,
        `Karar ve hatırlatıcı · ${summary.decisions.length} karar, ${summary.reminders.length} bekleyen hatırlatıcı`,
        `Gönderilen dosya · ${summary.files.length} dosya, ${formatSize(summary.fileBytes)}`
    ];
}

function SummaryView() {
    const [rawId, setRawId] = useState("");
    const [period, setPeriod] = useState(() => dateRange(30));
    const [request, setRequest] = useState<SummaryRequest>();
    const [saving, setSaving] = useState(false);
    const data = useWorkspace();
    const noteStore = personNotes.useList(s => s.items);

    useEffect(() => {
        void personNotes.load().catch(error => logger.warn("Kullanıcı bağlantıları okunamadı.", error));
    }, []);

    const userId = parseUserId(rawId);
    const dateError = Boolean(period.start && period.end && period.start > period.end);
    const inaccessible = Boolean(request && isHiddenUser(request.userId));
    const selected = inaccessible ? undefined : request;
    const user = selected ? UserStore.getUser(selected.userId) : undefined;
    const name = selected ? user?.globalName ?? user?.username ?? `Kullanıcı ${selected.userId}` : "";
    const currentUserId = UserStore.getCurrentUser()?.id;
    const note = selected ? noteStore.find(item => item.ownerId === currentUserId && item.userId === selected.userId) : undefined;
    const dmChannel = selected ? ChannelStore.getDMFromUserId(selected.userId) : undefined;
    const summary = selected ? buildUserSummary(data, selected, dmChannel, note?.links ?? []) : undefined;
    const label = selected ? periodLabel(selected) : "";

    function generate() {
        if (!userId || dateError) return;
        setRequest({ userId, ...period });
    }

    async function save() {
        if (!selected || !summary || saving || isHiddenUser(selected.userId)) return;
        setSaving(true);
        try {
            await addReport({
                category: "userSummary",
                userId: selected.userId,
                title: name + " · Kullanıcı özeti",
                text: label,
                lines: summaryLines(summary),
                tone: "info"
            }, { silent: true });
            showToast({ text: "Kullanıcı özeti raporlara kaydedildi.", variant: "success" });
        } catch (error) {
            logger.warn("Kullanıcı özeti kaydedilemedi.", error);
            showToast({ text: "Kullanıcı özeti kaydedilemedi.", variant: "critical" });
        } finally {
            setSaving(false);
        }
    }

    return (
        <WorkPane title="Kullanıcı özeti" icon="◎" color="#8566a2" count={summary ? 1 : 0}
            empty={inaccessible ? "Bu kullanıcının özeti ELock ile gizli." : "Bir Discord kullanıcı ID’si girip tarih aralığı seç."}
            controls={<form className="vc-einbox-detail-section" onSubmit={event => { event.preventDefault(); generate(); }}>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">Discord kullanıcı ID’si
                        <TextInput value={rawId} onChange={setRawId} placeholder="Discord kullanıcı ID’si veya @etiketi" maxLength={40} />
                    </label>
                    <Button type="submit" size="small" disabled={!userId || dateError}>Özet oluştur</Button>
                </div>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">Başlangıç<input type="date" value={period.start} onChange={event => setPeriod({ ...period, start: event.target.value })} /></label>
                    <label className="vc-einbox-detail-field">Bitiş<input type="date" value={period.end} onChange={event => setPeriod({ ...period, end: event.target.value })} /></label>
                    {PRESETS.map(days => {
                        const range = dateRange(days);
                        const active = range.start === period.start && range.end === period.end;
                        return <Button type="button" key={days} size="small" variant={active ? "primary" : "secondary"} aria-pressed={active}
                            onClick={() => setPeriod(range)}>Son {days} gün</Button>;
                    })}
                    <Button type="button" size="small" variant={!period.start && !period.end ? "primary" : "secondary"}
                        aria-pressed={!period.start && !period.end} onClick={() => setPeriod({ start: "", end: "" })}>Tüm geçmiş</Button>
                </div>
                {rawId && !userId ? <small>Tam kullanıcı kimliğini gir.</small> : null}
                {dateError ? <small>Başlangıç tarihi bitiş tarihinden önce olmalı.</small> : null}
            </form>}>
            {summary && selected ? <>
                <header className="vc-ekozeti-identity">
                    <div><strong>{name}</strong><small>{label} · {selected.userId}</small></div>
                    <div className="vc-einbox-detail-bar">
                        {dmChannel ? <Button size="small" variant="secondary" onClick={() => jumpTo(`/channels/@me/${dmChannel}`)}>DM’yi aç</Button> : null}
                        <Button size="small" variant="secondary" onClick={() => copyWithToast(selected.userId, "Kullanıcı kimliği kopyalandı.")}>ID kopyala</Button>
                        <Button size="small" variant="secondary" onClick={() => copyWithToast([name, label, ...summaryLines(summary)].join("\n"), "Kullanıcı özeti kopyalandı.")}>Özeti kopyala</Button>
                        <Button size="small" disabled={saving} onClick={save}>Raporlara kaydet</Button>
                    </div>
                </header>
                <SummaryPanels key={`${selected.userId}/${selected.start}/${selected.end}`} summary={summary} note={note?.note} />
            </> : null}
        </WorkPane>
    );
}

export const UserSummaryPane = ErrorBoundary.wrap(SummaryView);

export default definePlugin({
    name: "EKullaniciOzeti",
    description: "Bir Discord kullanıcı kimliği için DM istatistiklerini, cevap sürelerini, raporları ve ilgili işleri ayrıntılı özetler.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Friends"],
    dependencies: ["EInbox"]
});
