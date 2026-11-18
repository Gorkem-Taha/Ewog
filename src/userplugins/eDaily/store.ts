import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { moment, zustandCreate } from "@webpack/common";

export interface Day {
    voice: number;
    messages: number;
    people: Record<string, number>;
}

type Days = Record<string, Day>;

interface DailyState {
    days: Days;
}

interface DailyHook {
    <T>(selector: (state: DailyState) => T): T;
    getState(): DailyState;
    setState(partial: Partial<DailyState>): void;
}

const DAYS_KEY = "EDaily_days";
const KEEP_DAYS = 60;

export const useDaily: DailyHook = proxyLazy(() => zustandCreate(() => ({ days: {} })));

export const dayKey = (time = Date.now()) => moment(time).format("YYYY-MM-DD");

export const emptyDay = (): Day => ({ voice: 0, messages: 0, people: {} });

export async function loadDays() {
    useDaily.setState({ days: await DataStore.get<Days>(DAYS_KEY) ?? {} });
}

export function updateToday(update: (day: Day) => void) {
    const today = dayKey();
    const cutoff = dayKey(Date.now() - KEEP_DAYS * 86_400_000);
    const old = useDaily.getState().days;
    const day = { ...emptyDay(), ...old[today] };
    day.people = { ...day.people };
    update(day);

    const days = Object.fromEntries(Object.entries({ ...old, [today]: day }).filter(([key]) => key >= cutoff));
    useDaily.setState({ days });
    return DataStore.set(DAYS_KEY, days);
}

export function formatVoice(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    const hours = Math.floor(minutes / 60);
    if (!hours) return `${minutes} dk`;
    return minutes % 60 ? `${hours} sa ${minutes % 60} dk` : `${hours} sa`;
}
