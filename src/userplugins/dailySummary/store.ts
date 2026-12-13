import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { proxyLazy } from "@utils/lazy";
import { zustandCreate } from "@webpack/common";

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

export const dayKey = (time = Date.now()) => {
    const d = new Date(time);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const emptyDay = (): Day => ({
    voice: 0,
    messages: 0,
    people: {},
    hours: Array(24).fill(0),
    voiceHours: Array(24).fill(0),
    channels: {},
    games: {}
});

const sumHours = (hours: number[]) => hours.reduce((total, value) => total + value, 0);

export function fullDay(day: Partial<Day> | undefined): Day {
    const base = emptyDay();
    const hours = day?.hours ? [...day.hours] : base.hours;
    const voiceHours = day?.voiceHours ? [...day.voiceHours] : base.voiceHours;
    return {
        ...base,
        ...day,
        voice: Math.max(day?.voice ?? 0, sumHours(voiceHours)),
        messages: Math.max(day?.messages ?? 0, sumHours(hours)),
        people: { ...day?.people },
        hours,
        voiceHours,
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
        const days = await DataStore.get<Days>(DAYS_KEY) ?? {};
        useDaily.setState({ days: Object.fromEntries(Object.entries(days).map(([day, entry]) => [day, fullDay(entry)])) });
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

function mergeHours(current: number[], incoming: number[], currentTotal: number, incomingTotal: number) {
    const hours = Array.from({ length: 24 }, (_, i) => Math.max(current[i] ?? 0, incoming[i] ?? 0));
    const unassigned = Math.max(0, currentTotal - sumHours(current), incomingTotal - sumHours(incoming));
    return { hours, total: sumHours(hours) + unassigned };
}

function mergeDay(current: Day, incoming: Day): Day {
    const first = [current.first, incoming.first].filter(value => value !== undefined);
    const last = [current.last, incoming.last].filter(value => value !== undefined);
    const voice = mergeHours(current.voiceHours, incoming.voiceHours, current.voice, incoming.voice);
    const messages = mergeHours(current.hours, incoming.hours, current.messages, incoming.messages);
    return {
        voice: voice.total,
        messages: messages.total,
        people: mergeCounts(current.people, incoming.people),
        channels: mergeCounts(current.channels, incoming.channels),
        games: mergeCounts(current.games, incoming.games),
        hours: messages.hours,
        voiceHours: voice.hours,
        first: first.length ? Math.min(...first) : undefined,
        last: last.length ? Math.max(...last) : undefined
    };
}

export function importDays(incoming: Days) {
    return saveDays(days => ({
        ...days,
        ...Object.fromEntries(Object.entries(incoming).map(([key, value]) => [
            key, days[key] ? mergeDay(fullDay(days[key]), fullDay(value)) : fullDay(value)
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

export function formatVoice(ms: number, lang?: EwogLanguage) {
    const minutes = Math.floor(ms / 60_000);
    const hours = Math.floor(minutes / 60);
    if (!hours) return t(`${minutes}m`, `${minutes} dk`, lang);
    return minutes % 60
        ? t(`${hours}h ${minutes % 60}m`, `${hours} sa ${minutes % 60} dk`, lang)
        : t(`${hours}h`, `${hours} sa`, lang);
}

export function shortDuration(ms: number, lang?: EwogLanguage) {
    return ms < 3_600_000
        ? t(`${Math.floor(ms / 60_000)}m`, `${Math.floor(ms / 60_000)}dk`, lang)
        : t(`${(ms / 3_600_000).toFixed(1)}h`, `${(ms / 3_600_000).toFixed(1)}sa`, lang);
}
