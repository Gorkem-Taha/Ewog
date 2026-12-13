import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenChannel, isHiddenGuild, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { classes } from "@utils/misc";
import { saveFile } from "@utils/web";
import {
    Alerts,
    GuildStore,
    React,
    Select,
    showToast,
    TextInput,
    useEffect,
    useMemo,
    useState,
    useStateFromStores
} from "@webpack/common";

import {
    buildChangelogExportJson,
    type ChangelogAction,
    type ChangelogEntityKind,
    type ChangelogFilterCategory,
    type ChangelogMediaAsset,
    clearServerChangelog,
    formatRelativeShort,
    formatTimestampFull,
    loadServerChangelog,
    matchesChangelogFilter,
    type ServerChangelogEntry,
    useServerChangelog
} from "./store";

const cl = classNameFactory("vc-schangelog-");

const FILTER_PILLS: readonly { id: ChangelogFilterCategory; labelEn: string; labelTr: string; }[] = [
    { id: "all", labelEn: "All", labelTr: "Tümü" },
    { id: "channels", labelEn: "Channels", labelTr: "Kanallar" },
    { id: "roles", labelEn: "Roles", labelTr: "Roller" },
    { id: "media", labelEn: "Emojis & Stickers", labelTr: "Emoji ve Çıkartmalar" },
    { id: "server", labelEn: "Server Info", labelTr: "Sunucu Bilgisi" }
];

function getActionLabel(action: ChangelogAction, lang: EwogLanguage): string {
    switch (action) {
        case "added": return t("Added", "Eklendi", lang);
        case "removed": return t("Removed", "Silindi", lang);
        case "updated": return t("Updated", "Güncellendi", lang);
    }
}

function getEntityKindLabel(kind: ChangelogEntityKind, lang: EwogLanguage): string {
    switch (kind) {
        case "guild": return t("Server", "Sunucu", lang);
        case "channel": return t("Channel", "Kanal", lang);
        case "role": return t("Role", "Rol", lang);
        case "emoji": return t("Emoji", "Emoji", lang);
        case "sticker": return t("Sticker", "Çıkartma", lang);
    }
}

function getInitials(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) return "?";
    return trimmed.slice(0, 2).toUpperCase();
}

function sanitizeFilenamePart(raw: string): string {
    const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
    return cleaned || "asset";
}

function deriveMediaExtension(media: ChangelogMediaAsset): string {
    if (media.kind === "emoji") return media.animated ? "gif" : "png";
    if (media.formatType === 4) return "gif";
    if (media.formatType === 3) return "json";
    return "png";
}

async function downloadMediaAsset(media: ChangelogMediaAsset, lang: EwogLanguage) {
    const ext = deriveMediaExtension(media);
    const filename = `${sanitizeFilenamePart(media.name)}_${media.id}.${ext}`;
    try {
        const res = await fetch(media.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
        saveFile(file);
        showToast({
            text: t(`Saved ${filename}.`, `${filename} kaydedildi.`, lang),
            variant: "success"
        });
    } catch {
        if (typeof EwogNative !== "undefined" && EwogNative?.native?.openExternal) {
            void EwogNative.native.openExternal(media.url);
        } else {
            window.open(media.url, "_blank", "noopener,noreferrer");
        }
        showToast({
            text: t("Opened asset URL in browser.", "Varlık bağlantısı tarayıcıda açıldı.", lang),
            variant: "default"
        });
    }
}

function ChangelogIcon() {
    return (
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 8v4l3 3" />
            <circle cx="12" cy="12" r="9" />
        </svg>
    );
}

interface MediaPreviewCardProps {
    media: ChangelogMediaAsset;
    action: ChangelogAction;
    lang: EwogLanguage;
}

function MediaPreviewCard({ media, action, lang }: MediaPreviewCardProps) {
    const [imgFailed, setImgFailed] = useState(false);
    const isLottie = media.kind === "sticker" && media.formatType === 3;

    return (
        <div className={cl("media-box")}>
            <div className={cl("media-thumb-wrap")}>
                {isLottie || imgFailed ? (
                    <span className={cl("media-fallback")}>
                        {media.kind === "emoji" ? "😀" : "🏷️"}
                    </span>
                ) : (
                    <img
                        className={cl("media-thumb")}
                        src={media.url}
                        alt={media.name}
                        loading="lazy"
                        onError={() => setImgFailed(true)}
                    />
                )}
            </div>

            <div className={cl("media-info")}>
                <div className={cl("media-title-row")}>
                    <span className={cl("media-name")}>
                        {media.kind === "emoji" ? `:${media.name}:` : media.name}
                    </span>
                    {media.animated ? (
                        <span className={cl("media-tag")}>{t("Animated", "Hareketli", lang)}</span>
                    ) : null}
                    {action === "removed" ? (
                        <span className={cl("media-tag", "media-tag-deleted")}>
                            {t("Deleted Asset", "Silinen Varlık", lang)}
                        </span>
                    ) : null}
                </div>
                <span className={cl("media-id")}>ID: {media.id}</span>
            </div>

            <div className={cl("media-actions")}>
                <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void downloadMediaAsset(media, lang)}
                >
                    {t("Download", "İndir", lang)}
                </Button>
                <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void copyWithToast(media.url, t("Asset URL copied.", "Varlık bağlantısı kopyalandı.", lang))}
                >
                    {t("Copy URL", "URL Kopyala", lang)}
                </Button>
            </div>
        </div>
    );
}

interface ChangelogCardProps {
    entry: ServerChangelogEntry;
    lang: EwogLanguage;
}

function ChangelogCard({ entry, lang }: ChangelogCardProps) {
    const actionLabel = getActionLabel(entry.action, lang);
    const entityLabel = getEntityKindLabel(entry.entityKind, lang);
    const fullTime = formatTimestampFull(entry.timestamp);
    const relTime = formatRelativeShort(entry.timestamp, lang);

    return (
        <article className={cl("card", `card-${entry.action}`)}>
            <div className={cl("card-header")}>
                <div className={cl("card-guild")}>
                    {entry.guildIconUrl ? (
                        <img className={cl("guild-icon")} src={entry.guildIconUrl} alt="" loading="lazy" />
                    ) : (
                        <span className={cl("guild-icon-fallback")}>{getInitials(entry.guildName)}</span>
                    )}
                    <div className={cl("card-titles")}>
                        <div className={cl("card-title-row")}>
                            <span className={cl("badge", `badge-${entry.action}`)}>{actionLabel}</span>
                            <span className={cl("kind-pill")}>{entityLabel}</span>
                            {entry.entityColor ? (
                                <span
                                    className={cl("role-dot")}
                                    style={{ backgroundColor: entry.entityColor }}
                                    aria-hidden="true"
                                />
                            ) : null}
                            <span className={cl("entity-name")}>
                                {entry.entityKind === "channel" ? `#${entry.entityName}` : entry.entityName}
                            </span>
                        </div>
                        <span className={cl("guild-name")}>{entry.guildName}</span>
                    </div>
                </div>

                <div className={cl("card-time")} title={fullTime}>
                    <span className={cl("time-rel")}>{relTime}</span>
                    <span className={cl("time-abs")}>{fullTime}</span>
                </div>
            </div>

            {entry.diffs.length > 0 ? (
                <div className={cl("diffs")}>
                    {entry.diffs.map(diff => (
                        <div key={`${entry.id}-${diff.field}`} className={cl("diff-row")}>
                            <span className={cl("diff-label")}>{t(diff.labelEn, diff.labelTr, lang)}</span>
                            <div className={cl("diff-values")}>
                                <span className={cl("diff-pill", "diff-old")}>
                                    {diff.oldColor ? (
                                        <span className={cl("color-swatch")} style={{ backgroundColor: diff.oldColor }} />
                                    ) : null}
                                    <span>{diff.oldValue}</span>
                                </span>
                                <span className={cl("diff-arrow")} aria-hidden="true">→</span>
                                <span className={cl("diff-pill", "diff-new")}>
                                    {diff.newColor ? (
                                        <span className={cl("color-swatch")} style={{ backgroundColor: diff.newColor }} />
                                    ) : null}
                                    <span>{diff.newValue}</span>
                                </span>
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}

            {entry.media ? (
                <MediaPreviewCard media={entry.media} action={entry.action} lang={lang} />
            ) : null}
        </article>
    );
}

function ServerChangelogViewInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const entries = useServerChangelog(s => s.entries);
    const loaded = useServerChangelog(s => s.loaded);

    const [selectedGuildId, setSelectedGuildId] = useState("__all__");
    const [category, setCategory] = useState<ChangelogFilterCategory>("all");
    const [query, setQuery] = useState("");

    useEffect(() => {
        void loadServerChangelog();
    }, []);

    useEffect(() => {
        void concealKey;
        if (selectedGuildId !== "__all__" && isHiddenGuild(selectedGuildId)) {
            setSelectedGuildId("__all__");
        }
    }, [concealKey, selectedGuildId]);

    const allowedEntries = useMemo(() => {
        void concealKey;
        return entries.filter(entry => {
            if (isHiddenGuild(entry.guildId)) return false;
            if ((entry.entityKind === "channel" || entry.category === "channels") && isHiddenChannel(entry.entityId)) {
                return false;
            }
            return true;
        });
    }, [entries, concealKey]);

    const effectiveGuildId = useMemo(() => {
        void concealKey;
        if (selectedGuildId !== "__all__" && isHiddenGuild(selectedGuildId)) return "__all__";
        return selectedGuildId;
    }, [selectedGuildId, concealKey]);

    const guildStores = useMemo(() => [GuildStore].filter(Boolean), []);
    const guildVersionKey = useStateFromStores(guildStores, () => {
        const ids = GuildStore?.getGuildIds?.();
        return Array.isArray(ids) ? ids.join(",") : "";
    });

    const guildOptions = useMemo(() => {
        void guildVersionKey;
        void concealKey;
        const map = new Map<string, string>();
        const liveGuilds = GuildStore?.getGuildsArray?.() ?? [];
        for (const g of liveGuilds) {
            if (g?.id && g?.name && !isHiddenGuild(g.id)) map.set(g.id, g.name);
        }
        for (const entry of allowedEntries) {
            if (!map.has(entry.guildId)) map.set(entry.guildId, entry.guildName);
        }

        const sorted = Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
        return [
            { label: t(`All Servers (${map.size})`, `Tüm Sunucular (${map.size})`, lang), value: "__all__" },
            ...sorted.map(([id, name]) => ({ label: name, value: id }))
        ];
    }, [guildVersionKey, allowedEntries, concealKey, lang]);

    const categoryCounts = useMemo(() => {
        const counts: Record<ChangelogFilterCategory, number> = {
            all: 0,
            channels: 0,
            roles: 0,
            media: 0,
            server: 0
        };
        for (const entry of allowedEntries) {
            if (effectiveGuildId !== "__all__" && entry.guildId !== effectiveGuildId) continue;
            counts.all += 1;
            counts[entry.category] += 1;
        }
        return counts;
    }, [allowedEntries, effectiveGuildId]);

    const visibleEntries = useMemo(
        () => allowedEntries.filter(entry => matchesChangelogFilter(entry, effectiveGuildId, category, query)),
        [allowedEntries, effectiveGuildId, category, query]
    );

    function handleExportJson() {
        if (visibleEntries.length === 0) {
            showToast({ text: t("No changelog entries to export.", "Dışa aktarılacak kayıt yok.", lang) });
            return;
        }
        const json = buildChangelogExportJson(visibleEntries);
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
        const file = new File([json], `ewog-server-changelog-${stamp}.json`, { type: "application/json" });
        saveFile(file);
        showToast({
            text: t(
                `Exported ${visibleEntries.length} changelog entries.`,
                `${visibleEntries.length} değişiklik kaydı dışa aktarıldı.`,
                lang
            ),
            variant: "success"
        });
    }

    function handleClear() {
        const isScoped = effectiveGuildId !== "__all__";
        const count = isScoped ? categoryCounts.all : allowedEntries.length;
        if (count === 0) return;

        Alerts.show({
            title: isScoped
                ? t("Clear this server's changelog?", "Bu sunucunun değişiklik geçmişi temizlensin mi?", lang)
                : t("Clear all server changelog history?", "Tüm sunucu değişiklik geçmişi temizlensin mi?", lang),
            body: t(
                `${count} recorded changes will be permanently deleted.`,
                `${count} kayıtlı değişiklik kalıcı olarak silinecek.`,
                lang
            ),
            confirmText: t("Clear", "Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                clearServerChangelog(isScoped ? effectiveGuildId : undefined);
                showToast({
                    text: t("Server changelog cleared.", "Sunucu değişiklik geçmişi temizlendi.", lang),
                    variant: "success"
                });
            }
        });
    }

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon={<ChangelogIcon />}
                color="#f59e0b"
                title={t("Server Changelog", "Sunucu Değişiklik Günlüğü", lang)}
                subtitle={t(
                    `${allowedEntries.length} recorded changes across your servers`,
                    `Sunucularınızda kayıtlı ${allowedEntries.length} değişiklik`,
                    lang
                )}
            >
                <Button
                    size="small"
                    variant="secondary"
                    disabled={visibleEntries.length === 0}
                    onClick={handleExportJson}
                >
                    {t("Export JSON", "JSON Dışa Aktar", lang)}
                </Button>
                <Button
                    size="small"
                    variant="dangerSecondary"
                    disabled={(effectiveGuildId === "__all__" ? allowedEntries.length : categoryCounts.all) === 0}
                    onClick={handleClear}
                >
                    {t("Clear History", "Geçmişi Temizle", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("scroll")}>
                <div className={cl("controls")}>
                    <div className={cl("controls-top")}>
                        <div className={cl("guild-select")}>
                            <Select
                                options={guildOptions}
                                isSelected={(value: unknown) => value === effectiveGuildId}
                                select={(value: unknown) => {
                                    if (typeof value === "string") setSelectedGuildId(value);
                                }}
                                serialize={(value: unknown) => String(value)}
                            />
                        </div>

                        <div className={cl("search-wrap")}>
                            <TextInput
                                value={query}
                                onChange={setQuery}
                                placeholder={t(
                                    "Search server, channel, role, emoji, sticker, or diff...",
                                    "Sunucu, kanal, rol, emoji, çıkartma veya değişiklik ara...",
                                    lang
                                )}
                                aria-label={t("Search server changelog", "Sunucu değişiklik günlüğünde ara", lang)}
                            />
                        </div>
                    </div>

                    <div className={cl("pills")} role="tablist" aria-label={t("Changelog categories", "Değişiklik kategorileri", lang)}>
                        {FILTER_PILLS.map(pill => {
                            const active = category === pill.id;
                            const count = categoryCounts[pill.id];
                            return (
                                <button
                                    key={pill.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    className={classes(cl("pill"), active && cl("pill-active"))}
                                    onClick={() => setCategory(pill.id)}
                                >
                                    <span>{t(pill.labelEn, pill.labelTr, lang)}</span>
                                    <span className={cl("pill-count")}>{count}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {!loaded ? (
                    <div className={cl("empty")}>
                        {t("Loading server changelog...", "Sunucu değişiklik günlüğü yükleniyor...", lang)}
                    </div>
                ) : visibleEntries.length === 0 ? (
                    <div className={cl("empty")}>
                        <div className={cl("empty-title")}>
                            {allowedEntries.length === 0
                                ? t("No server changes recorded yet", "Henüz sunucu değişikliği kaydedilmedi", lang)
                                : t("No matching changes found", "Eşleşen değişiklik bulunamadı", lang)}
                        </div>
                        <div className={cl("empty-sub")}>
                            {allowedEntries.length === 0
                                ? t(
                                    "Channel, role, custom emoji, sticker, and server metadata edits will appear here automatically in real time.",
                                    "Kanal, rol, özel emoji, çıkartma ve sunucu bilgisi düzenlemeleri burada gerçek zamanlı olarak otomatik görünecektir.",
                                    lang
                                )
                                : t(
                                    "Try clearing your search query or switching server and category filters.",
                                    "Arama metnini temizlemeyi veya sunucu ve kategori filtrelerini değiştirmeyi deneyin.",
                                    lang
                                )}
                        </div>
                    </div>
                ) : (
                    <div className={cl("list")}>
                        {visibleEntries.map(entry => (
                            <ChangelogCard key={entry.id} entry={entry} lang={lang} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export const ServerChangelogView = ErrorBoundary.wrap(ServerChangelogViewInner);
