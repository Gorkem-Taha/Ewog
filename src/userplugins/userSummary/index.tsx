import "@userplugins/reportsHub/details.css";
import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey } from "@userplugins/dailySummary/store";
import { formatSize } from "@userplugins/metadataGuard/store";
import { isHiddenUser } from "@userplugins/privacyLock/state";
import { addReport, jumpTo } from "@userplugins/reportsHub/store";
import { WorkPane } from "@userplugins/reportsHub/WorkPane";
import { useWorkspace } from "@userplugins/reportsHub/workspace";
import { personNotes } from "@userplugins/userNotes";
import { EwogDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { ChannelStore, moment, showToast, TextInput, useEffect, UserStore, useState } from "@webpack/common";

import { dateLabel, SummaryPanels } from "./panels";
import { buildUserSummary, parseUserId, type SummaryRequest, type UserSummary } from "./summary";

const logger = new Logger("UserSummary");
const PRESETS = [7, 30, 90];

function dateRange(days: number) {
    return { start: dayKey(moment().subtract(days - 1, "days").valueOf()), end: dayKey() };
}

function periodLabel(request: SummaryRequest, lang: EwogLanguage) {
    if (!request.start && !request.end) return t("All time", "Tüm geçmiş", lang);
    const startPart = request.start ? dateLabel(request.start, lang) : t("First record", "İlk kayıt", lang);
    const endPart = request.end ? dateLabel(request.end, lang) : t("Latest record", "Son kayıt", lang);
    return `${startPart} – ${endPart}`;
}

function summaryLines(summary: UserSummary, lang: EwogLanguage) {
    const first = summary.activityDays[0];
    const last = summary.activityDays.at(-1);
    const { dm } = summary;
    return [
        t(`Sent DMs · ${dm.total} messages, ${dm.days.length} active days`, `Gönderilen DM · ${dm.total} mesaj, ${dm.days.length} etkin gün`, lang),
        ...(dm.peak ? [t(`Busiest DM day · ${dateLabel(dm.peak.day, lang)}, ${dm.peak.count} messages`, `En yoğun DM günü · ${dateLabel(dm.peak.day, lang)}, ${dm.peak.count} mesaj`, lang)] : []),
        ...(dm.previous ? [t(`Previous equal period · ${dm.previous.total} → ${dm.total} DMs`, `Önceki eşit dönem · ${dm.previous.total} → ${dm.total} DM`, lang)] : []),
        ...(first && last ? [t(`Recorded activity · ${dateLabel(first, lang)} – ${dateLabel(last, lang)}, ${summary.activityDays.length} days`, `Kayıtlı etkinlik · ${dateLabel(first, lang)} – ${dateLabel(last, lang)}, ${summary.activityDays.length} gün`, lang)] : []),
        t(`Related reports · ${summary.reports.length}`, `İlgili rapor · ${summary.reports.length}`, lang),
        ...summary.reportGroups.map(group => `${group.name} · ${group.count}`),
        t(`Sent files · ${summary.files.length} files, ${formatSize(summary.fileBytes)}`, `Gönderilen dosya · ${summary.files.length} dosya, ${formatSize(summary.fileBytes)}`, lang)
    ];
}

function SummaryView() {
    const lang = useEwogLanguage();
    const [rawId, setRawId] = useState("");
    const [period, setPeriod] = useState(() => dateRange(30));
    const [request, setRequest] = useState<SummaryRequest>();
    const [saving, setSaving] = useState(false);
    const data = useWorkspace();
    const noteStore = personNotes.useList(s => s.items);

    useEffect(() => {
        void personNotes.load().catch(error => logger.warn("Failed to load user notes.", error));
    }, []);

    const userId = parseUserId(rawId);
    const dateError = Boolean(period.start && period.end && period.start > period.end);
    const inaccessible = Boolean(request && isHiddenUser(request.userId));
    const selected = inaccessible ? undefined : request;
    const user = selected ? UserStore.getUser(selected.userId) : undefined;
    const name = selected ? user?.globalName ?? user?.username ?? t(`User ${selected.userId}`, `Kullanıcı ${selected.userId}`, lang) : "";
    const currentUserId = UserStore.getCurrentUser()?.id;
    const note = selected ? noteStore.find(item => item.ownerId === currentUserId && item.userId === selected.userId) : undefined;
    const dmChannel = selected ? ChannelStore.getDMFromUserId(selected.userId) : undefined;
    const summary = selected ? buildUserSummary(data, selected, dmChannel) : undefined;
    const label = selected ? periodLabel(selected, lang) : "";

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
                title: `${name} · ${t("User summary", "Kullanıcı özeti", lang)}`,
                text: label,
                lines: summaryLines(summary, lang),
                tone: "info"
            }, { silent: true });
            showToast({ text: t("User summary saved to reports.", "Kullanıcı özeti raporlara kaydedildi.", lang), variant: "success" });
        } catch (error) {
            logger.warn("Failed to save user summary.", error);
            showToast({ text: t("Could not save user summary.", "Kullanıcı özeti kaydedilemedi.", lang), variant: "critical" });
        } finally {
            setSaving(false);
        }
    }

    return (
        <WorkPane title={t("User summary", "Kullanıcı özeti", lang)} icon="◎" color="#8566a2" count={summary ? 1 : 0}
            empty={inaccessible
                ? t("This user's summary is hidden by PrivacyLock.", "Bu kullanıcının özeti PrivacyLock ile gizli.", lang)
                : t("Enter a Discord user ID and choose a date range.", "Bir Discord kullanıcı ID’si girip tarih aralığı seç.", lang)}
            controls={<form className="vc-einbox-detail-section" onSubmit={event => { event.preventDefault(); generate(); }}>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">{t("Discord user ID", "Discord kullanıcı ID’si", lang)}
                        <TextInput value={rawId} onChange={setRawId} placeholder={t("Discord user ID or @mention", "Discord kullanıcı ID’si veya @etiketi", lang)} maxLength={40} />
                    </label>
                    <Button type="submit" size="small" disabled={!userId || dateError}>{t("Generate summary", "Özet oluştur", lang)}</Button>
                </div>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">{t("Start", "Başlangıç", lang)}<input type="date" value={period.start} onChange={event => setPeriod({ ...period, start: event.target.value })} /></label>
                    <label className="vc-einbox-detail-field">{t("End", "Bitiş", lang)}<input type="date" value={period.end} onChange={event => setPeriod({ ...period, end: event.target.value })} /></label>
                    {PRESETS.map(days => {
                        const range = dateRange(days);
                        const active = range.start === period.start && range.end === period.end;
                        return <Button type="button" key={days} size="small" variant={active ? "primary" : "secondary"} aria-pressed={active}
                            onClick={() => setPeriod(range)}>{t(`Last ${days} days`, `Son ${days} gün`, lang)}</Button>;
                    })}
                    <Button type="button" size="small" variant={!period.start && !period.end ? "primary" : "secondary"}
                        aria-pressed={!period.start && !period.end} onClick={() => setPeriod({ start: "", end: "" })}>{t("All time", "Tüm geçmiş", lang)}</Button>
                </div>
                {rawId && !userId ? <small>{t("Enter a valid numeric user ID.", "Tam kullanıcı kimliğini gir.", lang)}</small> : null}
                {dateError ? <small>{t("Start date must be before end date.", "Başlangıç tarihi bitiş tarihinden önce olmalı.", lang)}</small> : null}
            </form>}>
            {summary && selected ? <>
                <header className="vc-ekozeti-identity">
                    <div><strong>{name}</strong><small>{label} · {selected.userId}</small></div>
                    <div className="vc-einbox-detail-bar">
                        {dmChannel ? <Button size="small" variant="secondary" onClick={() => jumpTo(`/channels/@me/${dmChannel}`)}>{t("Open DM", "DM’yi aç", lang)}</Button> : null}
                        <Button size="small" variant="secondary" onClick={() => copyWithToast(selected.userId, t("User ID copied.", "Kullanıcı kimliği kopyalandı.", lang))}>{t("Copy ID", "ID kopyala", lang)}</Button>
                        <Button size="small" variant="secondary" onClick={() => copyWithToast([name, label, ...summaryLines(summary, lang)].join("\n"), t("User summary copied.", "Kullanıcı özeti kopyalandı.", lang))}>{t("Copy summary", "Özeti kopyala", lang)}</Button>
                        <Button size="small" disabled={saving} onClick={save}>{t("Save to reports", "Raporlara kaydet", lang)}</Button>
                    </div>
                </header>
                <SummaryPanels key={`${selected.userId}/${selected.start}/${selected.end}`} summary={summary} note={note?.note} />
            </> : null}
        </WorkPane>
    );
}

export const UserSummaryPane = ErrorBoundary.wrap(SummaryView);

export default definePlugin({
    name: "UserSummary",
    description: "Summarizes DM statistics, related reports, and sent files for any Discord user ID.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Friends"],
    dependencies: ["ReportsHub"]
});
