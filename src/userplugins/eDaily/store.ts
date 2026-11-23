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

export type Days = Record<string, Partial<Day>>;

interface DailyState {
    days: Days;
}

interface DailyHook {
    <T>(selector: (state: DailyState) => T): T;
    getState(): DailyState;
    setState(partial: Partial<DailyState>): void;
}

export const DAYS_KEY = "EDaily_days";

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

let pendingDays = Promise.resolve();

function queueDays(work: () => Promise<void>) {
    const operation = pendingDays.then(work);
    pendingDays = operation.catch(() => {});
    return operation;
}

export function loadDays() {
    return queueDays(async () => {
        useDaily.setState({ days: await DataStore.get<Days>(DAYS_KEY) ?? {} });
    });
}

function saveDays(change: (days: Days) => Days) {
    return queueDays(async () => {
        let next: Days = {};
        await DataStore.update<Days>(DAYS_KEY, days => next = change(days ?? {}));
        useDaily.setState({ days: next });
    });
}

export function updateDays(updates: Map<string, (day: Day) => void>) {
    return saveDays(days => {
        const result = { ...days };
        for (const [key, update] of updates) {
            const day = fullDay(days[key]);
            update(day);
            result[key] = day;
        }
        return result;
    });
}

export function updateToday(update: (day: Day) => void, time = Date.now()) {
    return updateDays(new Map([[dayKey(time), update]]));
}

function mergeCounts(current: Record<string, number>, incoming: Record<string, number>) {
    return {
        ...current,
        ...Object.fromEntries(Object.entries(incoming).map(([key, value]) => [key, Math.max(current[key] ?? 0, value)]))
    };
}

function mergeDay(current: Day, incoming: Day): Day {
    const first = [current.first, incoming.first].filter(value => value !== undefined);
    const last = [current.last, incoming.last].filter(value => value !== undefined);
    return {
        voice: Math.max(current.voice, incoming.voice),
        messages: Math.max(current.messages, incoming.messages),
        people: mergeCounts(current.people, incoming.people),
        channels: mergeCounts(current.channels, incoming.channels),
        games: mergeCounts(current.games, incoming.games),
        hours: current.hours.map((value, i) => Math.max(value, incoming.hours[i] ?? 0)),
        voiceHours: current.voiceHours.map((value, i) => Math.max(value, incoming.voiceHours[i] ?? 0)),
        first: first.length ? Math.min(...first) : undefined,
        last: last.length ? Math.max(...last) : undefined
    };
}

export function importDays(incoming: Days) {
    return saveDays(days => ({
        ...days,
        ...Object.fromEntries(Object.entries(incoming).map(([key, value]) => [
            key, days[key] ? mergeDay(fullDay(days[key]), fullDay(value)) : value
        ]))
    }));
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
