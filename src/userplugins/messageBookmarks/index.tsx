import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import type { Message } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin, { type IconProps } from "@utils/types";
import { Menu } from "@webpack/common";

import { BookmarksView } from "./BookmarksView";
import {
    BOOKMARK_TAGS,
    isBookmarked,
    loadBookmarks,
    type MessageBookmark,
    resetBookmarksLoadState,
    toggleBookmark,
    useBookmarks
} from "./store";

export { BOOKMARK_TAGS, BookmarksView, type MessageBookmark, useBookmarks };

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

    const saved = isBookmarked(message.id);
    const item = (
        <Menu.MenuItem
            id="vc-mbookmarks-toggle"
            key="vc-mbookmarks-toggle"
            label={saved ? t("Remove Bookmark", "Yer İminden Kaldır") : t("Bookmark Message", "Mesajı Yer İmine Ekle")}
            leadingAccessory={{ type: "icon", icon: saved ? BookmarkFilledIcon : BookmarkOutlineIcon }}
            action={() => toggleBookmark(message)}
        />
    );

    const group = findGroupChildrenByChildId("copy-text", children) ?? findGroupChildrenByChildId("pin", children);
    if (group) {
        group.push(item);
    } else {
        children.push(<Menu.MenuGroup key="vc-mbookmarks-group">{item}</Menu.MenuGroup>);
    }
};

export default definePlugin({
    name: "MessageBookmarks",
    description: "Bookmark any message with custom tags, live search, and one-click jump back to the original conversation.",
    tags: ["Chat", "Organisation", "Utility"],
    authors: [EwogDevs.OWog],
    enabledByDefault: true,

    messagePopoverButton: {
        icon: BookmarkOutlineIcon,
        render(message) {
            const saved = isBookmarked(message.id);
            return {
                label: saved ? t("Remove Bookmark", "Yer İminden Kaldır") : t("Bookmark Message", "Mesajı Yer İmine Ekle"),
                icon: saved ? BookmarkFilledIcon : BookmarkOutlineIcon,
                onClick: () => toggleBookmark(message)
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
