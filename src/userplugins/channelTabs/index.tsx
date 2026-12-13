import "./style.css";

import { SettingsStore } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { createRoot, SelectedChannelStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import {
    closeTab,
    cycleTab,
    enforceMaxTabsLimit,
    loadTabs,
    openChannelTab,
    reopenClosedTab,
    resetTabsState,
    settings
} from "./store";
import { ChannelTabsBar } from "./TabBar";

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let headerObserver: ResizeObserver | undefined;
let observedHeaderEl: HTMLElement | null = null;
const cleanups: (() => void)[] = [];

function syncCssLayout(topOffset?: number) {
    const height = settings.store.compactMode ? 28 : 34;
    document.documentElement.style.setProperty("--vc-ctabs-height", `${height}px`);
    if (topOffset !== undefined) {
        document.documentElement.style.setProperty("--vc-ctabs-top", `${topOffset}px`);
    }
    notifySurfaceClassesChanged("base");
}

function measureHeaderBar(el: HTMLElement | null) {
    if (!el) {
        syncCssLayout(IS_WEB ? 0 : 32);
        return;
    }
    const rect = el.getBoundingClientRect();
    const bottom = rect.height >= 16 && rect.height <= 72 ? Math.round(rect.bottom) : (IS_WEB ? 0 : 32);
    syncCssLayout(bottom);
}

function handleHeaderBarRef(el: HTMLElement | null) {
    if (observedHeaderEl === el) return;
    headerObserver?.disconnect();
    headerObserver = undefined;
    observedHeaderEl = el;
    measureHeaderBar(el);

    if (el && typeof ResizeObserver !== "undefined") {
        headerObserver = new ResizeObserver(() => measureHeaderBar(el));
        headerObserver.observe(el);
    }
}

function handleCompactChange() {
    syncCssLayout();
}

function isEditableElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

function handleKeyDown(event: KeyboardEvent) {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    if (mod && event.shiftKey && !event.altKey && key === "t") {
        if (reopenClosedTab()) event.preventDefault();
        return;
    }

    if (mod && event.altKey && !event.shiftKey && key === "w") {
        const activeId = SelectedChannelStore.getChannelId();
        if (activeId) {
            event.preventDefault();
            closeTab(activeId, activeId);
        }
        return;
    }

    if (event.altKey && !mod && !event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        if (isEditableElement(event.target)) return;
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        if (cycleTab(direction)) event.preventDefault();
    }
}

export default definePlugin({
    name: "ChannelTabs",
    description: "Adds a browser-style channel and DM tab bar at the top of the app with pinning, unread dots, persistence, and keyboard shortcuts.",
    tags: ["Organisation", "Shortcuts", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    flux: {
        CHANNEL_SELECT(event: { channelId?: string | null; guildId?: string | null; }) {
            if (event.channelId) {
                openChannelTab(event.channelId, event.guildId ?? null);
            }
        },
        CONNECTION_OPEN() {
            void loadTabs().then(() => {
                const currentId = SelectedChannelStore.getChannelId();
                if (currentId) openChannelTab(currentId);
            });
        }
    },

    start() {
        syncCssLayout(IS_WEB ? 0 : 32);

        cleanups.push(
            addSurfacePropsProvider("headerBar", () => ({
                ref: handleHeaderBarRef
            })),
            addSurfacePropsProvider("base", () => ({
                "data-ctabs-active": settings.store.compactMode ? "compact" : "normal"
            }))
        );

        SettingsStore.addChangeListener("plugins.ChannelTabs.compactMode", handleCompactChange);
        SettingsStore.addChangeListener("plugins.ChannelTabs.maxTabs", enforceMaxTabsLimit);
        window.addEventListener("keydown", handleKeyDown);

        void loadTabs().then(() => {
            const currentId = SelectedChannelStore.getChannelId();
            if (currentId) openChannelTab(currentId);
        });

        container = document.createElement("div");
        container.className = "vc-ctabs-root";
        document.body.append(container);
        root = createRoot(container);
        root.render(<ChannelTabsBar />);
    },

    stop() {
        window.removeEventListener("keydown", handleKeyDown);
        SettingsStore.removeChangeListener("plugins.ChannelTabs.compactMode", handleCompactChange);
        SettingsStore.removeChangeListener("plugins.ChannelTabs.maxTabs", enforceMaxTabsLimit);

        headerObserver?.disconnect();
        headerObserver = undefined;
        observedHeaderEl = null;

        for (const cleanup of cleanups.splice(0)) cleanup();

        document.documentElement.style.removeProperty("--vc-ctabs-height");
        document.documentElement.style.removeProperty("--vc-ctabs-top");

        root?.unmount();
        container?.remove();
        root = undefined;
        container = undefined;
        resetTabsState();
    }
});
