import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import type { Message } from "@ewog/discord-types";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import {
    ChannelStore,
    IconUtils,
    showToast,
    useEffect,
    useMemo,
    UserStore,
    zustandCreate
} from "@webpack/common";

export const STORAGE_KEY = "MessageBookmarks_items_v1";
export const MAX_BOOKMARKS = 500;
export const DEFAULT_TAG = "General";

export const BOOKMARK_TAGS = ["General", "Links", "Important", "Notes", "Work"] as const;

const TAG_LABELS_TR: Record<string, string> = {
    General: "Genel",
    Links: "Bağlantılar",
    Important: "Önemli",
    Notes: "Notlar",
    Work: "İş"
};

export function getTagLabel(tag: string, lang?: EwogLanguage): string {
    const tr = TAG_LABELS_TR[tag];
    return tr ? t(tag, tr, lang) : tag;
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
    tag: string;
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

function isValidBookmark(value: unknown): value is MessageBookmark {
    if (typeof value !== "object" || value === null) return false;
    const rec = value as Record<string, unknown>;
    return (
        typeof rec.id === "string" &&
        typeof rec.messageId === "string" &&
        typeof rec.channelId === "string" &&
        (typeof rec.guildId === "string" || rec.guildId === null) &&
        typeof rec.authorId === "string" &&
        typeof rec.authorName === "string" &&
        typeof rec.authorAvatar === "string" &&
        typeof rec.content === "string" &&
        typeof rec.attachmentsCount === "number" &&
        typeof rec.tag === "string" &&
        typeof rec.savedAt === "number" &&
        typeof rec.jumpPath === "string"
    );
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
                    if (!isValidBookmark(entry) || seen.has(entry.messageId)) continue;
                    seen.add(entry.messageId);
                    items.push(entry);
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

export function buildBookmarkFromMessage(message: Message, tag = DEFAULT_TAG): MessageBookmark {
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
        tag: tag.trim() || DEFAULT_TAG,
        savedAt: Date.now(),
        jumpPath
    };
}

export function addBookmark(message: Message, tag = DEFAULT_TAG): MessageBookmark {
    const existing = useBookmarkStore.getState().items.find(item => item.messageId === message.id);
    if (existing) return existing;

    const created = buildBookmarkFromMessage(message, tag);
    const next = [created, ...useBookmarkStore.getState().items].slice(0, MAX_BOOKMARKS);
    useBookmarkStore.setState({ items: next, loaded: true });
    persistBookmarks(next);
    return created;
}

export function removeBookmark(idOrMessageId: string): boolean {
    const { items } = useBookmarkStore.getState();
    const next = items.filter(item => item.id !== idOrMessageId && item.messageId !== idOrMessageId);
    if (next.length === items.length) return false;
    useBookmarkStore.setState({ items: next });
    persistBookmarks(next);
    return true;
}

export function toggleBookmark(message: Message): boolean {
    if (isBookmarked(message.id)) {
        removeBookmark(message.id);
        showToast({
            text: t("Bookmark removed.", "Yer imi kaldırıldı."),
            variant: "default"
        });
        return false;
    }

    addBookmark(message);
    showToast({
        text: t("Message bookmarked.", "Mesaj yer imlerine eklendi."),
        variant: "success"
    });
    return true;
}

export function updateBookmarkTag(id: string, nextTag: string): void {
    const cleaned = nextTag.trim() || DEFAULT_TAG;
    const { items } = useBookmarkStore.getState();
    const next = items.map(item => (item.id === id ? { ...item, tag: cleaned } : item));
    useBookmarkStore.setState({ items: next });
    persistBookmarks(next);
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
