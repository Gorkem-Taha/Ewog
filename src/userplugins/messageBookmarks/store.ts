import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import type { Message } from "@ewog/discord-types";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import {
    ChannelStore,
    GuildStore,
    IconUtils,
    useEffect,
    useMemo,
    UserStore,
    zustandCreate
} from "@webpack/common";

export const STORAGE_KEY = "MessageBookmarks_items_v1";
export const MAX_BOOKMARKS = 500;
export const MAX_TAGS_PER_BOOKMARK = 8;
export const MAX_TAG_LENGTH = 24;
export const MAX_TITLE_LENGTH = 80;
export const MAX_NOTE_LENGTH = 400;
export const DEFAULT_TAG = "General";

export const BOOKMARK_TAGS = ["General", "Links", "Important", "Notes", "Work"] as const;

const TAG_LABELS_TR: Record<string, string> = {
    General: "Genel",
    Links: "Bağlantılar",
    Important: "Önemli",
    Notes: "Notlar",
    Work: "İş"
};

const PRESET_BY_LOWER = new Map<string, string>(
    BOOKMARK_TAGS.map(tag => [tag.toLocaleLowerCase(), tag])
);

export function canonicalizeTag(raw: string): string {
    const trimmed = raw.trim().slice(0, MAX_TAG_LENGTH);
    if (!trimmed) return "";
    return PRESET_BY_LOWER.get(trimmed.toLocaleLowerCase()) ?? trimmed;
}

export function normalizeBookmarkTags(rawTags?: readonly string[], fallbackTag?: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();

    if (rawTags) {
        for (const raw of rawTags) {
            const clean = canonicalizeTag(raw);
            if (!clean) continue;
            const key = clean.toLocaleLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(clean);
            if (out.length >= MAX_TAGS_PER_BOOKMARK) break;
        }
    }

    if (out.length === 0) {
        out.push(canonicalizeTag(fallbackTag ?? "") || DEFAULT_TAG);
    }

    return out;
}

export function normalizeTitle(raw?: string): string {
    return (raw ?? "").trim().slice(0, MAX_TITLE_LENGTH);
}

export function normalizeNote(raw?: string): string {
    return (raw ?? "").trim().slice(0, MAX_NOTE_LENGTH);
}

export function getTagLabel(tag: string, lang?: EwogLanguage): string {
    const tr = TAG_LABELS_TR[tag];
    return tr ? t(tag, tr, lang) : tag;
}

export function resolveBookmarkLocation(guildId: string | null, channelId: string, lang?: EwogLanguage): string {
    const channel = ChannelStore.getChannel(channelId);
    const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
    if (guild && channel?.name) return `${guild.name} · #${channel.name}`;
    if (channel?.name) return `#${channel.name}`;
    if (guild) return guild.name;
    return guildId ? t("Server channel", "Sunucu kanalı", lang) : t("Direct Message", "Direkt Mesaj", lang);
}

export interface BookmarkMetaInput {
    title?: string;
    tags?: string[];
    note?: string;
}

export interface MessageBookmark {
    id: string;
    messageId: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    authorAvatar: string;
    content: string;
    attachmentsCount: number;
    title: string;
    tag: string;
    tags: string[];
    note: string;
    savedAt: number;
    jumpPath: string;
}

interface BookmarksState {
    items: MessageBookmark[];
    loaded: boolean;
}

interface BookmarksStoreHook {
    <T>(selector: (state: BookmarksState) => T): T;
    getState(): BookmarksState;
    setState(partial: Partial<BookmarksState>): void;
}

const logger = new Logger("MessageBookmarks");

export const useBookmarkStore: BookmarksStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        items: [],
        loaded: false
    }))
);

let loadingPromise: Promise<void> | undefined;

function parseBookmark(value: unknown): MessageBookmark | null {
    if (typeof value !== "object" || value === null) return null;
    const rec = value as Record<string, unknown>;
    if (
        typeof rec.id !== "string" ||
        typeof rec.messageId !== "string" ||
        typeof rec.channelId !== "string" ||
        (typeof rec.guildId !== "string" && rec.guildId !== null) ||
        typeof rec.authorId !== "string" ||
        typeof rec.authorName !== "string" ||
        typeof rec.authorAvatar !== "string" ||
        typeof rec.content !== "string" ||
        typeof rec.attachmentsCount !== "number" ||
        typeof rec.savedAt !== "number" ||
        typeof rec.jumpPath !== "string"
    ) {
        return null;
    }

    const legacyTag = typeof rec.tag === "string" ? rec.tag : DEFAULT_TAG;
    const rawTags = Array.isArray(rec.tags)
        ? rec.tags.filter((item): item is string => typeof item === "string")
        : [legacyTag];
    const tags = normalizeBookmarkTags(rawTags, legacyTag);
    const title = typeof rec.title === "string" ? normalizeTitle(rec.title) : "";
    const note = typeof rec.note === "string" ? normalizeNote(rec.note) : "";

    return {
        id: rec.id,
        messageId: rec.messageId,
        channelId: rec.channelId,
        guildId: rec.guildId,
        authorId: rec.authorId,
        authorName: rec.authorName,
        authorAvatar: rec.authorAvatar,
        content: rec.content,
        attachmentsCount: rec.attachmentsCount,
        title,
        tag: tags[0] ?? DEFAULT_TAG,
        tags,
        note,
        savedAt: rec.savedAt,
        jumpPath: rec.jumpPath
    };
}

function persistBookmarks(items: MessageBookmark[]): void {
    void DataStore.set(STORAGE_KEY, items).catch(err => {
        logger.warn("Failed to save message bookmarks.", err);
    });
}

export function loadBookmarks(): Promise<void> {
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
        try {
            const raw = await DataStore.get<unknown>(STORAGE_KEY);
            const items: MessageBookmark[] = [];
            const seen = new Set<string>();
            if (Array.isArray(raw)) {
                for (const entry of raw) {
                    const parsed = parseBookmark(entry);
                    if (!parsed || seen.has(parsed.messageId)) continue;
                    seen.add(parsed.messageId);
                    items.push(parsed);
                }
            }
            items.sort((a, b) => b.savedAt - a.savedAt);
            useBookmarkStore.setState({ items: items.slice(0, MAX_BOOKMARKS), loaded: true });
        } catch (err) {
            logger.warn("Failed to load message bookmarks.", err);
            useBookmarkStore.setState({ items: [], loaded: true });
        }
    })();
    return loadingPromise;
}

export function resetBookmarksLoadState(): void {
    loadingPromise = undefined;
}

export function isBookmarked(messageId: string): boolean {
    return useBookmarkStore.getState().items.some(item => item.messageId === messageId);
}

export function getBookmarkByMessageId(messageId: string): MessageBookmark | undefined {
    return useBookmarkStore.getState().items.find(item => item.messageId === messageId);
}

export function collectAllBookmarkTags(items: readonly MessageBookmark[]): string[] {
    const presets: string[] = [...BOOKMARK_TAGS];
    const seen = new Set<string>(presets.map(tag => tag.toLocaleLowerCase()));
    const custom: string[] = [];

    for (const item of items) {
        for (const raw of item.tags) {
            const clean = canonicalizeTag(raw);
            if (!clean) continue;
            const key = clean.toLocaleLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            custom.push(clean);
        }
    }

    custom.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    return [...presets, ...custom];
}

export function getAllBookmarkTags(): string[] {
    return collectAllBookmarkTags(useBookmarkStore.getState().items);
}

export function buildBookmarkFromMessage(message: Message, opts?: BookmarkMetaInput): MessageBookmark {
    const channel = ChannelStore.getChannel(message.channel_id);
    const guildId = channel?.guild_id ?? null;
    const storeUser = UserStore.getUser(message.author.id);
    const authorName =
        storeUser?.globalName ??
        storeUser?.username ??
        message.author.globalName ??
        message.author.username;
    const authorAvatar = storeUser
        ? IconUtils.getUserAvatarURL(storeUser, false, 64)
        : IconUtils.getUserAvatarURL(message.author, false, 64);

    const content = message.content?.trim()
        ? message.content
        : message.embeds?.find(embed => embed.rawTitle || embed.rawDescription)?.rawTitle ??
          message.embeds?.find(embed => embed.rawDescription)?.rawDescription ??
          "";

    const attachmentsCount = message.attachments?.length ?? 0;
    const jumpPath = `/channels/${guildId ?? "@me"}/${message.channel_id}/${message.id}`;
    const tags = normalizeBookmarkTags(opts?.tags);

    return {
        id: crypto.randomUUID(),
        messageId: message.id,
        channelId: message.channel_id,
        guildId,
        authorId: message.author.id,
        authorName,
        authorAvatar,
        content,
        attachmentsCount,
        title: normalizeTitle(opts?.title),
        tag: tags[0] ?? DEFAULT_TAG,
        tags,
        note: normalizeNote(opts?.note),
        savedAt: Date.now(),
        jumpPath
    };
}

export function addBookmark(message: Message, opts?: BookmarkMetaInput): MessageBookmark {
    const existing = useBookmarkStore.getState().items.find(item => item.messageId === message.id);
    if (existing) {
        return opts ? (updateBookmarkMeta(existing.id, opts) ?? existing) : existing;
    }

    const created = buildBookmarkFromMessage(message, opts);
    const next = [created, ...useBookmarkStore.getState().items].slice(0, MAX_BOOKMARKS);
    useBookmarkStore.setState({ items: next, loaded: true });
    persistBookmarks(next);
    return created;
}

export function updateBookmarkMeta(id: string, patch: BookmarkMetaInput): MessageBookmark | undefined {
    const { items } = useBookmarkStore.getState();
    let updated: MessageBookmark | undefined;
    const next = items.map(item => {
        if (item.id !== id) return item;
        const nextTags = patch.tags !== undefined ? normalizeBookmarkTags(patch.tags) : item.tags;
        updated = {
            ...item,
            title: patch.title !== undefined ? normalizeTitle(patch.title) : item.title,
            tags: nextTags,
            tag: nextTags[0] ?? DEFAULT_TAG,
            note: patch.note !== undefined ? normalizeNote(patch.note) : item.note
        };
        return updated;
    });
    if (!updated) return undefined;
    useBookmarkStore.setState({ items: next });
    persistBookmarks(next);
    return updated;
}

export function updateBookmarkTag(id: string, nextTag: string): void {
    updateBookmarkMeta(id, { tags: [nextTag] });
}

export function removeBookmark(idOrMessageId: string): boolean {
    const { items } = useBookmarkStore.getState();
    const next = items.filter(item => item.id !== idOrMessageId && item.messageId !== idOrMessageId);
    if (next.length === items.length) return false;
    useBookmarkStore.setState({ items: next });
    persistBookmarks(next);
    return true;
}

export function useBookmarks(authorId?: string): MessageBookmark[] {
    const items = useBookmarkStore(state => state.items);
    const loaded = useBookmarkStore(state => state.loaded);

    useEffect(() => {
        if (!loaded) void loadBookmarks();
    }, [loaded]);

    return useMemo(
        () => (authorId ? items.filter(item => item.authorId === authorId) : items),
        [items, authorId]
    );
}
