import { isPluginEnabled } from "@api/PluginManager";
import { Button } from "@components/Button";
import { editFileVersion } from "@userplugins/eDosyaTakip";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { VIEW_META } from "@userplugins/eInbox/viewMeta";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { Alerts, Clickable, moment, NavigationRouter, React, TextInput, Tooltip, useState } from "@webpack/common";

import { type FileKind, formatSize, saveArchive, type SentFile, summarize, useArchive } from "./store";

const cl = classNameFactory("vc-emetadata-");

const FILTERS = {
    all: "Tümü",
    image: "Fotoğraf",
    video: "Video",
    audio: "Ses",
    file: "Dosya",
    cleaned: "Temizlenenler"
} as const;

type Filter = keyof typeof FILTERS;

const KIND_ICONS: Record<FileKind, string> = { image: "🖼️", video: "🎬", audio: "🎵", file: "📄" };

function dayLabel(time: number) {
    const day = moment(time);
    if (day.isSame(moment(), "day")) return "Bugün";
    if (day.isSame(moment().subtract(1, "day"), "day")) return "Dün";
    return day.format("D MMMM YYYY");
}

const jumpPath = (f: SentFile) => `/channels/${f.guildId ?? "@me"}/${f.channelId}/${f.messageId}`;

function removeFile(file: SentFile) {
    Alerts.show({
        title: "Arşivden kaldırılsın mı?",
        body: `${file.name} yalnızca bu arşivden kaldırılır, Discord'daki mesaj silinmez.`,
        confirmText: "Kaldır",
        cancelText: "Vazgeç",
        onConfirm: () => saveArchive(useArchive.getState().files.filter(f => f.id !== file.id))
    });
}

function FileCard({ file }: { file: SentFile; }) {
    const [broken, setBroken] = useState(false);
    const preview = file.thumb ?? (file.kind === "image" && !broken ? file.url : undefined);

    return (
        <div className={cl("card")}>
            <Clickable className={cl("preview")} onClick={() => NavigationRouter.transitionTo(jumpPath(file))}>
                {preview
                    ? <img src={preview} alt="" onError={() => setBroken(true)} />
                    : <span className={cl("icon")}>{KIND_ICONS[file.kind]}</span>}
            </Clickable>
            <div className={cl("info")}>
                <Clickable className={cl("name")} onClick={() => NavigationRouter.transitionTo(jumpPath(file))}>{file.name}</Clickable>
                <div className={cl("place")}>→ {file.place}</div>
                <div className={cl("meta")}>
                    {moment(file.time).format("HH:mm")} · {formatSize(file.size)}
                    {file.width && file.height ? ` · ${file.width}×${file.height}` : ""}
                </div>
                {file.removed?.length
                    ? (
                        <Tooltip text={file.removed.map(f => `${f.label}: ${f.value}`).join("\n")}>
                            {props => <span {...props} className={cl("badge")}>🛡️ Silindi: {summarize(file.removed ?? [])}</span>}
                        </Tooltip>
                    )
                    : null}
                {file.note ? <span className={cl("badge", "warn")}>⚠️ {file.note}</span> : null}
                <div className={cl("actions")}>
                    <Clickable className={cl("action")} onClick={() => copyWithToast(file.url, "Dosya linki kopyalandı.")}>Linki kopyala</Clickable>
                    {isPluginEnabled("EDosyaTakip") ? <Clickable className={cl("action")} onClick={() => editFileVersion(file)}>Sürümü kaydet</Clickable> : null}
                    <Clickable className={cl("action")} onClick={() => removeFile(file)}>Arşivden kaldır</Clickable>
                </div>
            </div>
        </div>
    );
}

export default function FilesView() {
    const [filter, setFilter] = useState<Filter>("all");
    const [query, setQuery] = useState("");
    const all = useArchive(s => s.files);
    useConcealKey();

    const search = query.trim().toLocaleLowerCase("tr");
    const files = all
        .filter(f => !isHiddenTarget({ guildId: f.guildId, channelId: f.channelId, userId: f.recipientId }))
        .filter(f => filter === "all" || (filter === "cleaned" ? Boolean(f.removed?.length) : f.kind === filter))
        .filter(f => !search || `${f.name} ${f.place}`.toLocaleLowerCase("tr").includes(search))
        .toReversed();
    const total = files.reduce((n, f) => n + f.size, 0);
    const cleaned = all.filter(f => f.removed?.length).length;

    return (
        <div className={cl("page")}>
            <PaneHeader icon={VIEW_META.files.icon} color={VIEW_META.files.color} title={VIEW_META.files.name} subtitle={`${files.length} dosya · ${formatSize(total)} · ${cleaned} dosyada gizli bilgi silindi`} />
            <div className={cl("toolbar")}>
                <div className={cl("tabs")}>
                {(Object.keys(FILTERS) as Filter[]).map(f => (
                    <Clickable key={f} className={cl("tab", { selected: f === filter })} onClick={() => setFilter(f)}>{FILTERS[f]}</Clickable>
                ))}
                </div>
                <div className={cl("search")}>
                    <TextInput value={query} onChange={setQuery} placeholder="Dosya adı ya da kişi ara" />
                </div>
            </div>
            <div className={cl("content")}>
                {files.length
                    ? files.map((file, i) => (
                        <React.Fragment key={file.id}>
                            {i === 0 || dayLabel(files[i - 1].time) !== dayLabel(file.time)
                                ? <div className={cl("day")}>{dayLabel(file.time)}</div>
                                : null}
                            <FileCard file={file} />
                        </React.Fragment>
                    ))
                    : <div className={cl("empty")}>{all.length ? "Bu filtreye uyan dosya yok." : "Henüz dosya göndermedin. Gönderdiğin fotoğraf, video ve dosyalar burada kime gönderildikleriyle birlikte listelenir."}</div>}
            </div>
            {all.length
                ? (
                    <div className={cl("footer")}>
                        <Button
                            variant="dangerSecondary"
                            size="small"
                            onClick={() => Alerts.show({
                                title: "Arşiv temizlensin mi?",
                                body: "Arşivdeki bütün kayıtlar silinir. Discord'daki mesajlar etkilenmez.",
                                confirmText: "Temizle",
                                cancelText: "Vazgeç",
                                onConfirm: () => saveArchive([])
                            })}
                        >
                            Arşivi temizle
                        </Button>
                    </div>
                )
                : null}
        </div>
    );
}
