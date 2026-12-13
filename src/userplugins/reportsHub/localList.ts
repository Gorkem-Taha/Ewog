import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { zustandCreate } from "@webpack/common";

interface ListStore<T> {
    <R>(selector: (state: { items: T[]; }) => R): R;
    getState(): { items: T[]; };
    setState(state: { items: T[]; }): void;
}

export function createLocalList<T>(name: string) {
    const store = proxyLazy(() => DataStore.createStore(name, "records"));
    const useList: ListStore<T> = proxyLazy(() => zustandCreate(() => ({ items: [] })));
    let loading: Promise<void> | undefined;
    let pending = Promise.resolve();

    function load() {
        return loading ??= DataStore.get<T[]>("items", store).then(items => {
            useList.setState({ items: items ?? [] });
        }).catch(error => {
            loading = undefined;
            throw error;
        });
    }

    function update(change: (items: T[]) => T[]) {
        const operation = pending.then(async () => {
            await load();
            const current = useList.getState().items;
            const items = change(current);
            if (items === current) return;
            await DataStore.set("items", items, store);
            useList.setState({ items });
        });
        pending = operation.catch(() => {});
        return operation;
    }

    async function exportItems() {
        await load();
        await pending;
        return useList.getState().items;
    }

    function importItems(incoming: T[], idOf: (item: T) => string) {
        return update(items => {
            const known = new Map(items.map(item => [idOf(item), item]));
            for (const item of incoming) {
                const id = idOf(item);
                if (!known.has(id)) known.set(id, item);
            }
            return known.size === items.length ? items : [...known.values()];
        });
    }

    return { useList, load, update, exportItems, importItems };
}
