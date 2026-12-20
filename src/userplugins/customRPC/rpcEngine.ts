import { Logger } from "@utils/Logger";
import { ApplicationAssetUtils, FluxDispatcher } from "@webpack/common";

export const SOCKET_ID = "EwogCustomRPC";
export const DISCORD_DEV_PORTAL_URL = "https://discord.com/developers/applications";

const logger = new Logger("CustomRPC");
const SNOWFLAKE_RE = /^\d{17,20}$/;
const STREAM_URL_RE = /^https?:\/\/(?:www\.)?(?:twitch\.tv|youtube\.com|youtu\.be)\/\S+/i;
const MAX_CACHE_ENTRIES = 128;

export type RpcActivityType = 0 | 1 | 2 | 3 | 5;
export type RpcTimestampMode = "none" | "now" | "custom";

export interface RpcConfig {
    applicationId: string;
    activityType: RpcActivityType;
    name: string;
    details: string;
    state: string;
    streamUrl: string;
    timestampMode: RpcTimestampMode;
    startTimestamp: string;
    endTimestamp: string;
    largeImage: string;
    largeText: string;
    smallImage: string;
    smallText: string;
    button1Label: string;
    button1Url: string;
    button2Label: string;
    button2Url: string;
    partySize: string;
    partyMax: string;
}

export interface RpcPreset {
    id: string;
    title: string;
    savedAt: number;
    config: RpcConfig;
}

export interface RpcTemplate {
    id: string;
    enTitle: string;
    trTitle: string;
    enTag: string;
    trTag: string;
    patch: Partial<RpcConfig>;
}

export interface RpcActivityPayload {
    application_id: string;
    name: string;
    type: RpcActivityType;
    flags: number;
    details?: string;
    state?: string;
    url?: string;
    timestamps?: {
        start?: number;
        end?: number;
    };
    assets?: {
        large_image?: string;
        large_text?: string;
        small_image?: string;
        small_text?: string;
    };
    party?: {
        size: [number, number];
    };
    buttons?: string[];
    metadata?: {
        button_urls: string[];
    };
}

export interface RpcApplyResult {
    ok: boolean;
    errorCode?: "invalid_app_id" | "missing_name" | "invalid_stream_url" | "cancelled";
    unresolvedImages?: string[];
}

export const QUICK_TEMPLATES: ReadonlyArray<RpcTemplate> = [
    {
        id: "watching-you",
        enTitle: "Watching You (~221K hrs)",
        trTitle: "Seni İzliyor (~221B saat)",
        enTag: "Watching",
        trTag: "İzliyor",
        patch: {
            activityType: 3,
            name: "swarlex",
            details: "seni izliyor",
            state: "",
            streamUrl: "",
            timestampMode: "custom",
            startTimestamp: "1000000000",
            endTimestamp: "",
            partySize: "",
            partyMax: ""
        }
    },
    {
        id: "coding-ewog",
        enTitle: "Coding in Ewog",
        trTitle: "Ewog'da Kod Yazıyor",
        enTag: "Playing",
        trTag: "Oynuyor",
        patch: {
            activityType: 0,
            name: "Ewog Studio",
            details: "Building something cool",
            state: "In workspace",
            streamUrl: "",
            timestampMode: "now",
            startTimestamp: "",
            endTimestamp: "",
            partySize: "",
            partyMax: ""
        }
    },
    {
        id: "late-night-vibes",
        enTitle: "Late Night Vibes",
        trTitle: "Gece Modu",
        enTag: "Listening",
        trTag: "Dinliyor",
        patch: {
            activityType: 2,
            name: "Lo-Fi Radio",
            details: "Chill Beats",
            state: "Late night session",
            streamUrl: "",
            timestampMode: "now",
            startTimestamp: "",
            endTimestamp: "",
            partySize: "",
            partyMax: ""
        }
    }
];

export const QUICK_TIMESTAMPS: ReadonlyArray<{
    id: string;
    enLabel: string;
    trLabel: string;
    mode: RpcTimestampMode;
    unixSeconds?: string;
}> = [
    { id: "now", enLabel: "Now", trLabel: "Şimdi", mode: "now" },
    { id: "2001", enLabel: "2001 (~221K hrs)", trLabel: "2001 (~221B sa)", mode: "custom", unixSeconds: "1000000000" },
    { id: "1970", enLabel: "1970 (Max ~498K+ hrs)", trLabel: "1970 (Maks ~498B+ sa)", mode: "custom", unixSeconds: "1" },
    { id: "2015", enLabel: "2015 (Discord Launch)", trLabel: "2015 (Discord Açılışı)", mode: "custom", unixSeconds: "1431504000" }
];

const assetResolveCache = new Map<string, string>();
let applySequence = 0;
let sessionStartTimestampMs = Date.now();
let lastDispatchedActivity: RpcActivityPayload | null = null;

export function normalizeActivityType(value: unknown): RpcActivityType {
    const num = Number(value);
    if (num === 0 || num === 1 || num === 2 || num === 3 || num === 5) return num;
    return 0;
}

export function normalizeTimestampMode(value: unknown): RpcTimestampMode {
    if (value === "none" || value === "now" || value === "custom") return value;
    return "now";
}

export function isValidSnowflake(value: string): boolean {
    return SNOWFLAKE_RE.test(value.trim());
}

export function isValidHttpUrl(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return false;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

export function isValidStreamUrl(value: string): boolean {
    const trimmed = value.trim();
    return Boolean(trimmed) && isValidHttpUrl(trimmed) && STREAM_URL_RE.test(trimmed);
}

/**
 * Parses a Unix timestamp input (seconds or milliseconds) into epoch milliseconds.
 * Values in `(0, 1e11)` are treated as Unix seconds and multiplied by 1000.
 */
export function parseUnixTimestampMs(raw: string): number | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    const ms = num < 1e11 ? num * 1000 : num;
    return Math.floor(ms);
}

export function msToDatetimeLocalValue(ms: number | undefined): string {
    if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return "";
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    const year = String(date.getFullYear()).padStart(4, "0");
    return `${year}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function datetimeLocalToUnixSeconds(value: string): string {
    if (!value.trim()) return "";
    const ms = Date.parse(value);
    if (!Number.isFinite(ms) || ms <= 0) return "";
    return String(Math.floor(ms / 1000));
}

export function parsePartySize(curRaw: string, maxRaw: string): [number, number] | undefined {
    const cur = Number.parseInt(curRaw.trim(), 10);
    const max = Number.parseInt(maxRaw.trim(), 10);
    if (!Number.isFinite(cur) || !Number.isFinite(max)) return undefined;
    if (cur < 1 || max < cur) return undefined;
    return [cur, max];
}

export function formatDurationClock(totalSeconds: number): string {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const seconds = safe % 60;
    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");
    if (hours > 0) {
        return `${hours}:${mm}:${ss}`;
    }
    return `${mm}:${ss}`;
}

export function getPreviewImageUrl(raw: string, applicationId: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        return trimmed;
    }
    if (trimmed.startsWith("mp:")) {
        return `https://media.discordapp.net/${trimmed.slice(3)}`;
    }
    if (isValidSnowflake(trimmed) && isValidSnowflake(applicationId)) {
        return `https://cdn.discordapp.com/app-assets/${applicationId.trim()}/${trimmed}.png`;
    }
    return null;
}

export function getSessionStartMs(): number {
    return sessionStartTimestampMs;
}

export function resetSessionStartMs(): number {
    sessionStartTimestampMs = Date.now();
    return sessionStartTimestampMs;
}

export function getLastDispatchedActivity(): RpcActivityPayload | null {
    return lastDispatchedActivity;
}

function setCachedAsset(cacheKey: string, resolved: string) {
    if (assetResolveCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = assetResolveCache.keys().next().value;
        if (oldestKey !== undefined) {
            assetResolveCache.delete(oldestKey);
        }
    }
    assetResolveCache.set(cacheKey, resolved);
}

async function resolveImageAsset(
    appId: string,
    rawInput: string
): Promise<{ asset: string | undefined; failedExternal: boolean; }> {
    const trimmed = rawInput.trim();
    if (!trimmed) return { asset: undefined, failedExternal: false };

    if (trimmed.startsWith("mp:") || isValidSnowflake(trimmed)) {
        return { asset: trimmed, failedExternal: false };
    }

    const isExternalUrl = trimmed.startsWith("http://") || trimmed.startsWith("https://");
    const cacheKey = `${appId}::${trimmed}`;
    const cached = assetResolveCache.get(cacheKey);
    if (cached) {
        return { asset: cached, failedExternal: false };
    }

    if (typeof ApplicationAssetUtils?.fetchAssetIds !== "function") {
        return {
            asset: isExternalUrl ? undefined : trimmed,
            failedExternal: isExternalUrl
        };
    }

    try {
        const result = await ApplicationAssetUtils.fetchAssetIds(appId, [trimmed]);
        const resolved = Array.isArray(result) ? result[0] : undefined;
        if (typeof resolved === "string" && resolved.length > 0) {
            setCachedAsset(cacheKey, resolved);
            return { asset: resolved, failedExternal: false };
        }
    } catch (err) {
        logger.warn(`Failed resolving image asset "${trimmed}"`, err);
    }

    if (isExternalUrl) {
        return { asset: undefined, failedExternal: true };
    }

    // Fall back to raw Developer Portal asset key if fetchAssetIds returned empty.
    return { asset: trimmed, failedExternal: false };
}

function clampString(value: string, maxLen: number): string {
    const trimmed = value.trim();
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function parsePresetsJson(raw: string): RpcPreset[] {
    if (!raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: RpcPreset[] = [];
        for (const item of parsed) {
            if (!item || typeof item !== "object") continue;
            const id = typeof item.id === "string" && item.id ? item.id : `${Date.now()}-${out.length}`;
            const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : "Preset";
            const savedAt = typeof item.savedAt === "number" ? item.savedAt : Date.now();
            const cfg = item.config;
            if (!cfg || typeof cfg !== "object") continue;
            out.push({
                id,
                title,
                savedAt,
                config: {
                    applicationId: typeof cfg.applicationId === "string" ? cfg.applicationId : "",
                    activityType: normalizeActivityType(cfg.activityType),
                    name: typeof cfg.name === "string" ? cfg.name : "",
                    details: typeof cfg.details === "string" ? cfg.details : "",
                    state: typeof cfg.state === "string" ? cfg.state : "",
                    streamUrl: typeof cfg.streamUrl === "string" ? cfg.streamUrl : "",
                    timestampMode: normalizeTimestampMode(cfg.timestampMode),
                    startTimestamp: typeof cfg.startTimestamp === "string" ? cfg.startTimestamp : "",
                    endTimestamp: typeof cfg.endTimestamp === "string" ? cfg.endTimestamp : "",
                    largeImage: typeof cfg.largeImage === "string" ? cfg.largeImage : "",
                    largeText: typeof cfg.largeText === "string" ? cfg.largeText : "",
                    smallImage: typeof cfg.smallImage === "string" ? cfg.smallImage : "",
                    smallText: typeof cfg.smallText === "string" ? cfg.smallText : "",
                    button1Label: typeof cfg.button1Label === "string" ? cfg.button1Label : "",
                    button1Url: typeof cfg.button1Url === "string" ? cfg.button1Url : "",
                    button2Label: typeof cfg.button2Label === "string" ? cfg.button2Label : "",
                    button2Url: typeof cfg.button2Url === "string" ? cfg.button2Url : "",
                    partySize: typeof cfg.partySize === "string" ? cfg.partySize : "",
                    partyMax: typeof cfg.partyMax === "string" ? cfg.partyMax : ""
                }
            });
        }
        return out;
    } catch {
        return [];
    }
}

export function serializePresets(presets: RpcPreset[]): string {
    return JSON.stringify(presets);
}

export function clearCustomRpc(): void {
    applySequence++;
    lastDispatchedActivity = null;
    if (!FluxDispatcher?.dispatch) return;
    FluxDispatcher.dispatch({
        type: "LOCAL_ACTIVITY_UPDATE",
        activity: null,
        socketId: SOCKET_ID
    });
}

export async function applyCustomRpc(
    config: RpcConfig,
    options?: { resetNowTimer?: boolean; }
): Promise<RpcApplyResult> {
    const seq = ++applySequence;
    const appId = config.applicationId.trim();
    if (!isValidSnowflake(appId)) {
        return { ok: false, errorCode: "invalid_app_id" };
    }

    const name = clampString(config.name, 128);
    if (!name) {
        return { ok: false, errorCode: "missing_name" };
    }

    const activityType = normalizeActivityType(config.activityType);
    const streamUrl = config.streamUrl.trim();
    if (activityType === 1 && !isValidStreamUrl(streamUrl)) {
        return { ok: false, errorCode: "invalid_stream_url" };
    }

    const unresolvedImages: string[] = [];
    const [largeRes, smallRes] = await Promise.all([
        resolveImageAsset(appId, config.largeImage),
        resolveImageAsset(appId, config.smallImage)
    ]);

    if (seq !== applySequence) {
        return { ok: false, errorCode: "cancelled" };
    }

    if (largeRes.failedExternal) unresolvedImages.push("large");
    if (smallRes.failedExternal) unresolvedImages.push("small");

    const activity: RpcActivityPayload = {
        application_id: appId,
        name,
        type: activityType,
        flags: 1 << 0
    };

    if (activityType === 1) {
        activity.url = streamUrl;
    }

    const details = clampString(config.details, 128);
    if (details) activity.details = details;

    const state = clampString(config.state, 128);
    if (state) activity.state = state;

    const timestampMode = normalizeTimestampMode(config.timestampMode);
    if (timestampMode === "now") {
        const start = options?.resetNowTimer ? resetSessionStartMs() : sessionStartTimestampMs;
        activity.timestamps = { start };
    } else if (timestampMode === "custom") {
        const start = parseUnixTimestampMs(config.startTimestamp);
        const end = parseUnixTimestampMs(config.endTimestamp);
        if (start !== undefined || end !== undefined) {
            activity.timestamps = {};
            if (start !== undefined) activity.timestamps.start = start;
            if (end !== undefined && (start === undefined || end > start)) {
                activity.timestamps.end = end;
            }
        }
    }

    const largeText = clampString(config.largeText, 128);
    const smallText = clampString(config.smallText, 128);
    if (largeRes.asset || smallRes.asset) {
        activity.assets = {};
        if (largeRes.asset) {
            activity.assets.large_image = largeRes.asset;
            if (largeText) activity.assets.large_text = largeText;
        }
        if (smallRes.asset) {
            activity.assets.small_image = smallRes.asset;
            if (smallText) activity.assets.small_text = smallText;
        }
    }

    const partySize = parsePartySize(config.partySize, config.partyMax);
    if (partySize) {
        activity.party = { size: partySize };
    }

    const validButtons: Array<{ label: string; url: string; }> = [];
    const candidates = [
        { label: clampString(config.button1Label, 32), url: config.button1Url.trim() },
        { label: clampString(config.button2Label, 32), url: config.button2Url.trim() }
    ];
    for (const candidate of candidates) {
        if (candidate.label && isValidHttpUrl(candidate.url)) {
            validButtons.push(candidate);
        }
    }
    if (validButtons.length > 0) {
        activity.buttons = validButtons.map(b => b.label);
        activity.metadata = { button_urls: validButtons.map(b => b.url) };
    }

    if (!FluxDispatcher?.dispatch) {
        logger.warn("FluxDispatcher not ready; skipping LOCAL_ACTIVITY_UPDATE dispatch");
        return { ok: false, errorCode: "cancelled" };
    }

    lastDispatchedActivity = activity;
    FluxDispatcher.dispatch({
        type: "LOCAL_ACTIVITY_UPDATE",
        activity,
        socketId: SOCKET_ID
    });

    return {
        ok: true,
        unresolvedImages: unresolvedImages.length > 0 ? unresolvedImages : undefined
    };
}
