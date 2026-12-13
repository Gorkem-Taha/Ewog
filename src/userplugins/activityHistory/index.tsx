import "./style.css";

import type { Activity, SpotifyTrack } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import {
    PresenceStore,
    RelationshipStore,
    RunningGameStore,
    SelfPresenceStore,
    SpotifyStore,
    UserStore
} from "@webpack/common";

import {
    flushPendingSave,
    loadActivityHistory,
    normalizeKey,
    recordGameActivity,
    recordSpotifyActivity,
    setLiveSyncHandler
} from "./store";

export { ActivityHistoryView } from "./ActivityHistoryView";

const HEARTBEAT_MS = 30_000;
const MAX_TICK_DELTA_MS = 120_000;

interface ActiveGameSession {
    who: string | "me";
    name: string;
    lastTickAt: number;
}

interface ActiveSpotifySession {
    who: string | "me";
    trackKey: string;
    track: string;
    artistRaw: string;
    lastTickAt: number;
}

interface PresenceUpdateEntry {
    user?: { id?: string; };
    activities?: Activity[];
}

interface PresenceUpdatesEvent {
    updates?: PresenceUpdateEntry[];
}

interface SpotifyPlayerStateEvent {
    track?: SpotifyTrack | null;
    isPlaying?: boolean;
}

const activeGames = new Map<string, ActiveGameSession>();
const activeSpotify = new Map<string, ActiveSpotifySession>();
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let pluginRunning = false;
let spotifyExplicitlyPaused = false;

function clampDelta(lastTickAt: number, nowMs: number): number {
    const raw = nowMs - lastTickAt;
    if (raw <= 0) return 0;
    return Math.min(raw, MAX_TICK_DELTA_MS);
}

function gameSessionKey(who: string | "me", normName: string): string {
    return `${who}::${normName}`;
}

function extractPlayingGamesFromActivities(activities: Activity[]): Map<string, string> {
    const map = new Map<string, string>();
    for (const act of activities) {
        if (act.type !== 0 || !act.name) continue;
        const norm = normalizeKey(act.name);
        if (norm && !map.has(norm)) {
            map.set(norm, act.name.trim());
        }
    }
    return map;
}

function extractSpotifyFromActivities(activities: Activity[]): { track: string; artistRaw: string; } | null {
    for (const act of activities) {
        if (act.type === 2 && act.name.toLowerCase() === "spotify" && act.details && act.state) {
            return { track: act.details.trim(), artistRaw: act.state.trim() };
        }
    }
    return null;
}

function syncGamesForUser(who: string | "me", currentGames: Map<string, string>, nowMs: number): void {
    const prefix = `${who}::`;

    for (const [key, session] of activeGames.entries()) {
        if (!key.startsWith(prefix)) continue;
        const normName = key.slice(prefix.length);
        if (!currentGames.has(normName)) {
            const delta = clampDelta(session.lastTickAt, nowMs);
            if (delta > 0) {
                recordGameActivity(who, session.name, delta, false, nowMs);
            }
            activeGames.delete(key);
        }
    }

    for (const [normName, displayName] of currentGames.entries()) {
        const key = gameSessionKey(who, normName);
        const existing = activeGames.get(key);
        if (existing) {
            const delta = clampDelta(existing.lastTickAt, nowMs);
            if (delta >= 1_000) {
                recordGameActivity(who, existing.name, delta, false, nowMs);
                existing.lastTickAt = nowMs;
            }
        } else {
            activeGames.set(key, { who, name: displayName, lastTickAt: nowMs });
            recordGameActivity(who, displayName, 0, true, nowMs);
        }
    }
}

function syncSpotifyForUser(
    who: string | "me",
    current: { track: string; artistRaw: string; } | null,
    nowMs: number
): void {
    const existing = activeSpotify.get(who);
    if (!current || !current.track || !current.artistRaw) {
        if (existing) {
            const delta = clampDelta(existing.lastTickAt, nowMs);
            if (delta > 0) {
                recordSpotifyActivity(who, existing.track, existing.artistRaw, delta, false, nowMs);
            }
            activeSpotify.delete(who);
        }
        return;
    }

    const nextKey = `${normalizeKey(current.track)}::${normalizeKey(current.artistRaw)}`;
    if (existing && existing.trackKey === nextKey) {
        const delta = clampDelta(existing.lastTickAt, nowMs);
        if (delta >= 1_000) {
            recordSpotifyActivity(who, existing.track, existing.artistRaw, delta, false, nowMs);
            existing.lastTickAt = nowMs;
        }
        return;
    }

    if (existing) {
        const delta = clampDelta(existing.lastTickAt, nowMs);
        if (delta > 0) {
            recordSpotifyActivity(who, existing.track, existing.artistRaw, delta, false, nowMs);
        }
    }

    activeSpotify.set(who, {
        who,
        trackKey: nextKey,
        track: current.track,
        artistRaw: current.artistRaw,
        lastTickAt: nowMs
    });
    recordSpotifyActivity(who, current.track, current.artistRaw, 0, true, nowMs);
}

function extractSpotifyFromTrack(track: SpotifyTrack | null | undefined): { track: string; artistRaw: string; } | null {
    if (!track?.name) return null;
    const artistRaw = Array.isArray(track.artists)
        ? track.artists.map(a => a.name).filter(Boolean).join("; ")
        : "";
    if (!artistRaw) return null;
    return { track: track.name.trim(), artistRaw };
}

function syncMyGames(nowMs: number): void {
    const games = new Map<string, string>();
    const running = RunningGameStore?.getRunningGames?.() ?? [];
    for (const g of running) {
        if (!g.name || g.hidden || g.isLauncher) continue;
        const norm = normalizeKey(g.name);
        if (norm && !games.has(norm)) {
            games.set(norm, g.name.trim());
        }
    }
    const selfActs = SelfPresenceStore?.getActivities?.() ?? [];
    for (const [norm, name] of extractPlayingGamesFromActivities(selfActs)) {
        if (!games.has(norm)) games.set(norm, name);
    }
    const me = UserStore?.getCurrentUser?.();
    if (me) {
        const acts = PresenceStore?.getActivities?.(me.id) ?? [];
        for (const [norm, name] of extractPlayingGamesFromActivities(acts)) {
            if (!games.has(norm)) games.set(norm, name);
        }
    }
    syncGamesForUser("me", games, nowMs);
}

function syncMySpotify(nowMs: number, event?: SpotifyPlayerStateEvent): void {
    if (event && event.isPlaying === false) {
        spotifyExplicitlyPaused = true;
        syncSpotifyForUser("me", null, nowMs);
        return;
    }
    if (event?.track && event.isPlaying) {
        spotifyExplicitlyPaused = false;
        const fromEvent = extractSpotifyFromTrack(event.track);
        if (fromEvent) {
            syncSpotifyForUser("me", fromEvent, nowMs);
            return;
        }
    }
    const spotAct = SpotifyStore?.getActivity?.();
    if (spotAct?.details && spotAct.state) {
        spotifyExplicitlyPaused = false;
        syncSpotifyForUser("me", { track: spotAct.details.trim(), artistRaw: spotAct.state.trim() }, nowMs);
        return;
    }
    const selfActs = SelfPresenceStore?.getActivities?.() ?? [];
    const fromSelfPresence = extractSpotifyFromActivities(selfActs);
    if (fromSelfPresence) {
        spotifyExplicitlyPaused = false;
        syncSpotifyForUser("me", fromSelfPresence, nowMs);
        return;
    }
    const me = UserStore?.getCurrentUser?.();
    if (me) {
        const acts = PresenceStore?.getActivities?.(me.id) ?? [];
        const fromPresence = extractSpotifyFromActivities(acts);
        if (fromPresence) {
            spotifyExplicitlyPaused = false;
            syncSpotifyForUser("me", fromPresence, nowMs);
            return;
        }
    }
    if (!spotifyExplicitlyPaused) {
        const fromTrack = extractSpotifyFromTrack(SpotifyStore?.getTrack?.());
        if (fromTrack) {
            syncSpotifyForUser("me", fromTrack, nowMs);
            return;
        }
    }
    syncSpotifyForUser("me", null, nowMs);
}

function syncFriendFromPresence(userId: string, activities: Activity[], nowMs: number): void {
    const games = extractPlayingGamesFromActivities(activities);
    syncGamesForUser(userId, games, nowMs);
    const spotify = extractSpotifyFromActivities(activities);
    syncSpotifyForUser(userId, spotify, nowMs);
}

function flushActiveSessions(): void {
    const nowMs = Date.now();
    syncMyGames(nowMs);
    syncMySpotify(nowMs);

    for (const session of activeGames.values()) {
        const delta = clampDelta(session.lastTickAt, nowMs);
        if (delta > 0) {
            recordGameActivity(session.who, session.name, delta, false, nowMs);
            session.lastTickAt = nowMs;
        }
    }

    for (const session of activeSpotify.values()) {
        const delta = clampDelta(session.lastTickAt, nowMs);
        if (delta > 0) {
            recordSpotifyActivity(session.who, session.track, session.artistRaw, delta, false, nowMs);
            session.lastTickAt = nowMs;
        }
    }
}

function seedInitialSessions(): void {
    const nowMs = Date.now();
    syncMyGames(nowMs);
    syncMySpotify(nowMs);

    const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
    for (const uid of friendIds) {
        const acts = PresenceStore?.getActivities?.(uid) ?? [];
        if (acts.length > 0) {
            syncFriendFromPresence(uid, acts, nowMs);
        }
    }
}

export default definePlugin({
    name: "ActivityHistory",
    description: "Passively tracks game playtime and Spotify listening history for you and your friends, with daily charts, leaderboards, and Music Taste Match scores in ReportsHub.",
    tags: ["Friends", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,

    flux: {
        PRESENCE_UPDATES(event: PresenceUpdatesEvent) {
            const updates = event?.updates;
            if (!Array.isArray(updates) || updates.length === 0) return;
            const nowMs = Date.now();
            const myId = UserStore?.getCurrentUser?.()?.id;

            for (const entry of updates) {
                const uid = entry?.user?.id;
                if (!uid) continue;

                if (myId && uid === myId) {
                    syncMyGames(nowMs);
                    syncMySpotify(nowMs);
                    continue;
                }

                if (!RelationshipStore?.isFriend?.(uid)) continue;
                const acts = Array.isArray(entry.activities)
                    ? entry.activities
                    : (PresenceStore?.getActivities?.(uid) ?? []);
                syncFriendFromPresence(uid, acts, nowMs);
            }
        },

        SELF_PRESENCE_STORE_UPDATE() {
            const nowMs = Date.now();
            syncMyGames(nowMs);
            syncMySpotify(nowMs);
        },

        LOCAL_ACTIVITY_UPDATE() {
            const nowMs = Date.now();
            syncMyGames(nowMs);
            syncMySpotify(nowMs);
        },

        RUNNING_GAMES_CHANGE() {
            syncMyGames(Date.now());
        },

        SPOTIFY_PLAYER_STATE(event: SpotifyPlayerStateEvent) {
            syncMySpotify(Date.now(), event);
        }
    },

    start() {
        pluginRunning = true;
        setLiveSyncHandler(flushActiveSessions);
        void loadActivityHistory().then(() => {
            if (pluginRunning) seedInitialSessions();
        });
        if (heartbeatTimer === null) {
            heartbeatTimer = setInterval(flushActiveSessions, HEARTBEAT_MS);
        }
    },

    stop() {
        pluginRunning = false;
        setLiveSyncHandler(null);
        if (heartbeatTimer !== null) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        flushActiveSessions();
        activeGames.clear();
        activeSpotify.clear();
        spotifyExplicitlyPaused = false;
        void flushPendingSave();
    }
});
