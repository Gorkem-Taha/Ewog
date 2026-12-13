import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { isHiddenTarget, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { VIEW_META } from "@userplugins/reportsHub/viewMeta";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { Alerts, Clickable, moment, NavigationRouter, React, TextInput, Tooltip, useState } from "@webpack/common";

import { type FileKind, formatSize, type SentFile, summarize, updateArchive, useArchive } from "./store";

const cl = classNameFactory("vc-emetadata-");

const FILTER_KEYS = ["all", "image", "video", "audio", "file", "cleaned"] as const;

type Filter = (typeof FILTER_KEYS)[number];

function filterLabel(filter: Filter, lang: EwogLanguage): string {
    switch (filter) {
        case "all": return t("All", "Tümü", lang);
        case "image": return t("Photos", "Fotoğraf", lang);
        case "video": return t("Videos", "Video", lang);
        case "audio": return t("Audio", "Ses", lang);
        case "file": return t("Files", "Dosya", lang);
        case "cleaned": return t("Cleaned", "Temizlenenler", lang);
    }
}

const KIND_ICONS: Record<FileKind, string> = { image: "🖼️", video: "🎬", audio: "🎵", file: "📄" };

function dayLabel(time: number, lang: EwogLanguage) {
    const day = moment(time);
    if (day.isSame(moment(), "day")) return t("Today", "Bugün", lang);
    if (day.isSame(moment().subtract(1, "day"), "day")) return t("Yesterday", "Dün", lang);
    return day.format("D MMMM YYYY");
}

const jumpPath = (f: SentFile) => `/channels/${f.guildId ?? "@me"}/${f.channelId}/${f.messageId}`;

function removeFile(file: SentFile, lang: EwogLanguage) {
    Alerts.show({
        title: t("Remove from archive?", "Arşivden kaldırılsın mı?", lang),
        body: t(
            `${file.name} will only be removed from this archive; the Discord message will not be deleted.`,
            `${file.name} yalnızca bu arşivden kaldırılır, Discord'daki mesaj silinmez.`,
            lang
        ),
        confirmText: t("Remove", "Kaldır", lang),
        cancelText: t("Cancel", "Vazgeç", lang),
        onConfirm: () => updateArchive(files => files.filter(f => f.id !== file.id))
    });
}

function FileCard({ file, lang }: { file: SentFile; lang: EwogLanguage; }) {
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
                            {props => (
                                <span {...props} className={cl("badge")}>
                                    🛡️ {t("Stripped", "Silindi", lang)}: {summarize(file.removed ?? [], lang)}
                                </span>
                            )}
                        </Tooltip>
                    )
                    : null}
                {file.note ? <span className={cl("badge", "warn")}>⚠️ {file.note}</span> : null}
                <div className={cl("actions")}>
                    <Clickable
                        className={cl("action")}
                        onClick={() => copyWithToast(file.url, t("File link copied.", "Dosya linki kopyalandı.", lang))}
                    >
                        {t("Copy link", "Linki kopyala", lang)}
                    </Clickable>
                    <Clickable className={cl("action")} onClick={() => removeFile(file, lang)}>
                        {t("Remove from archive", "Arşivden kaldır", lang)}
                    </Clickable>
                </div>
            </div>
        </div>
    );
}

export default function FilesView() {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const [filter, setFilter] = useState<Filter>("all");
    const [query, setQuery] = useState("");
    const all = useArchive(s => s.files);
    useConcealKey();

    const search = query.trim().toLocaleLowerCase(locale);
    const files = all
        .filter(f => !isHiddenTarget({ guildId: f.guildId, channelId: f.channelId, userId: f.recipientId }))
        .filter(f => filter === "all" || (filter === "cleaned" ? Boolean(f.removed?.length) : f.kind === filter))
        .filter(f => !search || `${f.name} ${f.place}`.toLocaleLowerCase(locale).includes(search))
        .toReversed();
    const total = files.reduce((n, f) => n + f.size, 0);
    const cleaned = all.filter(f => f.removed?.length).length;

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon={VIEW_META.files.icon}
                color={VIEW_META.files.color}
                title={t("Sent Files", "Gönderilen dosyalar", lang)}
                subtitle={t(
                    `${files.length} files · ${formatSize(total)} · metadata stripped from ${cleaned} files`,
                    `${files.length} dosya · ${formatSize(total)} · ${cleaned} dosyada gizli bilgi silindi`,
                    lang
                )}
            />
            <div className={cl("toolbar")}>
                <div className={cl("tabs")}>
                    {FILTER_KEYS.map(f => (
                        <Clickable key={f} className={cl("tab", { selected: f === filter })} onClick={() => setFilter(f)}>
                            {filterLabel(f, lang)}
                        </Clickable>
                    ))}
                </div>
                <div className={cl("search")}>
                    <TextInput value={query} onChange={setQuery} placeholder={t("Search filename or recipient", "Dosya adı ya da kişi ara", lang)} />
                </div>
            </div>
            <div className={cl("content")}>
                {files.length
                    ? files.map((file, i) => (
                        <React.Fragment key={file.id}>
                            {i === 0 || dayLabel(files[i - 1].time, lang) !== dayLabel(file.time, lang)
                                ? <div className={cl("day")}>{dayLabel(file.time, lang)}</div>
                                : null}
                            <FileCard file={file} lang={lang} />
                        </React.Fragment>
                    ))
                    : (
                        <div className={cl("empty")}>
                            {all.length
                                ? t("No files match this filter.", "Bu filtreye uyan dosya yok.", lang)
                                : t(
                                    "You have not sent any files yet. Photos, videos, and files you send will appear here along with where they were sent.",
                                    "Henüz dosya göndermedin. Gönderdiğin fotoğraf, video ve dosyalar burada kime gönderildikleriyle birlikte listelenir.",
                                    lang
                                )}
                        </div>
                    )}
            </div>
            {all.length
                ? (
                    <div className={cl("footer")}>
                        <Button
                            variant="dangerSecondary"
                            size="small"
                            onClick={() => Alerts.show({
                                title: t("Clear archive?", "Arşiv temizlensin mi?", lang),
                                body: t(
                                    "All entries in this archive will be removed. Discord messages are not affected.",
                                    "Arşivdeki bütün kayıtlar silinir. Discord'daki mesajlar etkilenmez.",
                                    lang
                                ),
                                confirmText: t("Clear", "Temizle", lang),
                                cancelText: t("Cancel", "Vazgeç", lang),
                                onConfirm: () => updateArchive(() => [])
                            })}
                        >
                            {t("Clear archive", "Arşivi temizle", lang)}
                        </Button>
                    </div>
                )
                : null}
        </div>
    );
}
