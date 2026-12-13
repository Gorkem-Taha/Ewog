import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import type { GuildsTreeNode } from "@ewog/discord-types";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";
import { SortedGuildStore, UserStore, zustandCreate } from "@webpack/common";

const logger = new Logger("ServerDock");

export const FOLDER_COLORS = [
    "#9214c4",
    "#5865f2",
    "#2dd4bf",
    "#23a55a",
    "#f0b232",
    "#e11d48"
] as const;

export const settings = definePluginSettings({
    iconSize: {
        type: OptionType.SELECT,
        description: "Size of server icons in the dock.",
        options: [
            { label: "Compact (40px)", value: 40 },
            { label: "Balanced (46px)", value: 46, default: true },
            { label: "Large (52px)", value: 52 }
        ]
    },
    magnify: {
        type: OptionType.BOOLEAN,
        description: "Smoothly magnify icons when hovering over the dock.",
        default: true
    },
    autoHide: {
        type: OptionType.BOOLEAN,
        description: "Automatically hide the dock and reveal it when hovering near the bottom edge.",
        default: false
    },
    showReportsShortcut: {
        type: OptionType.BOOLEAN,
        description: "Show the Ewog Reports shortcut icon in the dock.",
        default: true
    }
});

export type DockNode =
    | { kind: "guild"; id: string; }
    | { kind: "folder"; id: string; name: string; color: string; guildIds: string[]; };

interface DockState {
    ownerId: string;
    guildIds: string[];
    layout: DockNode[];
    layoutLoaded: boolean;
}

interface DockHook {
    <T>(selector: (state: DockState) => T): T;
    getState(): DockState;
    setState(partial: Partial<DockState>): void;
}

export const useDockStore: DockHook = proxyLazy(() =>
    zustandCreate(() => ({
        ownerId: "",
        guildIds: [] as string[],
        layout: [] as DockNode[],
        layoutLoaded: false
    }))
);

export const useDockFavorites = useDockStore;

const favKey = (ownerId: string) => `EDock_favorites_${ownerId}`;
const layoutKey = (ownerId: string) => `EDock_layout_${ownerId}`;
let pending = Promise.resolve();

function queue(work: () => Promise<void>) {
    const op = pending.then(work).catch(error => logger.warn("Failed to process dock data.", error));
    pending = op;
    return op;
}

function intToHex(color?: number) {
    if (color == null) return FOLDER_COLORS[0];
    return `#${color.toString(16).padStart(6, "0")}`;
}

export function seedLayoutFromDiscord(roots: GuildsTreeNode[]): DockNode[] {
    const nodes: DockNode[] = [];
    for (const node of roots) {
        if (node.type === "guild") {
            nodes.push({ kind: "guild", id: String(node.id) });
        } else if (node.type === "folder") {
            const guildIds = (node.children ?? [])
                .filter(c => c.type === "guild")
                .map(c => String(c.id));
            if (guildIds.length >= 2) {
                nodes.push({
                    kind: "folder",
                    id: `f-${String(node.id)}`,
                    name: node.name || t("Folder", "Klasör"),
                    color: intToHex(node.color),
                    guildIds
                });
            } else if (guildIds.length === 1) {
                nodes.push({ kind: "guild", id: guildIds[0] });
            }
        }
    }
    return nodes;
}

export function reconcileLayout(saved: DockNode[], liveGuildIds: string[], roots: GuildsTreeNode[]): DockNode[] {
    const liveSet = new Set(liveGuildIds);
    const base = saved.length ? saved : seedLayoutFromDiscord(roots);
    const seen = new Set<string>();
    const result: DockNode[] = [];

    for (const node of base) {
        if (node.kind === "guild") {
            if (!liveSet.has(node.id) || seen.has(node.id)) continue;
            seen.add(node.id);
            result.push({ kind: "guild", id: node.id });
        } else {
            const kept: string[] = [];
            for (const gid of node.guildIds) {
                if (!liveSet.has(gid) || seen.has(gid)) continue;
                seen.add(gid);
                kept.push(gid);
            }
            if (kept.length >= 2) {
                result.push({ ...node, guildIds: kept });
            } else if (kept.length === 1) {
                result.push({ kind: "guild", id: kept[0] });
            }
        }
    }

    for (const id of liveGuildIds) {
        if (!seen.has(id)) {
            seen.add(id);
            result.push({ kind: "guild", id });
        }
    }

    return result;
}

function validNode(raw: unknown): raw is DockNode {
    if (!raw || typeof raw !== "object") return false;
    const node = raw as Record<string, unknown>;
    if (node.kind === "guild") return typeof node.id === "string" && node.id.length > 0;
    if (node.kind === "folder") {
        return typeof node.id === "string" && node.id.length > 0 &&
            typeof node.name === "string" && typeof node.color === "string" &&
            Array.isArray(node.guildIds) && node.guildIds.every(g => typeof g === "string");
    }
    return false;
}

export function loadDockFavorites() {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return Promise.resolve();
    return queue(async () => {
        const [savedFavs, savedLayout] = await Promise.all([
            DataStore.get<string[]>(favKey(ownerId)),
            DataStore.get<DockNode[]>(layoutKey(ownerId))
        ]);
        const cleanFavs = [...new Set((savedFavs ?? []).filter(id => typeof id === "string" && id.length > 0))];
        const cleanLayout = Array.isArray(savedLayout) ? savedLayout.filter(validNode) : [];
        useDockStore.setState({ ownerId, guildIds: cleanFavs, layout: cleanLayout, layoutLoaded: true });
    });
}

function saveLayout(next: DockNode[]) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    useDockStore.setState({ ownerId, layout: next, layoutLoaded: true });
    void queue(async () => {
        await DataStore.set(layoutKey(ownerId), next);
    });
}

function currentLayout(): DockNode[] {
    const state = useDockStore.getState();
    const liveIds = SortedGuildStore.getFlattenedGuildIds();
    const roots = SortedGuildStore.getGuildsTree().getRoots();
    return reconcileLayout(state.layout, liveIds, roots);
}

function normalizeNodes(nodes: DockNode[]): DockNode[] {
    const out: DockNode[] = [];
    for (const node of nodes) {
        if (node.kind === "guild") {
            out.push(node);
        } else if (node.guildIds.length >= 2) {
            out.push(node);
        } else if (node.guildIds.length === 1) {
            out.push({ kind: "guild", id: node.guildIds[0] });
        }
    }
    return out;
}

export function mergeGuildsIntoFolder(sourceGuildId: string, targetKey: string) {
    const nodes = currentLayout();
    const withoutSource = removeGuildFromNodes(nodes, sourceGuildId);
    const next: DockNode[] = [];

    for (const node of withoutSource) {
        if (node.kind === "guild" && `guild:${node.id}` === targetKey) {
            if (node.id === sourceGuildId) {
                next.push(node);
            } else {
                next.push({
                    kind: "folder",
                    id: `f-${crypto.randomUUID().slice(0, 8)}`,
                    name: t("Folder", "Klasör"),
                    color: FOLDER_COLORS[0],
                    guildIds: [node.id, sourceGuildId]
                });
            }
        } else if (node.kind === "folder" && `folder:${node.id}` === targetKey) {
            next.push({
                ...node,
                guildIds: node.guildIds.includes(sourceGuildId) ? node.guildIds : [...node.guildIds, sourceGuildId]
            });
        } else {
            next.push(node);
        }
    }
    saveLayout(normalizeNodes(next));
}

function removeGuildFromNodes(nodes: DockNode[], guildId: string): DockNode[] {
    const out: DockNode[] = [];
    for (const node of nodes) {
        if (node.kind === "guild") {
            if (node.id !== guildId) out.push(node);
        } else {
            const kept = node.guildIds.filter(id => id !== guildId);
            if (kept.length >= 2) out.push({ ...node, guildIds: kept });
            else if (kept.length === 1) out.push({ kind: "guild", id: kept[0] });
        }
    }
    return out;
}

export function reorderDockNode(sourceKey: string, targetKey: string, position: "before" | "after") {
    if (sourceKey === targetKey) return;
    const nodes = currentLayout();
    const keyOf = (node: DockNode) => node.kind === "guild" ? `guild:${node.id}` : `folder:${node.id}`;

    let moving: DockNode | undefined;
    let remaining: DockNode[];

    const topIdx = nodes.findIndex(n => keyOf(n) === sourceKey);
    if (topIdx !== -1) {
        moving = nodes[topIdx];
        remaining = nodes.filter((_, i) => i !== topIdx);
    } else if (sourceKey.startsWith("guild:")) {
        const gid = sourceKey.slice("guild:".length);
        moving = { kind: "guild", id: gid };
        remaining = removeGuildFromNodes(nodes, gid);
    } else {
        return;
    }

    const targetIdx = remaining.findIndex(n => keyOf(n) === targetKey);
    if (targetIdx === -1) return;
    const insertAt = position === "before" ? targetIdx : targetIdx + 1;
    remaining.splice(insertAt, 0, moving);
    saveLayout(normalizeNodes(remaining));
}

export function removeGuildFromFolder(folderId: string, guildId: string) {
    const nodes = currentLayout();
    const next: DockNode[] = [];
    for (const node of nodes) {
        if (node.kind === "folder" && node.id === folderId) {
            const kept = node.guildIds.filter(id => id !== guildId);
            if (kept.length >= 2) next.push({ ...node, guildIds: kept });
            else if (kept.length === 1) next.push({ kind: "guild", id: kept[0] });
            next.push({ kind: "guild", id: guildId });
        } else {
            next.push(node);
        }
    }
    saveLayout(normalizeNodes(next));
}

export function renameFolder(folderId: string, name: string) {
    const clean = name.trim() || t("Folder", "Klasör");
    const nodes = currentLayout().map(node =>
        node.kind === "folder" && node.id === folderId ? { ...node, name: clean.slice(0, 32) } : node
    );
    saveLayout(nodes);
}

export function recolorFolder(folderId: string, color: string) {
    const nodes = currentLayout().map(node =>
        node.kind === "folder" && node.id === folderId ? { ...node, color } : node
    );
    saveLayout(nodes);
}

export function dissolveFolder(folderId: string) {
    const nodes = currentLayout();
    const next: DockNode[] = [];
    for (const node of nodes) {
        if (node.kind === "folder" && node.id === folderId) {
            for (const id of node.guildIds) next.push({ kind: "guild", id });
        } else {
            next.push(node);
        }
    }
    saveLayout(next);
}

export function isFavoriteGuild(guildId: string) {
    return useDockStore.getState().guildIds.includes(guildId);
}

function saveFavorites(ownerId: string, guildIds: string[]) {
    useDockStore.setState({ ownerId, guildIds });
    return queue(async () => {
        await DataStore.set(favKey(ownerId), guildIds);
    });
}

export function toggleFavoriteGuild(guildId: string) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    const current = useDockStore.getState().ownerId === ownerId ? useDockStore.getState().guildIds : [];
    const next = current.includes(guildId) ? current.filter(id => id !== guildId) : [...current, guildId];
    void saveFavorites(ownerId, next);
}

export function moveFavoriteGuild(guildId: string, delta: -1 | 1) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    const current = useDockStore.getState().ownerId === ownerId ? [...useDockStore.getState().guildIds] : [];
    const index = current.indexOf(guildId);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    void saveFavorites(ownerId, current);
}
