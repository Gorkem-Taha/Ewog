import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, createRoot, Menu, SelectedGuildStore, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { DmSidebar } from "./DmSidebar";
import { loadDmFavorites, moveFavoriteDm, settings, toggleFavoriteDm, useDmFavorites } from "./store";

let channelListEl: HTMLElement | null = null;
let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
let userAreaObserver: ResizeObserver | undefined;
let userAreaHeight = 68;
const cleanups: (() => void)[] = [];

function isDmSurface() {
    return SelectedGuildStore?.getGuildId() == null;
}

function updateBottomPad() {
    mountEl?.style.setProperty("--edmui-bottom-pad", `${Math.max(56, Math.round(userAreaHeight))}px`);
}

function syncMount() {
    const active = isDmSurface();
    if (!channelListEl || !active) {
        if (mountEl) mountEl.style.display = "none";
        return;
    }

    if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "vc-edmui-root";
        root = createRoot(mountEl);
        root.render(<DmSidebar />);
    }

    if (mountEl.parentElement !== channelListEl) {
        channelListEl.append(mountEl);
    }
    mountEl.style.display = "";
    updateBottomPad();
}

function onChannelListRef(el: HTMLElement | null) {
    channelListEl = el;
    syncMount();
}

function onUserAreaRef(el: HTMLElement | null) {
    userAreaObserver?.disconnect();
    userAreaObserver = undefined;
    if (!el) return;
    userAreaHeight = el.getBoundingClientRect().height || 68;
    updateBottomPad();
    userAreaObserver = new ResizeObserver(entries => {
        const h = entries[0]?.contentRect.height;
        if (h) {
            userAreaHeight = h;
            updateBottomPad();
        }
    });
    userAreaObserver.observe(el);
}

function onRouteChange() {
    notifySurfaceClassesChanged("channelList");
    syncMount();
}

function buildFavoriteMenuGroup(channelId: string, suffix: string) {
    const favs = useDmFavorites.getState().channelIds;
    const favIndex = favs.indexOf(channelId);
    const isFav = favIndex !== -1;
    const canReorder = isFav && settings.store.favoriteOrder === "custom";

    return (
        <Menu.MenuGroup key={`vc-edmui-fav-group-${suffix}`}>
            <Menu.MenuItem
                id={`vc-edmui-favorite-${suffix}`}
                label={isFav ? t("★ Remove from DM Favorites", "★ DM Favorilerinden çıkar") : t("☆ Add to DM Favorites", "☆ DM Favorilerine ekle")}
                action={() => toggleFavoriteDm(channelId)}
            />
            {canReorder && favIndex > 0 ? (
                <Menu.MenuItem
                    id={`vc-edmui-move-up-${suffix}`}
                    label={t("↑ Move up", "↑ Yukarı taşı")}
                    action={() => moveFavoriteDm(channelId, -1)}
                />
            ) : null}
            {canReorder && favIndex < favs.length - 1 ? (
                <Menu.MenuItem
                    id={`vc-edmui-move-down-${suffix}`}
                    label={t("↓ Move down", "↓ Aşağı taşı")}
                    action={() => moveFavoriteDm(channelId, 1)}
                />
            ) : null}
        </Menu.MenuGroup>
    );
}

const userContextMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dmId = channel?.isDM?.() ? channel.id : user && ChannelStore.getDMFromUserId(user.id);
    const dmChannel = channel?.isDM?.() ? channel : dmId ? ChannelStore.getChannel(dmId) : undefined;
    if (!dmChannel) return;
    children.push(buildFavoriteMenuGroup(dmChannel.id, "user"));
};

const gdmContextMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel || channel.type !== ChannelType.GROUP_DM) return;
    children.push(buildFavoriteMenuGroup(channel.id, "gdm"));
};

export default definePlugin({
    name: "DirectMessageUI",
    description: "Redesigns the DM sidebar with instant search, unread and group filters, live typing indicators, and a sortable Favorites section.",
    tags: ["Appearance", "Friends", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "user-context": userContextMenu,
        "gdm-context": gdmContextMenu
    },

    flux: {
        CONNECTION_OPEN() {
            void loadDmFavorites();
            onRouteChange();
        },
        CHANNEL_SELECT: onRouteChange
    },

    start() {
        if (UserStore.getCurrentUser()) void loadDmFavorites();

        cleanups.push(
            addSurfacePropsProvider("channelList", () => ({
                ref: onChannelListRef,
                "data-edmui-dm": isDmSurface() ? "true" : undefined
            })),
            addSurfacePropsProvider("userArea", () => ({
                ref: onUserAreaRef
            }))
        );

        SelectedGuildStore.addChangeListener(onRouteChange);
        window.addEventListener("popstate", onRouteChange);
        window.navigation?.addEventListener("currententrychange", onRouteChange);
        onRouteChange();
    },

    stop() {
        SelectedGuildStore.removeChangeListener(onRouteChange);
        window.removeEventListener("popstate", onRouteChange);
        window.navigation?.removeEventListener("currententrychange", onRouteChange);
        userAreaObserver?.disconnect();
        userAreaObserver = undefined;

        for (const fn of cleanups.splice(0)) fn();
        root?.unmount();
        mountEl?.remove();
        root = undefined;
        mountEl = undefined;
        channelListEl = null;
    }
});
