import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { zustandCreate } from "@webpack/common";

export const CHANGELOG_CATEGORIES = {
    ALL: "all",
    CHANNELS: "channels",
    ROLES: "roles",
    MEDIA: "media",
    SERVER: "server"
} as const;

export type ChangelogFilterCategory = (typeof CHANGELOG_CATEGORIES)[keyof typeof CHANGELOG_CATEGORIES];
export type ChangelogCategory = Exclude<ChangelogFilterCategory, "all">;

export const CHANGELOG_ACTIONS = {
    ADDED: "added",
    REMOVED: "removed",
    UPDATED: "updated"
} as const;

export type ChangelogAction = (typeof CHANGELOG_ACTIONS)[keyof typeof CHANGELOG_ACTIONS];

export const CHANGELOG_ENTITY_KINDS = {
    GUILD: "guild",
    CHANNEL: "channel",
    ROLE: "role",
    EMOJI: "emoji",
    STICKER: "sticker"
} as const;

export type ChangelogEntityKind = (typeof CHANGELOG_ENTITY_KINDS)[keyof typeof CHANGELOG_ENTITY_KINDS];

export interface ChangelogDiffItem {
    field: string;
    labelEn: string;
    labelTr: string;
    oldValue: string;
    newValue: string;
    oldColor?: string;
    newColor?: string;
}

export interface ChangelogMediaAsset {
    kind: "emoji" | "sticker";
    id: string;
    name: string;
    url: string;
    animated: boolean;
    formatType?: number;
}

export interface ServerChangelogEntry {
    id: string;
    timestamp: number;
    guildId: string;
    guildName: string;
    guildIconUrl?: string;
    category: ChangelogCategory;
    entityKind: ChangelogEntityKind;
    action: ChangelogAction;
    entityId: string;
    entityName: string;
    entityColor?: string;
    diffs: ChangelogDiffItem[];
    media?: ChangelogMediaAsset;
}

export type NewServerChangelogEntry = Omit<ServerChangelogEntry, "id">;

export const STORAGE_KEY = "Ewog_ServerChangelog_v1";
export const MAX_ENTRIES = 600;
const SAVE_DEBOUNCE_MS = 1200;

const logger = new Logger("ServerChangelog");

interface ServerChangelogState {
    entries: ServerChangelogEntry[];
    loaded: boolean;
}

interface ServerChangelogStoreHook {
    <T>(selector: (state: ServerChangelogState) => T): T;
    getState(): ServerChangelogState;
    setState(partial: Partial<ServerChangelogState>): void;
}

export const useServerChangelog: ServerChangelogStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        entries: [],
        loaded: false
    }))
);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;
let entrySeq = 0;

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

export function formatTimestampFull(ms: number): string {
    const d = new Date(ms);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatRelativeShort(ms: number, lang?: EwogLanguage): string {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 45) return t("just now", "az önce", lang);
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t(`${diffMin}m ago`, `${diffMin} dk önce`, lang);
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return t(`${diffHour}h ago`, `${diffHour} sa önce`, lang);
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 14) return t(`${diffDay}d ago`, `${diffDay} gün önce`, lang);
    const d = new Date(ms);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isValidCategory(value: unknown): value is ChangelogCategory {
    return value === "channels" || value === "roles" || value === "media" || value === "server";
}

function isValidAction(value: unknown): value is ChangelogAction {
    return value === "added" || value === "removed" || value === "updated";
}

function isValidEntityKind(value: unknown): value is ChangelogEntityKind {
    return value === "guild" || value === "channel" || value === "role" || value === "emoji" || value === "sticker";
}

function sanitizeDiff(raw: unknown): ChangelogDiffItem | null {
    if (!isRecord(raw)) return null;
    if (
        typeof raw.field !== "string"
        || typeof raw.labelEn !== "string"
        || typeof raw.labelTr !== "string"
        || typeof raw.oldValue !== "string"
        || typeof raw.newValue !== "string"
    ) {
        return null;
    }
    return {
        field: raw.field,
        labelEn: raw.labelEn,
        labelTr: raw.labelTr,
        oldValue: raw.oldValue,
        newValue: raw.newValue,
        oldColor: typeof raw.oldColor === "string" ? raw.oldColor : undefined,
        newColor: typeof raw.newColor === "string" ? raw.newColor : undefined
    };
}

const ALLOWED_MEDIA_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

function isAllowedDiscordMediaUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === "https:"
            && !parsed.username
            && !parsed.password
            && ALLOWED_MEDIA_HOSTS.has(parsed.host);
    } catch {
        return false;
    }
}

function sanitizeMedia(raw: unknown): ChangelogMediaAsset | undefined {
    if (!isRecord(raw)) return undefined;
    if (
        (raw.kind !== "emoji" && raw.kind !== "sticker")
        || typeof raw.id !== "string"
        || typeof raw.name !== "string"
        || typeof raw.url !== "string"
        || !isAllowedDiscordMediaUrl(raw.url)
    ) {
        return undefined;
    }
    return {
        kind: raw.kind,
        id: raw.id,
        name: raw.name,
        url: raw.url,
        animated: Boolean(raw.animated),
        formatType: typeof raw.formatType === "number" ? raw.formatType : undefined
    };
}

function sanitizeEntry(raw: unknown): ServerChangelogEntry | null {
    if (!isRecord(raw)) return null;
    if (
        typeof raw.id !== "string"
        || typeof raw.timestamp !== "number"
        || typeof raw.guildId !== "string"
        || typeof raw.guildName !== "string"
        || !isValidCategory(raw.category)
        || !isValidEntityKind(raw.entityKind)
        || !isValidAction(raw.action)
        || typeof raw.entityId !== "string"
        || typeof raw.entityName !== "string"
    ) {
        return null;
    }

    const rawDiffs = Array.isArray(raw.diffs) ? raw.diffs : [];
    const diffs: ChangelogDiffItem[] = [];
    for (const item of rawDiffs) {
        const clean = sanitizeDiff(item);
        if (clean) diffs.push(clean);
    }

    return {
        id: raw.id,
        timestamp: raw.timestamp,
        guildId: raw.guildId,
        guildName: raw.guildName,
        guildIconUrl: typeof raw.guildIconUrl === "string" ? raw.guildIconUrl : undefined,
        category: raw.category,
        entityKind: raw.entityKind,
        action: raw.action,
        entityId: raw.entityId,
        entityName: raw.entityName,
        entityColor: typeof raw.entityColor === "string" ? raw.entityColor : undefined,
        diffs,
        media: sanitizeMedia(raw.media)
    };
}

function scheduleSave() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        void persistNow();
    }, SAVE_DEBOUNCE_MS);
}

async function persistNow() {
    try {
        const { entries } = useServerChangelog.getState();
        await DataStore.set(STORAGE_KEY, entries);
    } catch (err) {
        logger.error("Failed to save server changelog entries", err);
    }
}

export function loadServerChangelog(): Promise<void> {
    if (useServerChangelog.getState().loaded) return Promise.resolve();
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
        try {
            const raw = await DataStore.get(STORAGE_KEY);
            const loadedEntries: ServerChangelogEntry[] = [];
            if (Array.isArray(raw)) {
                for (const item of raw) {
                    const clean = sanitizeEntry(item);
                    if (clean) loadedEntries.push(clean);
                }
            }

            const existing = useServerChangelog.getState().entries;
            const seenIds = new Set(existing.map(e => e.id));
            const merged = [...existing];
            for (const item of loadedEntries) {
                if (!seenIds.has(item.id)) {
                    seenIds.add(item.id);
                    merged.push(item);
                }
            }
            merged.sort((a, b) => b.timestamp - a.timestamp);
            const bounded = merged.slice(0, MAX_ENTRIES);

            useServerChangelog.setState({ entries: bounded, loaded: true });
        } catch (err) {
            logger.error("Failed to load server changelog entries", err);
            useServerChangelog.setState({ loaded: true });
        } finally {
            loadPromise = null;
        }
    })();

    return loadPromise;
}

export async function flushServerChangelog(): Promise<void> {
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    await persistNow();
}

export function resetServerChangelogLoadState() {
    loadPromise = null;
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
}

function nextEntryId(ts: number): string {
    entrySeq = (entrySeq + 1) % 100_000;
    return `sc_${ts}_${entrySeq}`;
}

export function appendChangelogEntries(items: NewServerChangelogEntry[]) {
    if (items.length === 0) return;

    const created: ServerChangelogEntry[] = items.map(item => ({
        ...item,
        id: nextEntryId(item.timestamp)
    }));

    const prev = useServerChangelog.getState().entries;
    const combined = [...created.reverse(), ...prev];
    const bounded = combined.length > MAX_ENTRIES ? combined.slice(0, MAX_ENTRIES) : combined;

    useServerChangelog.setState({ entries: bounded });
    scheduleSave();
}

export function appendChangelogEntry(item: NewServerChangelogEntry) {
    appendChangelogEntries([item]);
}

export function clearServerChangelog(guildId?: string) {
    if (guildId && guildId !== "__all__") {
        const remaining = useServerChangelog.getState().entries.filter(e => e.guildId !== guildId);
        useServerChangelog.setState({ entries: remaining });
    } else {
        useServerChangelog.setState({ entries: [] });
    }
    scheduleSave();
}

export function matchesChangelogFilter(
    entry: ServerChangelogEntry,
    guildId: string,
    category: ChangelogFilterCategory,
    rawQuery: string
): boolean {
    if (guildId !== "__all__" && entry.guildId !== guildId) return false;
    if (category !== "all" && entry.category !== category) return false;

    const query = rawQuery.trim().toLocaleLowerCase();
    if (!query) return true;

    if (entry.guildName.toLocaleLowerCase().includes(query)) return true;
    if (entry.entityName.toLocaleLowerCase().includes(query)) return true;
    if (entry.entityId.includes(query)) return true;
    if (entry.guildId.includes(query)) return true;

    for (const diff of entry.diffs) {
        if (diff.labelEn.toLocaleLowerCase().includes(query)) return true;
        if (diff.labelTr.toLocaleLowerCase().includes(query)) return true;
        if (diff.oldValue.toLocaleLowerCase().includes(query)) return true;
        if (diff.newValue.toLocaleLowerCase().includes(query)) return true;
    }

    return false;
}

export function buildChangelogExportJson(entries: ServerChangelogEntry[]): string {
    return JSON.stringify(
        {
            exportedAt: new Date().toISOString(),
            count: entries.length,
            entries
        },
        null,
        2
    );
}
