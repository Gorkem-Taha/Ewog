import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { reportSearch } from "@userplugins/eInbox/search";
import { categoryOf, jumpTo, type Report, reportTime } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { moment, useState } from "@webpack/common";

const LABELS = { reports: "Raporlar", decisions: "Kararlar", tasks: "Görevler", files: "Dosyalar" } as const;
type Kind = keyof typeof LABELS;

interface Hit {
    kind: Kind;
    report: Report;
}

function Search() {
    const [query, setQuery] = useState("");
    const [kind, setKind] = useState<Kind | "all">("all");
    const [limit, setLimit] = useState(50);
    const data = useWorkspace();
    const matches = reportSearch(query);
    const versions = new Map(data.fileVersions.map(item => [item.fileId, item]));

    const hits: Hit[] = [];
    if (query.trim()) {
        if (kind === "all" || kind === "reports") for (const report of data.reports) {
            if (matches(report)) hits.push({ kind: "reports", report });
        }
        if (kind === "all" || kind === "decisions") for (const decision of data.decisions) {
            const report = { id: decision.messageId, time: decision.date, jump: decision.jump, title: decision.project || decision.place, text: decision.note, lines: [decision.place] };
            if (matches(report)) hits.push({ kind: "decisions", report });
        }
        if (kind === "all" || kind === "tasks") for (const task of data.tasks) {
            const report = { id: task.messageId, time: task.due ? moment(task.due, "YYYY-MM-DD").valueOf() : 0, jump: task.jump, title: task.title, text: task.done ? "Tamamlandı" : "Açık görev" };
            if (matches(report)) hits.push({ kind: "tasks", report });
        }
        if (kind === "all" || kind === "files") for (const file of data.files) {
            const version = versions.get(file.id);
            const report = {
                id: file.id, time: file.time, userId: file.recipientId, channelId: file.channelId, guildId: file.guildId, messageId: file.messageId,
                jump: `/channels/${file.guildId ?? "@me"}/${file.channelId}/${file.messageId}`,
                title: file.name, text: file.place, lines: version ? [version.group, `Sürüm ${version.version}`] : []
            };
            if (matches(report)) hits.push({ kind: "files", report });
        }
    }

    const shown = hits.sort((a, b) => reportTime(b.report) - reportTime(a.report)).slice(0, limit);
    return (
        <WorkPane title="Birleşik arama" icon="⌕" color="#476eaa" count={hits.length} empty={query.trim() ? "Eşleşen kayıt bulunamadı." : "Rapor, karar, görev ve dosyalar için bir metin, kimlik veya Discord bağlantısı gir."}
            controls={<>
                <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(50); }} placeholder="Metin, kimlik veya mesaj bağlantısı" />
                {(["all", ...Object.keys(LABELS)] as (Kind | "all")[]).map(key => (
                    <Button key={key} size="small" variant={kind === key ? "primary" : "secondary"} aria-pressed={kind === key}
                        onClick={() => { setKind(key); setLimit(50); }}>{key === "all" ? "Tümü" : LABELS[key]}</Button>
                ))}
            </>}>
            <small>{hits.length} sonuç</small>
            {shown.map(({ kind: type, report }) => (
                <WorkRow key={`${type}-${categoryOf(report)}-${report.id}`} title={(report.title ?? report.text).replaceAll("**", "")}
                    meta={`${LABELS[type]}${reportTime(report) ? ` · ${moment(reportTime(report)).format("D MMM YYYY")}` : ""}`}
                    actions={report.jump ? <Button size="small" onClick={() => report.jump && jumpTo(report.jump)}>Kaynağa git</Button> : null}>
                    {report.title ? <p>{report.text.replaceAll("**", "")}</p> : null}
                    {report.lines?.length ? <small>{report.lines.join(" · ")}</small> : null}
                </WorkRow>
            ))}
            {hits.length > limit ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + 50)}>Daha fazla sonuç</Button> : null}
        </WorkPane>
    );
}

export const UnifiedSearchView = ErrorBoundary.wrap(Search);

export default definePlugin({
    name: "EBirlesikArama",
    description: "Raporları, kararları, görevleri ve dosya sürümlerini tek ekrandan arar.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["EInbox"]
});
