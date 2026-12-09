import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { SettingsStore } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import type { Guild } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { createRoot, Menu, SortedGuildStore, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { Dock } from "./Dock";
import {
    type DockNode,
    loadDockFavorites,
    moveFavoriteGuild,
    reconcileLayout,
    removeGuildFromFolder,
    settings,
    toggleFavoriteGuild,
    useDockStore
} from "./store";

let container: HTMLDivElement | undefined;
let root: Root | undefined;
const cleanups: (() => void)[] = [];

function syncCssVars() {
    document.documentElement.style.setProperty("--edock-icon", `${settings.store.iconSize}px`);
    notifySurfaceClassesChanged("base");
}

function findContainingFolder(guildId: string, favSet: Set<string>) {
    const state = useDockStore.getState();
    const liveIds = SortedGuildStore.getFlattenedGuildIds?.() ?? [];
    const roots = SortedGuildStore.getGuildsTree?.()?.getRoots?.() ?? [];
    const layout = reconcileLayout(state.layout, liveIds, roots);
    return layout.find(
        (node): node is Extract<DockNode, { kind: "folder"; }> =>
            node.kind === "folder" &&
            node.guildIds.includes(guildId) &&
            node.guildIds.filter(id => !favSet.has(id)).length >= 2
    );
}

const guildContextMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    const favs = useDockStore.getState().guildIds;
    const favIndex = favs.indexOf(guild.id);
    const isFav = favIndex !== -1;
    const folder = isFav ? undefined : findContainingFolder(guild.id, new Set(favs));

    children.push(
        <Menu.MenuGroup key="vc-edock-guild-group">
            <Menu.MenuItem
                id="vc-edock-favorite-guild"
                label={isFav ? "★ Favorilerden çıkar" : "☆ Favorilere ekle"}
                action={() => toggleFavoriteGuild(guild.id)}
            />
            {isFav && favIndex > 0 ? (
                <Menu.MenuItem
                    id="vc-edock-move-left"
                    label="← Dock'ta sola taşı"
                    action={() => moveFavoriteGuild(guild.id, -1)}
                />
            ) : null}
            {isFav && favIndex < favs.length - 1 ? (
                <Menu.MenuItem
                    id="vc-edock-move-right"
                    label="→ Dock'ta sağa taşı"
                    action={() => moveFavoriteGuild(guild.id, 1)}
                />
            ) : null}
            {folder ? (
                <Menu.MenuItem
                    id="vc-edock-pop-folder"
                    label="↗ Klasörden çıkar"
                    action={() => removeGuildFromFolder(folder.id, guild.id)}
                />
            ) : null}
        </Menu.MenuGroup>
    );
};

export default definePlugin({
    name: "EDock",
    description: "Sunucu listesini ekranın altına macOS Dock biçiminde taşır. Büyütme animasyonu, sürükle-bırak klasör birleştirme, geniş sol alt profil alanı ve favori sunucular içerir.",
    tags: ["Appearance", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "guild-context": guildContextMenu
    },

    flux: {
        CONNECTION_OPEN() {
            void loadDockFavorites();
        }
    },

    start() {
        if (UserStore.getCurrentUser()) void loadDockFavorites();

        cleanups.push(
            addSurfacePropsProvider("guildBar", () => ({
                "data-edock-hidden": "true"
            })),
            addSurfacePropsProvider("sidebar", () => ({
                "data-edock-sidebar": "true"
            })),
            addSurfacePropsProvider("userArea", () => ({
                "data-edock-user-area": "true"
            })),
            addSurfacePropsProvider("base", () => ({
                "data-edock-active": settings.store.autoHide ? "autohide" : "visible"
            }))
        );

        syncCssVars();
        SettingsStore.addChangeListener("plugins.EDock.iconSize", syncCssVars);
        SettingsStore.addChangeListener("plugins.EDock.autoHide", syncCssVars);

        container = document.createElement("div");
        container.className = "vc-edock-root";
        document.body.append(container);
        root = createRoot(container);
        root.render(<Dock />);
    },

    stop() {
        SettingsStore.removeChangeListener("plugins.EDock.iconSize", syncCssVars);
        SettingsStore.removeChangeListener("plugins.EDock.autoHide", syncCssVars);
        document.documentElement.style.removeProperty("--edock-icon");

        for (const fn of cleanups.splice(0)) fn();
        root?.unmount();
        container?.remove();
        root = container = undefined;
    }
});
