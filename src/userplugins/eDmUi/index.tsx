import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import type { Channel, User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, createRoot, Menu, SelectedGuildStore, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { DmSidebar } from "./DmSidebar";
import { isFavoriteDm, loadDmFavorites, settings, toggleFavoriteDm } from "./store";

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

const userContextMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dmId = channel?.isDM() ? channel.id : user && ChannelStore.getDMFromUserId(user.id);
    if (!dmId) return;
    const isFav = isFavoriteDm(dmId);
    children.push(
        <Menu.MenuItem
            id="vc-edmui-favorite-user"
            label={isFav ? "★ DM favorilerinden çıkar" : "☆ DM favorilerine ekle"}
            action={() => toggleFavoriteDm(dmId)}
        />
    );
};

const gdmContextMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel) return;
    const isFav = isFavoriteDm(channel.id);
    children.push(
        <Menu.MenuItem
            id="vc-edmui-favorite-gdm"
            label={isFav ? "★ DM favorilerinden çıkar" : "☆ DM favorilerine ekle"}
            action={() => toggleFavoriteDm(channel.id)}
        />
    );
};

export default definePlugin({
    name: "EDmUi",
    description: "DM listesini baştan sona modern bir arayüzle yeniler: anlık arama, okunmamış/grup filtreleri, canlı yazıyor göstergesi ve sıralanabilir Favoriler bölümü.",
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
