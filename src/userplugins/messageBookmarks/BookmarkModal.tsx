import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Message, ModalAction, RenderModalProps } from "@ewog/discord-types";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import {
    Modal,
    openModal,
    showToast,
    TextArea,
    TextInput,
    useMemo,
    useState
} from "@webpack/common";

import {
    addBookmark,
    buildBookmarkFromMessage,
    canonicalizeTag,
    collectAllBookmarkTags,
    DEFAULT_TAG,
    getBookmarkByMessageId,
    getTagLabel,
    MAX_NOTE_LENGTH,
    MAX_TAG_LENGTH,
    MAX_TAGS_PER_BOOKMARK,
    MAX_TITLE_LENGTH,
    type MessageBookmark,
    normalizeBookmarkTags,
    removeBookmark,
    resolveBookmarkLocation,
    updateBookmarkMeta,
    useBookmarks
} from "./store";

const cl = classNameFactory("vc-mbookmarks-");

type BookmarkModalTarget =
    | { mode: "create"; message: Message; }
    | { mode: "edit"; bookmark: MessageBookmark; };

interface BookmarkModalProps extends RenderModalProps {
    target: BookmarkModalTarget;
}

const BookmarkModalContent = ErrorBoundary.wrap(({ target, ...modalProps }: BookmarkModalProps) => {
    const lang = useEwogLanguage();
    const bookmarks = useBookmarks();
    const isEdit = target.mode === "edit";

    const preview = useMemo(
        () => (target.mode === "edit" ? target.bookmark : buildBookmarkFromMessage(target.message)),
        [target]
    );

    const [title, setTitle] = useState(isEdit ? target.bookmark.title : "");
    const [selectedTags, setSelectedTags] = useState<string[]>(isEdit ? target.bookmark.tags : [DEFAULT_TAG]);
    const [customTagInput, setCustomTagInput] = useState("");
    const [note, setNote] = useState(isEdit ? target.bookmark.note : "");

    const availableTags = useMemo(() => {
        const base = collectAllBookmarkTags(bookmarks);
        const seen = new Set(base.map(tag => tag.toLocaleLowerCase()));
        const extra: string[] = [];
        for (const tag of selectedTags) {
            const key = tag.toLocaleLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            extra.push(tag);
        }
        return [...base, ...extra];
    }, [bookmarks, selectedTags]);

    const selectedKeys = useMemo(
        () => new Set(selectedTags.map(tag => tag.toLocaleLowerCase())),
        [selectedTags]
    );

    const atTagLimit = selectedTags.length >= MAX_TAGS_PER_BOOKMARK;
    const locationLabel = resolveBookmarkLocation(preview.guildId, preview.channelId, lang);

    function toggleTag(tag: string) {
        const key = tag.toLocaleLowerCase();
        setSelectedTags(prev => {
            if (prev.some(item => item.toLocaleLowerCase() === key)) {
                return prev.filter(item => item.toLocaleLowerCase() !== key);
            }
            if (prev.length >= MAX_TAGS_PER_BOOKMARK) return prev;
            return [...prev, canonicalizeTag(tag)];
        });
    }

    function appendCustomTags(raw: string) {
        const pieces = raw.split(",").map(canonicalizeTag).filter(Boolean);
        if (pieces.length === 0) return;

        setSelectedTags(prev => {
            const next = [...prev];
            const seen = new Set(next.map(item => item.toLocaleLowerCase()));
            for (const piece of pieces) {
                if (next.length >= MAX_TAGS_PER_BOOKMARK) break;
                const key = piece.toLocaleLowerCase();
                if (seen.has(key)) continue;
                seen.add(key);
                next.push(piece);
            }
            return next;
        });
    }

    function handleCustomTagChange(value: string) {
        if (value.includes(",")) {
            const parts = value.split(",");
            const tail = parts.pop() ?? "";
            appendCustomTags(parts.join(","));
            setCustomTagInput(tail);
            return;
        }
        setCustomTagInput(value);
    }

    function handleAddCustomTag() {
        if (!customTagInput.trim()) return;
        appendCustomTags(customTagInput);
        setCustomTagInput("");
    }

    function handleSave() {
        const pendingTags = customTagInput.trim()
            ? customTagInput.split(",").map(canonicalizeTag).filter(Boolean)
            : [];
        const finalTags = normalizeBookmarkTags([...selectedTags, ...pendingTags]);

        if (target.mode === "create") {
            addBookmark(target.message, { title, tags: finalTags, note });
            showToast({
                text: t("Bookmark saved.", "Yer imi kaydedildi.", lang),
                variant: "success"
            });
        } else {
            updateBookmarkMeta(target.bookmark.id, { title, tags: finalTags, note });
            showToast({
                text: t("Bookmark updated.", "Yer imi güncellendi.", lang),
                variant: "success"
            });
        }
        modalProps.onClose();
    }

    function handleRemove() {
        if (target.mode !== "edit") return;
        removeBookmark(target.bookmark.id);
        showToast({
            text: t("Bookmark removed.", "Yer imi kaldırıldı.", lang),
            variant: "default"
        });
        modalProps.onClose();
    }

    const actions: ModalAction[] = isEdit
        ? [
            {
                text: t("Remove", "Kaldır", lang),
                variant: "critical-primary",
                onClick: handleRemove
            },
            {
                text: t("Cancel", "Vazgeç", lang),
                variant: "secondary",
                onClick: modalProps.onClose
            },
            {
                text: t("Save Changes", "Değişiklikleri Kaydet", lang),
                variant: "primary",
                onClick: handleSave
            }
        ]
        : [
            {
                text: t("Cancel", "Vazgeç", lang),
                variant: "secondary",
                onClick: modalProps.onClose
            },
            {
                text: t("Save Bookmark", "Yer İmini Kaydet", lang),
                variant: "primary",
                onClick: handleSave
            }
        ];

    return (
        <Modal
            {...modalProps}
            size="md"
            title={isEdit ? t("Edit Bookmark", "Yer İmini Düzenle", lang) : t("Save Bookmark", "Yer İmini Kaydet", lang)}
            subtitle={locationLabel}
            actions={actions}
        >
            <div className={cl("modal-body")}>
                <div className={cl("modal-preview")}>
                    <div className={cl("modal-preview-head")}>
                        {preview.authorAvatar ? (
                            <img className={cl("modal-preview-avatar")} src={preview.authorAvatar} alt="" />
                        ) : (
                            <span className={cl("modal-preview-avatar-fallback")}>
                                {preview.authorName.slice(0, 1).toUpperCase()}
                            </span>
                        )}
                        <span className={cl("modal-preview-author")}>{preview.authorName}</span>
                        {preview.attachmentsCount > 0 ? (
                            <span className={cl("attachment-badge")}>
                                {preview.attachmentsCount === 1
                                    ? t("1 attachment", "1 ek", lang)
                                    : t(`${preview.attachmentsCount} attachments`, `${preview.attachmentsCount} ek`, lang)}
                            </span>
                        ) : null}
                    </div>
                    <div className={cl("modal-preview-text")}>
                        {preview.content || t("(No text content)", "(Metin içeriği yok)", lang)}
                    </div>
                </div>

                <div className={cl("modal-field")}>
                    <label className={cl("modal-label")} htmlFor="vc-mbookmarks-title-input">
                        {t("Name / Title", "Ad / Başlık", lang)}
                    </label>
                    <TextInput
                        id="vc-mbookmarks-title-input"
                        autoFocus
                        value={title}
                        onChange={setTitle}
                        maxLength={MAX_TITLE_LENGTH}
                        placeholder={t("e.g. Valorant crosshair, Homework link...", "örn. Valorant crosshair, Ödev linki...", lang)}
                        onKeyDown={event => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                handleSave();
                            }
                        }}
                    />
                </div>

                <div className={cl("modal-field")}>
                    <div className={cl("modal-label-row")}>
                        <label className={cl("modal-label")} htmlFor="vc-mbookmarks-tag-input">
                            {t("Tags", "Etiketler", lang)}
                        </label>
                        <span className={cl("modal-counter")}>
                            {selectedTags.length}/{MAX_TAGS_PER_BOOKMARK}
                        </span>
                    </div>

                    <div className={cl("modal-chips")}>
                        {availableTags.map(tag => {
                            const selected = selectedKeys.has(tag.toLocaleLowerCase());
                            return (
                                <button
                                    key={tag}
                                    type="button"
                                    className={classes(cl("chip"), selected && cl("chip-active"))}
                                    aria-pressed={selected}
                                    disabled={!selected && atTagLimit}
                                    onClick={() => toggleTag(tag)}
                                >
                                    <span>{getTagLabel(tag, lang)}</span>
                                    {selected ? (
                                        <span className={cl("chip-remove")} aria-hidden="true">×</span>
                                    ) : null}
                                </button>
                            );
                        })}
                    </div>

                    <div className={cl("modal-tag-add")}>
                        <TextInput
                            id="vc-mbookmarks-tag-input"
                            value={customTagInput}
                            onChange={handleCustomTagChange}
                            maxLength={MAX_TAG_LENGTH}
                            disabled={atTagLimit}
                            placeholder={
                                atTagLimit
                                    ? t("Maximum 8 tags reached", "En fazla 8 etiket eklendi", lang)
                                    : t("Type a custom tag and press Enter...", "Özel etiket yaz ve Enter'a bas...", lang)
                            }
                            onKeyDown={event => {
                                if (event.key === "Enter" || event.key === ",") {
                                    event.preventDefault();
                                    handleAddCustomTag();
                                }
                            }}
                        />
                        <Button
                            type="button"
                            size="small"
                            variant="secondary"
                            disabled={!customTagInput.trim() || atTagLimit}
                            onClick={handleAddCustomTag}
                        >
                            {t("+ Add Tag", "+ Etiket Ekle", lang)}
                        </Button>
                    </div>
                </div>

                <div className={cl("modal-field")}>
                    <label className={cl("modal-label")} htmlFor="vc-mbookmarks-note-input">
                        {t("Note (optional)", "Not (isteğe bağlı)", lang)}
                    </label>
                    <TextArea
                        id="vc-mbookmarks-note-input"
                        value={note}
                        onChange={setNote}
                        rows={3}
                        maxLength={MAX_NOTE_LENGTH}
                        placeholder={t("Add a short note or reminder...", "Kısa bir not veya hatırlatma ekle...", lang)}
                    />
                </div>
            </div>
        </Modal>
    );
}, { noop: true });

export function openBookmarkModal(message: Message): void {
    const existing = getBookmarkByMessageId(message.id);
    const target: BookmarkModalTarget = existing
        ? { mode: "edit", bookmark: existing }
        : { mode: "create", message };
    openModal(props => <BookmarkModalContent {...props} target={target} />);
}

export function openEditBookmarkModal(bookmark: MessageBookmark): void {
    openModal(props => <BookmarkModalContent {...props} target={{ mode: "edit", bookmark }} />);
}
