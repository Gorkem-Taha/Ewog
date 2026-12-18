import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { zustandCreate } from "@webpack/common";

export type VoiceEventKind =
    | "join" | "leave" | "move"
    | "selfMute" | "selfUnmute" | "serverMute" | "serverUnmute"
    | "selfDeaf" | "selfUndeaf" | "serverDeaf" | "serverUndeaf"
    | "videoOn" | "videoOff"
    | "streamOn" | "streamOff";

export type VoiceEventGroup = "presence" | "media" | "audio";
export type VoiceEventTone = "green" | "red" | "blue" | "purple" | "magenta" | "amber";
export type VoiceFilterKind = "all" | "presence" | "media" | "audio" | "troll";

export interface VoiceLogEvent {
    id: string;
    time: number;
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    userId: string;
    username: string;
    displayName: string;
    avatarUrl?: string;
    kind: VoiceEventKind;
    detail?: string;
    troll?: boolean;
}

export interface VoiceChannelThread {
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    lastTime: number;
    trollCount: number;
    events: VoiceLogEvent[];
}

export interface VoiceEventMeta {
    label: string;
    labelTr: string;
    icon: string;
    tone: VoiceEventTone;
    group: VoiceEventGroup;
}

export const EVENT_META: Record<VoiceEventKind, VoiceEventMeta> = {
    join: { label: "Joined voice", labelTr: "Sese girdi", icon: "→", tone: "green", group: "presence" },
    leave: { label: "Left voice", labelTr: "Sesten çıktı", icon: "←", tone: "red", group: "presence" },
    move: { label: "Switched channel", labelTr: "Kanal değiştirdi", icon: "⇄", tone: "blue", group: "presence" },
    selfMute: { label: "Muted microphone", labelTr: "Mikrofonunu kapattı", icon: "🎙️", tone: "amber", group: "audio" },
    selfUnmute: { label: "Unmuted microphone", labelTr: "Mikrofonunu açtı", icon: "🎙️", tone: "green", group: "audio" },
    serverMute: { label: "Server muted", labelTr: "Sunucu susturdu", icon: "🔇", tone: "red", group: "audio" },
    serverUnmute: { label: "Server unmuted", labelTr: "Sunucu susturması kalktı", icon: "🔊", tone: "green", group: "audio" },
    selfDeaf: { label: "Deafened self", labelTr: "Kendini sağırlaştırdı", icon: "🎧", tone: "amber", group: "audio" },
    selfUndeaf: { label: "Undeafened self", labelTr: "Sağırlaştırmayı kapattı", icon: "🎧", tone: "green", group: "audio" },
    serverDeaf: { label: "Server deafened", labelTr: "Sunucu sağırlaştırdı", icon: "🔇", tone: "red", group: "audio" },
    serverUndeaf: { label: "Server undeafened", labelTr: "Sunucu sağırlaştırması kalktı", icon: "🔊", tone: "green", group: "audio" },
    videoOn: { label: "Turned camera on", labelTr: "Kamera açtı", icon: "📷", tone: "purple", group: "media" },
    videoOff: { label: "Turned camera off", labelTr: "Kamera kapattı", icon: "📷", tone: "amber", group: "media" },
    streamOn: { label: "Started streaming", labelTr: "Yayın açtı", icon: "📺", tone: "magenta", group: "media" },
    streamOff: { label: "Stopped streaming", labelTr: "Yayını kapattı", icon: "📺", tone: "amber", group: "media" }
};

export function getEventLabel(kind: VoiceEventKind, lang?: EwogLanguage): string {
    const meta = EVENT_META[kind];
    return t(meta.label, meta.labelTr, lang);
}

export const STORAGE_KEY = "ESesGunlugu_threads_v1";
export const MAX_CHANNELS = 50;
export const DEFAULT_MAX_PER_CHANNEL = 250;
export const DEFAULT_RETENTION_DAYS = 7;
export const TROLL_WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_PRESENCE_TRACKED = 500;
const SAVE_DEBOUNCE_MS = 1500;

let activeRetentionDays = DEFAULT_RETENTION_DAYS;

export function setRetentionDays(days: number) {
    activeRetentionDays = Number.isFinite(days) && days >= 0 ? days : DEFAULT_RETENTION_DAYS;
}

export function getRetentionDays(): number {
    return activeRetentionDays;
}

const logger = new Logger("VoiceActivityLog");

interface VoiceLogState {
    threads: Record<string, VoiceChannelThread>;
    loaded: boolean;
}

interface VoiceLogHook {
    <T>(selector: (state: VoiceLogState) => T): T;
    getState(): VoiceLogState;
    setState(partial: Partial<VoiceLogState>): void;
}

export const useVoiceLog: VoiceLogHook = proxyLazy(() =>
    zustandCreate(() => ({
        threads: {},
        loaded: false
    }))
);

const recentPresenceHits = new Map<string, number[]>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;
let eventSeq = 0;

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

export function formatDateTimeFull(ms: number): string {
    const d = new Date(ms);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatTimeOnly(ms: number): string {
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatDayHeader(ms: number, lang?: EwogLanguage): string {
    const d = new Date(ms);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((today - target) / 86_400_000);
    if (diffDays === 0) return t("Today", "Bugün", lang);
    if (diffDays === 1) return t("Yesterday", "Dün", lang);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function formatRelativeShort(ms: number, lang?: EwogLanguage): string {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 45) return t("now", "şimdi", lang);
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t(`${diffMin}m`, `${diffMin} dk`, lang);
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return t(`${diffHour}h`, `${diffHour} sa`, lang);
    const d = new Date(ms);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}`;
}

export function formatEventAsText(event: VoiceLogEvent, lang?: EwogLanguage): string {
    const label = getEventLabel(event.kind, lang);
    const detailPart = event.detail ? ` (${event.detail})` : "";
    const trollPart = event.troll ? " [⚠ TROLL]" : "";
    return `[${formatDateTimeFull(event.time)}] ${event.displayName} (@${event.username} | ID: ${event.userId}) — ${label}${detailPart}${trollPart}`;
}

export function matchesEventFilter(event: VoiceLogEvent, filter: VoiceFilterKind, rawQuery: string): boolean {
    if (filter === "troll") {
        if (!event.troll) return false;
    } else if (filter !== "all") {
        if (EVENT_META[event.kind].group !== filter) return false;
    }

    const q = rawQuery.trim().toLowerCase();
    if (!q) return true;

    const cleanQ = q.startsWith("@") ? q.slice(1) : q;
    if (!cleanQ) return true;

    const meta = EVENT_META[event.kind];
    return (
        event.displayName.toLowerCase().includes(cleanQ) ||
        event.username.toLowerCase().includes(cleanQ) ||
        event.userId.includes(cleanQ) ||
        meta.label.toLowerCase().includes(cleanQ) ||
        meta.labelTr.toLowerCase().includes(cleanQ) ||
        (event.detail?.toLowerCase().includes(cleanQ) ?? false)
    );
}

function isPresenceKind(kind: VoiceEventKind): boolean {
    return kind === "join" || kind === "leave" || kind === "move";
}

export function detectTroll(
    channelId: string,
    userId: string,
    kind: VoiceEventKind,
    now: number,
    threshold = 3
): boolean {
    if (!isPresenceKind(kind)) return false;

    const key = `${channelId}:${userId}`;
    const cutoff = now - TROLL_WINDOW_MS;
    const prev = recentPresenceHits.get(key);
    const next = prev ? prev.filter(ts => ts >= cutoff) : [];
    next.push(now);
    recentPresenceHits.set(key, next);

    if (recentPresenceHits.size > 400) {
        for (const [k, list] of recentPresenceHits) {
            const kept = list.filter(ts => ts >= cutoff);
            if (kept.length === 0) recentPresenceHits.delete(k);
            else recentPresenceHits.set(k, kept);
        }
        while (recentPresenceHits.size > MAX_PRESENCE_TRACKED) {
            const oldestKey = recentPresenceHits.keys().next().value;
            if (oldestKey === undefined) break;
            recentPresenceHits.delete(oldestKey);
        }
    }

    return next.length >= Math.max(2, threshold);
}

export function resetTrollTracker() {
    recentPresenceHits.clear();
}

function pruneExpiredThreads(
    threads: Record<string, VoiceChannelThread>,
    retentionDays = activeRetentionDays,
    now = Date.now()
): { threads: Record<string, VoiceChannelThread>; changed: boolean; } {
    if (retentionDays <= 0) {
        return { threads: pruneChannels(threads), changed: false };
    }
    const cutoff = now - retentionDays * DAY_MS;
    const next: Record<string, VoiceChannelThread> = {};
    let changed = false;

    for (const [channelId, thread] of Object.entries(threads)) {
        const kept = thread.events.filter(ev => ev.time >= cutoff);
        if (kept.length !== thread.events.length) changed = true;
        if (kept.length === 0) {
            changed = true;
            continue;
        }
        const last = kept[kept.length - 1];
        next[channelId] = kept.length === thread.events.length
            ? thread
            : {
                ...thread,
                lastTime: last.time,
                trollCount: kept.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0),
                events: kept
            };
    }

    return { threads: pruneChannels(next), changed };
}

export function pruneOldVoiceLogs(retentionDays = activeRetentionDays): boolean {
    setRetentionDays(retentionDays);
    const current = useVoiceLog.getState().threads;
    const { threads, changed } = pruneExpiredThreads(current, retentionDays);
    if (!changed) return false;
    useVoiceLog.setState({ threads });
    scheduleSave();
    return true;
}

function pruneChannels(threads: Record<string, VoiceChannelThread>): Record<string, VoiceChannelThread> {
    const entries = Object.values(threads);
    if (entries.length <= MAX_CHANNELS) return threads;

    entries.sort((a, b) => b.lastTime - a.lastTime);
    const trimmed: Record<string, VoiceChannelThread> = {};
    for (let i = 0; i < MAX_CHANNELS; i++) {
        trimmed[entries[i].channelId] = entries[i];
    }
    return trimmed;
}

function normalizeLoadedThreads(raw: unknown): Record<string, VoiceChannelThread> {
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, VoiceChannelThread> = {};

    for (const [channelId, candidate] of Object.entries(raw as Record<string, unknown>)) {
        if (!candidate || typeof candidate !== "object") continue;
        const item = candidate as Partial<VoiceChannelThread>;
        if (!Array.isArray(item.events) || item.events.length === 0) continue;

        const validEvents = item.events
            .filter((ev): ev is VoiceLogEvent =>
                Boolean(
                    ev &&
                    typeof ev === "object" &&
                    typeof ev.id === "string" &&
                    typeof ev.time === "number" &&
                    typeof ev.channelId === "string" &&
                    typeof ev.userId === "string" &&
                    typeof ev.kind === "string" &&
                    Object.hasOwn(EVENT_META, ev.kind)
                )
            )
            .slice(-DEFAULT_MAX_PER_CHANNEL);

        if (validEvents.length === 0) continue;

        const last = validEvents[validEvents.length - 1];
        const trollCount = validEvents.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0);

        out[channelId] = {
            channelId,
            channelName: typeof item.channelName === "string" && item.channelName ? item.channelName : last.channelName || t("Voice Channel", "Sesli Kanal"),
            guildId: typeof item.guildId === "string" ? item.guildId : last.guildId,
            guildName: typeof item.guildName === "string" && item.guildName ? item.guildName : last.guildName || t("Private Call", "Özel Arama"),
            lastTime: typeof item.lastTime === "number" ? item.lastTime : last.time,
            trollCount,
            events: validEvents
        };
    }

    return pruneChannels(out);
}

function scheduleSave() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        void persistNow();
    }, SAVE_DEBOUNCE_MS);
}

async function persistNow() {
    if (!useVoiceLog.getState().loaded) {
        scheduleSave();
        return;
    }
    try {
        await DataStore.set(STORAGE_KEY, useVoiceLog.getState().threads);
    } catch (error) {
        logger.warn("Failed to save voice activity log.", error);
    }
}

export async function flushVoiceLogs() {
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    if (!useVoiceLog.getState().loaded) return;
    await persistNow();
}

export function loadVoiceLogs(): Promise<void> {
    if (loadPromise) return loadPromise;

    loadPromise = DataStore.get<Record<string, VoiceChannelThread>>(STORAGE_KEY)
        .then(stored => {
            const diskThreads = normalizeLoadedThreads(stored);
            const current = useVoiceLog.getState().threads;
            const merged: Record<string, VoiceChannelThread> = { ...diskThreads };

            for (const [channelId, liveThread] of Object.entries(current)) {
                const disk = merged[channelId];
                if (!disk) {
                    merged[channelId] = liveThread;
                    continue;
                }
                const seen = new Set(disk.events.map(ev => ev.id));
                const combined = [...disk.events];
                for (const ev of liveThread.events) {
                    if (!seen.has(ev.id)) combined.push(ev);
                }
                combined.sort((a, b) => a.time - b.time);
                const sliced = combined.slice(-DEFAULT_MAX_PER_CHANNEL);
                merged[channelId] = {
                    channelId,
                    channelName: liveThread.channelName || disk.channelName,
                    guildId: liveThread.guildId ?? disk.guildId,
                    guildName: liveThread.guildName || disk.guildName,
                    lastTime: Math.max(liveThread.lastTime, disk.lastTime),
                    trollCount: sliced.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0),
                    events: sliced
                };
            }

            const { threads: pruned, changed } = pruneExpiredThreads(merged, activeRetentionDays);
            useVoiceLog.setState({
                threads: pruned,
                loaded: true
            });
            if (changed || Object.keys(current).length > 0) scheduleSave();
        })
        .catch(error => {
            logger.warn("Failed to load voice activity log.", error);
            useVoiceLog.setState({ loaded: true });
        });

    return loadPromise;
}

export function resetLoadState() {
    loadPromise = null;
}

export interface AppendVoiceEventInput {
    id?: string;
    time: number;
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    userId: string;
    username: string;
    displayName: string;
    avatarUrl?: string;
    kind: VoiceEventKind;
    detail?: string;
    troll?: boolean;
}

export interface AppendVoiceEventOptions {
    maxPerChannel?: number;
    trollThreshold?: number;
}

export function appendVoiceEvent(input: AppendVoiceEventInput, options?: AppendVoiceEventOptions): VoiceLogEvent {
    const maxPerChannel = options?.maxPerChannel ?? DEFAULT_MAX_PER_CHANNEL;
    const trollThreshold = options?.trollThreshold ?? 3;
    const isTroll = input.troll ?? detectTroll(input.channelId, input.userId, input.kind, input.time, trollThreshold);

    const event: VoiceLogEvent = {
        id: input.id ?? `${input.time}-${++eventSeq}`,
        time: input.time,
        channelId: input.channelId,
        channelName: input.channelName,
        guildId: input.guildId,
        guildName: input.guildName,
        userId: input.userId,
        username: input.username,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl,
        kind: input.kind,
        detail: input.detail,
        troll: isTroll || undefined
    };

    const prevThreads = useVoiceLog.getState().threads;
    const existing = prevThreads[event.channelId];
    const cutoff = activeRetentionDays > 0 ? event.time - activeRetentionDays * DAY_MS : 0;
    const existingKept = existing
        ? (cutoff > 0 ? existing.events.filter(ev => ev.time >= cutoff) : existing.events)
        : [];
    const nextEvents = [...existingKept, event];
    const trimmedEvents = nextEvents.length > maxPerChannel ? nextEvents.slice(-maxPerChannel) : nextEvents;
    const trollCount = trimmedEvents.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0);

    const nextThread: VoiceChannelThread = {
        channelId: event.channelId,
        channelName: event.channelName,
        guildId: event.guildId ?? existing?.guildId,
        guildName: event.guildName || existing?.guildName || t("Private Call", "Özel Arama"),
        lastTime: Math.max(event.time, existing?.lastTime ?? 0),
        trollCount,
        events: trimmedEvents
    };

    const nextThreads = pruneChannels({
        ...prevThreads,
        [event.channelId]: nextThread
    });

    useVoiceLog.setState({ threads: nextThreads });
    scheduleSave();
    return event;
}

export function clearChannelEventsSince(channelId: string, sinceMs: number) {
    const prevThreads = useVoiceLog.getState().threads;
    const existing = prevThreads[channelId];
    if (!existing) return;

    const kept = existing.events.filter(ev => ev.time < sinceMs);
    if (kept.length === existing.events.length) return;

    const prefix = `${channelId}:`;
    for (const key of recentPresenceHits.keys()) {
        if (key.startsWith(prefix)) recentPresenceHits.delete(key);
    }

    const nextThreads = { ...prevThreads };
    if (kept.length === 0) {
        delete nextThreads[channelId];
    } else {
        const last = kept[kept.length - 1];
        nextThreads[channelId] = {
            ...existing,
            lastTime: last.time,
            trollCount: kept.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0),
            events: kept
        };
    }

    useVoiceLog.setState({ threads: nextThreads });
    scheduleSave();
}

export function clearChannelThread(channelId: string) {
    const prevThreads = useVoiceLog.getState().threads;
    if (!Object.hasOwn(prevThreads, channelId)) return;

    const nextThreads = { ...prevThreads };
    delete nextThreads[channelId];

    const prefix = `${channelId}:`;
    for (const key of recentPresenceHits.keys()) {
        if (key.startsWith(prefix)) recentPresenceHits.delete(key);
    }

    useVoiceLog.setState({ threads: nextThreads });
    scheduleSave();
}

export function clearAllThreads() {
    recentPresenceHits.clear();
    useVoiceLog.setState({ threads: {} });
    scheduleSave();
}
