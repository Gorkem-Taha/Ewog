import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";
import { UserStore, zustandCreate } from "@webpack/common";

const logger = new Logger("EDmUi");

export const settings = definePluginSettings({
    density: {
        type: OptionType.SELECT,
        description: "DM kartlarının görünüm yoğunluğu.",
        options: [
            { label: "Rahat (modern kartlar)", value: "comfortable", default: true },
            { label: "Kompakt (daha fazla sohbet)", value: "compact" }
        ]
    },
    favoriteOrder: {
        type: OptionType.SELECT,
        description: "Favori DM'lerin sıralama biçimi.",
        options: [
            { label: "Özel sıra (eklediğin / taşıdığın sıra)", value: "custom", default: true },
            { label: "Son mesaja göre", value: "recent" }
        ]
    },
    showStatusText: {
        type: OptionType.BOOLEAN,
        description: "DM kartlarında özel durum, oyun veya kullanıcı adı alt satırını göster.",
        default: true
    },
    favoritesCollapsed: {
        type: OptionType.BOOLEAN,
        description: "Favoriler bölümünü daralt.",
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
    const op = pending.then(work).catch(error => logger.warn("DM favorileri işlenemedi.", error));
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
