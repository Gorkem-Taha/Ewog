import "@userplugins/eInbox/details.css";
import "./style.css";

import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey } from "@userplugins/eDaily/store";
import { recordMessageId, WORKSPACE_LABELS, type WorkspaceKind, workspaceRecords } from "@userplugins/eInbox/records";
import { reportSearch } from "@userplugins/eInbox/search";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { EwogDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import definePlugin from "@utils/types";
import { moment, useState } from "@webpack/common";

const KINDS = Object.keys(WORKSPACE_LABELS) as WorkspaceKind[];
const PAGE = 30;

function Search() {
    const [query, setQuery] = useState("");
    const [kind, setKind] = useState<WorkspaceKind | "all">("all");
    const [start, setStart] = useState("");
    const [end, setEnd] = useState("");
    const [order, setOrder] = useState("new");
    const [limit, setLimit] = useState(PAGE);
    const data = useWorkspace();

    const dateError = Boolean(start && end && start > end);
    const hasFilters = Boolean(query.trim() || start || end || kind !== "all");
    const matches = reportSearch(query);
    const found = !dateError && hasFilters ? workspaceRecords(data).filter(record => {
        if (start || end) {
            if (!record.time) return false;
            const day = dayKey(record.time);
            if ((start && day < start) || (end && day > end)) return false;
        }
        return matches(record.report);
    }) : [];
    const groups = KINDS.map(type => ({
        type,
        results: found.filter(record => record.kind === type).sort((a, b) => {
            if (!a.time || !b.time) return Number(Boolean(b.time)) - Number(Boolean(a.time));
            return order === "old" ? a.time - b.time : b.time - a.time;
        })
    }));
    const visible = groups.filter(group => group.results.length && (kind === "all" || group.type === kind));
    const count = visible.reduce((sum, group) => sum + group.results.length, 0);

    function reset() {
        setQuery("");
        setKind("all");
        setStart("");
        setEnd("");
        setOrder("new");
        setLimit(PAGE);
    }

    return (
        <WorkPane title="Birleşik arama" icon="⌕" color="#476eaa" count={count}
            empty={dateError ? "Başlangıç tarihi bitiş tarihinden önce olmalı." : hasFilters ? "Bu filtrelerde eşleşme bulunamadı." : "Bir sözcük, kimlik veya mesaj bağlantısı gir. Tarih ya da kayıt türü seçerek de listeleyebilirsin."}
            controls={<div className="vc-ebirlesik-controls">
                <div className="vc-einbox-detail-bar">
                    <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(PAGE); }} placeholder="Metin, kimlik veya Discord mesaj bağlantısı" />
                    <Button size="small" variant="secondary" disabled={!hasFilters && order === "new"} onClick={reset}>Temizle</Button>
                </div>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">Başlangıç<input type="date" value={start} onChange={event => { setStart(event.target.value); setLimit(PAGE); }} /></label>
                    <label className="vc-einbox-detail-field">Bitiş<input type="date" value={end} onChange={event => { setEnd(event.target.value); setLimit(PAGE); }} /></label>
                    <label className="vc-einbox-detail-field">Sıra<select value={order} onChange={event => setOrder(event.target.value)}>
                        <option value="new">Yeniden eskiye</option>
                        <option value="old">Eskiden yeniye</option>
                    </select></label>
                    <small>Görevlerde tarih olarak son tarih kullanılır.</small>
                </div>
                <div className="vc-einbox-detail-bar" aria-label="Kayıt türü">
                    <Button size="small" variant={kind === "all" ? "primary" : "secondary"} aria-pressed={kind === "all"}
                        onClick={() => { setKind("all"); setLimit(PAGE); }}>Tümü{hasFilters ? ` · ${found.length}` : ""}</Button>
                    {groups.map(({ type, results }) => (
                        <Button key={type} size="small" variant={kind === type ? "primary" : "secondary"} aria-pressed={kind === type}
                            onClick={() => { setKind(type); setLimit(PAGE); }}>{WORKSPACE_LABELS[type]}{hasFilters ? ` · ${results.length}` : ""}</Button>
                    ))}
                </div>
            </div>}>
            <small aria-live="polite">{count} sonuç</small>
            {visible.map(group => (
                <section key={group.type} className="vc-einbox-detail-section">
                    <h3>{WORKSPACE_LABELS[group.type]} · {group.results.length}</h3>
                    {group.results.slice(0, limit).map(record => {
                        const { report } = record;
                        const messageId = recordMessageId(record);
                        const details = [...report.lines ?? [], ...report.members?.map(member => member.name) ?? []];
                        return (
                            <WorkRow key={record.key} title={(report.title ?? report.text).replaceAll("**", "")}
                                meta={`${record.label}${record.time ? ` · ${moment(record.time).locale("tr").format("D MMM YYYY HH:mm")}` : ""}`}
                                actions={<>
                                    {report.jump ? <Button size="small" onClick={() => report.jump && jumpTo(report.jump)}>Kaynağa git</Button> : null}
                                    {messageId ? <Button size="small" variant="secondary" onClick={() => copyWithToast(messageId, "Mesaj kimliği kopyalandı.")}>Mesaj ID’sini kopyala</Button> : null}
                                </>}>
                                {report.title && report.text !== record.label ? <p>{report.text.replaceAll("**", "")}</p> : null}
                                {details.length ? <details className="vc-ebirlesik-details"><summary>Ayrıntılar</summary>
                                    <ul>{details.map((part, index) => <li key={index}>{part}</li>)}</ul>
                                </details> : null}
                            </WorkRow>
                        );
                    })}
                </section>
            ))}
            {visible.some(group => group.results.length > limit) ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE)}>Daha fazla sonuç</Button> : null}
        </WorkPane>
    );
}

export const UnifiedSearchView = ErrorBoundary.wrap(Search);

export default definePlugin({
    name: "EBirlesikArama",
    description: "Raporları, kararları, görevleri ve dosya sürümlerini tek ekranda arar ve filtreler.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["EInbox"]
});
