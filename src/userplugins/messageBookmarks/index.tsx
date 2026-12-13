import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import { PencilIcon, TrashIcon } from "@components/Icons";
import type { Message } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin, { type IconProps } from "@utils/types";
import { Menu, showToast } from "@webpack/common";

import { openBookmarkModal, openEditBookmarkModal } from "./BookmarkModal";
import { BookmarksView } from "./BookmarksView";
import {
    addBookmark,
    BOOKMARK_TAGS,
    getAllBookmarkTags,
    getBookmarkByMessageId,
    loadBookmarks,
    type MessageBookmark,
    removeBookmark,
    resetBookmarksLoadState,
    updateBookmarkMeta,
    useBookmarks
} from "./store";

export {
    addBookmark,
    BOOKMARK_TAGS,
    BookmarksView,
    getAllBookmarkTags,
    type MessageBookmark,
    openBookmarkModal,
    openEditBookmarkModal,
    removeBookmark,
    updateBookmarkMeta,
    useBookmarks
};

function BookmarkOutlineIcon({ height = 20, width = 20, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18l-6-4-6 4V4Z" />
        </svg>
    );
}

function BookmarkFilledIcon({ height = 20, width = 20, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="currentColor"
            className={className}
            aria-hidden="true"
        >
            <path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18l-6-4-6 4V4Z" />
        </svg>
    );
}

const patchMessageContextMenu: NavContextMenuPatchCallback = (
    children,
    { message }: { message?: Message; }
) => {
    if (!message) return;

    const existing = getBookmarkByMessageId(message.id);
    const items = existing
        ? [
            <Menu.MenuItem
                id="vc-mbookmarks-edit"
                key="vc-mbookmarks-edit"
                label={t("Edit Bookmark", "Yer İmini Düzenle")}
                leadingAccessory={{ type: "icon", icon: PencilIcon }}
                action={() => openEditBookmarkModal(existing)}
            />,
            <Menu.MenuItem
                id="vc-mbookmarks-remove"
                key="vc-mbookmarks-remove"
                label={t("Remove Bookmark", "Yer İmini Kaldır")}
                color="danger"
                leadingAccessory={{ type: "icon", icon: TrashIcon }}
                action={() => {
                    removeBookmark(existing.id);
                    showToast({
                        text: t("Bookmark removed.", "Yer imi kaldırıldı."),
                        variant: "default"
                    });
                }}
            />
        ]
        : [
            <Menu.MenuItem
                id="vc-mbookmarks-add"
                key="vc-mbookmarks-add"
                label={t("Bookmark Message", "Yer İmine Ekle")}
                leadingAccessory={{ type: "icon", icon: BookmarkOutlineIcon }}
                action={() => openBookmarkModal(message)}
            />
        ];

    const group = findGroupChildrenByChildId("copy-text", children) ?? findGroupChildrenByChildId("pin", children);
    if (group) {
        group.push(...items);
    } else {
        children.push(<Menu.MenuGroup key="vc-mbookmarks-group">{items}</Menu.MenuGroup>);
    }
};

export default definePlugin({
    name: "MessageBookmarks",
    description: "Bookmark any message with custom titles, multiple tags, notes, live search, and one-click jump back to the original conversation.",
    tags: ["Chat", "Organisation", "Utility"],
    authors: [EwogDevs.OWog],
    enabledByDefault: true,

    messagePopoverButton: {
        icon: BookmarkOutlineIcon,
        render(message) {
            const existing = getBookmarkByMessageId(message.id);
            return {
                label: existing ? t("Edit Bookmark", "Yer İmini Düzenle") : t("Bookmark Message", "Yer İmine Ekle"),
                icon: existing ? BookmarkFilledIcon : BookmarkOutlineIcon,
                onClick: () => (existing ? openEditBookmarkModal(existing) : openBookmarkModal(message))
            };
        }
    },

    contextMenus: {
        message: patchMessageContextMenu
    },

    start() {
        void loadBookmarks();
    },

    stop() {
        resetBookmarksLoadState();
    }
});
