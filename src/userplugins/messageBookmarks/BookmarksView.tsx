import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import {
    ChannelStore,
    Clickable,
    GuildStore,
    moment,
    NavigationRouter,
    showToast,
    TextInput,
    useMemo,
    useState
} from "@webpack/common";

import {
    BOOKMARK_TAGS,
    getTagLabel,
    type MessageBookmark,
    removeBookmark,
    updateBookmarkTag,
    useBookmarks
} from "./store";

const cl = classNameFactory("vc-mbookmarks-");

function resolveLocationLabel(bookmark: MessageBookmark, lang: EwogLanguage): string {
    const channel = ChannelStore.getChannel(bookmark.channelId);
    const guild = bookmark.guildId ? GuildStore.getGuild(bookmark.guildId) : undefined;
    if (guild && channel?.name) return `${guild.name} · #${channel.name}`;
    if (channel?.name) return `#${channel.name}`;
    if (guild) return guild.name;
    return bookmark.guildId ? t("Server channel", "Sunucu kanalı", lang) : t("Direct Message", "Direkt Mesaj", lang);
}

interface BookmarkCardProps {
    bookmark: MessageBookmark;
    lang: EwogLanguage;
}

function BookmarkCard({ bookmark, lang }: BookmarkCardProps) {
    const [editingTag, setEditingTag] = useState(false);
    const [customTag, setCustomTag] = useState(bookmark.tag);

    const locationLabel = resolveLocationLabel(bookmark, lang);
    const savedLabel = moment(bookmark.savedAt).format("LLL");

    function applyTag(nextTag: string) {
        const cleaned = nextTag.trim();
        if (!cleaned) return;
        updateBookmarkTag(bookmark.id, cleaned);
        setCustomTag(cleaned);
        setEditingTag(false);
        showToast({
            text: t(`Tag updated to "${getTagLabel(cleaned, lang)}".`, `Etiket "${getTagLabel(cleaned, lang)}" olarak güncellendi.`, lang),
            variant: "success"
        });
    }

    function handleCopy() {
        const text = bookmark.content || bookmark.jumpPath;
        void copyWithToast(text, t("Message text copied.", "Mesaj metni kopyalandı.", lang));
    }

    function handleJump() {
        NavigationRouter.transitionTo(bookmark.jumpPath);
    }

    function handleDelete() {
        removeBookmark(bookmark.id);
        showToast({
            text: t("Bookmark removed.", "Yer imi kaldırıldı.", lang),
            variant: "default"
        });
    }

    return (
        <article className={cl("card")}>
            <div className={cl("card-head")}>
                <Clickable
                    className={cl("author")}
                    onClick={() => void openUserProfile(bookmark.authorId)}
                    aria-label={t(`Open ${bookmark.authorName}'s profile`, `${bookmark.authorName} profilini aç`, lang)}
                >
                    {bookmark.authorAvatar ? (
                        <img className={cl("avatar")} src={bookmark.authorAvatar} alt="" loading="lazy" />
                    ) : (
                        <span className={cl("avatar-fallback")}>
                            {bookmark.authorName.slice(0, 1).toUpperCase()}
                        </span>
                    )}
                    <div className={cl("author-meta")}>
                        <span className={cl("author-name")}>{bookmark.authorName}</span>
                        <span className={cl("location")}>{locationLabel}</span>
                    </div>
                </Clickable>

                <div className={cl("card-head-right")}>
                    <button
                        type="button"
                        className={cl("tag-pill")}
                        onClick={() => {
                            setCustomTag(bookmark.tag);
                            setEditingTag(prev => !prev);
                        }}
                        title={t("Edit tag", "Etiketi düzenle", lang)}
                    >
                        {getTagLabel(bookmark.tag, lang)}
                    </button>
                    <span className={cl("time")}>{savedLabel}</span>
                </div>
            </div>

            {editingTag ? (
                <div className={cl("tag-editor")}>
                    <div className={cl("tag-presets")}>
                        {BOOKMARK_TAGS.map(preset => (
                            <button
                                key={preset}
                                type="button"
                                className={classes(cl("chip"), bookmark.tag === preset && cl("chip-active"))}
                                onClick={() => applyTag(preset)}
                            >
                                {getTagLabel(preset, lang)}
                            </button>
                        ))}
                    </div>
                    <div className={cl("tag-custom")}>
                        <TextInput
                            value={customTag}
                            onChange={setCustomTag}
                            placeholder={t("Custom tag...", "Özel etiket...", lang)}
                            maxLength={24}
                            onKeyDown={event => {
                                if (event.key === "Enter") applyTag(customTag);
                                if (event.key === "Escape") setEditingTag(false);
                            }}
                        />
                        <Button size="small" variant="primary" onClick={() => applyTag(customTag)}>
                            {t("Save", "Kaydet", lang)}
                        </Button>
                        <Button size="small" variant="secondary" onClick={() => setEditingTag(false)}>
                            {t("Cancel", "Vazgeç", lang)}
                        </Button>
                    </div>
                </div>
            ) : null}

            <div className={cl("content")}>
                {bookmark.content
                    ? bookmark.content
                    : t("(No text content)", "(Metin içeriği yok)", lang)}
            </div>

            <div className={cl("card-foot")}>
                <div className={cl("badges")}>
                    {bookmark.attachmentsCount > 0 ? (
                        <span className={cl("attachment-badge")}>
                            {bookmark.attachmentsCount === 1
                                ? t("1 attachment", "1 ek", lang)
                                : t(`${bookmark.attachmentsCount} attachments`, `${bookmark.attachmentsCount} ek`, lang)}
                        </span>
                    ) : null}
                </div>

                <div className={cl("actions")}>
                    <Button size="small" variant="secondary" onClick={handleJump}>
                        {t("Jump to message", "Mesaja git", lang)}
                    </Button>
                    <Button size="small" variant="secondary" onClick={handleCopy}>
                        {t("Copy text", "Metni kopyala", lang)}
                    </Button>
                    <Button
                        size="small"
                        variant="dangerSecondary"
                        onClick={handleDelete}
                        aria-label={t("Delete bookmark", "Yer imini sil", lang)}
                    >
                        <TrashIcon width={14} height={14} />
                    </Button>
                </div>
            </div>
        </article>
    );
}

export const BookmarksView = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const bookmarks = useBookmarks();
    const [query, setQuery] = useState("");
    const [selectedTag, setSelectedTag] = useState<string>("__all__");

    const availableTags = useMemo(() => {
        const set = new Set<string>(BOOKMARK_TAGS);
        for (const item of bookmarks) {
            if (item.tag) set.add(item.tag);
        }
        return Array.from(set);
    }, [bookmarks]);

    const tagCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const item of bookmarks) {
            counts.set(item.tag, (counts.get(item.tag) ?? 0) + 1);
        }
        return counts;
    }, [bookmarks]);

    const filtered = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase();
        return bookmarks.filter(item => {
            if (selectedTag !== "__all__" && item.tag !== selectedTag) return false;
            if (!needle) return true;
            const loc = resolveLocationLabel(item, lang).toLocaleLowerCase();
            return (
                item.content.toLocaleLowerCase().includes(needle) ||
                item.authorName.toLocaleLowerCase().includes(needle) ||
                item.tag.toLocaleLowerCase().includes(needle) ||
                getTagLabel(item.tag, lang).toLocaleLowerCase().includes(needle) ||
                loc.includes(needle)
            );
        });
    }, [bookmarks, query, selectedTag, lang]);

    const subtitle = filtered.length === bookmarks.length
        ? t(`${bookmarks.length} saved`, `${bookmarks.length} kayıtlı`, lang)
        : t(`${filtered.length} of ${bookmarks.length}`, `${filtered.length} / ${bookmarks.length}`, lang);

    return (
        <div className={cl("view")}>
            <PaneHeader
                icon="🔖"
                color="#e67e22"
                title={t("Message Bookmarks", "Mesaj Yer İmleri", lang)}
                subtitle={subtitle}
            />

            <div className={cl("toolbar")}>
                <div className={cl("chips")}>
                    <button
                        type="button"
                        className={classes(cl("chip"), selectedTag === "__all__" && cl("chip-active"))}
                        onClick={() => setSelectedTag("__all__")}
                    >
                        <span>{t("All", "Tümü", lang)}</span>
                        <span className={cl("chip-count")}>{bookmarks.length}</span>
                    </button>

                    {availableTags.map(tag => {
                        const count = tagCounts.get(tag) ?? 0;
                        return (
                            <button
                                key={tag}
                                type="button"
                                className={classes(cl("chip"), selectedTag === tag && cl("chip-active"))}
                                onClick={() => setSelectedTag(tag)}
                            >
                                <span>{getTagLabel(tag, lang)}</span>
                                {count > 0 ? <span className={cl("chip-count")}>{count}</span> : null}
                            </button>
                        );
                    })}
                </div>

                <div className={cl("search")}>
                    <TextInput
                        value={query}
                        onChange={setQuery}
                        placeholder={t("Search bookmarks...", "Yer imlerinde ara...", lang)}
                        aria-label={t("Search bookmarks", "Yer imlerinde ara", lang)}
                    />
                </div>
            </div>

            <div className={cl("list")}>
                {filtered.length === 0 ? (
                    <div className={cl("empty")}>
                        {bookmarks.length === 0
                            ? t(
                                "No bookmarks yet. Click the bookmark icon on any message or right-click a message to save it.",
                                "Henüz yer imi yok. Kaydetmek için herhangi bir mesajdaki yer imi simgesine tıkla veya mesaja sağ tıkla.",
                                lang
                            )
                            : t("No bookmarks match your current filter.", "Mevcut filtreyle eşleşen yer imi yok.", lang)}
                    </div>
                ) : (
                    filtered.map(bookmark => (
                        <BookmarkCard key={bookmark.id} bookmark={bookmark} lang={lang} />
                    ))
                )}
            </div>
        </div>
    );
}, { noop: true });
