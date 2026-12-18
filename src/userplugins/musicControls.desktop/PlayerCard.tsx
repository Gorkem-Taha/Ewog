import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import type { PluginNative } from "@utils/types";
import {
    showToast,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";

import { findActiveLyricIndex, type LyricLine, parseLrc } from "./lyrics";
import type {
    LyricsFetchResult,
    MprisLoopStatus,
    MprisPlayer,
    MprisPlaylistItem,
    MprisPollResult
} from "./native";
import {
    parseSpotifyContextInput,
    type SpotifyPlaylistItem,
    type SpotifyRepeat,
    SpotifyStore
} from "./spotifyStore";

export interface PlayerCardProps {
    showWhenPaused: boolean;
    preferSpotifyConnect: boolean;
    showVolume: boolean;
    showPlaylists: boolean;
    showLyrics: boolean;
}

interface UnifiedSource {
    id: string;
    kind: "spotify" | "mpris";
    label: string;
    isPlaying: boolean;
    title: string;
    artist: string;
    album: string;
    artUrl: string;
    openUrl: string;
    trackKey: string;
    durationMs: number;
    positionMs: number;
    volumePct: number; // 0..100, -1 if unsupported
    shuffle: boolean;
    canShuffle: boolean;
    repeat: SpotifyRepeat;
    canRepeat: boolean;
    canGoNext: boolean;
    canGoPrevious: boolean;
    canSeek: boolean;
    supportsPlaylists: boolean;
    busName?: string;
    trackId?: string;
}

interface PinnedPlaylist {
    uri: string;
    url: string;
    name: string;
}

interface LyricsEntry {
    mode: "synced" | "plain" | "instrumental" | "not_found" | "error";
    syncedLines: LyricLine[];
    plainLines: string[];
    error?: string;
    trackName?: string;
    artistName?: string;
}

const PINNED_STORAGE_KEY = "EMuzikKontrol_pinnedPlaylists_v1";
const EMPTY_POLL: MprisPollResult = { available: false, players: [], active: null };
const EMPTY_LYRIC_LINES: LyricLine[] = [];
const MAX_LOCAL_LYRICS_CACHE = 64;

function buildLyricsEntry(res: LyricsFetchResult): LyricsEntry {
    if (!res.ok) {
        return {
            mode: "error",
            syncedLines: EMPTY_LYRIC_LINES,
            plainLines: [],
            error: res.error || t("Could not fetch lyrics.", "Şarkı sözleri alınamadı.")
        };
    }

    if (res.syncedLyrics) {
        const parsed = parseLrc(res.syncedLyrics);
        if (parsed.length > 0) {
            return {
                mode: "synced",
                syncedLines: parsed,
                plainLines: [],
                trackName: res.trackName,
                artistName: res.artistName
            };
        }
    }

    if (res.plainLyrics) {
        const lines = res.plainLyrics.split(/\r?\n/);
        return {
            mode: "plain",
            syncedLines: EMPTY_LYRIC_LINES,
            plainLines: lines,
            trackName: res.trackName,
            artistName: res.artistName
        };
    }

    if (res.instrumental) {
        return {
            mode: "instrumental",
            syncedLines: EMPTY_LYRIC_LINES,
            plainLines: [],
            trackName: res.trackName,
            artistName: res.artistName
        };
    }

    return {
        mode: "not_found",
        syncedLines: EMPTY_LYRIC_LINES,
        plainLines: []
    };
}

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return typeof EwogNative !== "undefined"
        ? EwogNative.pluginHelpers?.MusicControls as PluginNative<typeof import("./native")> | undefined
        : undefined;
}

function isMprisSpotify(player: MprisPlayer): boolean {
    return player.busName.toLowerCase().includes("spotify")
        || player.identity.toLowerCase().includes("spotify");
}

function mprisLoopToRepeat(loop: MprisLoopStatus): SpotifyRepeat {
    if (loop === "Track") return "track";
    if (loop === "Playlist") return "context";
    return "off";
}

function nextRepeatState(current: SpotifyRepeat): SpotifyRepeat {
    if (current === "off") return "context";
    if (current === "context") return "track";
    return "off";
}

function repeatToMprisLoop(state: SpotifyRepeat): MprisLoopStatus {
    if (state === "track") return "Track";
    if (state === "context") return "Playlist";
    return "None";
}

function formatTime(ms: number): string {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const secStr = secs < 10 ? `0${secs}` : String(secs);
    if (hours > 0) {
        const minStr = mins < 10 ? `0${mins}` : String(mins);
        return `${hours}:${minStr}:${secStr}`;
    }
    return `${mins}:${secStr}`;
}

function isSafeExternalUrl(url: string): boolean {
    return url.startsWith("https://") || url.startsWith("http://") || url.startsWith("spotify:");
}

function openExternalSafe(url: string) {
    if (!isSafeExternalUrl(url)) return;
    EwogNative.native.openExternal(url);
}

/* Inline crisp SVG glyphs (zero React.* calls at module scope) */
function IconNote() {
    return (
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M12 3v10.55a4 4 0 1 0 2 3.45V7h4V3h-6z" />
        </svg>
    );
}

function IconPlay() {
    return (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M8 6.82v10.36c0 .79.87 1.27 1.54.84l8.14-5.18c.62-.39.62-1.29 0-1.69L9.54 5.98C8.87 5.55 8 6.03 8 6.82z" />
        </svg>
    );
}

function IconPause() {
    return (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M8 19c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2s-2 .9-2 2v10c0 1.1.9 2 2 2zm6-12v10c0 1.1.9 2 2 2s2-.9 2-2V7c0-1.1-.9-2-2-2s-2 .9-2 2z" />
        </svg>
    );
}

function IconPrev() {
    return (
        <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
            <path d="M7 6c.55 0 1 .45 1 1v10c0 .55-.45 1-1 1s-1-.45-1-1V7c0-.55.45-1 1-1zm3.66 6.82 5.77 4.07c.66.47 1.58-.01 1.58-.82V7.93c0-.81-.91-1.28-1.58-.82l-5.77 4.07c-.57.4-.57 1.24 0 1.64z" />
        </svg>
    );
}

function IconNext() {
    return (
        <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
            <path d="M7.58 16.89 13.35 12.82c.56-.4.56-1.24 0-1.63L7.58 7.11C6.91 6.65 6 7.12 6 7.93v8.14c0 .81.91 1.28 1.58.82zM16 7v10c0 .55.45 1 1 1s1-.45 1-1V7c0-.55-.45-1-1-1s-1 .45-1 1z" />
        </svg>
    );
}

function IconShuffle() {
    return (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M10.59 9.17 6.12 4.7a1 1 0 0 0-1.41 1.41l4.46 4.46 1.42-1.4zm4.76-4.32 1.19 1.19L4.7 17.88a1 1 0 1 0 1.41 1.41L17.96 7.46l1.19 1.19c.31.31.85.09.85-.36V4.5a.5.5 0 0 0-.5-.5h-3.79c-.45 0-.67.54-.36.85zm-.52 8.56-1.41 1.41 3.13 3.13-1.2 1.2c-.31.31-.09.85.36.85h3.79a.5.5 0 0 0 .5-.5v-3.79c0-.45-.54-.67-.85-.35l-1.19 1.19-3.13-3.14z" />
        </svg>
    );
}

function IconRepeat({ one }: { one?: boolean; }) {
    return (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M7 7h10v1.79c0 .45.54.67.85.35l2.79-2.79c.2-.2.2-.51 0-.71l-2.79-2.79c-.31-.31-.85-.09-.85.36V5H6c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1s1-.45 1-1V7zm10 10H7v-1.79c0-.45-.54-.67-.85-.35l-2.79 2.79c-.2.2-.2.51 0 .71l2.79 2.79c.31.31.85.09.85-.36V19h11c.55 0 1-.45 1-1v-4c0-.55-.45-1-1-1s-1 .45-1 1v3z" />
            {one && <text x="12" y="15" textAnchor="middle" fontSize="8.5" fontWeight="700">1</text>}
        </svg>
    );
}

function IconVolume({ pct }: { pct: number; }) {
    if (pct <= 0) {
        return (
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z" />
            </svg>
        );
    }
    if (pct < 50) {
        return (
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M5 9v6h4l5 5V4L9 9H5zm11.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" />
            </svg>
        );
    }
    return (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
        </svg>
    );
}

function IconPlaylist() {
    return (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
            <path d="M3 10h11v2H3v-2zm0-4h11v2H3V6zm0 8h7v2H3v-2zm13-1v8l6-4-6-4z" />
        </svg>
    );
}

function IconRefresh() {
    return (
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
        </svg>
    );
}

function IconChevron() {
    return (
        <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true">
            <path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z" />
        </svg>
    );
}

function IconClose() {
    return (
        <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7A1 1 0 1 0 5.7 7.11L10.59 12 5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z" />
        </svg>
    );
}

function IconLyrics() {
    return <span className="ewog-mk-lyrics-glyph" aria-hidden="true">♪</span>;
}

export function MusicPlayerCard({
    showWhenPaused,
    preferSpotifyConnect,
    showVolume,
    showPlaylists,
    showLyrics
}: PlayerCardProps) {
    const lang = useEwogLanguage();
    // Subscribe to Discord's Spotify Connect store
    const [spTrack, spPlaying, spRepeat, spShuffle, spVolume, spPos] = useStateFromStores(
        [SpotifyStore],
        () => [
            SpotifyStore.track,
            SpotifyStore.isPlaying,
            SpotifyStore.repeat,
            SpotifyStore.shuffle,
            SpotifyStore.volume,
            SpotifyStore.position
        ]
    );

    const [mprisState, setMprisState] = useState<MprisPollResult>(EMPTY_POLL);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [brokenArtUrl, setBrokenArtUrl] = useState<string>("");

    // Temporary interactive popouts (only one open at a time, close on outside click / Esc)
    const [openPopout, setOpenPopout] = useState<"none" | "playlists" | "volume" | "players">("none");
    // Persistent lyrics panel (stays open across outside clicks & Esc until explicitly closed)
    const [lyricsOpen, setLyricsOpen] = useState(false);

    // Lyrics state + local in-memory cache so toggling closed/open never refetches
    const [lyricsEntry, setLyricsEntry] = useState<LyricsEntry | null>(null);
    const [lyricsLoading, setLyricsLoading] = useState(false);
    const [lyricsRefreshTick, setLyricsRefreshTick] = useState(0);
    const lyricsCacheRef = useRef<Map<string, LyricsEntry>>(new Map());
    const lyricsReqIdRef = useRef(0);
    const forceLyricsRefreshRef = useRef(false);
    const activeLyricRef = useRef<HTMLButtonElement | null>(null);

    // Local interpolated seek position
    const [localPosMs, setLocalPosMs] = useState(0);
    const [draggingPosMs, setDraggingPosMs] = useState<number | null>(null);
    const seekBarRef = useRef<HTMLDivElement | null>(null);

    // Local smooth volume slider state
    const [draftVolume, setDraftVolume] = useState<number | null>(null);
    const lastVolSentRef = useRef<number>(0);
    const prevNonZeroVolRef = useRef<number>(75);

    // Playlists state
    const [playlistQuery, setPlaylistQuery] = useState("");
    const [playlistLoading, setPlaylistLoading] = useState(false);
    const [playlistNotice, setPlaylistNotice] = useState<string>("");
    const [spotifyPlaylists, setSpotifyPlaylists] = useState<SpotifyPlaylistItem[]>([]);
    const [mprisPlaylists, setMprisPlaylists] = useState<MprisPlaylistItem[]>([]);
    const [pinnedPlaylists, setPinnedPlaylists] = useState<PinnedPlaylist[]>([]);
    const [showPinForm, setShowPinForm] = useState(false);
    const [pinUrlInput, setPinUrlInput] = useState("");
    const [pinNameInput, setPinNameInput] = useState("");

    const rootRef = useRef<HTMLDivElement | null>(null);
    const selectedIdRef = useRef<string | null>(selectedId);
    selectedIdRef.current = selectedId;

    const [isPageVisible, setIsPageVisible] = useState(() => !document.hidden);
    const spPlayingRef = useRef(spPlaying);
    spPlayingRef.current = spPlaying;
    const isAnyPlayingRef = useRef(false);
    isAnyPlayingRef.current = Boolean(spPlaying || mprisState.players.some(p => p.status === "Playing"));

    const triggerPollRef = useRef<(delayMs?: number) => void>(() => {});

    // Track document visibility so seek interpolation stops completely while hidden
    useEffect(() => {
        const onVisibilityChange = () => {
            setIsPageVisible(!document.hidden);
        };
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => document.removeEventListener("visibilitychange", onVisibilityChange);
    }, []);

    // Load persisted pinned playlists once
    useEffect(() => {
        let mounted = true;
        void DataStore.get<PinnedPlaylist[]>(PINNED_STORAGE_KEY).then(saved => {
            if (!mounted || !Array.isArray(saved)) return;
            const valid = saved.filter(
                (p): p is PinnedPlaylist => Boolean(p && typeof p.uri === "string" && typeof p.name === "string")
            );
            setPinnedPlaylists(valid);
        }).catch(() => {});
        return () => { mounted = false; };
    }, []);

    // Adaptive MPRIS2 / Windows GSMTC polling loop
    useEffect(() => {
        const native = getNative();
        if (!native) return;

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let inFlight = false;

        const clearTimer = () => {
            if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
            }
        };

        const scheduleNext = (delayMs?: number) => {
            if (cancelled) return;
            clearTimer();
            if (document.hidden && !isAnyPlayingRef.current) return;
            const wait = delayMs ?? (document.hidden ? 6000 : 2000);
            timer = setTimeout(() => {
                timer = undefined;
                void pollNow();
            }, wait);
        };

        const pollNow = async () => {
            if (cancelled || inFlight) return;
            if (document.hidden && !isAnyPlayingRef.current) return;
            inFlight = true;
            try {
                const pref = selectedIdRef.current && selectedIdRef.current !== "spotify-connect"
                    ? selectedIdRef.current
                    : undefined;
                const result = await native.pollState(pref);
                if (!cancelled) {
                    const mprisPlaying = result.players.some(p => p.status === "Playing");
                    isAnyPlayingRef.current = Boolean(spPlayingRef.current || mprisPlaying);
                    setMprisState(result);
                }
            } catch {
                // Keep last known state or silently ignore transient native errors
            } finally {
                inFlight = false;
                scheduleNext();
            }
        };

        triggerPollRef.current = (delayMs = 250) => {
            scheduleNext(delayMs);
        };

        const onVisibility = () => {
            if (document.hidden) {
                if (!isAnyPlayingRef.current) clearTimer();
                return;
            }
            clearTimer();
            if (inFlight) {
                scheduleNext(150);
            } else {
                void pollNow();
            }
        };

        document.addEventListener("visibilitychange", onVisibility);
        if (!document.hidden || isAnyPlayingRef.current) {
            void pollNow();
        }

        return () => {
            cancelled = true;
            clearTimer();
            document.removeEventListener("visibilitychange", onVisibility);
            triggerPollRef.current = () => {};
        };
    }, []);

    // Build unified deduplicated sources list
    const sources = useMemo<UnifiedSource[]>(() => {
        const list: UnifiedSource[] = [];
        const hasSpotifyTrack = Boolean(spTrack && spTrack.name);
        const hasMprisSpotify = mprisState.players.some(isMprisSpotify);

        const includeSpotifyConnect = hasSpotifyTrack && (preferSpotifyConnect || !hasMprisSpotify);

        if (includeSpotifyConnect && spTrack) {
            const artistStr = Array.isArray(spTrack.artists)
                ? spTrack.artists.map(a => a.name).filter(Boolean).join(", ")
                : "";
            list.push({
                id: "spotify-connect",
                kind: "spotify",
                label: "Spotify",
                isPlaying: spPlaying,
                title: spTrack.name || "",
                artist: artistStr,
                album: spTrack.album?.name || "",
                artUrl: spTrack.album?.image?.url || "",
                openUrl: spTrack.id ? `https://open.spotify.com/track/${spTrack.id}` : "https://open.spotify.com",
                trackKey: `sp:${spTrack.id || spTrack.name}`,
                durationMs: spTrack.duration || 0,
                positionMs: spPos || 0,
                volumePct: typeof spVolume === "number" ? Math.max(0, Math.min(100, Math.round(spVolume))) : 100,
                shuffle: spShuffle,
                canShuffle: true,
                repeat: spRepeat,
                canRepeat: true,
                canGoNext: true,
                canGoPrevious: true,
                canSeek: Boolean(spTrack.duration > 0),
                supportsPlaylists: true
            });
        }

        for (const p of mprisState.players) {
            // Deduplicate Spotify when Spotify Connect is active and preferred
            if (includeSpotifyConnect && isMprisSpotify(p)) continue;
            if (!p.title && !p.artist && p.status === "Stopped") continue;

            list.push({
                id: p.busName,
                kind: "mpris",
                label: p.label,
                isPlaying: p.status === "Playing",
                title: p.title,
                artist: p.artist,
                album: p.album,
                artUrl: p.artUrl,
                openUrl: isSafeExternalUrl(p.url) ? p.url : (isMprisSpotify(p) ? "https://open.spotify.com" : ""),
                trackKey: `mpris:${p.busName}:${p.trackId || p.title}`,
                durationMs: p.lengthUs > 0 ? Math.round(p.lengthUs / 1000) : 0,
                positionMs: p.positionUs > 0 ? Math.round(p.positionUs / 1000) : 0,
                volumePct: p.volume >= 0 ? Math.round(p.volume * 100) : -1,
                shuffle: p.shuffle,
                canShuffle: p.hasShuffle && p.canControl,
                repeat: mprisLoopToRepeat(p.loopStatus),
                canRepeat: p.hasLoopStatus && p.canControl,
                canGoNext: p.canGoNext,
                canGoPrevious: p.canGoPrevious,
                canSeek: p.canSeek && p.lengthUs > 0,
                supportsPlaylists: p.supportsPlaylists,
                busName: p.busName,
                trackId: p.trackId
            });
        }

        return list;
    }, [spTrack, spPlaying, spRepeat, spShuffle, spVolume, spPos, mprisState.players, preferSpotifyConnect]);

    // Pick the active source
    const active = useMemo<UnifiedSource | null>(() => {
        if (sources.length === 0) return null;
        if (selectedId) {
            const chosen = sources.find(s => s.id === selectedId);
            if (chosen) return chosen;
        }
        const playing = sources.find(s => s.isPlaying);
        if (playing) return playing;
        const withTitle = sources.find(s => s.title.length > 0);
        return withTitle ?? sources[0];
    }, [sources, selectedId]);

    // Sync local seek position with source snapshot
    useEffect(() => {
        if (!active || draggingPosMs !== null) return;
        setLocalPosMs(active.positionMs);
    }, [active?.trackKey, active?.positionMs, active?.isPlaying, draggingPosMs]);

    // Smooth local seek interpolation while playing (zero D-Bus calls!)
    // Uses 300ms ticks ONLY while lyrics panel is visibly open & playing for snappy karaoke sync; 1000ms otherwise.
    const hasTempPopout = (openPopout === "players" && sources.length > 1)
        || (openPopout === "volume" && showVolume && Boolean(active && active.volumePct >= 0))
        || (openPopout === "playlists" && showPlaylists);
    const isLyricsEnabled = lyricsOpen && showLyrics;
    const isLyricsVisible = isLyricsEnabled && !hasTempPopout;
    useEffect(() => {
        if (!isPageVisible || !active || !active.isPlaying || draggingPosMs !== null) return;
        if (active.durationMs <= 0 && !isLyricsVisible) return;

        const tickMs = isLyricsVisible ? 300 : 1000;
        let lastTick = Date.now();
        const id = setInterval(() => {
            if (document.hidden) return;
            const now = Date.now();
            const delta = Math.max(0, now - lastTick);
            lastTick = now;
            setLocalPosMs(prev => {
                const next = prev + delta;
                return active.durationMs > 0 ? Math.min(active.durationMs, next) : next;
            });
        }, tickMs);
        return () => clearInterval(id);
    }, [isPageVisible, active?.id, active?.isPlaying, active?.durationMs, draggingPosMs, isLyricsVisible]);

    // Track key for deduplicated lyrics fetching & caching
    const lyricsTrackKey = active && (active.title || active.artist)
        ? `${active.title.trim().toLowerCase()}::${active.artist.trim().toLowerCase()}`
        : "";

    const handleRefreshLyrics = useCallback(() => {
        if (lyricsTrackKey) {
            lyricsCacheRef.current.delete(lyricsTrackKey);
        }
        forceLyricsRefreshRef.current = true;
        setLyricsRefreshTick(t => t + 1);
    }, [lyricsTrackKey]);

    // Automatically fetch lyrics when lyrics panel is open (debounced & cached in memory)
    useEffect(() => {
        if (!isLyricsEnabled || !active || !lyricsTrackKey) return;

        const forceRefresh = forceLyricsRefreshRef.current;
        forceLyricsRefreshRef.current = false;

        if (!forceRefresh) {
            const cached = lyricsCacheRef.current.get(lyricsTrackKey);
            if (cached) {
                lyricsCacheRef.current.delete(lyricsTrackKey);
                lyricsCacheRef.current.set(lyricsTrackKey, cached);
                setLyricsEntry(cached);
                setLyricsLoading(false);
                return;
            }
        }

        const native = getNative();
        if (!native?.fetchLyrics) {
            setLyricsEntry({
                mode: "error",
                syncedLines: EMPTY_LYRIC_LINES,
                plainLines: [],
                error: t("Lyrics are only available on the desktop client.", "Şarkı sözleri yalnızca masaüstü istemcisinde kullanılabilir.")
            });
            setLyricsLoading(false);
            return;
        }

        let cancelled = false;
        const reqId = ++lyricsReqIdRef.current;
        const titleSnapshot = active.title;
        const artistSnapshot = active.artist;
        const albumSnapshot = active.album || undefined;
        const durationSec = active.durationMs > 0 ? Math.round(active.durationMs / 1000) : undefined;

        setLyricsLoading(true);
        setLyricsEntry(null);

        const debounceMs = forceRefresh ? 0 : 160;
        const timer = setTimeout(() => {
            void native.fetchLyrics(titleSnapshot, artistSnapshot, albumSnapshot, durationSec, forceRefresh)
                .then(res => {
                    if (cancelled || reqId !== lyricsReqIdRef.current) return;
                    const entry = buildLyricsEntry(res);
                    if (entry.mode !== "error") {
                        const cache = lyricsCacheRef.current;
                        if (cache.has(lyricsTrackKey)) cache.delete(lyricsTrackKey);
                        cache.set(lyricsTrackKey, entry);
                        if (cache.size > MAX_LOCAL_LYRICS_CACHE) {
                            const oldest = cache.keys().next().value;
                            if (oldest !== undefined) cache.delete(oldest);
                        }
                    }
                    setLyricsEntry(entry);
                    setLyricsLoading(false);
                })
                .catch(() => {
                    if (cancelled || reqId !== lyricsReqIdRef.current) return;
                    setLyricsEntry({
                        mode: "error",
                        syncedLines: EMPTY_LYRIC_LINES,
                        plainLines: [],
                        error: t("An error occurred while fetching lyrics.", "Şarkı sözleri alınırken bir hata oluştu.")
                    });
                    setLyricsLoading(false);
                });
        }, debounceMs);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [isLyricsEnabled, lyricsTrackKey, lyricsRefreshTick]);

    const displayedPosMs = draggingPosMs ?? localPosMs;
    const syncedLines = lyricsEntry?.mode === "synced" ? lyricsEntry.syncedLines : EMPTY_LYRIC_LINES;
    const activeLyricIdx = useMemo(
        () => (isLyricsVisible && syncedLines.length > 0 ? findActiveLyricIndex(syncedLines, displayedPosMs) : -1),
        [isLyricsVisible, syncedLines, displayedPosMs]
    );

    // Auto-scroll active lyric line smoothly into center view ONLY when activeLyricIdx changes
    useEffect(() => {
        if (!isLyricsVisible || activeLyricIdx < 0) return;
        activeLyricRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, [activeLyricIdx, isLyricsVisible, lyricsTrackKey, lyricsEntry]);

    // Remember last non-zero volume for mute toggle
    useEffect(() => {
        if (active && active.volumePct > 0) {
            prevNonZeroVolRef.current = active.volumePct;
        }
    }, [active?.volumePct]);

    // Close temporary popouts on outside click or Escape key (never closes persistent lyrics panel)
    useEffect(() => {
        if (openPopout === "none") return;

        const onPointerDown = (e: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
                setOpenPopout("none");
            }
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") setOpenPopout("none");
        };

        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [openPopout]);

    // Load playlists when popout opens or user clicks refresh
    const loadPlaylists = useCallback(async () => {
        if (!active) return;
        setPlaylistLoading(true);
        setPlaylistNotice("");

        const useSpotifyApi = active.kind === "spotify"
            || (active.label === "Spotify" && SpotifyStore.hasActiveSession());

        if (useSpotifyApi) {
            setMprisPlaylists([]);
            const res = await SpotifyStore.getPlaylists();
            if (res.ok) {
                setSpotifyPlaylists(res.items);
                if (res.items.length === 0) {
                    setPlaylistNotice(t("No saved playlists found on your account.", "Hesabında kayıtlı çalma listesi bulunamadı."));
                }
            } else {
                setSpotifyPlaylists([]);
                setPlaylistNotice(res.error);
            }
            setPlaylistLoading(false);
            return;
        }

        if (active.kind === "mpris" && active.busName && active.supportsPlaylists) {
            setSpotifyPlaylists([]);
            const native = getNative();
            if (native) {
                const items = await native.getPlaylists(active.busName).catch(() => []);
                setMprisPlaylists(items);
                if (items.length === 0) {
                    setPlaylistNotice(t("No listable playlists found in this player.", "Oynatıcıda listelenebilir çalma listesi bulunamadı."));
                }
            }
            setPlaylistLoading(false);
            return;
        }

        setSpotifyPlaylists([]);
        setMprisPlaylists([]);
        setPlaylistNotice(t(
            `${active.label} does not support direct playlist switching. If Spotify is connected, you can launch pinned playlists below.`,
            `${active.label} doğrudan çalma listesi geçişini desteklemiyor. Spotify bağlıysa aşağıdan sabitli listelerini başlatabilirsin.`
        ));
        setPlaylistLoading(false);
    }, [active]);

    useEffect(() => {
        if (openPopout === "playlists") {
            void loadPlaylists();
        }
    }, [openPopout, active?.id]);

    // Transport action handlers
    const handlePlayPause = useCallback(() => {
        if (!active) return;
        if (active.kind === "spotify") {
            void SpotifyStore.playPause();
        } else if (active.busName) {
            void getNative()?.control(active.busName, "PlayPause");
            triggerPollRef.current(250);
        }
    }, [active]);

    const handlePrev = useCallback(() => {
        if (!active || !active.canGoPrevious) return;
        if (active.kind === "spotify") {
            void SpotifyStore.prev();
        } else if (active.busName) {
            void getNative()?.control(active.busName, "Previous");
            triggerPollRef.current(250);
        }
    }, [active]);

    const handleNext = useCallback(() => {
        if (!active || !active.canGoNext) return;
        if (active.kind === "spotify") {
            void SpotifyStore.next();
        } else if (active.busName) {
            void getNative()?.control(active.busName, "Next");
            triggerPollRef.current(250);
        }
    }, [active]);

    const handleShuffle = useCallback(() => {
        if (!active || !active.canShuffle) return;
        const nextVal = !active.shuffle;
        if (active.kind === "spotify") {
            void SpotifyStore.setShuffle(nextVal);
        } else if (active.busName) {
            void getNative()?.setShuffle(active.busName, nextVal);
            triggerPollRef.current(250);
        }
    }, [active]);

    const handleRepeat = useCallback(() => {
        if (!active || !active.canRepeat) return;
        const nextVal = nextRepeatState(active.repeat);
        if (active.kind === "spotify") {
            void SpotifyStore.setRepeat(nextVal);
        } else if (active.busName) {
            void getNative()?.setLoopStatus(active.busName, repeatToMprisLoop(nextVal));
            triggerPollRef.current(250);
        }
    }, [active]);

    const commitSeek = useCallback((targetMs: number) => {
        if (!active || !active.canSeek || active.durationMs <= 0) return;
        const clamped = Math.max(0, Math.min(active.durationMs, Math.round(targetMs)));
        setLocalPosMs(clamped);
        if (active.kind === "spotify") {
            void SpotifyStore.seek(clamped);
        } else if (active.busName) {
            void getNative()?.setPosition(
                active.busName,
                active.trackId || "",
                clamped * 1000,
                active.positionMs * 1000
            );
            triggerPollRef.current(300);
        }
    }, [active]);

    const commitVolume = useCallback((pct: number, force = false) => {
        if (!active || active.volumePct < 0) return;
        const now = Date.now();
        if (!force && now - lastVolSentRef.current < 120) return;
        lastVolSentRef.current = now;
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (active.kind === "spotify") {
            void SpotifyStore.setVolume(clamped);
        } else if (active.busName) {
            void getNative()?.setVolume(active.busName, clamped / 100);
            if (force) triggerPollRef.current(250);
        }
    }, [active]);

    // Seek bar pointer handling (click + smooth drag)
    const calcSeekMs = (clientX: number): number => {
        const el = seekBarRef.current;
        if (!el || !active || active.durationMs <= 0) return 0;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        return Math.round(ratio * active.durationMs);
    };

    const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!active || !active.canSeek || active.durationMs <= 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const target = calcSeekMs(e.clientX);
        setDraggingPosMs(target);
    };

    const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (draggingPosMs === null) return;
        setDraggingPosMs(calcSeekMs(e.clientX));
    };

    const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (draggingPosMs === null) return;
        const target = calcSeekMs(e.clientX);
        setDraggingPosMs(null);
        commitSeek(target);
    };

    // Playlist activation helpers
    const handlePlaySpotifyContext = async (uri: string, name: string, fallbackUrl?: string) => {
        if (!SpotifyStore.hasActiveSession()) {
            if (fallbackUrl) {
                openExternalSafe(fallbackUrl);
                showToast({ text: t(`Opening in Spotify: ${name}`, `Spotify'da açılıyor: ${name}`, lang) });
                setOpenPopout("none");
            } else {
                showToast({ text: t("No active Spotify session found.", "Aktif Spotify oturumu bulunamadı.", lang), variant: "critical" });
            }
            return;
        }
        const res = await SpotifyStore.playPlaylist(uri);
        if (res.ok) {
            showToast({ text: t(`Switched playlist: ${name}`, `Çalma listesi değiştirildi: ${name}`, lang), variant: "success" });
            setOpenPopout("none");
            triggerPollRef.current(350);
        } else {
            showToast({ text: res.error || t("Could not start playlist.", "Çalma listesi başlatılamadı.", lang), variant: "critical" });
        }
    };

    const handlePlayMprisPlaylist = async (item: MprisPlaylistItem) => {
        if (!active?.busName) return;
        const ok = await getNative()?.activatePlaylist(active.busName, item.id);
        if (ok) {
            showToast({ text: t(`Switched playlist: ${item.name}`, `Çalma listesi değiştirildi: ${item.name}`, lang), variant: "success" });
            setOpenPopout("none");
            triggerPollRef.current(350);
        } else {
            showToast({ text: t("Could not start playlist.", "Çalma listesi başlatılamadı.", lang), variant: "critical" });
        }
    };

    const handleAddPinned = () => {
        const parsed = parseSpotifyContextInput(pinUrlInput);
        if (!parsed) {
            showToast({
                text: t("Paste a valid Spotify playlist or album link.", "Geçerli bir Spotify çalma listesi veya albüm bağlantısı yapıştır.", lang),
                variant: "critical"
            });
            return;
        }
        const label = pinNameInput.trim() || parsed.fallbackName;
        const next: PinnedPlaylist[] = [
            { uri: parsed.uri, url: parsed.url, name: label },
            ...pinnedPlaylists.filter(p => p.uri !== parsed.uri)
        ].slice(0, 20);
        setPinnedPlaylists(next);
        void DataStore.set(PINNED_STORAGE_KEY, next).catch(() => {});
        setPinUrlInput("");
        setPinNameInput("");
        setShowPinForm(false);
        showToast({ text: t(`Pinned: ${label}`, `Sabitlendi: ${label}`, lang), variant: "success" });
    };

    const handleRemovePinned = (uri: string) => {
        const next = pinnedPlaylists.filter(p => p.uri !== uri);
        setPinnedPlaylists(next);
        void DataStore.set(PINNED_STORAGE_KEY, next).catch(() => {});
    };

    // Hide cleanly (0px) when nothing is playing or paused & hidden
    if (!active || (!active.title && !active.artist)) return null;
    if (!showWhenPaused && !active.isPlaying) return null;

    const progressPct = active.durationMs > 0
        ? Math.max(0, Math.min(100, (displayedPosMs / active.durationMs) * 100))
        : 0;
    const shownArt = active.artUrl && active.artUrl !== brokenArtUrl ? active.artUrl : "";
    const currentVolume = draftVolume ?? (active.volumePct >= 0 ? active.volumePct : 100);
    const hasVolume = showVolume && active.volumePct >= 0;

    const q = playlistQuery.trim().toLowerCase();
    const filteredSpotify = q
        ? spotifyPlaylists.filter(p => p.name.toLowerCase().includes(q) || p.owner.toLowerCase().includes(q))
        : spotifyPlaylists;
    const filteredMpris = q
        ? mprisPlaylists.filter(p => p.name.toLowerCase().includes(q))
        : mprisPlaylists;
    const filteredPinned = q
        ? pinnedPlaylists.filter(p => p.name.toLowerCase().includes(q))
        : pinnedPlaylists;

    const repeatTooltip = active.repeat === "track"
        ? t("Repeat: Track", "Tekrar: Tek Parça", lang)
        : active.repeat === "context"
            ? t("Repeat: Playlist", "Tekrar: Liste", lang)
            : t("Repeat: Off", "Tekrar: Kapalı", lang);

    const trackTooltip = [active.title, active.artist, active.album].filter(Boolean).join(" — ");

    return (
        <div className="ewog-mk-wrap" ref={rootRef}>
            {/* Player Switcher Popout */}
            {openPopout === "players" && sources.length > 1 && (
                <div className="ewog-mk-player-menu" role="menu" aria-label={t("Select Media Player", "Medya Oynatıcı Seç", lang)}>
                    <div className="ewog-mk-menu-title">{t("Active Players", "Aktif Oynatıcılar", lang)}</div>
                    {sources.map(src => (
                        <button
                            key={src.id}
                            type="button"
                            className={`ewog-mk-player-opt${src.id === active.id ? " is-selected" : ""}`}
                            onClick={() => {
                                setSelectedId(src.id);
                                setOpenPopout("none");
                                if (src.kind === "mpris") triggerPollRef.current(50);
                            }}
                        >
                            <span className={`ewog-mk-dot${src.isPlaying ? " is-playing" : ""}`} />
                            <span className="ewog-mk-player-opt-text">
                                <span className="ewog-mk-player-opt-label">{src.label}</span>
                                <span className="ewog-mk-player-opt-sub">{src.title || t("Media", "Medya", lang)}</span>
                            </span>
                        </button>
                    ))}
                </div>
            )}

            {/* Volume Popout */}
            {openPopout === "volume" && hasVolume && (
                <div className="ewog-mk-vol-popout" role="dialog" aria-label={t("Volume", "Ses Seviyesi", lang)}>
                    <button
                        type="button"
                        className="ewog-mk-icon-btn"
                        title={currentVolume > 0 ? t("Mute", "Sessize al", lang) : t("Unmute", "Sesi aç", lang)}
                        onClick={() => {
                            const nextVol = currentVolume > 0 ? 0 : (prevNonZeroVolRef.current || 75);
                            setDraftVolume(null);
                            commitVolume(nextVol, true);
                        }}
                    >
                        <IconVolume pct={currentVolume} />
                    </button>
                    <input
                        type="range"
                        className="ewog-mk-vol-slider"
                        min={0}
                        max={100}
                        value={currentVolume}
                        aria-label={t("Volume", "Ses seviyesi", lang)}
                        onChange={e => {
                            const val = Number(e.target.value);
                            setDraftVolume(val);
                            commitVolume(val, false);
                        }}
                        onMouseUp={e => {
                            const val = Number((e.target as HTMLInputElement).value);
                            setDraftVolume(null);
                            commitVolume(val, true);
                        }}
                        onTouchEnd={e => {
                            const val = Number((e.target as HTMLInputElement).value);
                            setDraftVolume(null);
                            commitVolume(val, true);
                        }}
                        onKeyUp={e => {
                            const val = Number((e.target as HTMLInputElement).value);
                            setDraftVolume(null);
                            commitVolume(val, true);
                        }}
                    />
                    <span className="ewog-mk-vol-pct">{t(`${currentVolume}%`, `%${currentVolume}`, lang)}</span>
                </div>
            )}

            {/* Lyrics Popout (persistent until explicitly closed; hidden while a temporary popout is open) */}
            {isLyricsVisible && (
                <div className="ewog-mk-lyrics-popout" role="dialog" aria-label={t("Lyrics", "Şarkı Sözleri", lang)}>
                    <div className="ewog-mk-lyrics-head">
                        <div className="ewog-mk-lyrics-meta">
                            <div className="ewog-mk-lyrics-title-row">
                                <span className="ewog-mk-lyrics-title" title={active.title}>
                                    {active.title || t("Unknown Track", "Bilinmeyen Parça", lang)}
                                </span>
                                {!lyricsLoading && lyricsEntry?.mode === "synced" && (
                                    <span className="ewog-mk-lyrics-badge is-synced">{t("Synced", "Senkron", lang)}</span>
                                )}
                                {!lyricsLoading && lyricsEntry?.mode === "plain" && (
                                    <span className="ewog-mk-lyrics-badge">{t("Plain Text", "Düz Metin", lang)}</span>
                                )}
                                {!lyricsLoading && lyricsEntry?.mode === "instrumental" && (
                                    <span className="ewog-mk-lyrics-badge is-inst">{t("Instrumental", "Enstrümantal", lang)}</span>
                                )}
                            </div>
                            <span className="ewog-mk-lyrics-artist" title={active.artist || active.album || active.label}>
                                {active.artist || active.album || active.label}
                            </span>
                        </div>
                        <div className="ewog-mk-pop-actions">
                            <button
                                type="button"
                                className="ewog-mk-icon-btn"
                                title={t("Refresh lyrics", "Sözleri yenile", lang)}
                                onClick={handleRefreshLyrics}
                            >
                                <IconRefresh />
                            </button>
                            <button
                                type="button"
                                className="ewog-mk-icon-btn"
                                title={t("Close", "Kapat", lang)}
                                onClick={() => setLyricsOpen(false)}
                            >
                                <IconClose />
                            </button>
                        </div>
                    </div>

                    <div className="ewog-mk-lyrics-body">
                        {lyricsLoading && (
                            <div className="ewog-mk-lyrics-state">{t("Searching for lyrics…", "Şarkı sözleri aranıyor…", lang)}</div>
                        )}

                        {!lyricsLoading && lyricsEntry?.mode === "error" && (
                            <div className="ewog-mk-notice">
                                <p>{lyricsEntry.error}</p>
                                <button
                                    type="button"
                                    className="ewog-mk-open-btn"
                                    onClick={handleRefreshLyrics}
                                >
                                    {t("Try Again", "Tekrar Dene", lang)}
                                </button>
                            </div>
                        )}

                        {!lyricsLoading && lyricsEntry?.mode === "instrumental" && (
                            <div className="ewog-mk-lyrics-state">
                                <span className="ewog-mk-lyrics-state-icon" aria-hidden="true">♪</span>
                                <span>{t("This track is instrumental.", "Bu parça enstrümantal.", lang)}</span>
                            </div>
                        )}

                        {!lyricsLoading && (!lyricsEntry || lyricsEntry.mode === "not_found") && (
                            <div className="ewog-mk-lyrics-state">
                                <span className="ewog-mk-lyrics-state-icon" aria-hidden="true">♪</span>
                                <span>{t("No lyrics found for this track.", "Bu parça için şarkı sözü bulunamadı.", lang)}</span>
                            </div>
                        )}

                        {!lyricsLoading && lyricsEntry?.mode === "synced" && (
                            <div className="ewog-mk-lyrics-list">
                                {lyricsEntry.syncedLines.map((line, idx) => {
                                    const isActive = idx === activeLyricIdx;
                                    const isPast = activeLyricIdx >= 0 && idx < activeLyricIdx;
                                    const isBreak = line.text.length === 0;
                                    const canSeekLine = active.canSeek && active.durationMs > 0;
                                    const cls = [
                                        "ewog-mk-lyric-line",
                                        canSeekLine ? "is-seekable" : "",
                                        isActive ? "ewog-mk-lyric-active" : "",
                                        isPast ? "ewog-mk-lyric-past" : "",
                                        isBreak ? "ewog-mk-lyric-break" : ""
                                    ].filter(Boolean).join(" ");

                                    return (
                                        <button
                                            key={`${line.timeMs}-${idx}`}
                                            ref={isActive ? activeLyricRef : undefined}
                                            type="button"
                                            className={cls}
                                            title={canSeekLine ? t(`Jump to ${formatTime(line.timeMs)}`, `${formatTime(line.timeMs)} konumuna atla`, lang) : undefined}
                                            onClick={() => {
                                                if (canSeekLine) commitSeek(line.timeMs);
                                            }}
                                        >
                                            {isBreak ? "♪ • • •" : line.text}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {!lyricsLoading && lyricsEntry?.mode === "plain" && (
                            <div className="ewog-mk-lyrics-plain">
                                {lyricsEntry.plainLines.map((line, idx) => (
                                    <div
                                        key={idx}
                                        className={line.trim() ? "ewog-mk-lyrics-plain-line" : "ewog-mk-lyrics-plain-gap"}
                                    >
                                        {line.trim() ? line : "\u00A0"}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Playlists Popout */}
            {openPopout === "playlists" && showPlaylists && (
                <div className="ewog-mk-popout" role="dialog" aria-label={t("Playlists", "Çalma Listeleri", lang)}>
                    <div className="ewog-mk-pop-head">
                        <span className="ewog-mk-pop-title">{t("Playlists", "Çalma Listeleri", lang)}</span>
                        <div className="ewog-mk-pop-actions">
                            <button
                                type="button"
                                className="ewog-mk-icon-btn"
                                title={t("Refresh", "Yenile", lang)}
                                onClick={() => { void loadPlaylists(); }}
                            >
                                <IconRefresh />
                            </button>
                            <button
                                type="button"
                                className="ewog-mk-icon-btn"
                                title={t("Close", "Kapat", lang)}
                                onClick={() => setOpenPopout("none")}
                            >
                                <IconClose />
                            </button>
                        </div>
                    </div>

                    <input
                        type="text"
                        className="ewog-mk-search"
                        placeholder={t("Search playlists…", "Liste ara…", lang)}
                        value={playlistQuery}
                        onChange={e => setPlaylistQuery(e.target.value)}
                    />

                    <div className="ewog-mk-pop-body">
                        {playlistLoading && (
                            <div className="ewog-mk-empty">{t("Loading playlists…", "Çalma listeleri yükleniyor…", lang)}</div>
                        )}

                        {!playlistLoading && filteredSpotify.length > 0 && (
                            <div className="ewog-mk-section">
                                <div className="ewog-mk-section-head">
                                    <span>{t("Your Spotify Playlists", "Spotify Listelerin", lang)}</span>
                                </div>
                                {filteredSpotify.map(pl => (
                                    <button
                                        key={pl.id}
                                        type="button"
                                        className="ewog-mk-pl-row"
                                        title={pl.name}
                                        onClick={() => { void handlePlaySpotifyContext(pl.uri, pl.name, pl.url); }}
                                    >
                                        {pl.imageUrl ? (
                                            <img className="ewog-mk-pl-art" src={pl.imageUrl} alt="" loading="lazy" />
                                        ) : (
                                            <span className="ewog-mk-pl-art ewog-mk-pl-art-ph"><IconNote /></span>
                                        )}
                                        <span className="ewog-mk-pl-meta">
                                            <span className="ewog-mk-pl-name">{pl.name}</span>
                                            <span className="ewog-mk-pl-sub">
                                                {pl.trackCount > 0 ? t(`${pl.trackCount} tracks`, `${pl.trackCount} parça`, lang) : (pl.owner || "Spotify")}
                                            </span>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {!playlistLoading && filteredMpris.length > 0 && (
                            <div className="ewog-mk-section">
                                <div className="ewog-mk-section-head">
                                    <span>{t(`${active.label} Playlists`, `${active.label} Listeleri`, lang)}</span>
                                </div>
                                {filteredMpris.map(pl => (
                                    <button
                                        key={pl.id}
                                        type="button"
                                        className="ewog-mk-pl-row"
                                        title={pl.name}
                                        onClick={() => { void handlePlayMprisPlaylist(pl); }}
                                    >
                                        <span className="ewog-mk-pl-art ewog-mk-pl-art-ph"><IconPlaylist /></span>
                                        <span className="ewog-mk-pl-meta">
                                            <span className="ewog-mk-pl-name">{pl.name}</span>
                                            <span className="ewog-mk-pl-sub">{active.label}</span>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {!playlistLoading && playlistNotice && (
                            <div className="ewog-mk-notice">
                                <p>{playlistNotice}</p>
                                <button
                                    type="button"
                                    className="ewog-mk-open-btn"
                                    onClick={() => {
                                        openExternalSafe(active.openUrl || "https://open.spotify.com");
                                        setOpenPopout("none");
                                    }}
                                >
                                    {t("Open Spotify / Player", "Spotify / Oynatıcıyı Aç", lang)}
                                </button>
                            </div>
                        )}

                        {/* Pinned Spotify Playlists — always guarantees 1-click switching! */}
                        <div className="ewog-mk-section">
                            <div className="ewog-mk-section-head">
                                <span>{t("Pinned Spotify Playlists", "Sabitli Spotify Listeleri", lang)}</span>
                                <button
                                    type="button"
                                    className="ewog-mk-pin-toggle"
                                    onClick={() => setShowPinForm(v => !v)}
                                >
                                    {showPinForm ? t("Cancel", "Vazgeç", lang) : t("+ Pin", "+ Sabitle", lang)}
                                </button>
                            </div>

                            {showPinForm && (
                                <div className="ewog-mk-pin-form">
                                    <input
                                        type="text"
                                        className="ewog-mk-pin-input"
                                        placeholder={t("open.spotify.com/playlist/… or spotify:playlist:…", "open.spotify.com/playlist/… veya spotify:playlist:…", lang)}
                                        value={pinUrlInput}
                                        onChange={e => setPinUrlInput(e.target.value)}
                                        onKeyDown={e => { if (e.key === "Enter") handleAddPinned(); }}
                                    />
                                    <div className="ewog-mk-pin-row">
                                        <input
                                            type="text"
                                            className="ewog-mk-pin-input"
                                            placeholder={t("Playlist name (optional)", "Liste adı (isteğe bağlı)", lang)}
                                            value={pinNameInput}
                                            onChange={e => setPinNameInput(e.target.value)}
                                            onKeyDown={e => { if (e.key === "Enter") handleAddPinned(); }}
                                        />
                                        <button
                                            type="button"
                                            className="ewog-mk-pin-save"
                                            onClick={handleAddPinned}
                                        >
                                            {t("Add", "Ekle", lang)}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {filteredPinned.length === 0 ? (
                                !showPinForm && (
                                    <div className="ewog-mk-pinned-hint">
                                        {t(
                                            "No pinned playlists yet. Pin a favorite Spotify link for one-click playback.",
                                            "Henüz sabitli liste yok. Favori Spotify linkini sabitleyip tek tıkla çalabilirsin.",
                                            lang
                                        )}
                                    </div>
                                )
                            ) : (
                                filteredPinned.map(pin => (
                                    <div key={pin.uri} className="ewog-mk-pinned-item">
                                        <button
                                            type="button"
                                            className="ewog-mk-pl-row ewog-mk-pl-row-grow"
                                            title={pin.url}
                                            onClick={() => { void handlePlaySpotifyContext(pin.uri, pin.name, pin.url); }}
                                        >
                                            <span className="ewog-mk-pl-art ewog-mk-pl-art-ph"><IconNote /></span>
                                            <span className="ewog-mk-pl-meta">
                                                <span className="ewog-mk-pl-name">{pin.name}</span>
                                                <span className="ewog-mk-pl-sub">{t("Pinned Spotify", "Sabitli Spotify", lang)}</span>
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            className="ewog-mk-icon-btn ewog-mk-pin-del"
                                            title={t("Unpin", "Sabitlemeyi kaldır", lang)}
                                            onClick={() => handleRemovePinned(pin.uri)}
                                        >
                                            <IconClose />
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Main Compact Player Card */}
            <div className="ewog-mk-card">
                <div className="ewog-mk-top">
                    <button
                        type="button"
                        className="ewog-mk-art-btn"
                        title={active.openUrl ? `${trackTooltip} (${t("Click to open", "Açmak için tıkla", lang)})` : trackTooltip}
                        onClick={() => { if (active.openUrl) openExternalSafe(active.openUrl); }}
                    >
                        {shownArt ? (
                            <img
                                className="ewog-mk-art"
                                src={shownArt}
                                alt=""
                                onError={() => setBrokenArtUrl(active.artUrl)}
                            />
                        ) : (
                            <span className="ewog-mk-art ewog-mk-art-fallback">
                                <IconNote />
                            </span>
                        )}
                    </button>

                    <div className="ewog-mk-info" title={trackTooltip}>
                        <div className="ewog-mk-title">{active.title || t("Unknown Track", "Bilinmeyen Parça", lang)}</div>
                        <div className="ewog-mk-artist">{active.artist || active.album || active.label}</div>
                    </div>

                    <button
                        type="button"
                        className={`ewog-mk-source${sources.length > 1 ? " is-switchable" : ""}`}
                        title={sources.length > 1 ? t(`Switch player (${sources.length} active)`, `Oynatıcı değiştir (${sources.length} aktif)`, lang) : active.label}
                        onClick={() => {
                            if (sources.length > 1) {
                                setOpenPopout(prev => (prev === "players" ? "none" : "players"));
                            } else if (active.openUrl) {
                                openExternalSafe(active.openUrl);
                            }
                        }}
                    >
                        <span className={`ewog-mk-dot${active.isPlaying ? " is-playing" : ""}`} />
                        <span className="ewog-mk-source-name">{active.label}</span>
                        {sources.length > 1 && <IconChevron />}
                    </button>
                </div>

                {active.durationMs > 0 && (
                    <div className="ewog-mk-progress">
                        <div
                            ref={seekBarRef}
                            className={`ewog-mk-bar-hit${active.canSeek ? " is-seekable" : ""}`}
                            role="slider"
                            aria-label={t("Track position", "Parça konumu", lang)}
                            aria-valuemin={0}
                            aria-valuemax={Math.round(active.durationMs / 1000)}
                            aria-valuenow={Math.round(displayedPosMs / 1000)}
                            onPointerDown={handleSeekPointerDown}
                            onPointerMove={handleSeekPointerMove}
                            onPointerUp={handleSeekPointerUp}
                        >
                            <div className="ewog-mk-bar-track">
                                <div className="ewog-mk-bar-fill" style={{ width: `${progressPct}%` }} />
                            </div>
                        </div>
                        <div className="ewog-mk-times">
                            <span>{formatTime(displayedPosMs)}</span>
                            <span>{formatTime(active.durationMs)}</span>
                        </div>
                    </div>
                )}

                <div className="ewog-mk-controls">
                    <button
                        type="button"
                        className={`ewog-mk-icon-btn${active.shuffle ? " is-active" : ""}`}
                        disabled={!active.canShuffle}
                        title={active.canShuffle
                            ? (active.shuffle ? t("Shuffle: On", "Karıştır: Açık", lang) : t("Shuffle: Off", "Karıştır: Kapalı", lang))
                            : t("Shuffle unsupported", "Karıştır desteklenmiyor", lang)}
                        onClick={handleShuffle}
                    >
                        <IconShuffle />
                    </button>

                    <button
                        type="button"
                        className="ewog-mk-icon-btn"
                        disabled={!active.canGoPrevious}
                        title={t("Previous track", "Önceki parça", lang)}
                        onClick={handlePrev}
                    >
                        <IconPrev />
                    </button>

                    <button
                        type="button"
                        className="ewog-mk-play-btn"
                        title={active.isPlaying ? t("Pause", "Duraklat", lang) : t("Play", "Oynat", lang)}
                        onClick={handlePlayPause}
                    >
                        {active.isPlaying ? <IconPause /> : <IconPlay />}
                    </button>

                    <button
                        type="button"
                        className="ewog-mk-icon-btn"
                        disabled={!active.canGoNext}
                        title={t("Next track", "Sonraki parça", lang)}
                        onClick={handleNext}
                    >
                        <IconNext />
                    </button>

                    <button
                        type="button"
                        className={`ewog-mk-icon-btn${active.repeat !== "off" ? " is-active" : ""}`}
                        disabled={!active.canRepeat}
                        title={active.canRepeat ? repeatTooltip : t("Repeat unsupported", "Tekrar desteklenmiyor", lang)}
                        onClick={handleRepeat}
                    >
                        <IconRepeat one={active.repeat === "track"} />
                    </button>

                    {hasVolume && (
                        <button
                            type="button"
                            className={`ewog-mk-icon-btn${openPopout === "volume" ? " is-active" : ""}`}
                            title={t(`Volume: ${currentVolume}%`, `Ses: %${currentVolume}`, lang)}
                            onClick={() => setOpenPopout(prev => (prev === "volume" ? "none" : "volume"))}
                        >
                            <IconVolume pct={currentVolume} />
                        </button>
                    )}

                    {showLyrics && (
                        <button
                            type="button"
                            className={`ewog-mk-icon-btn${isLyricsEnabled ? " is-active" : ""}`}
                            title={isLyricsVisible ? t("Hide Lyrics", "Şarkı Sözlerini Kapat", lang) : t("Lyrics", "Şarkı Sözleri", lang)}
                            aria-pressed={isLyricsEnabled}
                            onClick={() => {
                                if (hasTempPopout) {
                                    setOpenPopout("none");
                                    setLyricsOpen(true);
                                } else {
                                    setOpenPopout("none");
                                    setLyricsOpen(prev => !prev);
                                }
                            }}
                        >
                            <IconLyrics />
                        </button>
                    )}

                    {showPlaylists && (
                        <button
                            type="button"
                            className={`ewog-mk-icon-btn${openPopout === "playlists" ? " is-active" : ""}`}
                            title={t("Playlists", "Çalma Listeleri", lang)}
                            onClick={() => setOpenPopout(prev => (prev === "playlists" ? "none" : "playlists"))}
                        >
                            <IconPlaylist />
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
