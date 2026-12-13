import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore,
    createRoot,
    GuildChannelStore,
    NavigationRouter,
    PermissionsBits,
    PermissionStore,
    ReadStateStore,
    SelectedChannelStore,
    SelectedGuildStore,
    useEffect,
    useMemo,
    useRef,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-ekanalui-");

const settings = definePluginSettings({
    showQuickFilter: {
        type: OptionType.BOOLEAN,
        description: "Show the quick search and unread/voice channel filter bar at the top of the channel list.",
        default: true,
        onChange: () => syncMount()
    },
    modernChannelRows: {
        type: OptionType.BOOLEAN,
        description: "Apply modern frosted glass row styling to the server channel list.",
        default: true,
        onChange: () => notifySurfaceClassesChanged("channelList")
    }
});

type FilterMode = "all" | "unread" | "voice";

interface ChannelItem {
    id: string;
    name: string;
    categoryName?: string;
    isVoice: boolean;
    isStage: boolean;
    isForum: boolean;
    unread: boolean;
    mentions: number;
    voiceCount: number;
    selected: boolean;
}

let channelListEl: HTMLElement | null = null;
let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
const cleanups: (() => void)[] = [];

function isGuildSurface() {
    return SelectedGuildStore?.getGuildId() != null;
}

function extractChannel(entry: unknown): Channel | undefined {
    if (!entry || typeof entry !== "object") return undefined;
    if ("channel" in entry) {
        const candidate = (entry as { channel?: Channel; }).channel;
        if (candidate?.id) return candidate;
    }
    return undefined;
}

function getChannelPrefix(item: ChannelItem) {
    if (item.isStage) return "🎙";
    if (item.isVoice) return "🔊";
    if (item.isForum) return "💬";
    return "#";
}

function FilteredChannelResults({
    guildId,
    trimmedQuery,
    mode,
    onNavigate,
    firstChannelIdRef
}: {
    guildId: string;
    trimmedQuery: string;
    mode: FilterMode;
    onNavigate: (channelId: string) => void;
    firstChannelIdRef: { current: string | null; };
}) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const fallbackChannelName = t("channel", "kanal", lang);

    const items = useStateFromStores(
        [
            SelectedChannelStore,
            GuildChannelStore,
            ChannelStore,
            ReadStateStore,
            VoiceStateStore,
            PermissionStore
        ],
        () => {
            const selectedChannelId = SelectedChannelStore.getChannelId(guildId);
            const guildChannels = GuildChannelStore.getChannels(guildId);
            if (!guildChannels) return [] as ChannelItem[];

            const seen = new Set<string>();
            const list: ChannelItem[] = [];
            const rawEntries: unknown[] = [
                ...(guildChannels.SELECTABLE ?? []),
                ...(guildChannels.VOCAL ?? [])
            ];

            for (const entry of rawEntries) {
                const channel = extractChannel(entry);
                if (!channel || seen.has(channel.id)) continue;
                seen.add(channel.id);

                if (!PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)) continue;

                const isVoice = channel.isGuildVocal();
                const isStage = channel.isGuildStageVoice();
                const isForum = channel.isForumLikeChannel();
                const unread = !isVoice && ReadStateStore.hasUnread(channel.id);
                const mentions = ReadStateStore.getMentionCount(channel.id) || 0;
                const voiceStates = isVoice ? VoiceStateStore.getVoiceStatesForChannel(channel.id) : undefined;
                const voiceCount = voiceStates ? Object.keys(voiceStates).length : 0;
                const categoryName = channel.parent_id
                    ? ChannelStore.getChannel(channel.parent_id)?.name
                    : undefined;

                list.push({
                    id: channel.id,
                    name: channel.name || fallbackChannelName,
                    categoryName,
                    isVoice,
                    isStage,
                    isForum,
                    unread,
                    mentions,
                    voiceCount,
                    selected: channel.id === selectedChannelId
                });
            }

            return list;
        },
        [guildId, fallbackChannelName]
    );

    const filteredItems = useMemo(() => {
        const needle = trimmedQuery.toLocaleLowerCase(locale);
        let list = items;

        if (mode === "unread") {
            list = list.filter(item => item.unread || item.mentions > 0);
        } else if (mode === "voice") {
            list = list.filter(item => item.isVoice);
        }

        if (needle) {
            list = list.filter(item =>
                item.name.toLocaleLowerCase(locale).includes(needle)
                || (item.categoryName?.toLocaleLowerCase(locale).includes(needle) ?? false)
            );
        }

        return [...list].sort((a, b) => {
            if (needle) {
                const aStarts = a.name.toLocaleLowerCase(locale).startsWith(needle) ? 1 : 0;
                const bStarts = b.name.toLocaleLowerCase(locale).startsWith(needle) ? 1 : 0;
                if (aStarts !== bStarts) return bStarts - aStarts;
            }
            if (mode === "voice") {
                if (a.voiceCount !== b.voiceCount) return b.voiceCount - a.voiceCount;
            }
            if (mode === "unread") {
                if (a.mentions !== b.mentions) return b.mentions - a.mentions;
            }
            return 0;
        });
    }, [items, mode, trimmedQuery, locale]);

    firstChannelIdRef.current = filteredItems[0]?.id ?? null;

    const emptyLabel = mode === "unread"
        ? t("No unread channels.", "Okunmamış kanal yok.", lang)
        : mode === "voice"
            ? t("No voice channels found in this server.", "Bu sunucuda sesli kanal bulunamadı.", lang)
            : t("No matching channels found.", "Eşleşen kanal bulunamadı.", lang);

    return (
        <div className={cl("results")} role="listbox" aria-label={t("Filtered channels", "Filtrelenmiş kanallar", lang)}>
            {filteredItems.length === 0 ? (
                <div className={cl("empty")}>{emptyLabel}</div>
            ) : (
                filteredItems.map(item => (
                    <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={item.selected}
                        className={cl("result", {
                            selected: item.selected,
                            unread: item.unread || item.mentions > 0
                        })}
                        onClick={() => onNavigate(item.id)}
                    >
                        <span className={cl("result-prefix")} aria-hidden="true">
                            {getChannelPrefix(item)}
                        </span>
                        <span className={cl("result-main")}>
                            <span className={cl("result-name")}>{item.name}</span>
                            {item.categoryName ? (
                                <span className={cl("result-cat")}>{item.categoryName}</span>
                            ) : null}
                        </span>
                        <span className={cl("result-meta")}>
                            {item.isVoice && item.voiceCount > 0 ? (
                                <span className={cl("voice-count")}>
                                    {t(`${item.voiceCount} ${item.voiceCount === 1 ? "user" : "users"}`, `${item.voiceCount} kişi`, lang)}
                                </span>
                            ) : null}
                            {item.mentions > 0 ? (
                                <span className={cl("mention-badge")}>
                                    {item.mentions > 99 ? "99+" : item.mentions}
                                </span>
                            ) : item.unread ? (
                                <span className={cl("unread-dot")} aria-hidden="true" />
                            ) : null}
                        </span>
                    </button>
                ))
            )}
        </div>
    );
}

const QuickChannelFilterBar = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const [query, setQuery] = useState("");
    const [mode, setMode] = useState<FilterMode>("all");
    const containerRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const firstChannelIdRef = useRef<string | null>(null);

    const guildId = useStateFromStores([SelectedGuildStore], () => SelectedGuildStore.getGuildId());

    // Return a primitive "unread:voice" counter string so the collapsed bar only re-renders when counts change
    const countsKey = useStateFromStores(
        [GuildChannelStore, ReadStateStore, VoiceStateStore],
        () => {
            if (!guildId) return "0:0";
            const guildChannels = GuildChannelStore.getChannels(guildId);
            if (!guildChannels) return "0:0";

            let unreadCount = 0;
            for (const entry of guildChannels.SELECTABLE ?? []) {
                const ch = extractChannel(entry);
                if (!ch) continue;
                if (!ReadStateStore.hasUnread(ch.id) && !(ReadStateStore.getMentionCount(ch.id) > 0)) continue;
                if (PermissionStore.can(PermissionsBits.VIEW_CHANNEL, ch)) unreadCount++;
            }

            const voiceStates = VoiceStateStore.getVoiceStates(guildId);
            const activeVoiceUsers = voiceStates ? Object.keys(voiceStates).length : 0;
            return `${unreadCount}:${activeVoiceUsers}`;
        },
        [guildId]
    );

    const [unreadCount, activeVoiceUsers] = countsKey.split(":").map(Number);

    useEffect(() => {
        setQuery("");
        setMode("all");
        firstChannelIdRef.current = null;
    }, [guildId]);

    const trimmedQuery = query.trim();
    const isPanelOpen = trimmedQuery.length > 0 || mode !== "all";

    useEffect(() => {
        if (!isPanelOpen) {
            firstChannelIdRef.current = null;
            return;
        }

        function handlePointerDown(e: MouseEvent) {
            const target = e.target as Node | null;
            if (containerRef.current && target && !containerRef.current.contains(target)) {
                setQuery("");
                setMode("all");
            }
        }

        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [isPanelOpen]);

    if (!guildId) return null;

    function navigateToChannel(channelId: string) {
        if (!guildId) return;
        NavigationRouter.transitionTo(`/channels/${guildId}/${channelId}`);
        setQuery("");
        setMode("all");
        inputRef.current?.blur();
    }

    function toggleMode(next: FilterMode) {
        setMode(prev => (prev === next ? "all" : next));
    }

    function handleKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
        if (e.key === "Escape") {
            setQuery("");
            setMode("all");
            inputRef.current?.blur();
        } else if (e.key === "Enter" && firstChannelIdRef.current) {
            e.preventDefault();
            navigateToChannel(firstChannelIdRef.current);
        }
    }

    return (
        <div ref={containerRef} className={cl("bar")}>
            <div className={cl("search-wrap")}>
                <span className={cl("search-icon")} aria-hidden="true">⌕</span>
                <input
                    ref={inputRef}
                    type="text"
                    className={cl("search")}
                    value={query}
                    placeholder={t("Search channels...", "Kanal ara…", lang)}
                    aria-label={t("Search server channels", "Sunucu kanallarında ara", lang)}
                    onChange={e => setQuery(e.target.value)}
                    onKeyDown={handleKeyDown}
                />
                {query ? (
                    <button
                        type="button"
                        className={cl("clear-btn")}
                        aria-label={t("Clear search", "Aramayı temizle", lang)}
                        onClick={() => {
                            setQuery("");
                            inputRef.current?.focus();
                        }}
                    >
                        ×
                    </button>
                ) : null}
            </div>

            <div className={cl("pills")} role="toolbar" aria-label={t("Quick channel filters", "Hızlı kanal filtreleri", lang)}>
                <button
                    type="button"
                    className={cl("pill", { active: mode === "unread" })}
                    aria-pressed={mode === "unread"}
                    onClick={() => toggleMode("unread")}
                >
                    <span>{t("Unread", "Okunmamış", lang)}</span>
                    {unreadCount > 0 ? (
                        <span className={cl("pill-badge", "pill-badge-accent")}>
                            {unreadCount > 99 ? "99+" : unreadCount}
                        </span>
                    ) : null}
                </button>

                <button
                    type="button"
                    className={cl("pill", { active: mode === "voice" })}
                    aria-pressed={mode === "voice"}
                    onClick={() => toggleMode("voice")}
                >
                    <span>{t("🔊 Voice", "🔊 Sesli", lang)}</span>
                    {activeVoiceUsers > 0 ? (
                        <span className={cl("pill-badge", "pill-badge-live")}>
                            {activeVoiceUsers}
                        </span>
                    ) : null}
                </button>
            </div>

            {isPanelOpen ? (
                <FilteredChannelResults
                    guildId={guildId}
                    trimmedQuery={trimmedQuery}
                    mode={mode}
                    onNavigate={navigateToChannel}
                    firstChannelIdRef={firstChannelIdRef}
                />
            ) : null}
        </div>
    );
}, { noop: true });

function syncMount() {
    const active = isGuildSurface() && settings.store.showQuickFilter;
    if (!channelListEl || !active) {
        if (mountEl) mountEl.style.display = "none";
        return;
    }

    if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "vc-ekanalui-root";
        root = createRoot(mountEl);
        root.render(<QuickChannelFilterBar />);
    }

    if (mountEl.parentElement !== channelListEl) {
        channelListEl.append(mountEl);
    }
    mountEl.style.display = "";
}

function onChannelListRef(el: HTMLElement | null) {
    channelListEl = el;
    syncMount();
}

function onRouteChange() {
    notifySurfaceClassesChanged("channelList");
    syncMount();
}

export default definePlugin({
    name: "ChannelListUI",
    description: "Adds a frosted glass quick search bar, unread and voice filters, and modern row styling to the server channel list.",
    tags: ["Appearance", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    flux: {
        CONNECTION_OPEN: onRouteChange,
        CHANNEL_SELECT: onRouteChange
    },

    start() {
        cleanups.push(
            addSurfacePropsProvider("channelList", () => ({
                ref: onChannelListRef,
                "data-ekanalui-guild": isGuildSurface() && settings.store.modernChannelRows ? "true" : undefined
            }))
        );

        SelectedGuildStore.addChangeListener(onRouteChange);
        window.addEventListener("popstate", onRouteChange);
        window.navigation?.addEventListener("currententrychange", onRouteChange);
        onRouteChange();
    },

    stop() {
        SelectedGuildStore.removeChangeListener(onRouteChange);
        window.removeEventListener("popstate", onRouteChange);
        window.navigation?.removeEventListener("currententrychange", onRouteChange);

        for (const fn of cleanups.splice(0)) fn();
        root?.unmount();
        mountEl?.remove();
        root = undefined;
        mountEl = undefined;
        channelListEl = null;
    }
});
