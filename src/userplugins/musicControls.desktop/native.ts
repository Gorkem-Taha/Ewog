import { type ChildProcessWithoutNullStreams, execFile, spawn } from "child_process";
import { app, type IpcMainInvokeEvent } from "electron";
import { readFile, stat } from "fs/promises";
import { fileURLToPath } from "url";
import { promisify } from "util";

import { sanitizeTrackQuery, splitArtistTitle } from "./lyrics";

const execFileAsync = promisify(execFile);

const GDBUS_TIMEOUT_MS = 2500;
const GDBUS_MAX_BUFFER = 1024 * 1024;
const WIN_PS_TIMEOUT_MS = 3500;
const WIN_PS_FIRST_TIMEOUT_MS = 6000;
const WIN_PS_MAX_BUFFER = 2 * 1024 * 1024;
const WIN_PS_BACKOFF_BASE_MS = 1000;
const WIN_PS_BACKOFF_MAX_MS = 30_000;
const MAX_PLAYERS = 8;
const MAX_ART_BYTES = 512 * 1024;
const MAX_ART_CACHE = 24;
const MAX_LYRICS_CACHE = 64;
const LRCLIB_TIMEOUT_MS = 6000;
const LRCLIB_BASE = "https://lrclib.net/api";
const LRCLIB_HEADERS = {
    "User-Agent": "EwogMusicControls/1.0",
    Accept: "application/json"
};

const BUS_NAME_RE = /^org\.mpris\.MediaPlayer2\.[A-Za-z0-9._-]+$/;
const WIN_BUS_PREFIX = "win.gsmtc.";
const WIN_BUS_NAME_RE = /^win\.gsmtc\.[A-Za-z0-9._-]{1,160}$/;
const OBJECT_PATH_RE = /^\/[A-Za-z0-9_/:.-]*$/;

export type MprisLoopStatus = "None" | "Playlist" | "Track";
export type MprisPlaybackStatus = "Playing" | "Paused" | "Stopped";
export type MprisControlAction = "PlayPause" | "Next" | "Previous";

export interface MprisPlayer {
    busName: string;
    identity: string;
    label: string;
    status: MprisPlaybackStatus;
    title: string;
    artist: string;
    album: string;
    artUrl: string;
    url: string;
    trackId: string;
    lengthUs: number;
    positionUs: number;
    volume: number;
    shuffle: boolean;
    hasShuffle: boolean;
    loopStatus: MprisLoopStatus;
    hasLoopStatus: boolean;
    canGoNext: boolean;
    canGoPrevious: boolean;
    canPlay: boolean;
    canPause: boolean;
    canSeek: boolean;
    canControl: boolean;
    supportsPlaylists: boolean;
}

export interface MprisPollResult {
    available: boolean;
    players: MprisPlayer[];
    active: MprisPlayer | null;
}

export interface MprisPlaylistItem {
    id: string;
    name: string;
    icon: string;
}

export type LyricsFetchResult =
    | {
        ok: true;
        syncedLyrics: string | null;
        plainLyrics: string | null;
        instrumental: boolean;
        trackName?: string;
        artistName?: string;
    }
    | {
        ok: false;
        error: string;
    };

interface LrcLibRecord {
    trackName?: string;
    artistName?: string;
    albumName?: string;
    duration?: number;
    instrumental?: boolean;
    plainLyrics?: string | null;
    syncedLyrics?: string | null;
}

interface WinGsmtcSessionRaw {
    busName?: unknown;
    appId?: unknown;
    status?: unknown;
    title?: unknown;
    artist?: unknown;
    album?: unknown;
    artUrl?: unknown;
    positionUs?: unknown;
    lengthUs?: unknown;
    canPlay?: unknown;
    canPause?: unknown;
    canGoNext?: unknown;
    canGoPrevious?: unknown;
    canSeek?: unknown;
    shuffle?: unknown;
    hasShuffle?: unknown;
    loopStatus?: unknown;
    hasLoopStatus?: unknown;
}

interface WinGsmtcPollRaw {
    available?: unknown;
    sessions?: unknown;
}

const identityCache = new Map<string, string>();
const playlistsCapCache = new Map<string, boolean>();
const artCache = new Map<string, string>();
const lyricsCache = new Map<string, LyricsFetchResult>();
const winSessionAumidMap = new Map<string, string>();

function isValidBusName(busName: unknown): busName is string {
    return typeof busName === "string" && BUS_NAME_RE.test(busName);
}

function isValidWinBusName(busName: unknown): busName is string {
    return typeof busName === "string" && WIN_BUS_NAME_RE.test(busName);
}

function isValidObjectPath(path: unknown): path is string {
    return typeof path === "string" && OBJECT_PATH_RE.test(path);
}

async function execGdbus(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync("gdbus", args, {
        timeout: GDBUS_TIMEOUT_MS,
        maxBuffer: GDBUS_MAX_BUFFER
    });
    return stdout;
}

/**
 * Recursive-descent parser for GVariant text output produced by `gdbus call`.
 * Handles tuples, dicts, arrays, variants (<...>), single/double quoted strings
 * with escapes, typed literals (int64, uint32, double, objectpath, etc.),
 * booleans, and empty typed containers (@a{sv} {}, @as []).
 */
class GVariantParser {
    private readonly src: string;
    private pos = 0;

    constructor(src: string) {
        this.src = src;
    }

    parse(): unknown {
        this.skipWs();
        if (this.pos >= this.src.length) return undefined;
        return this.parseValue();
    }

    private skipWs() {
        while (this.pos < this.src.length) {
            const c = this.src.charCodeAt(this.pos);
            if (c === 32 || c === 9 || c === 10 || c === 13) this.pos++;
            else break;
        }
    }

    private peek(): string {
        return this.src[this.pos] ?? "";
    }

    private parseValue(): unknown {
        this.skipWs();
        const ch = this.peek();

        if (ch === "<") {
            this.pos++;
            const inner = this.parseValue();
            this.skipWs();
            if (this.peek() === ">") this.pos++;
            return inner;
        }

        if (ch === "(") return this.parseTuple();
        if (ch === "[") return this.parseArray();
        if (ch === "{") return this.parseDict();
        if (ch === "'" || ch === '"') return this.parseString();

        // Type annotation like `@a{sv} {}`, `@as []`, `@a(oss) []`
        if (ch === "@") {
            this.pos++;
            while (this.pos < this.src.length && !/\s/.test(this.src[this.pos])) {
                this.pos++;
            }
            this.skipWs();
            return this.parseValue();
        }

        // Typed keyword prefix or boolean (e.g., `int64 42`, `objectpath '/...'`, `true`)
        if (/[A-Za-z]/.test(ch)) {
            const start = this.pos;
            while (this.pos < this.src.length && /[A-Za-z0-9_]/.test(this.src[this.pos])) {
                this.pos++;
            }
            const word = this.src.slice(start, this.pos);
            if (word === "true") return true;
            if (word === "false") return false;
            if (word === "nothing") return null;
            if (word === "just") return this.parseValue();

            // Type keyword followed by value (`int64`, `uint64`, `uint32`, `int32`,
            // `int16`, `uint16`, `byte`, `double`, `boolean`, `string`, `objectpath`, `signature`)
            this.skipWs();
            const next = this.peek();
            if (next && next !== "," && next !== ")" && next !== "]" && next !== "}" && next !== ">") {
                return this.parseValue();
            }
            return word;
        }

        // Numeric literal
        if (ch === "-" || ch === "+" || (ch >= "0" && ch <= "9")) {
            return this.parseNumber();
        }

        return undefined;
    }

    private parseTuple(): unknown[] {
        this.pos++; // '('
        const items: unknown[] = [];
        this.skipWs();
        while (this.pos < this.src.length && this.peek() !== ")") {
            items.push(this.parseValue());
            this.skipWs();
            if (this.peek() === ",") {
                this.pos++;
                this.skipWs();
            } else {
                break;
            }
        }
        if (this.peek() === ")") this.pos++;
        return items;
    }

    private parseArray(): unknown[] {
        this.pos++; // '['
        const items: unknown[] = [];
        this.skipWs();
        while (this.pos < this.src.length && this.peek() !== "]") {
            items.push(this.parseValue());
            this.skipWs();
            if (this.peek() === ",") {
                this.pos++;
                this.skipWs();
            } else {
                break;
            }
        }
        if (this.peek() === "]") this.pos++;
        return items;
    }

    private parseDict(): Record<string, unknown> {
        this.pos++; // '{'
        const obj: Record<string, unknown> = Object.create(null);
        this.skipWs();
        while (this.pos < this.src.length && this.peek() !== "}") {
            const key = this.parseValue();
            this.skipWs();
            if (this.peek() === ":") this.pos++;
            const val = this.parseValue();
            if (key !== undefined && key !== null) {
                obj[String(key)] = val;
            }
            this.skipWs();
            if (this.peek() === ",") {
                this.pos++;
                this.skipWs();
            } else {
                break;
            }
        }
        if (this.peek() === "}") this.pos++;
        return obj;
    }

    private parseString(): string {
        const quote = this.src[this.pos++];
        let out = "";
        while (this.pos < this.src.length) {
            const ch = this.src[this.pos++];
            if (ch === quote) return out;
            if (ch === "\\" && this.pos < this.src.length) {
                const esc = this.src[this.pos++];
                switch (esc) {
                    case "'":
                    case '"':
                    case "\\":
                        out += esc;
                        break;
                    case "n":
                        out += "\n";
                        break;
                    case "r":
                        out += "\r";
                        break;
                    case "t":
                        out += "\t";
                        break;
                    case "b":
                        out += "\b";
                        break;
                    case "f":
                        out += "\f";
                        break;
                    case "u": {
                        const hex = this.src.slice(this.pos, this.pos + 4);
                        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
                            out += String.fromCharCode(parseInt(hex, 16));
                            this.pos += 4;
                        } else {
                            out += "u";
                        }
                        break;
                    }
                    case "U": {
                        const hex = this.src.slice(this.pos, this.pos + 8);
                        if (/^[0-9a-fA-F]{8}$/.test(hex)) {
                            out += String.fromCodePoint(parseInt(hex, 16));
                            this.pos += 8;
                        } else {
                            out += "U";
                        }
                        break;
                    }
                    case "x": {
                        const hex = this.src.slice(this.pos, this.pos + 2);
                        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
                            out += String.fromCharCode(parseInt(hex, 16));
                            this.pos += 2;
                        } else {
                            out += "x";
                        }
                        break;
                    }
                    default:
                        out += esc;
                }
            } else {
                out += ch;
            }
        }
        return out;
    }

    private parseNumber(): number {
        const start = this.pos;
        if (this.peek() === "-" || this.peek() === "+") this.pos++;
        if (this.src.slice(this.pos, this.pos + 2).toLowerCase() === "0x") {
            this.pos += 2;
            while (this.pos < this.src.length && /[0-9a-fA-F]/.test(this.src[this.pos])) {
                this.pos++;
            }
            return parseInt(this.src.slice(start, this.pos), 16);
        }
        while (this.pos < this.src.length && /[0-9.eE+-]/.test(this.src[this.pos])) {
            const c = this.src[this.pos];
            if ((c === "+" || c === "-") && this.pos > start && !/[eE]/.test(this.src[this.pos - 1])) {
                break;
            }
            this.pos++;
        }
        const n = Number(this.src.slice(start, this.pos));
        return Number.isFinite(n) ? n : 0;
    }
}

function parseGVariant(text: string): unknown {
    return new GVariantParser(text).parse();
}

function friendlyLabel(identity: string, busName: string): string {
    const lower = identity.trim().toLowerCase();
    if (lower) {
        if (lower === "spotify" || lower.includes("spotify")) return "Spotify";
        if (lower.includes("youtube music")) return "YouTube Music";
        if (lower.includes("firefox")) return "Firefox";
        if (lower.includes("librewolf")) return "LibreWolf";
        if (lower.includes("zen")) return "Zen";
        if (lower.includes("chromium")) return "Chromium";
        if (lower.includes("google chrome") || lower.includes("chrome")) return "Chrome";
        if (lower.includes("brave")) return "Brave";
        if (lower.includes("vivaldi")) return "Vivaldi";
        if (lower.includes("opera")) return "Opera";
        if (lower.includes("edge")) return "Edge";
        if (lower.includes("vlc")) return "VLC";
        if (lower === "mpv" || lower.includes("mpv")) return "mpv";
        if (lower.includes("rhythmbox")) return "Rhythmbox";
        if (lower.includes("tidal")) return "Tidal";
        if (lower.includes("strawberry")) return "Strawberry";
        if (lower.includes("elisa")) return "Elisa";
        if (lower.includes("amberol")) return "Amberol";
        if (lower.includes("audacious")) return "Audacious";
        if (lower.includes("plasma-browser") || lower.includes("plasma browser")) return "Tarayıcı";
        return identity.trim();
    }

    const suffix = busName.slice("org.mpris.MediaPlayer2.".length).split(".")[0] || "Player";
    return suffix.charAt(0).toUpperCase() + suffix.slice(1);
}

const HEIF_BRANDS = new Set(["heic", "heix", "heif", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

function detectImageMime(buf: Buffer): string | null {
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return "image/png";
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return "image/jpeg";
    }
    if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
        return "image/gif";
    }
    if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
        return "image/webp";
    }
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
        return "image/bmp";
    }
    if (buf.length >= 12 && buf.toString("ascii", 4, 8) === "ftyp") {
        const brand = buf.toString("ascii", 8, 12);
        if (brand === "avif" || brand === "avis") return "image/avif";
        if (HEIF_BRANDS.has(brand)) return "image/heif";
    }
    return null;
}

function setArtCache(key: string, value: string) {
    if (artCache.has(key)) artCache.delete(key);
    artCache.set(key, value);
    if (artCache.size > MAX_ART_CACHE) {
        const oldest = artCache.keys().next().value;
        if (oldest !== undefined) artCache.delete(oldest);
    }
}

async function resolveArtUrl(rawUrl: string): Promise<string> {
    if (!rawUrl) return "";
    if (rawUrl.startsWith("https://") || rawUrl.startsWith("http://")) {
        return rawUrl;
    }
    if (!rawUrl.startsWith("file://")) return "";

    const cached = artCache.get(rawUrl);
    if (cached !== undefined) {
        // Refresh LRU order
        artCache.delete(rawUrl);
        artCache.set(rawUrl, cached);
        return cached;
    }

    try {
        const filePath = fileURLToPath(rawUrl);
        const info = await stat(filePath);
        if (!info.isFile() || info.size <= 0 || info.size > MAX_ART_BYTES) return "";
        const buf = await readFile(filePath);
        const mime = detectImageMime(buf);
        if (!mime) return "";
        const dataUri = `data:${mime};base64,${buf.toString("base64")}`;
        setArtCache(rawUrl, dataUri);
        return dataUri;
    } catch {
        return "";
    }
}

async function getIdentity(busName: string): Promise<string> {
    const cached = identityCache.get(busName);
    if (cached !== undefined) return cached;
    try {
        const out = await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.Get",
            "org.mpris.MediaPlayer2",
            "Identity"
        ]);
        const parsed = parseGVariant(out);
        const val = Array.isArray(parsed) && typeof parsed[0] === "string" ? parsed[0] : "";
        identityCache.set(busName, val);
        return val;
    } catch {
        identityCache.set(busName, "");
        return "";
    }
}

async function checkSupportsPlaylists(busName: string): Promise<boolean> {
    const cached = playlistsCapCache.get(busName);
    if (cached !== undefined) return cached;
    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.Get",
            "org.mpris.MediaPlayer2.Playlists",
            "PlaylistCount"
        ]);
        playlistsCapCache.set(busName, true);
        return true;
    } catch {
        playlistsCapCache.set(busName, false);
        return false;
    }
}

async function queryPlayer(busName: string): Promise<MprisPlayer | null> {
    const [propsOut, identity] = await Promise.all([
        execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.GetAll",
            "org.mpris.MediaPlayer2.Player"
        ]),
        getIdentity(busName)
    ]);

    const parsed = parseGVariant(propsOut);
    const props = Array.isArray(parsed) && parsed[0] && typeof parsed[0] === "object"
        ? (parsed[0] as Record<string, unknown>)
        : null;
    if (!props) return null;

    const meta = props.Metadata && typeof props.Metadata === "object"
        ? (props.Metadata as Record<string, unknown>)
        : {};

    const rawStatus = typeof props.PlaybackStatus === "string" ? props.PlaybackStatus : "Stopped";
    const status: MprisPlaybackStatus = rawStatus === "Playing" || rawStatus === "Paused" ? rawStatus : "Stopped";

    const rawArtists = meta["xesam:artist"];
    let artist = "";
    if (Array.isArray(rawArtists)) {
        artist = rawArtists.filter((a): a is string => typeof a === "string" && a.trim().length > 0).join(", ");
    } else if (typeof rawArtists === "string") {
        artist = rawArtists;
    }

    const title = typeof meta["xesam:title"] === "string" ? meta["xesam:title"].trim() : "";
    const album = typeof meta["xesam:album"] === "string" ? meta["xesam:album"].trim() : "";
    const artUrl = typeof meta["mpris:artUrl"] === "string" ? meta["mpris:artUrl"].trim() : "";
    const url = typeof meta["xesam:url"] === "string" ? meta["xesam:url"].trim() : "";
    const trackId = typeof meta["mpris:trackid"] === "string" ? meta["mpris:trackid"].trim() : "";

    const rawLength = typeof meta["mpris:length"] === "number" && Number.isFinite(meta["mpris:length"])
        ? Math.max(0, Math.round(meta["mpris:length"]))
        : 0;
    const rawPos = typeof props.Position === "number" && Number.isFinite(props.Position)
        ? Math.max(0, Math.round(props.Position))
        : 0;

    const volume = typeof props.Volume === "number" && Number.isFinite(props.Volume)
        ? Math.max(0, Math.min(1, props.Volume))
        : -1;

    const hasShuffle = typeof props.Shuffle === "boolean";
    const shuffle = hasShuffle ? (props.Shuffle as boolean) : false;

    const rawLoop = typeof props.LoopStatus === "string" ? props.LoopStatus : "";
    const hasLoopStatus = rawLoop === "None" || rawLoop === "Playlist" || rawLoop === "Track";
    const loopStatus: MprisLoopStatus = hasLoopStatus ? (rawLoop as MprisLoopStatus) : "None";

    const canControl = props.CanControl !== false;
    const canGoNext = canControl && props.CanGoNext === true;
    const canGoPrevious = canControl && props.CanGoPrevious === true;
    const canPlay = canControl && props.CanPlay !== false;
    const canPause = canControl && props.CanPause !== false;
    const canSeek = canControl && props.CanSeek === true;

    return {
        busName,
        identity,
        label: friendlyLabel(identity, busName),
        status,
        title,
        artist,
        album,
        artUrl,
        url,
        trackId,
        lengthUs: rawLength,
        positionUs: rawPos,
        volume,
        shuffle,
        hasShuffle,
        loopStatus,
        hasLoopStatus,
        canGoNext,
        canGoPrevious,
        canPlay,
        canPause,
        canSeek,
        canControl,
        supportsPlaylists: playlistsCapCache.get(busName) ?? false
    };
}

function sanitizeWinAppId(appId: string): string {
    const cleaned = appId
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 140);
    return cleaned || "unknown";
}

function deriveWinIdentity(appId: string): string {
    const trimmed = appId.trim();
    if (!trimmed) return "Player";
    const lower = trimmed.toLowerCase();

    if (lower.includes("spotify")) return "Spotify";
    if (
        lower.includes("youtube music")
        || lower.includes("youtube-music")
        || lower.includes("ytmdesktop")
        || lower.includes("cinhimbnkkaeohfgghhklpknlkffjgod")
    ) {
        return "YouTube Music";
    }
    if (lower.includes("applemusic") || lower.includes("apple music")) return "Apple Music";
    if (lower.includes("itunes")) return "iTunes";
    if (lower.includes("tidal")) return "Tidal";
    if (lower.includes("deezer")) return "Deezer";
    if (
        lower.includes("firefox")
        || lower === "308046b0af4a39cb"
        || lower === "e7cf176e110c211b"
        || lower === "6f193ccc56814779"
    ) {
        return "Firefox";
    }
    if (lower.includes("librewolf")) return "LibreWolf";
    if (lower.includes("zen.exe") || lower.includes("zenbrowser") || lower === "zen") return "Zen";
    if (lower.includes("msedge") || lower.includes("microsoftedge")) return "Edge";
    if (lower.includes("brave")) return "Brave";
    if (lower.includes("vivaldi")) return "Vivaldi";
    if (lower.includes("opera")) return "Opera";
    if (lower.includes("chromium")) return "Chromium";
    if (lower.includes("chrome")) return "Chrome";
    if (lower.includes("vlc")) return "VLC";
    if (lower === "mpv" || lower.includes("mpv.exe") || lower.endsWith("\\mpv")) return "mpv";
    if (lower.includes("foobar2000")) return "foobar2000";
    if (lower.includes("musicbee")) return "MusicBee";
    if (lower.includes("aimp")) return "AIMP";
    if (lower.includes("zunemusic")) return "Media Player";

    let candidate = trimmed.split(/[\\/]/).pop() ?? trimmed;
    candidate = candidate.replace(/\.exe$/i, "");

    const bangIdx = candidate.indexOf("!");
    if (bangIdx !== -1) {
        const beforeBang = candidate.slice(0, bangIdx);
        const afterBang = candidate.slice(bangIdx + 1);
        const pkgName = beforeBang.split("_")[0] ?? beforeBang;
        const pkgParts = pkgName.split(".").filter(Boolean);
        const lastPkg = pkgParts[pkgParts.length - 1] ?? "";
        if (afterBang && afterBang.toLowerCase() !== "app" && !afterBang.includes(".")) {
            candidate = afterBang;
        } else if (lastPkg) {
            candidate = lastPkg;
        } else {
            candidate = pkgName;
        }
    } else if (candidate.includes("_")) {
        candidate = candidate.split("_")[0] || candidate;
    }

    candidate = candidate.replace(/[_-]+/g, " ").trim();
    if (!candidate) return "Player";
    return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}

interface WinGsmtcWorkerResponse extends WinGsmtcPollRaw {
    id?: unknown;
    ok?: unknown;
}

type WinGsmtcCommandPayload =
    | { cmd: "poll"; preferredBus: string; preferredApp: string; }
    | { cmd: "control"; targetBus: string; targetApp: string; action: MprisControlAction; }
    | { cmd: "setPosition"; targetBus: string; targetApp: string; ticks: string; }
    | { cmd: "setShuffle"; targetBus: string; targetApp: string; shuffle: boolean; }
    | { cmd: "setLoop"; targetBus: string; targetApp: string; loopMode: "None" | "List" | "Track"; };

interface WinPendingRequest {
    id: number;
    resolve: (res: WinGsmtcWorkerResponse) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

const WIN_PS_WORKER_SCRIPT = [
    "$ErrorActionPreference = 'Stop'",
    "Remove-Item Env:EWOG_GSMTC_SCRIPT -ErrorAction SilentlyContinue",
    "[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$tMgr = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]",
    "$tProps = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]",
    "$tStream = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]",
    "$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType=WindowsRuntime]",
    "$null = [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType=WindowsRuntime]",
    "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {",
    "    $_.Name -eq 'AsTask' -and",
    "    $_.IsGenericMethod -and",
    "    $_.GetGenericArguments().Count -eq 1 -and",
    "    $_.GetParameters().Count -eq 1 -and",
    "    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
    "})[0]",
    "function Await-WinRt($WinRtTask, $ResultType, [int]$TimeoutMs = 1500) {",
    "    if ($null -eq $WinRtTask) { return $null }",
    "    try {",
    "        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)",
    "        $netTask = $asTask.Invoke($null, @($WinRtTask))",
    "        if (-not $netTask.Wait($TimeoutMs)) { return $null }",
    "        return $netTask.Result",
    "    } catch {",
    "        return $null",
    "    }",
    "}",
    "function Sanitize-Bus([string]$raw) {",
    "    if ([string]::IsNullOrWhiteSpace($raw)) { return 'win.gsmtc.unknown' }",
    "    $clean = ([regex]::Replace($raw.Trim(), '[^A-Za-z0-9._-]+', '_')).Trim('_')",
    "    if ($clean.Length -gt 140) { $clean = $clean.Substring(0, 140) }",
    "    if (-not $clean) { $clean = 'unknown' }",
    "    return 'win.gsmtc.' + $clean",
    "}",
    "$script:cachedMgr = $null",
    "function Get-SessionManager {",
    "    if ($null -ne $script:cachedMgr) { return $script:cachedMgr }",
    "    $script:cachedMgr = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) $tMgr 2000",
    "    return $script:cachedMgr",
    "}",
    "function Get-AllSessions($mgr) {",
    "    try {",
    "        return $mgr.GetSessions()",
    "    } catch {",
    "        $script:cachedMgr = $null",
    "        $fresh = Get-SessionManager",
    "        if ($null -eq $fresh) { return $null }",
    "        return $fresh.GetSessions()",
    "    }",
    "}",
    "function Find-Session($mgr, [string]$targetBus, [string]$targetApp) {",
    "    $sessions = Get-AllSessions $mgr",
    "    if ($sessions -and $sessions.Count -gt 0) {",
    "        if ($targetBus) {",
    "            $counts = @{}",
    "            foreach ($s in $sessions) {",
    "                $base = Sanitize-Bus ([string]$s.SourceAppUserModelId)",
    "                if ($counts.ContainsKey($base)) {",
    "                    $counts[$base] = $counts[$base] + 1",
    "                    $bus = \"$base.$($counts[$base])\"",
    "                } else {",
    "                    $counts[$base] = 1",
    "                    $bus = $base",
    "                }",
    "                if ($bus -eq $targetBus) { return $s }",
    "            }",
    "        }",
    "        if ($targetApp) {",
    "            foreach ($s in $sessions) {",
    "                if ($s.SourceAppUserModelId -eq $targetApp) { return $s }",
    "            }",
    "        }",
    "    }",
    "    $activeMgr = if ($null -ne $script:cachedMgr) { $script:cachedMgr } else { $mgr }",
    "    if ($null -eq $activeMgr) { return $null }",
    "    return $activeMgr.GetCurrentSession()",
    "}",
    "function Write-JsonResponse($obj) {",
    "    $json = ($obj | ConvertTo-Json -Depth 4 -Compress) -replace '[\\r\\n]+', ''",
    "    [Console]::Out.WriteLine($json)",
    "    [Console]::Out.Flush()",
    "}",
    "function Handle-Poll($reqId, [string]$prefBus, [string]$prefApp) {",
    "    $mgr = Get-SessionManager",
    "    if ($null -eq $mgr) {",
    "        Write-JsonResponse ([ordered]@{ id = $reqId; ok = $true; available = $false; sessions = @() })",
    "        return",
    "    }",
    "    $rawSessions = Get-AllSessions $mgr",
    "    $items = New-Object System.Collections.ArrayList",
    "    $propsRefs = New-Object System.Collections.ArrayList",
    "    $counts = @{}",
    `    $limit = ${MAX_PLAYERS}`,
    `    $maxArtBytes = ${MAX_ART_BYTES}`,
    "    $nowUtc = [DateTimeOffset]::UtcNow",
    "    if ($rawSessions) {",
    "        foreach ($s in $rawSessions) {",
    "            if ($items.Count -ge $limit) { break }",
    "            try {",
    "                $appId = [string]$s.SourceAppUserModelId",
    "                $base = Sanitize-Bus $appId",
    "                if ($counts.ContainsKey($base)) {",
    "                    $counts[$base] = $counts[$base] + 1",
    "                    $bus = \"$base.$($counts[$base])\"",
    "                } else {",
    "                    $counts[$base] = 1",
    "                    $bus = $base",
    "                }",
    "                $pbInfo = $s.GetPlaybackInfo()",
    "                $rawStatus = if ($pbInfo) { [string]$pbInfo.PlaybackStatus } else { 'Stopped' }",
    "                $status = if ($rawStatus -eq 'Playing') { 'Playing' } elseif ($rawStatus -eq 'Paused') { 'Paused' } else { 'Stopped' }",
    "                $ctrls = if ($pbInfo) { $pbInfo.Controls } else { $null }",
    "                $canPlay = if ($ctrls) { [bool]($ctrls.IsPlayEnabled -or $ctrls.IsPlayPauseToggleEnabled) } else { $true }",
    "                $canPause = if ($ctrls) { [bool]($ctrls.IsPauseEnabled -or $ctrls.IsPlayPauseToggleEnabled) } else { $true }",
    "                $canGoNext = if ($ctrls) { [bool]$ctrls.IsNextEnabled } else { $false }",
    "                $canGoPrevious = if ($ctrls) { [bool]$ctrls.IsPreviousEnabled } else { $false }",
    "                $canSeek = if ($ctrls) { [bool]$ctrls.IsPlaybackPositionEnabled } else { $false }",
    "                $hasShuffle = if ($ctrls) { [bool]$ctrls.IsShuffleEnabled } else { $false }",
    "                $shuffle = $false",
    "                if ($pbInfo -and $null -ne $pbInfo.IsShuffleActive) {",
    "                    $shuffle = [bool]$pbInfo.IsShuffleActive",
    "                }",
    "                $hasLoopStatus = if ($ctrls) { [bool]$ctrls.IsRepeatEnabled } else { $false }",
    "                $loopStatus = 'None'",
    "                if ($pbInfo -and $null -ne $pbInfo.AutoRepeatMode) {",
    "                    $rm = [string]$pbInfo.AutoRepeatMode",
    "                    if ($rm -eq 'List') { $loopStatus = 'Playlist' }",
    "                    elseif ($rm -eq 'Track') { $loopStatus = 'Track' }",
    "                }",
    "                $tl = $s.GetTimelineProperties()",
    "                $endMs = 0.0",
    "                $posMs = 0.0",
    "                if ($tl) {",
    "                    $endMs = [math]::Max(0.0, $tl.EndTime.TotalMilliseconds)",
    "                    $posMs = [math]::Max(0.0, $tl.Position.TotalMilliseconds)",
    "                    if ($status -eq 'Playing' -and $tl.LastUpdatedTime.Year -ge 2000) {",
    "                        $deltaMs = ($nowUtc - $tl.LastUpdatedTime).TotalMilliseconds",
    "                        if ($deltaMs -gt 0.0 -and $deltaMs -lt 86400000.0) {",
    "                            $posMs = $posMs + $deltaMs",
    "                        }",
    "                    }",
    "                    if ($endMs -gt 0.0 -and $posMs -gt $endMs) {",
    "                        $posMs = $endMs",
    "                    }",
    "                }",
    "                $mp = Await-WinRt ($s.TryGetMediaPropertiesAsync()) $tProps 1000",
    "                $title = if ($mp -and $mp.Title) { ([string]$mp.Title).Trim() } else { '' }",
    "                $artist = if ($mp -and $mp.Artist) { ([string]$mp.Artist).Trim() } else { '' }",
    "                if (-not $artist -and $mp -and $mp.AlbumArtist) {",
    "                    $artist = ([string]$mp.AlbumArtist).Trim()",
    "                }",
    "                $album = if ($mp -and $mp.AlbumTitle) { ([string]$mp.AlbumTitle).Trim() } else { '' }",
    "                $entry = [ordered]@{",
    "                    busName       = $bus",
    "                    appId         = $appId",
    "                    status        = $status",
    "                    title         = $title",
    "                    artist        = $artist",
    "                    album         = $album",
    "                    artUrl        = ''",
    "                    positionUs    = [int64][math]::Round($posMs * 1000.0)",
    "                    lengthUs      = [int64][math]::Round($endMs * 1000.0)",
    "                    canPlay       = $canPlay",
    "                    canPause      = $canPause",
    "                    canGoNext     = $canGoNext",
    "                    canGoPrevious = $canGoPrevious",
    "                    canSeek       = $canSeek",
    "                    shuffle       = $shuffle",
    "                    hasShuffle    = $hasShuffle",
    "                    loopStatus    = $loopStatus",
    "                    hasLoopStatus = $hasLoopStatus",
    "                }",
    "                [void]$items.Add($entry)",
    "                [void]$propsRefs.Add($mp)",
    "            } catch {",
    "            }",
    "        }",
    "    }",
    "    $activeIdx = -1",
    "    if ($items.Count -gt 0) {",
    "        if ($prefBus) {",
    "            for ($i = 0; $i -lt $items.Count; $i++) {",
    "                if ($items[$i].busName -eq $prefBus) { $activeIdx = $i; break }",
    "            }",
    "        }",
    "        if ($activeIdx -lt 0 -and $prefApp) {",
    "            for ($i = 0; $i -lt $items.Count; $i++) {",
    "                if ($items[$i].appId -eq $prefApp) { $activeIdx = $i; break }",
    "            }",
    "        }",
    "        if ($activeIdx -lt 0) {",
    "            for ($i = 0; $i -lt $items.Count; $i++) {",
    "                if ($items[$i].status -eq 'Playing') { $activeIdx = $i; break }",
    "            }",
    "        }",
    "        if ($activeIdx -lt 0) {",
    "            for ($i = 0; $i -lt $items.Count; $i++) {",
    "                if ($items[$i].status -eq 'Paused' -and $items[$i].title.Length -gt 0) { $activeIdx = $i; break }",
    "            }",
    "        }",
    "        if ($activeIdx -lt 0) { $activeIdx = 0 }",
    "    }",
    "    if ($activeIdx -ge 0) {",
    "        $activeMp = $propsRefs[$activeIdx]",
    "        if ($activeMp -and $activeMp.Thumbnail) {",
    "            try {",
    "                $stream = Await-WinRt ($activeMp.Thumbnail.OpenReadAsync()) $tStream 1200",
    "                if ($null -ne $stream) {",
    "                    try {",
    "                        $size = [uint64]$stream.Size",
    "                        if ($size -gt 0 -and $size -le $maxArtBytes) {",
    "                            $uSize = [uint32]$size",
    "                            $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))",
    "                            try {",
    "                                $loaded = Await-WinRt ($reader.LoadAsync($uSize)) ([uint32]) 1200",
    "                                if ($null -ne $loaded -and [uint32]$loaded -gt 0) {",
    "                                    $bytes = New-Object byte[] ([uint32]$loaded)",
    "                                    $reader.ReadBytes($bytes)",
    "                                    $ct = ([string]$stream.ContentType).Split(';')[0].Trim().ToLowerInvariant()",
    "                                    if ($ct -eq 'image/jpg') { $ct = 'image/jpeg' }",
    "                                    if ($ct -ne 'image/png' -and $ct -ne 'image/jpeg' -and $ct -ne 'image/webp' -and $ct -ne 'image/gif') {",
    "                                        if ($bytes.Length -ge 4 -and $bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50 -and $bytes[2] -eq 0x4E -and $bytes[3] -eq 0x47) {",
    "                                            $ct = 'image/png'",
    "                                        } elseif ($bytes.Length -ge 3 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8 -and $bytes[2] -eq 0xFF) {",
    "                                            $ct = 'image/jpeg'",
    "                                        } elseif ($bytes.Length -ge 12 -and $bytes[0] -eq 0x52 -and $bytes[1] -eq 0x49 -and $bytes[2] -eq 0x46 -and $bytes[3] -eq 0x46 -and $bytes[8] -eq 0x57 -and $bytes[9] -eq 0x45 -and $bytes[10] -eq 0x42 -and $bytes[11] -eq 0x50) {",
    "                                            $ct = 'image/webp'",
    "                                        } else {",
    "                                            $ct = 'image/png'",
    "                                        }",
    "                                    }",
    "                                    $items[$activeIdx].artUrl = \"data:$ct;base64,\" + [Convert]::ToBase64String($bytes)",
    "                                }",
    "                            } finally {",
    "                                $reader.Dispose()",
    "                            }",
    "                        }",
    "                    } finally {",
    "                        $stream.Dispose()",
    "                    }",
    "                }",
    "            } catch {",
    "            }",
    "        }",
    "    }",
    "    Write-JsonResponse ([ordered]@{ id = $reqId; ok = $true; available = $true; sessions = @($items) })",
    "}",
    "while ($true) {",
    "    $line = [Console]::In.ReadLine()",
    "    if ($null -eq $line) { break }",
    "    if ([string]::IsNullOrWhiteSpace($line)) { continue }",
    "    $reqId = 0",
    "    try {",
    "        $req = $line | ConvertFrom-Json",
    "        if ($null -ne $req.id) { $reqId = [int64]$req.id }",
    "        $cmd = [string]$req.cmd",
    "        if ($cmd -eq 'shutdown') { break }",
    "        if ($cmd -eq 'poll') {",
    "            Handle-Poll $reqId ([string]$req.preferredBus) ([string]$req.preferredApp)",
    "            continue",
    "        }",
    "        $mgr = Get-SessionManager",
    "        if ($null -eq $mgr) {",
    "            Write-JsonResponse ([ordered]@{ id = $reqId; ok = $false })",
    "            continue",
    "        }",
    "        $s = Find-Session $mgr ([string]$req.targetBus) ([string]$req.targetApp)",
    "        if ($null -eq $s) {",
    "            Write-JsonResponse ([ordered]@{ id = $reqId; ok = $false })",
    "            continue",
    "        }",
    "        $ok = $false",
    "        switch ($cmd) {",
    "            'control' {",
    "                switch ([string]$req.action) {",
    "                    'PlayPause' {",
    "                        $ok = Await-WinRt ($s.TryTogglePlayPauseAsync()) ([bool]) 1500",
    "                        if (-not $ok) {",
    "                            $pb = $s.GetPlaybackInfo()",
    "                            if ($pb -and [string]$pb.PlaybackStatus -eq 'Playing') {",
    "                                $ok = Await-WinRt ($s.TryPauseAsync()) ([bool]) 1500",
    "                            } else {",
    "                                $ok = Await-WinRt ($s.TryPlayAsync()) ([bool]) 1500",
    "                            }",
    "                        }",
    "                    }",
    "                    'Next' {",
    "                        $ok = Await-WinRt ($s.TrySkipNextAsync()) ([bool]) 1500",
    "                    }",
    "                    'Previous' {",
    "                        $ok = Await-WinRt ($s.TrySkipPreviousAsync()) ([bool]) 1500",
    "                    }",
    "                }",
    "            }",
    "            'setPosition' {",
    "                $ticks = [int64]0",
    "                if ([int64]::TryParse([string]$req.ticks, [ref]$ticks) -and $ticks -ge 0) {",
    "                    $ok = Await-WinRt ($s.TryChangePlaybackPositionAsync($ticks)) ([bool]) 1500",
    "                }",
    "            }",
    "            'setShuffle' {",
    "                $enabled = [bool]$req.shuffle",
    "                $ok = Await-WinRt ($s.TryChangeShuffleActiveAsync($enabled)) ([bool]) 1500",
    "            }",
    "            'setLoop' {",
    "                $mode = switch ([string]$req.loopMode) {",
    "                    'List'  { [Windows.Media.MediaPlaybackAutoRepeatMode]::List }",
    "                    'Track' { [Windows.Media.MediaPlaybackAutoRepeatMode]::Track }",
    "                    default { [Windows.Media.MediaPlaybackAutoRepeatMode]::None }",
    "                }",
    "                $ok = Await-WinRt ($s.TryChangeAutoRepeatModeAsync($mode)) ([bool]) 1500",
    "            }",
    "        }",
    "        Write-JsonResponse ([ordered]@{ id = $reqId; ok = [bool]$ok })",
    "    } catch {",
    "        Write-JsonResponse ([ordered]@{ id = $reqId; ok = $false; available = $false; sessions = @() })",
    "    }",
    "}"
].map(line => line.trim()).join("\n");

let winWorker: ChildProcessWithoutNullStreams | null = null;
let winWorkerBuffer = "";
let winWorkerWarm = false;
let winWorkerQuitting = false;
let winWorkerQuitHooked = false;
let winWorkerFailures = 0;
let winWorkerNextSpawnAt = 0;
let winNextReqId = 1;
let winPending: WinPendingRequest | null = null;
let winWorkerQueue: Promise<void> = Promise.resolve();

function recordWinWorkerFailure() {
    if (winWorkerQuitting) return;
    winWorkerFailures++;
    const backoffMs = Math.min(
        WIN_PS_BACKOFF_MAX_MS,
        WIN_PS_BACKOFF_BASE_MS * 2 ** Math.min(winWorkerFailures - 1, 5)
    );
    winWorkerNextSpawnAt = Date.now() + backoffMs;
}

function rejectPendingWinRequest(message: string) {
    const pending = winPending;
    if (!pending) return;
    winPending = null;
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
}

function disposeWinWorker(reason: string, isQuitting = false) {
    if (isQuitting) {
        winWorkerQuitting = true;
    }

    rejectPendingWinRequest(reason);

    const child = winWorker;
    winWorker = null;
    winWorkerBuffer = "";
    winWorkerWarm = false;

    if (!child) return;

    try {
        if (!child.stdin.destroyed && child.stdin.writable) {
            child.stdin.end();
        }
    } catch {
        // Ignore pipe shutdown errors
    }

    try {
        if (!child.killed) {
            child.kill();
        }
    } catch {
        // Ignore termination errors
    }
}

function ensureWinQuitHook() {
    if (winWorkerQuitHooked) return;
    winWorkerQuitHooked = true;
    app.once("will-quit", () => {
        disposeWinWorker("Application is quitting", true);
    });
}

function handleWinWorkerExit(child: ChildProcessWithoutNullStreams) {
    if (winWorker !== child) return;
    winWorker = null;
    winWorkerBuffer = "";
    winWorkerWarm = false;
    rejectPendingWinRequest("Windows GSMTC worker exited unexpectedly");
    recordWinWorkerFailure();
}

function processWinWorkerStdout(child: ChildProcessWithoutNullStreams, chunk: string) {
    if (winWorker !== child) return;

    winWorkerBuffer += chunk;
    if (winWorkerBuffer.length > WIN_PS_MAX_BUFFER) {
        disposeWinWorker("Windows GSMTC worker output exceeded buffer limit");
        recordWinWorkerFailure();
        return;
    }

    let nlIdx = winWorkerBuffer.indexOf("\n");
    while (nlIdx !== -1) {
        const rawLine = winWorkerBuffer.slice(0, nlIdx);
        winWorkerBuffer = winWorkerBuffer.slice(nlIdx + 1);
        nlIdx = winWorkerBuffer.indexOf("\n");

        const cleaned = rawLine.replace(/\r$/, "").replace(/^\uFEFF/, "").trim();
        if (!cleaned) continue;

        const jsonStart = cleaned.indexOf("{");
        if (jsonStart === -1) continue;

        let parsed: WinGsmtcWorkerResponse;
        try {
            parsed = JSON.parse(cleaned.slice(jsonStart)) as WinGsmtcWorkerResponse;
        } catch {
            continue;
        }

        if (!parsed || typeof parsed !== "object") continue;

        const pending = winPending;
        if (pending && Number(parsed.id) === pending.id) {
            winPending = null;
            clearTimeout(pending.timer);
            winWorkerWarm = true;
            winWorkerFailures = 0;
            winWorkerNextSpawnAt = 0;
            pending.resolve(parsed);
        }
    }
}

function ensureWinWorker(): ChildProcessWithoutNullStreams {
    if (winWorkerQuitting) {
        throw new Error("Windows GSMTC worker is shutting down");
    }

    if (winWorker && !winWorker.killed && winWorker.exitCode === null) {
        return winWorker;
    }

    if (Date.now() < winWorkerNextSpawnAt) {
        throw new Error("Windows GSMTC worker respawn backoff active");
    }

    ensureWinQuitHook();

    const child = spawn(
        "powershell.exe",
        [
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "& ([ScriptBlock]::Create($env:EWOG_GSMTC_SCRIPT))"
        ],
        {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
            env: {
                ...process.env,
                EWOG_GSMTC_SCRIPT: WIN_PS_WORKER_SCRIPT
            }
        }
    );

    winWorker = child;
    winWorkerBuffer = "";
    winWorkerWarm = false;

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
        processWinWorkerStdout(child, chunk);
    });
    child.stderr.resume();
    child.stdin.on("error", () => {
        // Handled through worker exit/close lifecycle
    });
    child.on("error", () => {
        handleWinWorkerExit(child);
    });
    child.on("exit", () => {
        handleWinWorkerExit(child);
    });
    child.on("close", () => {
        handleWinWorkerExit(child);
    });

    return child;
}

function sendWinWorkerRequest(payload: WinGsmtcCommandPayload): Promise<WinGsmtcWorkerResponse> {
    const run = async (): Promise<WinGsmtcWorkerResponse> => {
        const child = ensureWinWorker();
        const id = winNextReqId++;
        const timeoutMs = winWorkerWarm ? WIN_PS_TIMEOUT_MS : WIN_PS_FIRST_TIMEOUT_MS;
        const line = `${JSON.stringify({ id, ...payload })}\n`;

        return new Promise<WinGsmtcWorkerResponse>((resolve, reject) => {
            const timer = setTimeout(() => {
                if (winPending?.id !== id) return;
                disposeWinWorker("Windows GSMTC worker request timed out");
                recordWinWorkerFailure();
            }, timeoutMs);

            winPending = { id, resolve, reject, timer };

            try {
                child.stdin.write(line, "utf8", err => {
                    if (!err) return;
                    if (winPending?.id === id) {
                        disposeWinWorker("Failed to write request to Windows GSMTC worker");
                        recordWinWorkerFailure();
                    }
                });
            } catch {
                disposeWinWorker("Failed to write request to Windows GSMTC worker");
                recordWinWorkerFailure();
            }
        });
    };

    const result = winWorkerQueue.then(run, run);
    winWorkerQueue = result.then(() => undefined, () => undefined);
    return result;
}

async function winPollState(preferredBus?: string): Promise<MprisPollResult> {
    const validPrefBus = preferredBus && isValidWinBusName(preferredBus) ? preferredBus : "";
    const prefApp = validPrefBus ? (winSessionAumidMap.get(validPrefBus) ?? "") : "";

    try {
        const parsed = await sendWinWorkerRequest({
            cmd: "poll",
            preferredBus: validPrefBus,
            preferredApp: prefApp
        });
        if (!parsed || typeof parsed !== "object" || parsed.available === false) {
            return { available: false, players: [], active: null };
        }

        const rawList: WinGsmtcSessionRaw[] = Array.isArray(parsed.sessions)
            ? (parsed.sessions as WinGsmtcSessionRaw[])
            : parsed.sessions && typeof parsed.sessions === "object"
                ? [parsed.sessions as WinGsmtcSessionRaw]
                : [];

        const players: MprisPlayer[] = [];
        const seenBus = new Set<string>();

        for (const item of rawList.slice(0, MAX_PLAYERS)) {
            if (!item || typeof item !== "object") continue;

            const appId = typeof item.appId === "string" ? item.appId : "";
            const rawBus = typeof item.busName === "string" && isValidWinBusName(item.busName)
                ? item.busName
                : `${WIN_BUS_PREFIX}${sanitizeWinAppId(appId)}`;

            let busName = rawBus;
            if (seenBus.has(busName)) {
                let suffix = 2;
                while (seenBus.has(`${rawBus}.${suffix}`)) suffix++;
                busName = `${rawBus}.${suffix}`;
            }
            if (!isValidWinBusName(busName)) continue;

            seenBus.add(busName);
            if (appId) winSessionAumidMap.set(busName, appId);

            const identity = deriveWinIdentity(appId);
            const rawStatus = typeof item.status === "string" ? item.status : "Stopped";
            const status: MprisPlaybackStatus = rawStatus === "Playing" || rawStatus === "Paused"
                ? rawStatus
                : "Stopped";

            const title = typeof item.title === "string" ? item.title.trim() : "";
            const artist = typeof item.artist === "string" ? item.artist.trim() : "";
            const album = typeof item.album === "string" ? item.album.trim() : "";
            const rawArt = typeof item.artUrl === "string" ? item.artUrl.trim() : "";
            const artUrl = rawArt.startsWith("data:image/") ? rawArt : "";

            const positionUs = typeof item.positionUs === "number" && Number.isFinite(item.positionUs)
                ? Math.max(0, Math.round(item.positionUs))
                : 0;
            const lengthUs = typeof item.lengthUs === "number" && Number.isFinite(item.lengthUs)
                ? Math.max(0, Math.round(item.lengthUs))
                : 0;

            const canPlay = item.canPlay !== false;
            const canPause = item.canPause !== false;
            const canGoNext = item.canGoNext === true;
            const canGoPrevious = item.canGoPrevious === true;
            const canSeek = item.canSeek === true;
            const hasShuffle = item.hasShuffle === true;
            const shuffle = hasShuffle && item.shuffle === true;
            const hasLoopStatus = item.hasLoopStatus === true;
            const rawLoop = typeof item.loopStatus === "string" ? item.loopStatus : "None";
            const loopStatus: MprisLoopStatus = rawLoop === "Playlist" || rawLoop === "Track"
                ? rawLoop
                : "None";
            const canControl = Boolean(
                canPlay || canPause || canGoNext || canGoPrevious || canSeek || hasShuffle || hasLoopStatus
            );

            players.push({
                busName,
                identity,
                label: identity,
                status,
                title,
                artist,
                album,
                artUrl,
                url: "",
                trackId: "",
                lengthUs,
                positionUs,
                volume: -1,
                shuffle,
                hasShuffle,
                loopStatus,
                hasLoopStatus,
                canGoNext,
                canGoPrevious,
                canPlay,
                canPause,
                canSeek,
                canControl,
                supportsPlaylists: false
            });
        }

        for (const cachedBus of winSessionAumidMap.keys()) {
            if (!seenBus.has(cachedBus)) winSessionAumidMap.delete(cachedBus);
        }

        if (players.length === 0) {
            return { available: true, players: [], active: null };
        }

        let active: MprisPlayer | null = null;
        if (validPrefBus) {
            active = players.find(p => p.busName === validPrefBus) ?? null;
        }
        if (!active) {
            active = players.find(p => p.status === "Playing")
                ?? players.find(p => p.status === "Paused" && p.title.length > 0)
                ?? players[0];
        }

        return { available: true, players, active };
    } catch {
        return { available: false, players: [], active: null };
    }
}

async function winControl(busName: string, action: MprisControlAction): Promise<boolean> {
    if (!isValidWinBusName(busName)) return false;
    try {
        const res = await sendWinWorkerRequest({
            cmd: "control",
            targetBus: busName,
            targetApp: winSessionAumidMap.get(busName) ?? "",
            action
        });
        return res.ok === true;
    } catch {
        return false;
    }
}

async function winSetPosition(busName: string, positionUs: number): Promise<boolean> {
    if (!isValidWinBusName(busName)) return false;
    const ticks = Math.max(0, Math.round(positionUs)) * 10;
    if (!Number.isSafeInteger(ticks)) return false;

    try {
        const res = await sendWinWorkerRequest({
            cmd: "setPosition",
            targetBus: busName,
            targetApp: winSessionAumidMap.get(busName) ?? "",
            ticks: String(ticks)
        });
        return res.ok === true;
    } catch {
        return false;
    }
}

async function winSetShuffle(busName: string, shuffle: boolean): Promise<boolean> {
    if (!isValidWinBusName(busName)) return false;
    try {
        const res = await sendWinWorkerRequest({
            cmd: "setShuffle",
            targetBus: busName,
            targetApp: winSessionAumidMap.get(busName) ?? "",
            shuffle
        });
        return res.ok === true;
    } catch {
        return false;
    }
}

async function winSetLoopStatus(busName: string, status: MprisLoopStatus): Promise<boolean> {
    if (!isValidWinBusName(busName)) return false;
    const winMode = status === "Playlist" ? "List" : status === "Track" ? "Track" : "None";
    try {
        const res = await sendWinWorkerRequest({
            cmd: "setLoop",
            targetBus: busName,
            targetApp: winSessionAumidMap.get(busName) ?? "",
            loopMode: winMode
        });
        return res.ok === true;
    } catch {
        return false;
    }
}

export async function pollState(_event: IpcMainInvokeEvent, preferredBus?: string): Promise<MprisPollResult> {
    if (process.platform === "win32") {
        return winPollState(preferredBus);
    }
    if (process.platform !== "linux") {
        return { available: false, players: [], active: null };
    }

    try {
        const listOut = await execGdbus([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.DBus",
            "--object-path",
            "/org/freedesktop/DBus",
            "--method",
            "org.freedesktop.DBus.ListNames"
        ]);
        const parsed = parseGVariant(listOut);
        const names = Array.isArray(parsed) && Array.isArray(parsed[0])
            ? parsed[0].filter((n): n is string => typeof n === "string" && isValidBusName(n)).slice(0, MAX_PLAYERS)
            : [];

        const activeSet = new Set(names);
        for (const cachedBus of identityCache.keys()) {
            if (!activeSet.has(cachedBus)) identityCache.delete(cachedBus);
        }
        for (const cachedBus of playlistsCapCache.keys()) {
            if (!activeSet.has(cachedBus)) playlistsCapCache.delete(cachedBus);
        }

        if (names.length === 0) {
            return { available: true, players: [], active: null };
        }

        const results = await Promise.allSettled(names.map(queryPlayer));
        const players: MprisPlayer[] = [];
        for (const res of results) {
            if (res.status === "fulfilled" && res.value) {
                players.push(res.value);
            }
        }

        if (players.length === 0) {
            return { available: true, players: [], active: null };
        }

        let active: MprisPlayer | null = null;
        if (preferredBus && isValidBusName(preferredBus)) {
            active = players.find(p => p.busName === preferredBus) ?? null;
        }
        if (!active) {
            active = players.find(p => p.status === "Playing")
                ?? players.find(p => p.status === "Paused" && p.title.length > 0)
                ?? players[0];
        }

        if (active) {
            const [resolvedArt, supportsPlaylists] = await Promise.all([
                resolveArtUrl(active.artUrl),
                checkSupportsPlaylists(active.busName)
            ]);
            active.artUrl = resolvedArt;
            active.supportsPlaylists = supportsPlaylists;
        }

        return { available: true, players, active };
    } catch {
        return { available: false, players: [], active: null };
    }
}

export async function control(
    _event: IpcMainInvokeEvent,
    busName: string,
    action: MprisControlAction
): Promise<boolean> {
    if (action !== "PlayPause" && action !== "Next" && action !== "Previous") return false;
    if (process.platform === "win32") return winControl(busName, action);
    if (process.platform !== "linux" || !isValidBusName(busName)) return false;

    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            `org.mpris.MediaPlayer2.Player.${action}`
        ]);
        return true;
    } catch {
        return false;
    }
}

export async function setPosition(
    _event: IpcMainInvokeEvent,
    busName: string,
    trackId: string,
    positionUs: number,
    currentPositionUs?: number
): Promise<boolean> {
    if (typeof positionUs !== "number" || !Number.isFinite(positionUs)) return false;
    if (process.platform === "win32") return winSetPosition(busName, positionUs);
    if (process.platform !== "linux" || !isValidBusName(busName)) return false;

    const targetUs = Math.max(0, Math.round(positionUs));

    try {
        if (isValidObjectPath(trackId) && trackId !== "/org/mpris/MediaPlayer2/TrackList/NoTrack") {
            await execGdbus([
                "call",
                "--session",
                "--dest",
                busName,
                "--object-path",
                "/org/mpris/MediaPlayer2",
                "--method",
                "org.mpris.MediaPlayer2.Player.SetPosition",
                "--",
                trackId,
                String(targetUs)
            ]);
            return true;
        }

        if (typeof currentPositionUs === "number" && Number.isFinite(currentPositionUs)) {
            const deltaUs = Math.round(targetUs - currentPositionUs);
            await execGdbus([
                "call",
                "--session",
                "--dest",
                busName,
                "--object-path",
                "/org/mpris/MediaPlayer2",
                "--method",
                "org.mpris.MediaPlayer2.Player.Seek",
                "--",
                String(deltaUs)
            ]);
            return true;
        }
        return false;
    } catch {
        return false;
    }
}

export async function setVolume(
    _event: IpcMainInvokeEvent,
    busName: string,
    volume: number
): Promise<boolean> {
    if (process.platform === "win32") return false;
    if (process.platform !== "linux" || !isValidBusName(busName)) return false;
    if (typeof volume !== "number" || !Number.isFinite(volume)) return false;

    const clamped = Math.max(0, Math.min(1, volume));

    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.Set",
            "org.mpris.MediaPlayer2.Player",
            "Volume",
            `<double ${clamped.toFixed(4)}>`
        ]);
        return true;
    } catch {
        return false;
    }
}

export async function setShuffle(
    _event: IpcMainInvokeEvent,
    busName: string,
    shuffle: boolean
): Promise<boolean> {
    if (typeof shuffle !== "boolean") return false;
    if (process.platform === "win32") return winSetShuffle(busName, shuffle);
    if (process.platform !== "linux" || !isValidBusName(busName)) return false;

    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.Set",
            "org.mpris.MediaPlayer2.Player",
            "Shuffle",
            shuffle ? "<true>" : "<false>"
        ]);
        return true;
    } catch {
        return false;
    }
}

export async function setLoopStatus(
    _event: IpcMainInvokeEvent,
    busName: string,
    status: MprisLoopStatus
): Promise<boolean> {
    if (status !== "None" && status !== "Playlist" && status !== "Track") return false;
    if (process.platform === "win32") return winSetLoopStatus(busName, status);
    if (process.platform !== "linux" || !isValidBusName(busName)) return false;

    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.freedesktop.DBus.Properties.Set",
            "org.mpris.MediaPlayer2.Player",
            "LoopStatus",
            `<'${status}'>`
        ]);
        return true;
    } catch {
        return false;
    }
}

export async function getPlaylists(
    _event: IpcMainInvokeEvent,
    busName: string
): Promise<MprisPlaylistItem[]> {
    if (process.platform === "win32") return [];
    if (process.platform !== "linux" || !isValidBusName(busName)) return [];

    try {
        const out = await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.mpris.MediaPlayer2.Playlists.GetPlaylists",
            "uint32 0",
            "uint32 30",
            "Alphabetical",
            "false"
        ]);
        const parsed = parseGVariant(out);
        const list = Array.isArray(parsed) && Array.isArray(parsed[0]) ? parsed[0] : [];
        const items: MprisPlaylistItem[] = [];
        for (const entry of list) {
            if (!Array.isArray(entry) || entry.length < 2) continue;
            const id = typeof entry[0] === "string" ? entry[0] : "";
            const name = typeof entry[1] === "string" ? entry[1].trim() : "";
            const icon = typeof entry[2] === "string" ? entry[2].trim() : "";
            if (isValidObjectPath(id) && name) {
                items.push({ id, name, icon });
            }
        }
        return items;
    } catch {
        return [];
    }
}

export async function activatePlaylist(
    _event: IpcMainInvokeEvent,
    busName: string,
    playlistId: string
): Promise<boolean> {
    if (process.platform === "win32") return false;
    if (process.platform !== "linux" || !isValidBusName(busName) || !isValidObjectPath(playlistId)) {
        return false;
    }

    try {
        await execGdbus([
            "call",
            "--session",
            "--dest",
            busName,
            "--object-path",
            "/org/mpris/MediaPlayer2",
            "--method",
            "org.mpris.MediaPlayer2.Playlists.ActivatePlaylist",
            "--",
            playlistId
        ]);
        return true;
    } catch {
        return false;
    }
}

function normalizeLyricsKey(artist: string, title: string): string {
    const a = artist.trim().toLowerCase().replace(/\s+/g, " ");
    const t = title.trim().toLowerCase().replace(/\s+/g, " ");
    return `${a}::${t}`;
}

function setLyricsCache(key: string, value: LyricsFetchResult) {
    if (lyricsCache.has(key)) lyricsCache.delete(key);
    lyricsCache.set(key, value);
    if (lyricsCache.size > MAX_LYRICS_CACHE) {
        const oldest = lyricsCache.keys().next().value;
        if (oldest !== undefined) lyricsCache.delete(oldest);
    }
}

function extractLyricsContent(rec: LrcLibRecord | null | undefined): LyricsFetchResult | null {
    if (!rec || typeof rec !== "object") return null;
    const synced = typeof rec.syncedLyrics === "string" && rec.syncedLyrics.trim().length > 0
        ? rec.syncedLyrics
        : null;
    const plain = typeof rec.plainLyrics === "string" && rec.plainLyrics.trim().length > 0
        ? rec.plainLyrics
        : null;
    const instrumental = rec.instrumental === true;

    if (!synced && !plain && !instrumental) return null;

    return {
        ok: true,
        syncedLyrics: synced,
        plainLyrics: plain,
        instrumental,
        trackName: typeof rec.trackName === "string" ? rec.trackName : undefined,
        artistName: typeof rec.artistName === "string" ? rec.artistName : undefined
    };
}

async function queryLrcLibGet(
    trackName: string,
    artistName: string,
    albumName?: string,
    durationSec?: number
): Promise<{ status: number; data: LrcLibRecord | null; networkError?: boolean; }> {
    const params = new URLSearchParams();
    params.set("track_name", trackName);
    params.set("artist_name", artistName);
    if (albumName && albumName.trim()) {
        params.set("album_name", albumName.trim());
    }
    if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
        params.set("duration", String(Math.round(durationSec)));
    }

    try {
        const res = await fetch(`${LRCLIB_BASE}/get?${params.toString()}`, {
            headers: LRCLIB_HEADERS,
            signal: AbortSignal.timeout(LRCLIB_TIMEOUT_MS)
        });
        if (res.status === 404) {
            return { status: 404, data: null };
        }
        if (!res.ok) {
            return { status: res.status, data: null, networkError: res.status >= 500 };
        }
        const json = (await res.json()) as LrcLibRecord;
        return { status: res.status, data: json };
    } catch {
        return { status: 0, data: null, networkError: true };
    }
}

async function queryLrcLibSearch(
    query: string
): Promise<{ ok: boolean; items: LrcLibRecord[]; networkError?: boolean; }> {
    const params = new URLSearchParams();
    params.set("q", query);

    try {
        const res = await fetch(`${LRCLIB_BASE}/search?${params.toString()}`, {
            headers: LRCLIB_HEADERS,
            signal: AbortSignal.timeout(LRCLIB_TIMEOUT_MS)
        });
        if (!res.ok) {
            return { ok: false, items: [], networkError: res.status >= 500 };
        }
        const json = await res.json();
        return {
            ok: true,
            items: Array.isArray(json) ? (json as LrcLibRecord[]) : []
        };
    } catch {
        return { ok: false, items: [], networkError: true };
    }
}

function pickBestSearchCandidate(
    items: LrcLibRecord[],
    targetTitle: string,
    targetArtist: string,
    durationSec?: number
): LrcLibRecord | null {
    const normTitle = targetTitle.trim().toLowerCase();
    const normArtist = targetArtist.trim().toLowerCase();
    const primaryArtist = normArtist.split(",")[0]?.trim() ?? "";
    const hasDuration = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0;

    let best: LrcLibRecord | null = null;
    let bestScore = -Infinity;

    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const hasSynced = typeof item.syncedLyrics === "string" && item.syncedLyrics.trim().length > 0;
        const hasPlain = typeof item.plainLyrics === "string" && item.plainLyrics.trim().length > 0;
        const isInstrumental = item.instrumental === true;
        if (!hasSynced && !hasPlain && !isInstrumental) continue;

        let score = hasSynced ? 1000 : hasPlain ? 500 : 200;

        const recTitle = typeof item.trackName === "string" ? item.trackName.trim().toLowerCase() : "";
        const recArtist = typeof item.artistName === "string" ? item.artistName.trim().toLowerCase() : "";

        if (normTitle && recTitle) {
            if (recTitle === normTitle) score += 220;
            else if (recTitle.includes(normTitle) || normTitle.includes(recTitle)) score += 90;
        }

        if (primaryArtist && recArtist) {
            if (recArtist === normArtist || recArtist === primaryArtist) score += 160;
            else if (recArtist.includes(primaryArtist) || primaryArtist.includes(recArtist)) score += 70;
        }

        if (hasDuration && typeof item.duration === "number" && Number.isFinite(item.duration) && item.duration > 0) {
            const diff = Math.abs(item.duration - durationSec);
            if (diff <= 3) score += 140;
            else if (diff <= 10) score += 70;
            else if (diff <= 25) score += 15;
            else score -= Math.min(250, Math.round(diff * 2));
        }

        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }

    return best;
}

export async function fetchLyrics(
    _event: IpcMainInvokeEvent,
    title: string,
    artist: string,
    album?: string,
    durationSec?: number,
    forceRefresh?: boolean
): Promise<LyricsFetchResult> {
    const rawTitle = typeof title === "string" ? title.trim() : "";
    const rawArtist = typeof artist === "string" ? artist.trim() : "";
    if (!rawTitle && !rawArtist) {
        return { ok: true, syncedLyrics: null, plainLyrics: null, instrumental: false };
    }

    const cleaned = sanitizeTrackQuery(rawTitle, rawArtist);
    const cacheKey = normalizeLyricsKey(cleaned.artist, cleaned.title);

    if (!forceRefresh) {
        const cached = lyricsCache.get(cacheKey);
        if (cached !== undefined) {
            // Refresh LRU order
            lyricsCache.delete(cacheKey);
            lyricsCache.set(cacheKey, cached);
            return cached;
        }
    }

    const cleanAlbum = typeof album === "string" ? album.trim() : undefined;
    const validDuration = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0
        ? durationSec
        : undefined;

    let anySuccessResponse = false;
    let anyNetworkError = false;

    // 1. Direct exact lookup on /api/get
    if (cleaned.title && cleaned.artist) {
        const direct = await queryLrcLibGet(cleaned.title, cleaned.artist, cleanAlbum, validDuration);
        if (direct.networkError) anyNetworkError = true;
        else anySuccessResponse = true;

        const directResult = extractLyricsContent(direct.data);
        if (directResult) {
            setLyricsCache(cacheKey, directResult);
            return directResult;
        }
    }

    // 2. If title looks like "Artist - Song" (e.g., YouTube channel name as MPRIS artist), try parsed pair
    const split = splitArtistTitle(cleaned.title);
    const hasDistinctSplit = Boolean(
        split
        && (split.artist.toLowerCase() !== cleaned.artist.toLowerCase()
            || split.title.toLowerCase() !== cleaned.title.toLowerCase())
    );

    if (split && hasDistinctSplit) {
        const splitDirect = await queryLrcLibGet(split.title, split.artist, undefined, validDuration);
        if (splitDirect.networkError) anyNetworkError = true;
        else anySuccessResponse = true;

        const splitResult = extractLyricsContent(splitDirect.data);
        if (splitResult) {
            setLyricsCache(cacheKey, splitResult);
            return splitResult;
        }
    }

    // 3. Fallback search on /api/search preferring syncedLyrics + closest duration
    const searchCandidates: { query: string; targetTitle: string; targetArtist: string; }[] = [];
    if (split && hasDistinctSplit) {
        searchCandidates.push({
            query: `${split.artist} ${split.title}`.trim(),
            targetTitle: split.title,
            targetArtist: split.artist
        });
    }

    const primaryQuery = [cleaned.artist, cleaned.title].filter(Boolean).join(" ").trim();
    if (primaryQuery && !searchCandidates.some(c => c.query.toLowerCase() === primaryQuery.toLowerCase())) {
        searchCandidates.push({
            query: primaryQuery,
            targetTitle: cleaned.title,
            targetArtist: cleaned.artist
        });
    }

    if (cleaned.title && cleaned.artist && cleaned.title.toLowerCase() !== primaryQuery.toLowerCase()) {
        searchCandidates.push({
            query: cleaned.title,
            targetTitle: cleaned.title,
            targetArtist: cleaned.artist
        });
    }

    for (const candidate of searchCandidates) {
        const searchRes = await queryLrcLibSearch(candidate.query);
        if (searchRes.networkError) {
            anyNetworkError = true;
            continue;
        }
        anySuccessResponse = true;

        const best = pickBestSearchCandidate(
            searchRes.items,
            candidate.targetTitle,
            candidate.targetArtist,
            validDuration
        );
        const extracted = extractLyricsContent(best);
        if (extracted) {
            setLyricsCache(cacheKey, extracted);
            return extracted;
        }
    }

    if (!anySuccessResponse && anyNetworkError) {
        return { ok: false, error: "Could not connect to the lyrics service." };
    }

    const notFound: LyricsFetchResult = {
        ok: true,
        syncedLyrics: null,
        plainLyrics: null,
        instrumental: false
    };
    setLyricsCache(cacheKey, notFound);
    return notFound;
}
