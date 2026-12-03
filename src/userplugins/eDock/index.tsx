import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { SettingsStore } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import type { Guild } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { createRoot, Menu, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { Dock } from "./Dock";
import { isFavoriteGuild, loadDockFavorites, settings, toggleFavoriteGuild } from "./store";

let container: HTMLDivElement | undefined;
let root: Root | undefined;
const cleanups: (() => void)[] = [];

function syncCssVars() {
    document.documentElement.style.setProperty("--edock-icon", `${settings.store.iconSize}px`);
    notifySurfaceClassesChanged("base");
}

const guildContextMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    const isFav = isFavoriteGuild(guild.id);
    children.push(
        <Menu.MenuItem
            id="vc-edock-favorite-guild"
            label={isFav ? "★ Dock favorilerinden çıkar" : "☆ Dock favorilerine ekle"}
            action={() => toggleFavoriteGuild(guild.id)}
        />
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
