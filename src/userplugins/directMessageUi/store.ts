import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";
import { UserStore, zustandCreate } from "@webpack/common";

const logger = new Logger("DirectMessageUI");

export const settings = definePluginSettings({
    density: {
        type: OptionType.SELECT,
        description: "Display density of DM cards.",
        options: [
            { label: "Comfortable (modern cards)", value: "comfortable", default: true },
            { label: "Compact (more chats)", value: "compact" }
        ]
    },
    favoriteOrder: {
        type: OptionType.SELECT,
        description: "Sort order for favorite DMs.",
        options: [
            { label: "Custom order (manual arrangement)", value: "custom", default: true },
            { label: "By latest message", value: "recent" }
        ]
    },
    showStatusText: {
        type: OptionType.BOOLEAN,
        description: "Show custom status, game activity, or username subtitle on DM cards.",
        default: true
    },
    favoritesCollapsed: {
        type: OptionType.BOOLEAN,
        description: "Collapse the favorites section.",
        default: false,
        hidden: true
    }
});

interface DmFavoritesState {
    ownerId: string;
    channelIds: string[];
}

interface DmFavoritesHook {
    <T>(selector: (state: DmFavoritesState) => T): T;
    getState(): DmFavoritesState;
    setState(partial: Partial<DmFavoritesState>): void;
}

export const useDmFavorites: DmFavoritesHook = proxyLazy(() =>
    zustandCreate(() => ({ ownerId: "", channelIds: [] as string[] }))
);

const storageKey = (ownerId: string) => `EDmUi_favorites_${ownerId}`;
let pending = Promise.resolve();

function queue(work: () => Promise<void>) {
    const op = pending.then(work).catch(error => logger.warn("Failed to update DM favorites.", error));
    pending = op;
    return op;
}

export function loadDmFavorites() {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return Promise.resolve();
    return queue(async () => {
        const saved = await DataStore.get<string[]>(storageKey(ownerId)) ?? [];
        const clean = [...new Set(saved.filter(id => typeof id === "string" && id.length > 0))];
        useDmFavorites.setState({ ownerId, channelIds: clean });
    });
}

export function isFavoriteDm(channelId: string) {
    return useDmFavorites.getState().channelIds.includes(channelId);
}

function saveFavorites(ownerId: string, channelIds: string[]) {
    useDmFavorites.setState({ ownerId, channelIds });
    return queue(async () => {
        await DataStore.set(storageKey(ownerId), channelIds);
    });
}

export function toggleFavoriteDm(channelId: string) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    const current = useDmFavorites.getState().ownerId === ownerId ? useDmFavorites.getState().channelIds : [];
    const next = current.includes(channelId) ? current.filter(id => id !== channelId) : [channelId, ...current];
    void saveFavorites(ownerId, next);
}

export function moveFavoriteDm(channelId: string, delta: -1 | 1) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    const current = useDmFavorites.getState().ownerId === ownerId ? [...useDmFavorites.getState().channelIds] : [];
    const index = current.indexOf(channelId);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target], current[index]];
    void saveFavorites(ownerId, current);
}
