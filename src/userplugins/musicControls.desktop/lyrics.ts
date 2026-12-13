export interface LyricLine {
    timeMs: number;
    text: string;
}

export interface SanitizedTrackQuery {
    title: string;
    artist: string;
}

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LEADING_TIMESTAMPS_RE = /^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/;
const INLINE_WORD_TS_RE = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;
const OFFSET_TAG_RE = /^\[offset\s*:\s*([+-]?\d+)\s*\]$/i;

const BRACKET_NOISE_RE = /[[(【](?:[^\])】]*?\b(?:official(?:\s+(?:music|lyric|lyrics|audio|visualizer|hd|4k|video|mv|m\/v|clip))?|music\s+video|lyric(?:s)?\s*(?:video)?|audio(?:\s+only)?|visualizer|performance\s+video|video\s+clip|clip\s+officiel|mv|m\/v|hd|hq|4k|8k|remaster(?:ed)?(?:\s+\d{4})?|explicit|clean|bonus\s+track|radio\s+edit|single\s+version|album\s+version|original\s+mix|ost|soundtrack|ncs\s+release|topic|live(?:\s+at\b[^\])】]*)?|feat\.?|ft\.?|featuring|with\s+[^\])】]+)[^\])】]*)[\])】]/gi;

const TRAILING_PIPE_RE = /\s*[|｜]\s*.*$/;
const TRAILING_SLASH_NOISE_RE = /\s*\/\/\s*.*$/;
const TRAILING_DASH_NOISE_RE = /\s+[-–—]\s+(?:official(?:\s+(?:music|lyric|lyrics|audio|visualizer|video|mv|m\/v))?|music\s+video|lyric(?:s)?\s*(?:video)?|audio|visualizer|remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster(?:ed)?|radio\s+edit|single\s+version|album\s+version|explicit|clean|live|hd|hq|4k)\b.*$/i;
const TRAILING_FEAT_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;
const ARTIST_TOPIC_RE = /\s*[-–—]\s*topic$/i;
const GENERIC_ARTIST_RE = /^(?:youtube(?:\s+music)?|unknown(?:\s+artist)?|various(?:\s+artists)?|bilinmeyen)$/i;
const SPLIT_SEP_RE = /\s+[-–—]\s+/;

function collapseWhitespace(str: string): string {
    return str.replace(/\s+/g, " ").trim();
}

function stripTitleNoise(rawTitle: string): string {
    let s = rawTitle.trim();
    if (!s) return "";

    s = s.replace(TRAILING_PIPE_RE, "");
    s = s.replace(TRAILING_SLASH_NOISE_RE, "");

    // Strip bracketed tags iteratively in case multiple tags appear consecutively
    for (let i = 0; i < 4; i++) {
        const next = s.replace(BRACKET_NOISE_RE, " ");
        if (next === s) break;
        s = next;
    }

    s = s.replace(TRAILING_DASH_NOISE_RE, "");
    s = s.replace(TRAILING_FEAT_RE, "");
    s = collapseWhitespace(s);

    // Strip dangling outer quotes or trailing separators
    s = s.replace(/^["'“”]+|["'“”]+$/g, "").trim();
    s = s.replace(/[-–—:|]+$/, "").trim();

    return s || collapseWhitespace(rawTitle);
}

function stripArtistNoise(rawArtist: string): string {
    let s = rawArtist.trim();
    if (!s) return "";
    s = s.replace(ARTIST_TOPIC_RE, "");
    s = collapseWhitespace(s);
    return s;
}

/**
 * Splits a combined `"Artist - Track"` string (common on YouTube/MPRIS) when
 * both sides are non-empty.
 */
export function splitArtistTitle(rawTitle: string): SanitizedTrackQuery | null {
    const cleaned = stripTitleNoise(rawTitle);
    const match = SPLIT_SEP_RE.exec(cleaned);
    if (!match || match.index <= 0) return null;

    const left = cleaned.slice(0, match.index).trim();
    const right = cleaned.slice(match.index + match[0].length).trim();
    if (!left || !right) return null;

    return { artist: left, title: right };
}

/**
 * Cleans noisy YouTube/MPRIS track titles and artist names before querying LRCLIB.
 */
export function sanitizeTrackQuery(title: string, artist: string): SanitizedTrackQuery {
    let cleanTitle = stripTitleNoise(title);
    let cleanArtist = stripArtistNoise(artist);

    if (GENERIC_ARTIST_RE.test(cleanArtist)) {
        cleanArtist = "";
    }

    // If artist is missing, attempt to extract `"Artist - Song"` from title
    if (!cleanArtist) {
        const split = splitArtistTitle(cleanTitle);
        if (split) {
            cleanArtist = split.artist;
            cleanTitle = split.title;
        }
    } else {
        // Remove redundant `"Artist - "` prefix when the title repeats the artist
        const split = splitArtistTitle(cleanTitle);
        if (split && split.artist.toLowerCase() === cleanArtist.toLowerCase()) {
            cleanTitle = split.title;
        }
    }

    return {
        title: collapseWhitespace(cleanTitle),
        artist: collapseWhitespace(cleanArtist)
    };
}

/**
 * Parses standard LRC text (`[mm:ss.xx]` / `[mm:ss.xxx]`, including multi-timestamp
 * lines like `[00:12.00][01:02.00]Chorus`) into chronologically sorted `LyricLine[]`.
 */
export function parseLrc(lrc: string): LyricLine[] {
    if (!lrc) return [];

    const rawLines = lrc.split(/\r?\n/);
    let offsetMs = 0;
    const entries: { timeMs: number; text: string; order: number; }[] = [];
    let order = 0;

    for (const raw of rawLines) {
        const trimmed = raw.trim();
        if (!trimmed) continue;

        const offsetMatch = OFFSET_TAG_RE.exec(trimmed);
        if (offsetMatch) {
            const parsedOffset = Number(offsetMatch[1]);
            if (Number.isFinite(parsedOffset)) offsetMs = parsedOffset;
            continue;
        }

        const leadingMatch = LEADING_TIMESTAMPS_RE.exec(trimmed);
        if (!leadingMatch) continue;

        const prefix = leadingMatch[0];
        const text = trimmed
            .slice(prefix.length)
            .replace(INLINE_WORD_TS_RE, "")
            .trim();

        TIMESTAMP_RE.lastIndex = 0;
        let tsMatch: RegExpExecArray | null;
        while ((tsMatch = TIMESTAMP_RE.exec(prefix)) !== null) {
            const mins = Number(tsMatch[1]);
            const secs = Number(tsMatch[2]);
            const fracRaw = tsMatch[3] ?? "";
            const ms = fracRaw ? Number(fracRaw.padEnd(3, "0").slice(0, 3)) : 0;
            if (!Number.isFinite(mins) || !Number.isFinite(secs) || !Number.isFinite(ms)) continue;

            const timeMs = Math.max(0, mins * 60_000 + secs * 1000 + ms - offsetMs);
            entries.push({ timeMs, text, order: order++ });
        }
    }

    entries.sort((a, b) => (a.timeMs !== b.timeMs ? a.timeMs - b.timeMs : a.order - b.order));

    // Drop leading empty break markers and collapse consecutive empty break markers
    const result: LyricLine[] = [];
    for (const entry of entries) {
        if (!entry.text) {
            if (result.length === 0 || result[result.length - 1].text === "") continue;
        }
        result.push({ timeMs: entry.timeMs, text: entry.text });
    }

    return result;
}

/**
 * Returns the index of the active lyric line for `positionMs` using binary search,
 * or `-1` if playback is before the first timestamped line.
 */
export function findActiveLyricIndex(lines: LyricLine[], positionMs: number): number {
    if (lines.length === 0 || positionMs < lines[0].timeMs) return -1;

    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;

    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (lines[mid].timeMs <= positionMs) {
            ans = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    return ans;
}
