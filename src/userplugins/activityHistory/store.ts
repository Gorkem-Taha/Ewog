import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { zustandCreate } from "@webpack/common";

export const STORAGE_KEY = "Ewog_ActivityHistory_v1";
export const MAX_DAYS = 90;
const SAVE_DEBOUNCE_MS = 4_000;

const MAX_MY_GAMES_PER_DAY = 40;
const MAX_MY_ARTISTS_PER_DAY = 80;
const MAX_MY_TRACKS_PER_DAY = 100;
const MAX_FRIENDS_PER_DAY = 120;
const MAX_FRIEND_GAMES_PER_DAY = 20;
const MAX_FRIEND_ARTISTS_PER_DAY = 40;
const MAX_FRIEND_TRACKS_PER_DAY = 50;

const logger = new Logger("ActivityHistory");

export type PeriodFilter = "7d" | "30d" | "all";

export interface GameStatEntry {
    name: string;
    minutes: number;
    sessions: number;
    lastPlayedAt: number;
}

export interface SpotifyArtistStat {
    artist: string;
    plays: number;
    minutes: number;
    lastPlayedAt: number;
}

export interface SpotifyTrackStat {
    track: string;
    artist: string;
    artists: string[];
    plays: number;
    minutes: number;
    lastPlayedAt: number;
}

export interface FriendDayRecord {
    games: Record<string, GameStatEntry>;
    artists: Record<string, SpotifyArtistStat>;
    tracks: Record<string, SpotifyTrackStat>;
}

export interface DailyActivityBucket {
    date: string;
    myGames: Record<string, GameStatEntry>;
    myArtists: Record<string, SpotifyArtistStat>;
    myTracks: Record<string, SpotifyTrackStat>;
    friends: Record<string, FriendDayRecord>;
}

export interface ActivityHistoryData {
    version: 1;
    days: Record<string, DailyActivityBucket>;
}

interface ActivityHistoryState {
    data: ActivityHistoryData;
    loaded: boolean;
    revision: number;
}

interface ActivityHistoryStoreHook {
    <T>(selector: (state: ActivityHistoryState) => T): T;
    getState(): ActivityHistoryState;
    setState(partial: Partial<ActivityHistoryState>): void;
}

function createEmptyData(): ActivityHistoryData {
    return { version: 1, days: {} };
}

export const useActivityHistoryStore: ActivityHistoryStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        data: createEmptyData(),
        loaded: false,
        revision: 0
    }))
);

let loadPromise: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;
let liveSyncHandler: (() => void) | null = null;

export function setLiveSyncHandler(handler: (() => void) | null): void {
    liveSyncHandler = handler;
}

export function triggerLiveSync(): void {
    liveSyncHandler?.();
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

export function getDateKey(ms: number): string {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function normalizeKey(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function splitSpotifyArtists(artistRaw: string): string[] {
    const parts = artistRaw
        .split(/\s*(?:;|,|&|\bfeat\.?\b|\bft\.?\b)\s*/i)
        .map(s => s.trim())
        .filter(s => s.length > 0);
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const part of parts) {
        const key = normalizeKey(part);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        unique.push(part);
    }
    if (unique.length === 0 && artistRaw.trim().length > 0) {
        unique.push(artistRaw.trim());
    }
    return unique;
}

function roundMinutes(minutes: number): number {
    return Math.round(minutes * 100) / 100;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function sanitizeGameMap(raw: unknown, maxEntries: number): Record<string, GameStatEntry> {
    if (!isRecord(raw)) return {};
    const entries: [string, GameStatEntry][] = [];
    for (const [key, val] of Object.entries(raw)) {
        if (!isRecord(val)) continue;
        const name = typeof val.name === "string" && val.name.trim() ? val.name.trim() : "";
        const minutes = typeof val.minutes === "number" && Number.isFinite(val.minutes) && val.minutes >= 0 ? val.minutes : 0;
        const sessions = typeof val.sessions === "number" && Number.isFinite(val.sessions) && val.sessions >= 0 ? Math.floor(val.sessions) : 0;
        const lastPlayedAt = typeof val.lastPlayedAt === "number" && Number.isFinite(val.lastPlayedAt) ? val.lastPlayedAt : 0;
        if (!name) continue;
        entries.push([key, { name, minutes: roundMinutes(minutes), sessions, lastPlayedAt }]);
    }
    if (entries.length > maxEntries) {
        entries.sort((a, b) => b[1].minutes - a[1].minutes || b[1].lastPlayedAt - a[1].lastPlayedAt);
        entries.length = maxEntries;
    }
    return Object.fromEntries(entries);
}

function sanitizeArtistMap(raw: unknown, maxEntries: number): Record<string, SpotifyArtistStat> {
    if (!isRecord(raw)) return {};
    const entries: [string, SpotifyArtistStat][] = [];
    for (const [key, val] of Object.entries(raw)) {
        if (!isRecord(val)) continue;
        const artist = typeof val.artist === "string" && val.artist.trim() ? val.artist.trim() : "";
        const plays = typeof val.plays === "number" && Number.isFinite(val.plays) && val.plays >= 0 ? Math.floor(val.plays) : 0;
        const minutes = typeof val.minutes === "number" && Number.isFinite(val.minutes) && val.minutes >= 0 ? val.minutes : 0;
        const lastPlayedAt = typeof val.lastPlayedAt === "number" && Number.isFinite(val.lastPlayedAt) ? val.lastPlayedAt : 0;
        if (!artist) continue;
        entries.push([key, { artist, plays, minutes: roundMinutes(minutes), lastPlayedAt }]);
    }
    if (entries.length > maxEntries) {
        entries.sort((a, b) => b[1].plays - a[1].plays || b[1].minutes - a[1].minutes);
        entries.length = maxEntries;
    }
    return Object.fromEntries(entries);
}

function sanitizeTrackMap(raw: unknown, maxEntries: number): Record<string, SpotifyTrackStat> {
    if (!isRecord(raw)) return {};
    const entries: [string, SpotifyTrackStat][] = [];
    for (const [key, val] of Object.entries(raw)) {
        if (!isRecord(val)) continue;
        const track = typeof val.track === "string" && val.track.trim() ? val.track.trim() : "";
        const artist = typeof val.artist === "string" && val.artist.trim() ? val.artist.trim() : "";
        const artists = Array.isArray(val.artists)
            ? val.artists.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
            : splitSpotifyArtists(artist);
        const plays = typeof val.plays === "number" && Number.isFinite(val.plays) && val.plays >= 0 ? Math.floor(val.plays) : 0;
        const minutes = typeof val.minutes === "number" && Number.isFinite(val.minutes) && val.minutes >= 0 ? val.minutes : 0;
        const lastPlayedAt = typeof val.lastPlayedAt === "number" && Number.isFinite(val.lastPlayedAt) ? val.lastPlayedAt : 0;
        if (!track || !artist) continue;
        entries.push([key, { track, artist, artists, plays, minutes: roundMinutes(minutes), lastPlayedAt }]);
    }
    if (entries.length > maxEntries) {
        entries.sort((a, b) => b[1].plays - a[1].plays || b[1].minutes - a[1].minutes);
        entries.length = maxEntries;
    }
    return Object.fromEntries(entries);
}

function sanitizeData(raw: unknown): ActivityHistoryData {
    if (!isRecord(raw) || !isRecord(raw.days)) return createEmptyData();
    const out: Record<string, DailyActivityBucket> = {};
    for (const [dateKey, bucketRaw] of Object.entries(raw.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !isRecord(bucketRaw)) continue;
        const friendsOut: Record<string, FriendDayRecord> = {};
        if (isRecord(bucketRaw.friends)) {
            for (const [uid, fRaw] of Object.entries(bucketRaw.friends)) {
                if (!isRecord(fRaw)) continue;
                const games = sanitizeGameMap(fRaw.games, MAX_FRIEND_GAMES_PER_DAY);
                const artists = sanitizeArtistMap(fRaw.artists, MAX_FRIEND_ARTISTS_PER_DAY);
                const tracks = sanitizeTrackMap(fRaw.tracks, MAX_FRIEND_TRACKS_PER_DAY);
                if (
                    Object.keys(games).length === 0
                    && Object.keys(artists).length === 0
                    && Object.keys(tracks).length === 0
                ) {
                    continue;
                }
                friendsOut[uid] = { games, artists, tracks };
            }
        }
        out[dateKey] = {
            date: dateKey,
            myGames: sanitizeGameMap(bucketRaw.myGames, MAX_MY_GAMES_PER_DAY),
            myArtists: sanitizeArtistMap(bucketRaw.myArtists, MAX_MY_ARTISTS_PER_DAY),
            myTracks: sanitizeTrackMap(bucketRaw.myTracks, MAX_MY_TRACKS_PER_DAY),
            friends: friendsOut
        };
    }
    const data: ActivityHistoryData = { version: 1, days: out };
    pruneOldDays(data, Date.now());
    return data;
}

function pruneOldDays(data: ActivityHistoryData, nowMs: number): void {
    const cutoffKey = getDateKey(nowMs - (MAX_DAYS - 1) * 86_400_000);
    for (const key of Object.keys(data.days)) {
        if (key < cutoffKey) {
            delete data.days[key];
        }
    }
}

function enforceRecordLimit<T>(
    record: Record<string, T>,
    maxEntries: number,
    scoreOf: (item: T) => number
): void {
    const keys = Object.keys(record);
    if (keys.length <= maxEntries) return;
    keys.sort((a, b) => scoreOf(record[b]) - scoreOf(record[a]));
    for (let i = maxEntries; i < keys.length; i++) {
        delete record[keys[i]];
    }
}

function getOrCreateBucket(data: ActivityHistoryData, dateKey: string): DailyActivityBucket {
    let bucket = data.days[dateKey];
    if (!bucket) {
        bucket = {
            date: dateKey,
            myGames: {},
            myArtists: {},
            myTracks: {},
            friends: {}
        };
        data.days[dateKey] = bucket;
    }
    return bucket;
}

function getOrCreateFriendRecord(bucket: DailyActivityBucket, userId: string): FriendDayRecord {
    let rec = bucket.friends[userId];
    if (!rec) {
        rec = { games: {}, artists: {}, tracks: {} };
        bucket.friends[userId] = rec;
    }
    return rec;
}

function scheduleSave(): void {
    dirty = true;
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushPendingSave();
    }, SAVE_DEBOUNCE_MS);
}

export async function flushPendingSave(): Promise<void> {
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    if (loadPromise) {
        await loadPromise;
    }
    if (!useActivityHistoryStore.getState().loaded) return;
    if (!dirty) return;
    dirty = false;
    try {
        const current = useActivityHistoryStore.getState().data;
        pruneOldDays(current, Date.now());
        await DataStore.set(STORAGE_KEY, current);
    } catch (err) {
        logger.warn("Failed to persist activity history", err);
    }
}

export function loadActivityHistory(): Promise<void> {
    if (useActivityHistoryStore.getState().loaded) return Promise.resolve();
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
        try {
            const raw = await DataStore.get<unknown>(STORAGE_KEY);
            if (useActivityHistoryStore.getState().loaded) return;
            const persisted = sanitizeData(raw);
            const current = useActivityHistoryStore.getState().data;
            const hadInMemoryData = Object.keys(current.days).length > 0;
            const merged = mergeHistoryData(persisted, current);
            pruneOldDays(merged, Date.now());
            useActivityHistoryStore.setState({
                data: merged,
                loaded: true,
                revision: useActivityHistoryStore.getState().revision + 1
            });
            if (hadInMemoryData) {
                scheduleSave();
            }
        } catch (err) {
            logger.warn("Failed to load activity history", err);
            useActivityHistoryStore.setState({ loaded: true });
        } finally {
            loadPromise = null;
        }
    })();

    return loadPromise;
}

function mergeGameRecord(target: Record<string, GameStatEntry>, source: Record<string, GameStatEntry>): void {
    for (const [k, s] of Object.entries(source)) {
        const existing = target[k];
        if (!existing) {
            target[k] = { ...s };
        } else {
            existing.minutes = roundMinutes(existing.minutes + s.minutes);
            existing.sessions += s.sessions;
            existing.lastPlayedAt = Math.max(existing.lastPlayedAt, s.lastPlayedAt);
        }
    }
}

function mergeArtistRecord(target: Record<string, SpotifyArtistStat>, source: Record<string, SpotifyArtistStat>): void {
    for (const [k, s] of Object.entries(source)) {
        const existing = target[k];
        if (!existing) {
            target[k] = { ...s };
        } else {
            existing.plays += s.plays;
            existing.minutes = roundMinutes(existing.minutes + s.minutes);
            existing.lastPlayedAt = Math.max(existing.lastPlayedAt, s.lastPlayedAt);
        }
    }
}

function mergeTrackRecord(target: Record<string, SpotifyTrackStat>, source: Record<string, SpotifyTrackStat>): void {
    for (const [k, s] of Object.entries(source)) {
        const existing = target[k];
        if (!existing) {
            target[k] = { ...s, artists: [...s.artists] };
        } else {
            existing.plays += s.plays;
            existing.minutes = roundMinutes(existing.minutes + s.minutes);
            existing.lastPlayedAt = Math.max(existing.lastPlayedAt, s.lastPlayedAt);
        }
    }
}

function mergeHistoryData(base: ActivityHistoryData, incoming: ActivityHistoryData): ActivityHistoryData {
    for (const [dateKey, inBucket] of Object.entries(incoming.days)) {
        const target = getOrCreateBucket(base, dateKey);
        mergeGameRecord(target.myGames, inBucket.myGames);
        mergeArtistRecord(target.myArtists, inBucket.myArtists);
        mergeTrackRecord(target.myTracks, inBucket.myTracks);
        for (const [uid, fRec] of Object.entries(inBucket.friends)) {
            const targetFriend = getOrCreateFriendRecord(target, uid);
            mergeGameRecord(targetFriend.games, fRec.games);
            mergeArtistRecord(targetFriend.artists, fRec.artists);
            mergeTrackRecord(targetFriend.tracks, fRec.tracks);
        }
    }
    return base;
}

export function recordGameActivity(
    who: string | "me",
    gameName: string,
    deltaMs: number,
    isNewSession: boolean,
    nowMs: number
): void {
    const trimmed = gameName.trim();
    if (!trimmed) return;
    const addMinutes = deltaMs > 0 ? deltaMs / 60_000 : 0;
    if (addMinutes <= 0 && !isNewSession) return;

    const state = useActivityHistoryStore.getState();
    const { data } = state;
    const dateKey = getDateKey(nowMs);
    const bucket = getOrCreateBucket(data, dateKey);
    const key = normalizeKey(trimmed);

    const targetMap = who === "me"
        ? bucket.myGames
        : getOrCreateFriendRecord(bucket, who).games;

    const existing = targetMap[key];
    if (existing) {
        existing.minutes = roundMinutes(existing.minutes + addMinutes);
        if (isNewSession) existing.sessions += 1;
        existing.lastPlayedAt = Math.max(existing.lastPlayedAt, nowMs);
    } else {
        targetMap[key] = {
            name: trimmed,
            minutes: roundMinutes(addMinutes),
            sessions: isNewSession ? 1 : 0,
            lastPlayedAt: nowMs
        };
    }

    if (who === "me") {
        enforceRecordLimit(bucket.myGames, MAX_MY_GAMES_PER_DAY, g => g.minutes + g.sessions * 0.5);
    } else {
        enforceRecordLimit(targetMap, MAX_FRIEND_GAMES_PER_DAY, g => g.minutes + g.sessions * 0.5);
        enforceRecordLimit(bucket.friends, MAX_FRIENDS_PER_DAY, friendScore);
    }

    pruneOldDays(data, nowMs);
    useActivityHistoryStore.setState({ revision: state.revision + 1 });
    scheduleSave();
}

function friendScore(rec: FriendDayRecord): number {
    let score = 0;
    for (const g of Object.values(rec.games)) score += g.minutes + g.sessions;
    for (const a of Object.values(rec.artists)) score += a.minutes + a.plays;
    return score;
}

export function recordSpotifyActivity(
    who: string | "me",
    trackName: string,
    artistRaw: string,
    deltaMs: number,
    isNewPlay: boolean,
    nowMs: number
): void {
    const cleanTrack = trackName.trim();
    const cleanArtist = artistRaw.trim();
    if (!cleanTrack || !cleanArtist) return;
    const addMinutes = deltaMs > 0 ? deltaMs / 60_000 : 0;
    if (addMinutes <= 0 && !isNewPlay) return;

    const artists = splitSpotifyArtists(cleanArtist);
    const state = useActivityHistoryStore.getState();
    const { data } = state;
    const dateKey = getDateKey(nowMs);
    const bucket = getOrCreateBucket(data, dateKey);

    const trackMap = who === "me"
        ? bucket.myTracks
        : getOrCreateFriendRecord(bucket, who).tracks;
    const artistMap = who === "me"
        ? bucket.myArtists
        : getOrCreateFriendRecord(bucket, who).artists;

    const trackKey = `${normalizeKey(cleanTrack)}::${normalizeKey(artists[0] ?? cleanArtist)}`;
    const existingTrack = trackMap[trackKey];
    if (existingTrack) {
        existingTrack.minutes = roundMinutes(existingTrack.minutes + addMinutes);
        if (isNewPlay) existingTrack.plays += 1;
        existingTrack.lastPlayedAt = Math.max(existingTrack.lastPlayedAt, nowMs);
    } else {
        trackMap[trackKey] = {
            track: cleanTrack,
            artist: artists.join(", "),
            artists,
            plays: isNewPlay ? 1 : 0,
            minutes: roundMinutes(addMinutes),
            lastPlayedAt: nowMs
        };
    }

    for (const artistName of artists) {
        const artistKey = normalizeKey(artistName);
        if (!artistKey) continue;
        const existingArtist = artistMap[artistKey];
        if (existingArtist) {
            existingArtist.minutes = roundMinutes(existingArtist.minutes + addMinutes);
            if (isNewPlay) existingArtist.plays += 1;
            existingArtist.lastPlayedAt = Math.max(existingArtist.lastPlayedAt, nowMs);
        } else {
            artistMap[artistKey] = {
                artist: artistName,
                plays: isNewPlay ? 1 : 0,
                minutes: roundMinutes(addMinutes),
                lastPlayedAt: nowMs
            };
        }
    }

    if (who === "me") {
        enforceRecordLimit(bucket.myTracks, MAX_MY_TRACKS_PER_DAY, tr => tr.plays * 3 + tr.minutes);
        enforceRecordLimit(bucket.myArtists, MAX_MY_ARTISTS_PER_DAY, ar => ar.plays * 3 + ar.minutes);
    } else {
        enforceRecordLimit(trackMap, MAX_FRIEND_TRACKS_PER_DAY, tr => tr.plays * 3 + tr.minutes);
        enforceRecordLimit(artistMap, MAX_FRIEND_ARTISTS_PER_DAY, ar => ar.plays * 3 + ar.minutes);
        enforceRecordLimit(bucket.friends, MAX_FRIENDS_PER_DAY, friendScore);
    }

    pruneOldDays(data, nowMs);
    useActivityHistoryStore.setState({ revision: state.revision + 1 });
    scheduleSave();
}

export async function clearActivityHistory(): Promise<void> {
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    dirty = false;
    const fresh = createEmptyData();
    useActivityHistoryStore.setState({
        data: fresh,
        loaded: true,
        revision: useActivityHistoryStore.getState().revision + 1
    });
    try {
        await DataStore.set(STORAGE_KEY, fresh);
    } catch (err) {
        logger.warn("Failed to clear activity history", err);
    }
}

export interface AggregatedGame {
    key: string;
    name: string;
    minutes: number;
    sessions: number;
    lastPlayedAt: number;
}

export interface DailyChartPoint {
    date: string;
    minutes: number;
}

export interface GroupGameStat {
    key: string;
    name: string;
    totalMinutes: number;
    friendCount: number;
    topFriendIds: string[];
}

export interface FriendGameLeaderboardRow {
    userId: string;
    totalMinutes: number;
    totalSessions: number;
    topGames: { name: string; minutes: number; }[];
}

export interface AggregatedArtist {
    key: string;
    artist: string;
    plays: number;
    minutes: number;
    lastPlayedAt: number;
}

export interface AggregatedTrack {
    key: string;
    track: string;
    artist: string;
    plays: number;
    minutes: number;
    lastPlayedAt: number;
}

export interface MusicTasteMatch {
    userId: string;
    matchPct: number;
    sharedArtists: string[];
    sharedTracks: string[];
    friendTopArtists: string[];
    friendTotalPlays: number;
    friendTotalMinutes: number;
}

export interface AggregatedActivityReport {
    myGames: AggregatedGame[];
    myTotalGameMinutes: number;
    myDailyGamePoints: DailyChartPoint[];
    groupTopGames: GroupGameStat[];
    friendsLeaderboard: FriendGameLeaderboardRow[];
    myTopArtists: AggregatedArtist[];
    myTopTracks: AggregatedTrack[];
    myTotalSpotifyMinutes: number;
    myTotalSpotifyPlays: number;
    musicMatches: MusicTasteMatch[];
    trackedDaysCount: number;
}

function getBucketRange(data: ActivityHistoryData, period: PeriodFilter, nowMs: number): DailyActivityBucket[] {
    const cutoffKey = period === "7d"
        ? getDateKey(nowMs - 6 * 86_400_000)
        : period === "30d"
            ? getDateKey(nowMs - 29 * 86_400_000)
            : null;
    const buckets: DailyActivityBucket[] = [];
    for (const [dateKey, bucket] of Object.entries(data.days)) {
        if (cutoffKey && dateKey < cutoffKey) continue;
        buckets.push(bucket);
    }
    buckets.sort((a, b) => a.date.localeCompare(b.date));
    return buckets;
}

function buildDailyPoints(
    data: ActivityHistoryData,
    period: PeriodFilter,
    nowMs: number
): DailyChartPoint[] {
    const spanDays = period === "7d" ? 7 : 30;
    const points: DailyChartPoint[] = [];
    for (let offset = spanDays - 1; offset >= 0; offset--) {
        const key = getDateKey(nowMs - offset * 86_400_000);
        const bucket = data.days[key];
        let total = 0;
        if (bucket) {
            for (const g of Object.values(bucket.myGames)) {
                total += g.minutes;
            }
        }
        points.push({ date: key, minutes: roundMinutes(total) });
    }
    return points;
}

function weightOfArtist(plays: number, minutes: number): number {
    return 1 + Math.log1p(Math.max(plays, 0) + Math.max(minutes, 0) / 3);
}

export function aggregateActivityHistory(
    data: ActivityHistoryData,
    period: PeriodFilter,
    nowMs: number,
    isExcludedFriend?: (userId: string) => boolean
): AggregatedActivityReport {
    const buckets = getBucketRange(data, period, nowMs);

    const myGamesMap = new Map<string, AggregatedGame>();
    const myArtistsMap = new Map<string, AggregatedArtist>();
    const myTracksMap = new Map<string, AggregatedTrack>();

    const groupGamesMap = new Map<string, { name: string; totalMinutes: number; byFriend: Map<string, number>; }>();
    const friendGamesMap = new Map<string, Map<string, { name: string; minutes: number; sessions: number; }>>();
    const friendArtistsMap = new Map<string, Map<string, { artist: string; plays: number; minutes: number; }>>();
    const friendTracksMap = new Map<string, Map<string, { track: string; artist: string; plays: number; minutes: number; }>>();

    for (const bucket of buckets) {
        for (const [k, g] of Object.entries(bucket.myGames)) {
            const cur = myGamesMap.get(k);
            if (cur) {
                cur.minutes += g.minutes;
                cur.sessions += g.sessions;
                cur.lastPlayedAt = Math.max(cur.lastPlayedAt, g.lastPlayedAt);
            } else {
                myGamesMap.set(k, { key: k, name: g.name, minutes: g.minutes, sessions: g.sessions, lastPlayedAt: g.lastPlayedAt });
            }
        }

        for (const [k, a] of Object.entries(bucket.myArtists)) {
            const cur = myArtistsMap.get(k);
            if (cur) {
                cur.plays += a.plays;
                cur.minutes += a.minutes;
                cur.lastPlayedAt = Math.max(cur.lastPlayedAt, a.lastPlayedAt);
            } else {
                myArtistsMap.set(k, { key: k, artist: a.artist, plays: a.plays, minutes: a.minutes, lastPlayedAt: a.lastPlayedAt });
            }
        }

        for (const [k, tr] of Object.entries(bucket.myTracks)) {
            const cur = myTracksMap.get(k);
            if (cur) {
                cur.plays += tr.plays;
                cur.minutes += tr.minutes;
                cur.lastPlayedAt = Math.max(cur.lastPlayedAt, tr.lastPlayedAt);
            } else {
                myTracksMap.set(k, { key: k, track: tr.track, artist: tr.artist, plays: tr.plays, minutes: tr.minutes, lastPlayedAt: tr.lastPlayedAt });
            }
        }

        for (const [uid, fRec] of Object.entries(bucket.friends)) {
            if (isExcludedFriend?.(uid)) continue;
            for (const [gk, g] of Object.entries(fRec.games)) {
                let grp = groupGamesMap.get(gk);
                if (!grp) {
                    grp = { name: g.name, totalMinutes: 0, byFriend: new Map() };
                    groupGamesMap.set(gk, grp);
                }
                grp.totalMinutes += g.minutes;
                grp.byFriend.set(uid, (grp.byFriend.get(uid) ?? 0) + g.minutes);

                let fGames = friendGamesMap.get(uid);
                if (!fGames) {
                    fGames = new Map();
                    friendGamesMap.set(uid, fGames);
                }
                const curG = fGames.get(gk);
                if (curG) {
                    curG.minutes += g.minutes;
                    curG.sessions += g.sessions;
                } else {
                    fGames.set(gk, { name: g.name, minutes: g.minutes, sessions: g.sessions });
                }
            }

            for (const [ak, a] of Object.entries(fRec.artists)) {
                let fArtists = friendArtistsMap.get(uid);
                if (!fArtists) {
                    fArtists = new Map();
                    friendArtistsMap.set(uid, fArtists);
                }
                const curA = fArtists.get(ak);
                if (curA) {
                    curA.plays += a.plays;
                    curA.minutes += a.minutes;
                } else {
                    fArtists.set(ak, { artist: a.artist, plays: a.plays, minutes: a.minutes });
                }
            }

            for (const [tk, tr] of Object.entries(fRec.tracks)) {
                let fTracks = friendTracksMap.get(uid);
                if (!fTracks) {
                    fTracks = new Map();
                    friendTracksMap.set(uid, fTracks);
                }
                const curT = fTracks.get(tk);
                if (curT) {
                    curT.plays += tr.plays;
                    curT.minutes += tr.minutes;
                } else {
                    fTracks.set(tk, { track: tr.track, artist: tr.artist, plays: tr.plays, minutes: tr.minutes });
                }
            }
        }
    }

    const myGames = Array.from(myGamesMap.values()).sort(
        (a, b) => b.minutes - a.minutes || b.sessions - a.sessions || b.lastPlayedAt - a.lastPlayedAt
    );
    const myTotalGameMinutes = myGames.reduce((sum, g) => sum + g.minutes, 0);

    const groupTopGames: GroupGameStat[] = Array.from(groupGamesMap.entries())
        .map(([key, item]) => {
            const topFriendIds = Array.from(item.byFriend.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([uid]) => uid);
            return {
                key,
                name: item.name,
                totalMinutes: item.totalMinutes,
                friendCount: item.byFriend.size,
                topFriendIds
            };
        })
        .sort((a, b) => b.totalMinutes - a.totalMinutes || b.friendCount - a.friendCount)
        .slice(0, 20);

    const friendsLeaderboard: FriendGameLeaderboardRow[] = Array.from(friendGamesMap.entries())
        .map(([userId, gamesMap]) => {
            const list = Array.from(gamesMap.values()).sort((a, b) => b.minutes - a.minutes);
            const totalMinutes = list.reduce((sum, g) => sum + g.minutes, 0);
            const totalSessions = list.reduce((sum, g) => sum + g.sessions, 0);
            return {
                userId,
                totalMinutes,
                totalSessions,
                topGames: list.slice(0, 3).map(g => ({ name: g.name, minutes: g.minutes }))
            };
        })
        .sort((a, b) => b.totalMinutes - a.totalMinutes || b.totalSessions - a.totalSessions)
        .slice(0, 30);

    const myTopArtists = Array.from(myArtistsMap.values()).sort(
        (a, b) => b.plays - a.plays || b.minutes - a.minutes
    );
    const myTopTracks = Array.from(myTracksMap.values()).sort(
        (a, b) => b.plays - a.plays || b.minutes - a.minutes
    );
    const myTotalSpotifyMinutes = myTopTracks.reduce((sum, tr) => sum + tr.minutes, 0);
    const myTotalSpotifyPlays = myTopTracks.reduce((sum, tr) => sum + tr.plays, 0);

    const musicMatches: MusicTasteMatch[] = [];
    for (const [userId, fArtists] of friendArtistsMap.entries()) {
        const fTracks = friendTracksMap.get(userId);
        let friendTotalPlays = 0;
        let friendTotalMinutes = 0;
        if (fTracks) {
            for (const tr of fTracks.values()) {
                friendTotalPlays += tr.plays;
                friendTotalMinutes += tr.minutes;
            }
        }
        const friendTopArtists = Array.from(fArtists.values())
            .sort((a, b) => b.plays - a.plays || b.minutes - a.minutes)
            .slice(0, 5)
            .map(a => a.artist);

        const sharedArtistPairs: { name: string; combinedWeight: number; }[] = [];
        let weightedMin = 0;
        let weightedMax = 0;
        const allArtistKeys = new Set<string>([...myArtistsMap.keys(), ...fArtists.keys()]);
        for (const ak of allArtistKeys) {
            const mine = myArtistsMap.get(ak);
            const theirs = fArtists.get(ak);
            const wA = mine ? weightOfArtist(mine.plays, mine.minutes) : 0;
            const wB = theirs ? weightOfArtist(theirs.plays, theirs.minutes) : 0;
            weightedMin += Math.min(wA, wB);
            weightedMax += Math.max(wA, wB);
            if (mine && theirs) {
                sharedArtistPairs.push({ name: mine.artist, combinedWeight: wA + wB });
            }
        }
        sharedArtistPairs.sort((a, b) => b.combinedWeight - a.combinedWeight);

        const sharedTracks: string[] = [];
        let sharedTrackCount = 0;
        let unionTrackCount = myTracksMap.size;
        if (fTracks) {
            for (const [tk, fTr] of fTracks.entries()) {
                if (myTracksMap.has(tk)) {
                    sharedTrackCount += 1;
                    if (sharedTracks.length < 5) {
                        sharedTracks.push(`${fTr.track} — ${fTr.artist}`);
                    }
                } else {
                    unionTrackCount += 1;
                }
            }
        }

        const artistScore = weightedMax > 0 ? weightedMin / weightedMax : 0;
        const trackScore = unionTrackCount > 0 ? sharedTrackCount / unionTrackCount : 0;
        const blended = myArtistsMap.size === 0
            ? 0
            : Math.min(1, artistScore * 0.8 + trackScore * 0.2 + (sharedArtistPairs.length > 0 ? Math.min(0.15, sharedArtistPairs.length * 0.03) : 0));

        musicMatches.push({
            userId,
            matchPct: Math.round(blended * 100),
            sharedArtists: sharedArtistPairs.map(p => p.name),
            sharedTracks,
            friendTopArtists,
            friendTotalPlays,
            friendTotalMinutes
        });
    }

    musicMatches.sort(
        (a, b) => b.matchPct - a.matchPct
            || b.sharedArtists.length - a.sharedArtists.length
            || b.friendTotalPlays - a.friendTotalPlays
    );

    return {
        myGames,
        myTotalGameMinutes,
        myDailyGamePoints: buildDailyPoints(data, period, nowMs),
        groupTopGames,
        friendsLeaderboard,
        myTopArtists: myTopArtists.slice(0, 25),
        myTopTracks: myTopTracks.slice(0, 25),
        myTotalSpotifyMinutes,
        myTotalSpotifyPlays,
        musicMatches: musicMatches.slice(0, 30),
        trackedDaysCount: buckets.length
    };
}
