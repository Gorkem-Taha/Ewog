import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { moment, zustandCreate } from "@webpack/common";

export interface Day {
    voice: number;
    messages: number;
    people: Record<string, number>;
    hours: number[];
    voiceHours: number[];
    channels: Record<string, number>;
    games: Record<string, number>;
    first?: number;
    last?: number;
}

type Days = Record<string, Partial<Day>>;

interface DailyState {
    days: Days;
}

interface DailyHook {
    <T>(selector: (state: DailyState) => T): T;
    getState(): DailyState;
    setState(partial: Partial<DailyState>): void;
}

const DAYS_KEY = "EDaily_days";
const KEEP_DAYS = 366;

export const useDaily: DailyHook = proxyLazy(() => zustandCreate(() => ({ days: {} })));

export const dayKey = (time = Date.now()) => moment(time).format("YYYY-MM-DD");

export const emptyDay = (): Day => ({
    voice: 0,
    messages: 0,
    people: {},
    hours: Array(24).fill(0),
    voiceHours: Array(24).fill(0),
    channels: {},
    games: {}
});

export function fullDay(day: Partial<Day> | undefined): Day {
    const base = emptyDay();
    return {
        ...base,
        ...day,
        people: { ...day?.people },
        hours: day?.hours ? [...day.hours] : base.hours,
        voiceHours: day?.voiceHours ? [...day.voiceHours] : base.voiceHours,
        channels: { ...day?.channels },
        games: { ...day?.games }
    };
}

export async function loadDays() {
    useDaily.setState({ days: await DataStore.get<Days>(DAYS_KEY) ?? {} });
}

export function updateToday(update: (day: Day) => void) {
    const now = Date.now();
    const today = dayKey(now);
    const cutoff = dayKey(now - KEEP_DAYS * 86_400_000);
    const old = useDaily.getState().days;
    const day = fullDay(old[today]);
    update(day);

    const days = Object.fromEntries(Object.entries({ ...old, [today]: day }).filter(([key]) => key >= cutoff));
    useDaily.setState({ days });
    return DataStore.set(DAYS_KEY, days);
}

export function markActive(day: Day, time: number) {
    day.first = Math.min(day.first ?? time, time);
    day.last = Math.max(day.last ?? time, time);
}

export function addTo(record: Record<string, number>, key: string, amount: number) {
    record[key] = (record[key] ?? 0) + amount;
}

export function formatVoice(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    const hours = Math.floor(minutes / 60);
    if (!hours) return `${minutes} dk`;
    return minutes % 60 ? `${hours} sa ${minutes % 60} dk` : `${hours} sa`;
}

export function shortDuration(ms: number) {
    return ms < 3_600_000 ? `${Math.floor(ms / 60_000)}dk` : `${(ms / 3_600_000).toFixed(1)}sa`;
}
