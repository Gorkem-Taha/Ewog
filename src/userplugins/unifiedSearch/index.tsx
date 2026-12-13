import "@userplugins/reportsHub/details.css";
import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { dayKey } from "@userplugins/dailySummary/store";
import { recordMessageId, WORKSPACE_LABELS, type WorkspaceKind, workspaceRecords } from "@userplugins/reportsHub/records";
import { reportSearch } from "@userplugins/reportsHub/search";
import { jumpTo } from "@userplugins/reportsHub/store";
import { WorkPane, WorkRow, WorkSearch } from "@userplugins/reportsHub/WorkPane";
import { useWorkspace } from "@userplugins/reportsHub/workspace";
import { EwogDevs } from "@utils/constants";
import { copyWithToast } from "@utils/discord";
import definePlugin from "@utils/types";
import { moment, useState } from "@webpack/common";

const KINDS = Object.keys(WORKSPACE_LABELS) as WorkspaceKind[];
const PAGE = 30;

function kindLabel(kind: WorkspaceKind, lang: EwogLanguage): string {
    return kind === "file" ? t("Files", "Dosyalar", lang) : t("Reports", "Raporlar", lang);
}

function Search() {
    const lang = useEwogLanguage();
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

    const resultCountLabel = count === 1
        ? t("1 result", "1 sonuç", lang)
        : t(`${count} results`, `${count} sonuç`, lang);

    return (
        <WorkPane title={t("Unified search", "Birleşik arama", lang)} icon="⌕" color="#476eaa" count={count}
            empty={dateError
                ? t("Start date must be before end date.", "Başlangıç tarihi bitiş tarihinden önce olmalı.", lang)
                : hasFilters
                    ? t("No matches found for these filters.", "Bu filtrelerde eşleşme bulunamadı.", lang)
                    : t("Enter a keyword, ID, or message link. You can also filter by date or record type.", "Bir sözcük, kimlik veya mesaj bağlantısı gir. Tarih ya da kayıt türü seçerek de listeleyebilirsin.", lang)}
            controls={<div className="vc-ebirlesik-controls">
                <div className="vc-einbox-detail-bar">
                    <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(PAGE); }} placeholder={t("Text, ID, or Discord message link", "Metin, kimlik veya Discord mesaj bağlantısı", lang)} />
                    <Button size="small" variant="secondary" disabled={!hasFilters && order === "new"} onClick={reset}>{t("Clear", "Temizle", lang)}</Button>
                </div>
                <div className="vc-einbox-detail-bar">
                    <label className="vc-einbox-detail-field">{t("Start", "Başlangıç", lang)}<input type="date" value={start} onChange={event => { setStart(event.target.value); setLimit(PAGE); }} /></label>
                    <label className="vc-einbox-detail-field">{t("End", "Bitiş", lang)}<input type="date" value={end} onChange={event => { setEnd(event.target.value); setLimit(PAGE); }} /></label>
                    <label className="vc-einbox-detail-field">{t("Sort", "Sıra", lang)}<select value={order} onChange={event => setOrder(event.target.value)}>
                        <option value="new">{t("Newest first", "Yeniden eskiye", lang)}</option>
                        <option value="old">{t("Oldest first", "Eskiden yeniye", lang)}</option>
                    </select></label>
                </div>
                <div className="vc-einbox-detail-bar" aria-label={t("Record type", "Kayıt türü", lang)}>
                    <Button size="small" variant={kind === "all" ? "primary" : "secondary"} aria-pressed={kind === "all"}
                        onClick={() => { setKind("all"); setLimit(PAGE); }}>{t("All", "Tümü", lang)}{hasFilters ? ` · ${found.length}` : ""}</Button>
                    {groups.map(({ type, results }) => (
                        <Button key={type} size="small" variant={kind === type ? "primary" : "secondary"} aria-pressed={kind === type}
                            onClick={() => { setKind(type); setLimit(PAGE); }}>{kindLabel(type, lang)}{hasFilters ? ` · ${results.length}` : ""}</Button>
                    ))}
                </div>
            </div>}>
            <small aria-live="polite">{resultCountLabel}</small>
            {visible.map(group => (
                <section key={group.type} className="vc-einbox-detail-section">
                    <h3>{kindLabel(group.type, lang)} · {group.results.length}</h3>
                    {group.results.slice(0, limit).map(record => {
                        const { report } = record;
                        const messageId = recordMessageId(record);
                        const details = [...report.lines ?? [], ...report.members?.map(member => member.name) ?? []];
                        return (
                            <WorkRow key={record.key} title={(report.title ?? report.text).replaceAll("**", "")}
                                meta={`${record.label}${record.time ? ` · ${moment(record.time).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")}` : ""}`}
                                actions={<>
                                    {report.jump ? <Button size="small" onClick={() => report.jump && jumpTo(report.jump)}>{t("Jump to source", "Kaynağa git", lang)}</Button> : null}
                                    {messageId ? <Button size="small" variant="secondary" onClick={() => copyWithToast(messageId, t("Message ID copied.", "Mesaj kimliği kopyalandı.", lang))}>{t("Copy message ID", "Mesaj ID’sini kopyala", lang)}</Button> : null}
                                </>}>
                                {report.title && report.text !== record.label ? <p>{report.text.replaceAll("**", "")}</p> : null}
                                {details.length ? <details className="vc-ebirlesik-details"><summary>{t("Details", "Ayrıntılar", lang)}</summary>
                                    <ul>{details.map((part, index) => <li key={index}>{part}</li>)}</ul>
                                </details> : null}
                            </WorkRow>
                        );
                    })}
                </section>
            ))}
            {visible.some(group => group.results.length > limit) ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + PAGE)}>{t("More results", "Daha fazla sonuç", lang)}</Button> : null}
        </WorkPane>
    );
}

export const UnifiedSearchView = ErrorBoundary.wrap(Search);

export default definePlugin({
    name: "UnifiedSearch",
    description: "Searches and filters saved reports and sent files from a single unified view.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["ReportsHub"]
});
