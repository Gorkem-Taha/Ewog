import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import {
    Clickable,
    moment,
    NavigationRouter,
    Select,
    showToast,
    TextInput,
    useMemo,
    useState
} from "@webpack/common";

import { openEditBookmarkModal } from "./BookmarkModal";
import {
    collectAllBookmarkTags,
    getTagLabel,
    type MessageBookmark,
    removeBookmark,
    resolveBookmarkLocation,
    useBookmarks
} from "./store";

const cl = classNameFactory("vc-mbookmarks-");

type SortMode = "newest" | "oldest" | "title";

function isSortMode(value: unknown): value is SortMode {
    return value === "newest" || value === "oldest" || value === "title";
}

interface BookmarkCardProps {
    bookmark: MessageBookmark;
    lang: EwogLanguage;
    activeTagKey: string | null;
    onSelectTag(tag: string): void;
}

function BookmarkCard({ bookmark, lang, activeTagKey, onSelectTag }: BookmarkCardProps) {
    const locationLabel = resolveBookmarkLocation(bookmark.guildId, bookmark.channelId, lang);
    const savedLabel = moment(bookmark.savedAt).locale(lang === "tr" ? "tr" : "en").format("LLL");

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
            {bookmark.title ? (
                <div className={cl("card-title-row")}>
                    <h3 className={cl("card-title")}>{bookmark.title}</h3>
                    <span className={cl("time")}>{savedLabel}</span>
                </div>
            ) : null}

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

                {!bookmark.title ? <span className={cl("time")}>{savedLabel}</span> : null}
            </div>

            {bookmark.tags.length > 0 ? (
                <div className={cl("card-tags")}>
                    {bookmark.tags.map(tag => {
                        const isActive = activeTagKey === tag.toLocaleLowerCase();
                        return (
                            <button
                                key={tag}
                                type="button"
                                className={classes(cl("tag-pill"), isActive && cl("tag-pill-active"))}
                                onClick={() => onSelectTag(tag)}
                                title={t(`Filter by "${getTagLabel(tag, lang)}"`, `"${getTagLabel(tag, lang)}" etiketine göre filtrele`, lang)}
                            >
                                {getTagLabel(tag, lang)}
                            </button>
                        );
                    })}
                </div>
            ) : null}

            {bookmark.note ? (
                <div className={cl("note-box")}>
                    <span className={cl("note-label")}>{t("Note", "Not", lang)}</span>
                    <p className={cl("note-text")}>{bookmark.note}</p>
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
                    <Button size="small" variant="secondary" onClick={() => openEditBookmarkModal(bookmark)}>
                        {t("Edit", "Düzenle", lang)}
                    </Button>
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
    const locale = lang === "tr" ? "tr" : "en";
    const bookmarks = useBookmarks();
    const [query, setQuery] = useState("");
    const [selectedTag, setSelectedTag] = useState<string>("__all__");
    const [sortBy, setSortBy] = useState<SortMode>("newest");

    const availableTags = useMemo(() => collectAllBookmarkTags(bookmarks), [bookmarks]);

    const tagCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const item of bookmarks) {
            const seenInItem = new Set<string>();
            for (const tag of item.tags) {
                const key = tag.toLocaleLowerCase();
                if (seenInItem.has(key)) continue;
                seenInItem.add(key);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
        }
        return counts;
    }, [bookmarks]);

    const activeTag = useMemo(() => {
        if (selectedTag === "__all__") return "__all__";
        const key = selectedTag.toLocaleLowerCase();
        const match = availableTags.find(tag => tag.toLocaleLowerCase() === key);
        return match ?? "__all__";
    }, [availableTags, selectedTag]);

    const activeTagKey = activeTag === "__all__" ? null : activeTag.toLocaleLowerCase();

    const sortOptions = useMemo(() => [
        { value: "newest", label: t("Newest", "En yeni", lang) },
        { value: "oldest", label: t("Oldest", "En eski", lang) },
        { value: "title", label: t("Title A–Z", "Başlık A–Z", lang) }
    ], [lang]);

    const filtered = useMemo(() => {
        const trimmed = query.trim();
        const needle = trimmed.toLocaleLowerCase(locale);
        const needleEn = trimmed.toLocaleLowerCase("en");
        const needleTr = trimmed.toLocaleLowerCase("tr");

        const matched = bookmarks.filter(item => {
            if (activeTagKey !== null) {
                const hasTag = item.tags.some(tag => tag.toLocaleLowerCase() === activeTagKey);
                if (!hasTag) return false;
            }

            if (!trimmed) return true;

            const loc = resolveBookmarkLocation(item.guildId, item.channelId, lang).toLocaleLowerCase(locale);
            const matchesTag = item.tags.some(tag =>
                tag.toLocaleLowerCase(locale).includes(needle) ||
                getTagLabel(tag, "en").toLocaleLowerCase("en").includes(needleEn) ||
                getTagLabel(tag, "tr").toLocaleLowerCase("tr").includes(needleTr)
            );

            return (
                item.title.toLocaleLowerCase(locale).includes(needle) ||
                item.note.toLocaleLowerCase(locale).includes(needle) ||
                item.content.toLocaleLowerCase(locale).includes(needle) ||
                item.authorName.toLocaleLowerCase(locale).includes(needle) ||
                loc.includes(needle) ||
                matchesTag
            );
        });

        const sorted = [...matched];
        if (sortBy === "oldest") {
            sorted.sort((a, b) => a.savedAt - b.savedAt);
        } else if (sortBy === "title") {
            sorted.sort((a, b) => {
                const aHasTitle = a.title.length > 0;
                const bHasTitle = b.title.length > 0;
                if (aHasTitle !== bHasTitle) return aHasTitle ? -1 : 1;
                const aKey = aHasTitle ? a.title : (a.content || a.authorName);
                const bKey = bHasTitle ? b.title : (b.content || b.authorName);
                const cmp = aKey.localeCompare(bKey, locale, { sensitivity: "base" });
                return cmp !== 0 ? cmp : b.savedAt - a.savedAt;
            });
        } else {
            sorted.sort((a, b) => b.savedAt - a.savedAt);
        }

        return sorted;
    }, [bookmarks, query, activeTagKey, sortBy, lang, locale]);

    function handleCardTagClick(tag: string) {
        if (activeTagKey === tag.toLocaleLowerCase()) {
            setSelectedTag("__all__");
        } else {
            setSelectedTag(tag);
        }
    }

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
                <div className={cl("toolbar-controls")}>
                    <div className={cl("search")}>
                        <TextInput
                            value={query}
                            onChange={setQuery}
                            placeholder={t(
                                "Search title, tags, notes, message, author, channel...",
                                "Başlık, etiket, not, mesaj, kişi, kanal ara...",
                                lang
                            )}
                            aria-label={t("Search bookmarks", "Yer imlerinde ara", lang)}
                        />
                    </div>

                    <div className={cl("sort")}>
                        <Select
                            className={cl("sort-select")}
                            options={sortOptions}
                            isSelected={(value: unknown) => value === sortBy}
                            select={(value: unknown) => {
                                if (isSortMode(value)) setSortBy(value);
                            }}
                            serialize={(value: unknown) => String(value)}
                        />
                    </div>
                </div>

                <div className={cl("chips")}>
                    <button
                        type="button"
                        className={classes(cl("chip"), activeTag === "__all__" && cl("chip-active"))}
                        aria-pressed={activeTag === "__all__"}
                        onClick={() => setSelectedTag("__all__")}
                    >
                        <span>{t("All", "Tümü", lang)}</span>
                        <span className={cl("chip-count")}>({bookmarks.length})</span>
                    </button>

                    {availableTags.map(tag => {
                        const count = tagCounts.get(tag.toLocaleLowerCase()) ?? 0;
                        const isActive = activeTagKey === tag.toLocaleLowerCase();
                        return (
                            <button
                                key={tag}
                                type="button"
                                className={classes(cl("chip"), isActive && cl("chip-active"))}
                                aria-pressed={isActive}
                                onClick={() => setSelectedTag(isActive ? "__all__" : tag)}
                            >
                                <span>{getTagLabel(tag, lang)}</span>
                                <span className={cl("chip-count")}>({count})</span>
                            </button>
                        );
                    })}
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
                        <BookmarkCard
                            key={bookmark.id}
                            bookmark={bookmark}
                            lang={lang}
                            activeTagKey={activeTagKey}
                            onSelectTag={handleCardTagClick}
                        />
                    ))
                )}
            </div>
        </div>
    );
}, { noop: true });
