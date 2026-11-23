import { isPluginEnabled } from "@api/PluginManager";
import { Button } from "@components/Button";
import { dayKey } from "@userplugins/eDaily/store";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { copyWithToast } from "@utils/discord";
import { Alerts, moment, useState } from "@webpack/common";

import { parseChannelPath } from "./actions";
import { DateFilter } from "./DateFilter";
import { reportSearch } from "./search";
import { deleteReport, jumpTo, type Report, reportTime, useInbox } from "./store";
import { WorkPane, WorkRow, WorkSearch } from "./WorkPane";

const LEGACY_SUFFIX = " bir mesajını sildi";
const PAGE_SIZE = 50;
const formatTime = (time: number) => moment(time).locale("tr").format("D MMMM YYYY HH:mm");

function DeletedDmRow({ report }: { report: Report; }) {
    const { deletedDm, messageId, userId } = report;
    const [legacyQuote, ...legacyDetails] = report.lines ?? [];
    const text = deletedDm?.text ?? (legacyQuote?.startsWith("“") && legacyQuote.endsWith("”") ? legacyQuote.slice(1, -1) : "");
    const path = parseChannelPath(report.jump);
    const channelId = report.channelId ?? path?.channelId;
    const chat = !report.guildId && !path?.guildId && channelId && /^\d+$/.test(channelId) ? `/channels/@me/${channelId}` : null;
    const author = report.title?.replace(/ bir mesajını sildi$/, "") || "Bilinmeyen kullanıcı";
    return (
        <WorkRow title={author} meta={`${report.text.replaceAll("**", "")} · Silindi ${formatTime(reportTime(report))}`} actions={<>
            {text && <Button size="small" variant="secondary" onClick={() => copyWithToast(text)}>Metni kopyala</Button>}
            {userId && <Button size="small" variant="secondary" onClick={() => copyWithToast(userId)}>Kullanıcı ID’sini kopyala</Button>}
            {messageId && <Button size="small" variant="secondary" onClick={() => copyWithToast(messageId)}>Mesaj ID’sini kopyala</Button>}
            {chat && <Button size="small" variant="secondary" onClick={() => jumpTo(chat)}>Sohbete git</Button>}
            <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                title: "Mesaj arşivden kaldırılsın mı?",
                body: "Bu kayıt Ewog Raporları’ndan da kalıcı olarak kaldırılır.",
                confirmText: "Kaldır",
                cancelText: "Vazgeç",
                onConfirm: () => deleteReport(report.id)
            })}>Arşivden kaldır</Button>
        </>}>
            <p>{text || "Mesajda metin yoktu."}</p>
            {deletedDm ? <small>Gönderildi {formatTime(deletedDm.sentAt)}{deletedDm.attachments ? ` · ${deletedDm.attachments} ek dosya` : ""}</small> : <>
                {legacyDetails.map((detail, index) => <small key={index}>{detail}</small>)}
                <small>Eski raporda saklanan önizleme</small>
            </>}
        </WorkRow>
    );
}

export function DeletedDmView() {
    const reports = useInbox(state => state.reports);
    const [query, setQuery] = useState("");
    const [date, setDate] = useState("");
    const [limit, setLimit] = useState(PAGE_SIZE);
    useConcealKey();

    const archive = reports.filter(report => report.category === "dms" &&
        (report.deletedDm || report.title?.endsWith(LEGACY_SUFFIX)) && !isHiddenTarget(report));
    const dates = [...new Set(archive.map(report => dayKey(reportTime(report))))];
    const matches = reportSearch(query);
    const results = archive.filter(report => (!date || dayKey(reportTime(report)).startsWith(date)) && matches(report)).reverse();
    const empty = query.trim() || date ? "Aramana uyan silinmiş DM kaydı bulunamadı." : isPluginEnabled("EDmChanges")
        ? "Arşivde henüz silinmiş DM kaydı yok."
        : "Yeni kayıtlar için EDmChanges eklentisini etkinleştir.";

    return (
        <WorkPane title="Silinen DM mesajları" icon="⌫" color="#a65c5c" count={results.length} empty={empty} controls={<>
            <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(PAGE_SIZE); }} placeholder="Mesaj metni, kullanıcı, sohbet veya ID ara" />
            <DateFilter dates={dates} value={date} onChange={value => { setDate(value); setLimit(PAGE_SIZE); }} />
        </>}>
            {results.slice(0, limit).map(report => <DeletedDmRow key={report.id} report={report} />)}
            {results.length > limit && <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE_SIZE)}>Daha fazla göster</Button>}
        </WorkPane>
    );
}
