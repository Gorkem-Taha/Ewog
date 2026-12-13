import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { zustandCreate } from "@webpack/common";

export const STORAGE_KEY = "Ewog_VoiceSessionStats_v1";
export const MAX_SESSIONS = 50;
export const MIN_SAVE_DURATION_MS = 10_000;
export const GHOST_THRESHOLD_MS = 120_000;
const TICK_INTERVAL_MS = 1000;
const SAVE_DEBOUNCE_MS = 800;

const logger = new Logger("VoiceSessionStats");

export interface ParticipantIdentity {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl?: string;
}

export interface ParticipantVoiceFlags {
    isMuted: boolean;
    isDeafened: boolean;
    isStreaming: boolean;
    isCameraOn: boolean;
    isSpeaking?: boolean;
}

export interface ParticipantSummary extends ParticipantIdentity {
    speakingMs: number;
    turnCount: number;
    presentMs: number;
    mutedMs: number;
    deafenedMs: number;
    streamingMs: number;
    joins: number;
}

export interface LiveParticipant extends ParticipantSummary {
    isPresent: boolean;
    isSpeaking: boolean;
    isMuted: boolean;
    isDeafened: boolean;
    isStreaming: boolean;
    isCameraOn: boolean;
}

export interface LiveSessionSnapshot {
    id: string;
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    startedAt: number;
    updatedAt: number;
    durationMs: number;
    totalSpeakingMs: number;
    participants: LiveParticipant[];
}

export interface VoiceSessionRecord {
    id: string;
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    startedAt: number;
    endedAt: number;
    durationMs: number;
    totalSpeakingMs: number;
    participants: ParticipantSummary[];
}

export interface SessionMetaInput {
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
}

export interface InitialParticipantInput {
    identity: ParticipantIdentity;
    flags: ParticipantVoiceFlags;
}

interface InternalParticipant extends LiveParticipant {
    presentSince: number | null;
    speakingSince: number | null;
    mutedSince: number | null;
    deafenedSince: number | null;
    streamingSince: number | null;
}

interface InternalActiveSession {
    id: string;
    channelId: string;
    channelName: string;
    guildId?: string;
    guildName: string;
    startedAt: number;
    participants: Map<string, InternalParticipant>;
}

interface VoiceSessionStatsState {
    liveSession: LiveSessionSnapshot | null;
    sessions: VoiceSessionRecord[];
    loaded: boolean;
}

interface VoiceSessionStatsStoreHook {
    <T>(selector: (state: VoiceSessionStatsState) => T): T;
    getState(): VoiceSessionStatsState;
    setState(partial: Partial<VoiceSessionStatsState>): void;
}

export const useVoiceSessionStats: VoiceSessionStatsStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        liveSession: null,
        sessions: [],
        loaded: false
    }))
);

let activeSession: InternalActiveSession | null = null;
let liveTickerId: ReturnType<typeof setInterval> | null = null;
let saveTimerId: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;
let sessionSeq = 0;

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

export function isGhostParticipant(p: { presentMs: number; speakingMs: number; }): boolean {
    return p.presentMs >= GHOST_THRESHOLD_MS && p.speakingMs === 0;
}

export function formatDurationExact(ms: number, lang?: EwogLanguage): string {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;

    if (hours > 0) {
        return lang === "tr"
            ? `${hours} sa ${mins} dk ${secs} sn`
            : `${hours}h ${mins}m ${secs}s`;
    }
    if (mins > 0) {
        return lang === "tr"
            ? `${mins} dk ${secs} sn`
            : `${mins}m ${secs}s`;
    }
    return lang === "tr" ? `${secs} sn` : `${secs}s`;
}

export function formatSessionDateTime(ms: number): string {
    const d = new Date(ms);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatSessionShortDate(ms: number, lang?: EwogLanguage): string {
    const d = new Date(ms);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - targetStart) / 86_400_000);
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (diffDays === 0) return `${t("Today", "Bugün", lang)}, ${hm}`;
    if (diffDays === 1) return `${t("Yesterday", "Dün", lang)}, ${hm}`;
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)} ${hm}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function sanitizeParticipantSummary(raw: unknown): ParticipantSummary | null {
    if (!isRecord(raw)) return null;
    if (
        typeof raw.userId !== "string"
        || typeof raw.displayName !== "string"
        || typeof raw.username !== "string"
        || typeof raw.speakingMs !== "number"
        || typeof raw.turnCount !== "number"
        || typeof raw.presentMs !== "number"
        || typeof raw.mutedMs !== "number"
        || typeof raw.deafenedMs !== "number"
        || typeof raw.streamingMs !== "number"
        || typeof raw.joins !== "number"
    ) {
        return null;
    }
    return {
        userId: raw.userId,
        displayName: raw.displayName,
        username: raw.username,
        avatarUrl: typeof raw.avatarUrl === "string" ? raw.avatarUrl : undefined,
        speakingMs: Math.max(0, raw.speakingMs),
        turnCount: Math.max(0, raw.turnCount),
        presentMs: Math.max(0, raw.presentMs),
        mutedMs: Math.max(0, raw.mutedMs),
        deafenedMs: Math.max(0, raw.deafenedMs),
        streamingMs: Math.max(0, raw.streamingMs),
        joins: Math.max(1, raw.joins)
    };
}

function sanitizeSessionRecord(raw: unknown): VoiceSessionRecord | null {
    if (!isRecord(raw)) return null;
    if (
        typeof raw.id !== "string"
        || typeof raw.channelId !== "string"
        || typeof raw.channelName !== "string"
        || typeof raw.guildName !== "string"
        || typeof raw.startedAt !== "number"
        || typeof raw.endedAt !== "number"
        || typeof raw.durationMs !== "number"
        || typeof raw.totalSpeakingMs !== "number"
    ) {
        return null;
    }

    const rawParticipants = Array.isArray(raw.participants) ? raw.participants : [];
    const participants: ParticipantSummary[] = [];
    for (const item of rawParticipants) {
        const clean = sanitizeParticipantSummary(item);
        if (clean) participants.push(clean);
    }

    return {
        id: raw.id,
        channelId: raw.channelId,
        channelName: raw.channelName,
        guildId: typeof raw.guildId === "string" ? raw.guildId : undefined,
        guildName: raw.guildName,
        startedAt: raw.startedAt,
        endedAt: raw.endedAt,
        durationMs: Math.max(0, raw.durationMs),
        totalSpeakingMs: Math.max(0, raw.totalSpeakingMs),
        participants
    };
}

function scheduleSave() {
    if (saveTimerId !== null) return;
    saveTimerId = setTimeout(() => {
        saveTimerId = null;
        void persistSessionsNow();
    }, SAVE_DEBOUNCE_MS);
}

async function persistSessionsNow() {
    try {
        const { sessions } = useVoiceSessionStats.getState();
        await DataStore.set(STORAGE_KEY, sessions);
    } catch (err) {
        logger.error("Failed to persist voice session stats", err);
    }
}

export function loadVoiceSessionStats(): Promise<void> {
    if (useVoiceSessionStats.getState().loaded) return Promise.resolve();
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
        try {
            const raw = await DataStore.get(STORAGE_KEY);
            const parsed: VoiceSessionRecord[] = [];
            if (Array.isArray(raw)) {
                for (const item of raw) {
                    const clean = sanitizeSessionRecord(item);
                    if (clean) parsed.push(clean);
                }
            }

            const existing = useVoiceSessionStats.getState().sessions;
            const seen = new Set(existing.map(s => s.id));
            const merged = [...existing];
            for (const rec of parsed) {
                if (!seen.has(rec.id)) {
                    seen.add(rec.id);
                    merged.push(rec);
                }
            }
            merged.sort((a, b) => b.startedAt - a.startedAt);
            useVoiceSessionStats.setState({
                sessions: merged.slice(0, MAX_SESSIONS),
                loaded: true
            });
        } catch (err) {
            logger.error("Failed to load voice session stats", err);
            useVoiceSessionStats.setState({ loaded: true });
        } finally {
            loadPromise = null;
        }
    })();

    return loadPromise;
}

export async function flushVoiceSessionStats(): Promise<void> {
    if (saveTimerId !== null) {
        clearTimeout(saveTimerId);
        saveTimerId = null;
    }
    await persistSessionsNow();
}

function flushParticipantTimers(p: InternalParticipant, now: number, keepRunning: boolean) {
    if (p.presentSince !== null) {
        p.presentMs += Math.max(0, now - p.presentSince);
        p.presentSince = keepRunning && p.isPresent ? now : null;
    }
    if (p.speakingSince !== null) {
        p.speakingMs += Math.max(0, now - p.speakingSince);
        p.speakingSince = keepRunning && p.isSpeaking ? now : null;
    }
    if (p.mutedSince !== null) {
        p.mutedMs += Math.max(0, now - p.mutedSince);
        p.mutedSince = keepRunning && p.isMuted ? now : null;
    }
    if (p.deafenedSince !== null) {
        p.deafenedMs += Math.max(0, now - p.deafenedSince);
        p.deafenedSince = keepRunning && p.isDeafened ? now : null;
    }
    if (p.streamingSince !== null) {
        p.streamingMs += Math.max(0, now - p.streamingSince);
        p.streamingSince = keepRunning && p.isStreaming ? now : null;
    }
}

function sortParticipants<T extends { speakingMs: number; presentMs: number; displayName: string; }>(list: T[]): T[] {
    return list.sort((a, b) => {
        if (b.speakingMs !== a.speakingMs) return b.speakingMs - a.speakingMs;
        if (b.presentMs !== a.presentMs) return b.presentMs - a.presentMs;
        return a.displayName.localeCompare(b.displayName);
    });
}

function publishLiveSnapshot(now: number) {
    if (!activeSession) {
        if (useVoiceSessionStats.getState().liveSession !== null) {
            useVoiceSessionStats.setState({ liveSession: null });
        }
        return;
    }

    const list: LiveParticipant[] = [];
    let totalSpeakingMs = 0;

    for (const p of activeSession.participants.values()) {
        flushParticipantTimers(p, now, true);
        totalSpeakingMs += p.speakingMs;
        list.push({
            userId: p.userId,
            displayName: p.displayName,
            username: p.username,
            avatarUrl: p.avatarUrl,
            speakingMs: p.speakingMs,
            turnCount: p.turnCount,
            presentMs: p.presentMs,
            mutedMs: p.mutedMs,
            deafenedMs: p.deafenedMs,
            streamingMs: p.streamingMs,
            joins: p.joins,
            isPresent: p.isPresent,
            isSpeaking: p.isSpeaking,
            isMuted: p.isMuted,
            isDeafened: p.isDeafened,
            isStreaming: p.isStreaming,
            isCameraOn: p.isCameraOn
        });
    }

    sortParticipants(list);

    const snapshot: LiveSessionSnapshot = {
        id: activeSession.id,
        channelId: activeSession.channelId,
        channelName: activeSession.channelName,
        guildId: activeSession.guildId,
        guildName: activeSession.guildName,
        startedAt: activeSession.startedAt,
        updatedAt: now,
        durationMs: Math.max(0, now - activeSession.startedAt),
        totalSpeakingMs,
        participants: list
    };

    useVoiceSessionStats.setState({ liveSession: snapshot });
}

function stopTicker() {
    if (liveTickerId !== null) {
        clearInterval(liveTickerId);
        liveTickerId = null;
    }
}

function ensureTickerRunning() {
    if (liveTickerId !== null || !activeSession) return;
    liveTickerId = setInterval(() => {
        if (!activeSession) {
            stopTicker();
            return;
        }
        publishLiveSnapshot(Date.now());
    }, TICK_INTERVAL_MS);
}

function createInternalParticipant(
    identity: ParticipantIdentity,
    flags: ParticipantVoiceFlags,
    now: number
): InternalParticipant {
    const canSpeak = Boolean(flags.isSpeaking) && !flags.isMuted && !flags.isDeafened;
    return {
        userId: identity.userId,
        displayName: identity.displayName,
        username: identity.username,
        avatarUrl: identity.avatarUrl,
        speakingMs: 0,
        turnCount: canSpeak ? 1 : 0,
        presentMs: 0,
        mutedMs: 0,
        deafenedMs: 0,
        streamingMs: 0,
        joins: 1,
        isPresent: true,
        isSpeaking: canSpeak,
        isMuted: flags.isMuted,
        isDeafened: flags.isDeafened,
        isStreaming: flags.isStreaming,
        isCameraOn: flags.isCameraOn,
        presentSince: now,
        speakingSince: canSpeak ? now : null,
        mutedSince: flags.isMuted ? now : null,
        deafenedSince: flags.isDeafened ? now : null,
        streamingSince: flags.isStreaming ? now : null
    };
}

export function getActiveVoiceChannelId(): string | null {
    return activeSession?.channelId ?? null;
}

export function isTrackedParticipant(userId: string): boolean {
    return activeSession?.participants.has(userId) ?? false;
}

export function beginVoiceSession(
    meta: SessionMetaInput,
    initialParticipants: InitialParticipantInput[],
    now = Date.now()
) {
    if (activeSession && activeSession.channelId === meta.channelId) {
        activeSession.channelName = meta.channelName;
        activeSession.guildName = meta.guildName;
        activeSession.guildId = meta.guildId;
        return;
    }

    if (activeSession) {
        endVoiceSession(now);
    }

    sessionSeq = (sessionSeq + 1) % 100_000;
    const participants = new Map<string, InternalParticipant>();
    for (const item of initialParticipants) {
        participants.set(item.identity.userId, createInternalParticipant(item.identity, item.flags, now));
    }

    activeSession = {
        id: `vs_${now}_${sessionSeq}`,
        channelId: meta.channelId,
        channelName: meta.channelName,
        guildId: meta.guildId,
        guildName: meta.guildName,
        startedAt: now,
        participants
    };

    ensureTickerRunning();
    publishLiveSnapshot(now);
}

export function endVoiceSession(now = Date.now()) {
    stopTicker();

    if (!activeSession) {
        useVoiceSessionStats.setState({ liveSession: null });
        return;
    }

    const finished = activeSession;
    activeSession = null;

    const durationMs = Math.max(0, now - finished.startedAt);
    const summaries: ParticipantSummary[] = [];
    let totalSpeakingMs = 0;

    for (const p of finished.participants.values()) {
        flushParticipantTimers(p, now, false);
        p.isPresent = false;
        p.isSpeaking = false;
        p.isMuted = false;
        p.isDeafened = false;
        p.isStreaming = false;
        p.isCameraOn = false;
        totalSpeakingMs += p.speakingMs;

        summaries.push({
            userId: p.userId,
            displayName: p.displayName,
            username: p.username,
            avatarUrl: p.avatarUrl,
            speakingMs: p.speakingMs,
            turnCount: p.turnCount,
            presentMs: p.presentMs,
            mutedMs: p.mutedMs,
            deafenedMs: p.deafenedMs,
            streamingMs: p.streamingMs,
            joins: p.joins
        });
    }

    sortParticipants(summaries);

    if (durationMs >= MIN_SAVE_DURATION_MS && summaries.length > 0) {
        const record: VoiceSessionRecord = {
            id: finished.id,
            channelId: finished.channelId,
            channelName: finished.channelName,
            guildId: finished.guildId,
            guildName: finished.guildName,
            startedAt: finished.startedAt,
            endedAt: now,
            durationMs,
            totalSpeakingMs,
            participants: summaries
        };

        const prev = useVoiceSessionStats.getState().sessions;
        const next = [record, ...prev].slice(0, MAX_SESSIONS);
        useVoiceSessionStats.setState({ liveSession: null, sessions: next });
        scheduleSave();
    } else {
        useVoiceSessionStats.setState({ liveSession: null });
    }
}

export function upsertParticipantVoiceState(
    identity: ParticipantIdentity,
    flags: ParticipantVoiceFlags,
    now = Date.now()
) {
    if (!activeSession) return;

    const existing = activeSession.participants.get(identity.userId);
    if (!existing) {
        activeSession.participants.set(identity.userId, createInternalParticipant(identity, flags, now));
        publishLiveSnapshot(now);
        return;
    }

    flushParticipantTimers(existing, now, true);

    existing.displayName = identity.displayName;
    existing.username = identity.username;
    if (identity.avatarUrl) existing.avatarUrl = identity.avatarUrl;

    if (!existing.isPresent) {
        existing.isPresent = true;
        existing.presentSince = now;
        existing.joins += 1;
    }

    existing.isMuted = flags.isMuted;
    existing.mutedSince = flags.isMuted ? now : null;

    existing.isDeafened = flags.isDeafened;
    existing.deafenedSince = flags.isDeafened ? now : null;

    existing.isStreaming = flags.isStreaming;
    existing.streamingSince = flags.isStreaming ? now : null;

    existing.isCameraOn = flags.isCameraOn;

    if (flags.isMuted || flags.isDeafened) {
        if (existing.isSpeaking) {
            existing.isSpeaking = false;
            existing.speakingSince = null;
        }
    }

    publishLiveSnapshot(now);
}

export function markParticipantLeft(userId: string, now = Date.now()) {
    if (!activeSession) return;
    const existing = activeSession.participants.get(userId);
    if (!existing || !existing.isPresent) return;

    flushParticipantTimers(existing, now, false);
    existing.isPresent = false;
    existing.isSpeaking = false;
    existing.isMuted = false;
    existing.isDeafened = false;
    existing.isStreaming = false;
    existing.isCameraOn = false;

    publishLiveSnapshot(now);
}

export function setParticipantSpeaking(
    identity: ParticipantIdentity,
    speaking: boolean,
    now = Date.now()
) {
    if (!activeSession) return;

    let participant = activeSession.participants.get(identity.userId);
    if (!participant) {
        if (!speaking) return;
        participant = createInternalParticipant(
            identity,
            {
                isMuted: false,
                isDeafened: false,
                isStreaming: false,
                isCameraOn: false,
                isSpeaking: true
            },
            now
        );
        activeSession.participants.set(identity.userId, participant);
        publishLiveSnapshot(now);
        return;
    }

    flushParticipantTimers(participant, now, true);
    participant.displayName = identity.displayName;
    participant.username = identity.username;
    if (identity.avatarUrl) participant.avatarUrl = identity.avatarUrl;

    if (speaking) {
        if (!participant.isPresent) {
            participant.isPresent = true;
            participant.presentSince = now;
            participant.joins += 1;
        }
        if (!participant.isSpeaking) {
            participant.isSpeaking = true;
            participant.speakingSince = now;
            participant.turnCount += 1;
        }
    } else if (participant.isSpeaking) {
        participant.isSpeaking = false;
        participant.speakingSince = null;
    }

    publishLiveSnapshot(now);
}

export function deleteSavedSession(sessionId: string) {
    const next = useVoiceSessionStats.getState().sessions.filter(s => s.id !== sessionId);
    useVoiceSessionStats.setState({ sessions: next });
    scheduleSave();
}

export function clearSavedSessions() {
    useVoiceSessionStats.setState({ sessions: [] });
    scheduleSave();
}

export function resetVoiceSessionStatsRuntime() {
    stopTicker();
    activeSession = null;
    loadPromise = null;
    if (saveTimerId !== null) {
        clearTimeout(saveTimerId);
        saveTimerId = null;
    }
    useVoiceSessionStats.setState({ liveSession: null });
}

export function buildSessionReportText(
    session: Pick<
        VoiceSessionRecord,
        "channelName" | "guildName" | "startedAt" | "durationMs" | "totalSpeakingMs" | "participants"
    >,
    lang: EwogLanguage
): string {
    const lines: string[] = [];
    lines.push(
        `=== ${t("Voice Session Report", "Ses Oturumu Raporu", lang)}: #${session.channelName} (${session.guildName}) ===`
    );
    lines.push(
        `${t("Started", "Başlangıç", lang)}: ${formatSessionDateTime(session.startedAt)} | ${t("Duration", "Süre", lang)}: ${formatDurationExact(session.durationMs, lang)} | ${t("Total Talk", "Toplam Konuşma", lang)}: ${formatDurationExact(session.totalSpeakingMs, lang)}`
    );
    lines.push("");

    session.participants.forEach((p, idx) => {
        const share = session.totalSpeakingMs > 0
            ? Math.round((p.speakingMs / session.totalSpeakingMs) * 100)
            : 0;
        const ghostTag = isGhostParticipant(p)
            ? ` [${t("Silent / Ghost", "Sessiz / Hayalet", lang)}]`
            : "";
        const mutedPart = p.mutedMs > 0
            ? ` | ${t("Muted", "Susturulu", lang)}: ${formatDurationExact(p.mutedMs, lang)}`
            : "";
        const streamPart = p.streamingMs > 0
            ? ` | ${t("Stream", "Yayın", lang)}: ${formatDurationExact(p.streamingMs, lang)}`
            : "";
        lines.push(
            `${idx + 1}. ${p.displayName} (@${p.username}) — ${t("Talk", "Konuşma", lang)}: ${formatDurationExact(p.speakingMs, lang)} (${share}%) | ${t("Turns", "Tur", lang)}: ${p.turnCount} | ${t("Present", "Bulunma", lang)}: ${formatDurationExact(p.presentMs, lang)}${mutedPart}${streamPart}${ghostTag}`
        );
    });

    return lines.join("\n");
}
