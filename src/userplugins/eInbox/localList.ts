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

    return { useList, load, update };
}
