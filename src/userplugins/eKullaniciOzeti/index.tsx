import "@userplugins/eInbox/details.css";

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey } from "@userplugins/eDaily/store";
import { WORKSPACE_LABELS } from "@userplugins/eInbox/records";
import { addReport, jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { personNotes } from "@userplugins/eKisiNotlari";
import { isHiddenUser } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { ChannelStore, moment, showToast, TextInput, useEffect, UserStore, useState } from "@webpack/common";

import { buildUserSummary, parseUserId, type SummaryRequest } from "./summary";

const logger = new Logger("EKullaniciOzeti");
const PAGE = 25;

function dateRange(days: number) {
    return { start: dayKey(moment().subtract(days - 1, "days").valueOf()), end: dayKey() };
}

function SummaryView() {
    const [rawId, setRawId] = useState("");
    const [period, setPeriod] = useState(() => dateRange(30));
    const [request, setRequest] = useState<SummaryRequest>();
    const [saving, setSaving] = useState(false);
    const [limit, setLimit] = useState(PAGE);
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
    const linked = selected ? noteStore.find(note => note.ownerId === currentUserId && note.userId === selected.userId)?.links ?? [] : [];
    const summary = selected ? buildUserSummary(data, selected, ChannelStore.getDMFromUserId(selected.userId), linked) : undefined;
    const label = selected?.start || selected?.end
        ? `${selected.start || "İlk kayıt"} – ${selected.end || "Son kayıt"}`
        : "Tüm geçmiş";

    function generate() {
        if (!userId || dateError) return;
        setRequest({ userId, ...period });
        setLimit(PAGE);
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
                lines: [
                    `Gönderdiğin DM: ${summary.dmMessages}`,
                    `Rapor: ${summary.reports} · Dosya: ${summary.files}`,
                    `Görev: ${summary.tasks} · Karar: ${summary.decisions}`,
                    `Bekleyen takip: ${summary.awaiting} · Hatırlatıcı: ${summary.reminders.length}`
                ],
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
                        <TextInput value={rawId} onChange={setRawId} placeholder="Discord kullanıcı ID’si" maxLength={40} />
                    </label>
                    <Button type="submit" size="small" disabled={!userId || dateError}>Özet oluştur</Button>
                </div>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">Başlangıç<input type="date" value={period.start} onChange={event => setPeriod({ ...period, start: event.target.value })} /></label>
                    <label className="vc-einbox-detail-field">Bitiş<input type="date" value={period.end} onChange={event => setPeriod({ ...period, end: event.target.value })} /></label>
                    <Button type="button" size="small" variant="secondary" onClick={() => setPeriod(dateRange(7))}>Son 7 gün</Button>
                    <Button type="button" size="small" variant="secondary" onClick={() => setPeriod(dateRange(30))}>Son 30 gün</Button>
                    <Button type="button" size="small" variant="secondary" onClick={() => setPeriod({ start: "", end: "" })}>Tüm geçmiş</Button>
                </div>
                {rawId && !userId ? <small>Tam kullanıcı kimliğini gir.</small> : null}
                {dateError ? <small>Başlangıç tarihi bitiş tarihinden önce olmalı.</small> : null}
            </form>}>
            {summary && selected ? <>
                <div className="vc-einbox-detail-bar">
                    <strong>{name}</strong><small>{label}</small>
                    <Button size="small" variant="secondary" onClick={() => copyWithToast(selected.userId, "Kullanıcı kimliği kopyalandı.")}>ID kopyala</Button>
                    <Button size="small" disabled={saving} onClick={save}>Raporlara kaydet</Button>
                </div>
                <div className="vc-einbox-details-grid">
                    {[
                        [summary.dmMessages, "Gönderdiğin DM"],
                        [summary.reports, "İlgili rapor"],
                        [summary.files, "Gönderilen dosya"],
                        [summary.tasks, "Görev"],
                        [summary.decisions, "Karar"],
                        [summary.awaiting, "Bekleyen takip"],
                        [summary.reminders.length, "Hatırlatıcı"]
                    ].map(([count, caption]) => <div className="vc-einbox-details-card" key={caption}><strong>{count}</strong><small>{caption}</small></div>)}
                </div>
                {summary.tracking.length ? <section className="vc-einbox-detail-section">
                    <h3>Cevap takibi</h3>
                    {summary.tracking.slice(0, limit).map(item => <WorkRow key={item.messageId} title={item.place}
                        meta={item.closed ? "Yanıtlandı" : `Yanıt bekleniyor · ${moment(item.due).format("D MMM HH:mm")}`}
                        actions={<Button size="small" variant="secondary" onClick={() => jumpTo(item.reply ?? item.jump)}>Mesaja git</Button>} />)}
                </section> : null}
                {summary.reminders.length ? <section className="vc-einbox-detail-section">
                    <h3>Hatırlatıcılar</h3>
                    {summary.reminders.slice(0, limit).map(item => <WorkRow key={item.id} title={item.snippet}
                        meta={moment(item.due).format("D MMM YYYY HH:mm")}
                        actions={<Button size="small" variant="secondary" onClick={() => jumpTo(item.jump)}>Mesaja git</Button>} />)}
                </section> : null}
                <section className="vc-einbox-detail-section">
                    <h3>İlgili kayıtlar</h3>
                    {summary.records.length ? summary.records.slice(0, limit).map(record => (
                        <WorkRow key={record.key} title={(record.report.title ?? record.report.text).replaceAll("**", "")}
                            meta={`${WORKSPACE_LABELS[record.kind]}${record.time ? ` · ${moment(record.time).format("D MMM YYYY")}` : ""}`}
                            actions={record.report.jump ? <Button size="small" variant="secondary" onClick={() => record.report.jump && jumpTo(record.report.jump)}>Kaynağa git</Button> : null}>
                            {record.report.title ? <p>{record.report.text.replaceAll("**", "")}</p> : null}
                        </WorkRow>
                    )) : <p>Bu aralıkta ilgili rapor, görev, karar veya dosya kaydı yok.</p>}
                </section>
                {Math.max(summary.records.length, summary.tracking.length, summary.reminders.length) > limit
                    ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE)}>Daha fazla kayıt</Button> : null}
            </> : null}
        </WorkPane>
    );
}

export const UserSummaryPane = ErrorBoundary.wrap(SummaryView);

export default definePlugin({
    name: "EKullaniciOzeti",
    description: "Bir Discord kullanıcı kimliği ve tarih aralığı için Ewog kayıtlarından kişisel özet oluşturur.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Friends"],
    dependencies: ["EInbox"]
});
