import "./style.css";

import { HeaderBarButton } from "@api/HeaderBar";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { lock } from "@userplugins/eLock/actions";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, isLocked, useLock } from "@userplugins/eLock/state";
import { cyclePalette, getCurrentPalette } from "@userplugins/eTemaPaleti";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelActions,
    ChannelRouter,
    ChannelStore,
    createRoot,
    GuildChannelStore,
    GuildStore,
    IconUtils,
    NavigationRouter,
    PermissionsBits,
    PermissionStore,
    PrivateChannelSortStore,
    SelectedGuildStore,
    SettingsRouter,
    SortedGuildStore,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    UserStore,
    useState
} from "@webpack/common";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-espotlight-");

const settings = definePluginSettings({
    shortcutCtrlShiftP: {
        type: OptionType.BOOLEAN,
        description: "Ctrl+Shift+P kısayolu ile Spotlight komut paletini aç.",
        default: true
    },
    shortcutAltSpace: {
        type: OptionType.BOOLEAN,
        description: "Alt+Space kısayolu ile Spotlight komut paletini aç.",
        default: true
    }
});

type CategoryId = "all" | "actions" | "guilds" | "dms" | "channels";
type ItemCategory = Exclude<CategoryId, "all">;

interface SpotlightItem {
    id: string;
    category: ItemCategory;
    title: string;
    subtitle?: string;
    searchText: string;
    badge: string;
    avatarUrl?: string;
    roundAvatar?: boolean;
    iconText?: string;
    execute(): void;
}

const CATEGORY_ORDER: readonly ItemCategory[] = ["actions", "guilds", "dms", "channels"];

const CATEGORY_META: Record<CategoryId, { label: string; }> = {
    all: { label: "Tümü" },
    actions: { label: "Hızlı Eylemler" },
    guilds: { label: "Sunucular" },
    dms: { label: "DM ve Gruplar" },
    channels: { label: "Kanallar" }
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let openState = false;
const openListeners = new Set<(open: boolean) => void>();

function setSpotlightOpen(next: boolean) {
    if (next && isLocked()) return;
    if (openState === next) return;
    openState = next;
    for (const listener of openListeners) listener(next);
}

function toggleSpotlight() {
    setSpotlightOpen(!openState);
}

function normalizeTr(text: string): string {
    return text.toLocaleLowerCase("tr").trim();
}

function scoreField(query: string, field: string): number {
    if (!field) return -1;
    if (field === query) return 120;
    if (field.startsWith(query)) return 100 - Math.min(field.length - query.length, 20);

    const wordIdx = field.indexOf(` ${query}`);
    if (wordIdx !== -1) return 85 - Math.min(wordIdx, 20);

    const subIdx = field.indexOf(query);
    if (subIdx !== -1) return 70 - Math.min(subIdx, 25);

    let qi = 0;
    let consecutive = 0;
    let bonus = 0;
    for (let i = 0; i < field.length && qi < query.length; i++) {
        if (field[i] === query[qi]) {
            qi++;
            consecutive++;
            bonus += consecutive > 1 ? 3 : 1;
            if (i === 0 || field[i - 1] === " " || field[i - 1] === "-" || field[i - 1] === "_") {
                bonus += 2;
            }
        } else {
            consecutive = 0;
        }
    }

    if (qi === query.length) {
        return Math.min(58, 25 + bonus - Math.min(field.length - query.length, 20) * 0.4);
    }

    return -1;
}

function scoreItem(query: string, item: SpotlightItem): number {
    const titleScore = scoreField(query, normalizeTr(item.title));
    const subScore = item.subtitle ? scoreField(query, normalizeTr(item.subtitle)) * 0.85 : -1;
    const blobScore = scoreField(query, item.searchText) * 0.72;
    return Math.max(titleScore, subScore, blobScore);
}

function guildInitials(guildName: string): string {
    return guildName
        .replace(/'s /g, " ")
        .replace(/\w+/g, word => word[0])
        .replace(/\s+/g, "")
        .slice(0, 3) || "?";
}

function channelDisplayName(channel: Channel, recipient?: User): string {
    if (channel.type === ChannelType.GROUP_DM) {
        if (channel.name) return channel.name;
        const memberNames = (channel.recipients ?? [])
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u))
            .map(u => u.globalName ?? u.username);
        return memberNames.length ? memberNames.join(", ") : "Grup Sohbeti";
    }
    return recipient ? recipient.globalName ?? recipient.username : "Bilinmeyen Kullanıcı";
}

function isVoiceChannel(channel: Channel): boolean {
    return channel.type === ChannelType.GUILD_VOICE || channel.type === ChannelType.GUILD_STAGE_VOICE;
}

function buildSpotlightItems(): SpotlightItem[] {
    const items: SpotlightItem[] = [];
    const currentPalette = getCurrentPalette();

    items.push(
        {
            id: "action:reports",
            category: "actions",
            title: "Ewog Raporları'nı Aç",
            subtitle: "EInbox bildirim ve olay raporları",
            searchText: normalizeTr("Ewog Raporları'nı Aç EInbox raporlar bildirimler /ewog-raporlar"),
            badge: "Eylem",
            iconText: "▤",
            execute: () => NavigationRouter.transitionTo("/ewog-raporlar")
        },
        {
            id: "action:friends",
            category: "actions",
            title: "Arkadaşlar Sayfasına Git",
            subtitle: "Ana sayfa ve arkadaş listesi",
            searchText: normalizeTr("Arkadaşlar Sayfasına Git ana sayfa friends /channels/@me"),
            badge: "Eylem",
            iconText: "◎",
            execute: () => NavigationRouter.transitionTo("/channels/@me")
        },
        {
            id: "action:palette",
            category: "actions",
            title: "Tema Paletini Değiştir",
            subtitle: `Mevcut: ${currentPalette.name}`,
            searchText: normalizeTr(`Tema Paletini Değiştir renk palet gorunum tema ${currentPalette.name}`),
            badge: "Eylem",
            iconText: "◐",
            execute: () => {
                cyclePalette();
            }
        }
    );

    if (isPluginEnabled("ELock") && useLock.getState().hasPin) {
        items.push({
            id: "action:lock",
            category: "actions",
            title: "Ewog'u Kilitle",
            subtitle: "ELock kilit ekranını hemen aç",
            searchText: normalizeTr("Ewog'u Kilitle ELock kilit pin gizlilik"),
            badge: "Eylem",
            iconText: "⛨",
            execute: () => lock()
        });
    }

    items.push({
        id: "action:settings",
        category: "actions",
        title: "Kullanıcı Ayarlarını Aç",
        subtitle: "Hesap, tema ve eklenti ayarları",
        searchText: normalizeTr("Kullanıcı Ayarlarını Aç ayarlar settings hesap profil"),
        badge: "Eylem",
        iconText: "⚙",
        execute: () => {
            void SettingsRouter.openUserSettings("My Account");
        }
    });

    const guildIds = SortedGuildStore.getFlattenedGuildIds();
    for (const guildId of guildIds) {
        if (isHiddenGuild(guildId)) continue;
        const guild = GuildStore.getGuild(guildId);
        if (!guild) continue;
        const avatarUrl = guild.icon
            ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 64, canAnimate: false })
            : undefined;
        items.push({
            id: `guild:${guild.id}`,
            category: "guilds",
            title: guild.name,
            subtitle: "Sunucuya git",
            searchText: normalizeTr(`${guild.name} ${guild.id} sunucu`),
            badge: "Sunucu",
            avatarUrl,
            iconText: guildInitials(guild.name),
            execute: () => NavigationRouter.transitionToGuild(guild.id)
        });
    }

    const dmIds = PrivateChannelSortStore.getPrivateChannelIds();
    for (const channelId of dmIds) {
        if (isHiddenChannel(channelId)) continue;
        const channel = ChannelStore.getChannel(channelId);
        if (!channel) continue;
        const isGroup = channel.type === ChannelType.GROUP_DM;
        const recipientId = !isGroup ? channel.getRecipientId?.() : undefined;
        if (recipientId && isHiddenUser(recipientId)) continue;
        const recipient = recipientId ? UserStore.getUser(recipientId) : undefined;

        const title = channelDisplayName(channel, recipient);
        const subtitle = isGroup
            ? `Grup · ${(channel.recipients?.length ?? 0) + 1} üye`
            : recipient ? `@${recipient.username}` : "Direkt Mesaj";
        const avatarUrl = isGroup
            ? (channel.icon ? IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 64 }) : undefined)
            : recipient?.getAvatarURL(undefined, 64, false);

        const memberSearch = isGroup
            ? (channel.recipients ?? []).map(uid => {
                const user = UserStore.getUser(uid);
                return user ? `${user.globalName ?? ""} ${user.username}` : "";
            }).join(" ")
            : `${recipient?.globalName ?? ""} ${recipient?.username ?? ""}`;

        items.push({
            id: `dm:${channel.id}`,
            category: "dms",
            title,
            subtitle,
            searchText: normalizeTr(`${title} ${memberSearch} ${channel.id} dm`),
            badge: isGroup ? "Grup" : "DM",
            avatarUrl,
            roundAvatar: true,
            iconText: title.slice(0, 2).toUpperCase(),
            execute: () => NavigationRouter.transitionTo(`/channels/@me/${channel.id}`)
        });
    }

    const activeGuildId = SelectedGuildStore.getGuildId();
    if (activeGuildId && !isHiddenGuild(activeGuildId)) {
        const activeGuild = GuildStore.getGuild(activeGuildId);
        const guildChannels = GuildChannelStore.getChannels(activeGuildId);
        const seenChannels = new Set<string>();
        const collected: Channel[] = [];

        const pushChannel = (channel: Channel | undefined) => {
            if (!channel || seenChannels.has(channel.id)) return;
            if (isHiddenChannel(channel.id) || isHiddenChannel(channel.parent_id)) return;
            if (!PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)) return;
            seenChannels.add(channel.id);
            collected.push(channel);
        };

        for (const entry of guildChannels?.SELECTABLE ?? []) {
            if ("channel" in entry) pushChannel(entry.channel);
        }
        for (const entry of guildChannels?.VOCAL ?? []) {
            pushChannel(entry.channel);
        }

        for (const channel of collected) {
            const voice = isVoiceChannel(channel);
            const parentName = channel.parent_id ? ChannelStore.getChannel(channel.parent_id)?.name : undefined;
            const subtitle = parentName
                ? `${activeGuild?.name ?? "Sunucu"} · ${parentName}`
                : (activeGuild?.name ?? "Mevcut sunucu");

            items.push({
                id: `channel:${channel.id}`,
                category: "channels",
                title: channel.name,
                subtitle,
                searchText: normalizeTr(`${channel.name} ${parentName ?? ""} ${channel.id} kanal`),
                badge: voice ? "Sesli" : "Metin",
                iconText: voice ? "🔊" : "#",
                execute: () => {
                    if (voice) {
                        ChannelActions.selectVoiceChannel(channel.id);
                    } else {
                        ChannelRouter.transitionToChannel(channel.id);
                    }
                }
            });
        }
    }

    return items;
}

function SpotlightOverlay() {
    const [open, setOpen] = useState(openState);
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState<CategoryId>("all");
    const [activeIndex, setActiveIndex] = useState(0);
    const [allItems, setAllItems] = useState<SpotlightItem[]>([]);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
    const lastPointerRef = useRef<{ x: number; y: number; }>({ x: -1, y: -1 });

    useEffect(() => {
        const listener = (nextOpen: boolean) => {
            setOpen(nextOpen);
            if (nextOpen) {
                setQuery("");
                setCategory("all");
                setActiveIndex(0);
                setAllItems(buildSpotlightItems());
            }
        };
        openListeners.add(listener);
        return () => {
            openListeners.delete(listener);
        };
    }, []);

    useEffect(() => {
        if (!open) return;
        const frame = requestAnimationFrame(() => inputRef.current?.focus());
        return () => cancelAnimationFrame(frame);
    }, [open]);

    const normalizedQuery = useMemo(() => normalizeTr(query), [query]);

    const matchedByCategory = useMemo(() => {
        const counts: Record<CategoryId, number> = {
            all: 0,
            actions: 0,
            guilds: 0,
            dms: 0,
            channels: 0
        };

        const scored: Array<{ item: SpotlightItem; score: number; order: number; }> = [];
        for (let i = 0; i < allItems.length; i++) {
            const item = allItems[i];
            const score = normalizedQuery ? scoreItem(normalizedQuery, item) : 1;
            if (score < 0) continue;
            counts[item.category]++;
            counts.all++;
            scored.push({ item, score, order: i });
        }

        if (normalizedQuery) {
            scored.sort((a, b) => (b.score - a.score) || (a.order - b.order));
        }

        const filtered = category === "all"
            ? scored.map(entry => entry.item)
            : scored.filter(entry => entry.item.category === category).map(entry => entry.item);

        if (!normalizedQuery && category === "all") {
            const capped: SpotlightItem[] = [];
            const limits: Record<ItemCategory, number> = {
                actions: 8,
                guilds: 12,
                dms: 12,
                channels: 12
            };
            const taken: Record<ItemCategory, number> = {
                actions: 0,
                guilds: 0,
                dms: 0,
                channels: 0
            };
            for (const item of filtered) {
                if (taken[item.category] >= limits[item.category]) continue;
                taken[item.category]++;
                capped.push(item);
            }
            return { results: capped, counts };
        }

        return { results: filtered.slice(0, 60), counts };
    }, [allItems, normalizedQuery, category]);

    const { results, counts } = matchedByCategory;

    useEffect(() => {
        setActiveIndex(prev => (results.length === 0 ? 0 : Math.min(prev, results.length - 1)));
    }, [results.length]);

    useEffect(() => {
        setActiveIndex(0);
    }, [normalizedQuery, category]);

    useEffect(() => {
        if (!open) return;
        const el = itemRefs.current.get(activeIndex);
        el?.scrollIntoView({ block: "nearest" });
    }, [activeIndex, open, results]);

    const runItem = useCallback((item: SpotlightItem | undefined) => {
        if (!item) return;
        setSpotlightOpen(false);
        if (isLocked()) return;
        item.execute();
    }, []);

    const handleKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setSpotlightOpen(false);
            return;
        }
        if (e.key === "ArrowDown") {
            e.preventDefault();
            if (results.length > 0) setActiveIndex(i => (i + 1) % results.length);
            return;
        }
        if (e.key === "ArrowUp") {
            e.preventDefault();
            if (results.length > 0) setActiveIndex(i => (i - 1 + results.length) % results.length);
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            runItem(results[activeIndex]);
        }
    }, [results, activeIndex, runItem]);

    if (!open) return null;

    itemRefs.current.clear();

    const rows: ReactNode[] = [];
    const showHeaders = category === "all" && !normalizedQuery;
    let lastCategory: ItemCategory | undefined;

    for (let i = 0; i < results.length; i++) {
        const item = results[i];
        if (showHeaders && item.category !== lastCategory) {
            lastCategory = item.category;
            rows.push(
                <div key={`header:${item.category}`} className={cl("section-label")}>
                    {CATEGORY_META[item.category].label}
                </div>
            );
        }

        const isActive = i === activeIndex;
        rows.push(
            <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={isActive}
                ref={node => {
                    if (node) itemRefs.current.set(i, node);
                }}
                className={classes(cl("item"), isActive && cl("item-active"))}
                onMouseMove={e => {
                    const { clientX, clientY } = e;
                    const last = lastPointerRef.current;
                    if (last.x === clientX && last.y === clientY) return;
                    lastPointerRef.current = { x: clientX, y: clientY };
                    if (activeIndex !== i) setActiveIndex(i);
                }}
                onClick={() => runItem(item)}
            >
                <span className={classes(cl("avatar-box"), item.roundAvatar && cl("avatar-round"))}>
                    {item.avatarUrl ? (
                        <img className={cl("avatar-img")} src={item.avatarUrl} alt="" loading="lazy" />
                    ) : (
                        item.iconText
                    )}
                </span>
                <span className={cl("item-body")}>
                    <span className={cl("item-title")}>{item.title}</span>
                    {item.subtitle ? <span className={cl("item-sub")}>{item.subtitle}</span> : null}
                </span>
                <span className={cl("item-meta")}>
                    <span className={cl("badge")}>{item.badge}</span>
                    {isActive ? <span className={cl("enter")} aria-hidden="true">↵</span> : null}
                </span>
            </button>
        );
    }

    const pillIds: CategoryId[] = ["all", ...CATEGORY_ORDER];

    return (
        <div
            className={cl("backdrop")}
            role="presentation"
            onMouseDown={e => {
                if (e.target === e.currentTarget) setSpotlightOpen(false);
            }}
            onKeyDown={handleKeyDown}
        >
            <div className={cl("panel")} role="dialog" aria-modal="true" aria-label="Ewog Spotlight Komut Paleti">
                <div className={cl("search-row")}>
                    <span className={cl("search-glyph")} aria-hidden="true">⌕</span>
                    <input
                        ref={inputRef}
                        type="text"
                        className={cl("input")}
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Eylem, sunucu, DM veya kanal ara..."
                        aria-label="Eylem, sunucu, DM veya kanal ara"
                        spellCheck={false}
                        autoComplete="off"
                    />
                    {query ? (
                        <button
                            type="button"
                            className={cl("clear")}
                            aria-label="Aramayı temizle"
                            onClick={() => {
                                setQuery("");
                                inputRef.current?.focus();
                            }}
                        >
                            ×
                        </button>
                    ) : null}
                    <span className={cl("esc")}>ESC</span>
                </div>

                <div className={cl("pills")} role="tablist" aria-label="Kategoriler">
                    {pillIds.map(pillId => (
                        <button
                            key={pillId}
                            type="button"
                            role="tab"
                            aria-selected={category === pillId}
                            className={classes(cl("pill"), category === pillId && cl("pill-active"))}
                            onClick={() => {
                                setCategory(pillId);
                                inputRef.current?.focus();
                            }}
                        >
                            <span>{CATEGORY_META[pillId].label}</span>
                            <span className={cl("pill-count")}>{counts[pillId]}</span>
                        </button>
                    ))}
                </div>

                <div className={cl("list")} role="listbox" aria-label="Arama sonuçları">
                    {rows.length > 0 ? rows : (
                        <div className={cl("empty")}>
                            "{query}" için eşleşen sonuç bulunamadı.
                        </div>
                    )}
                </div>

                <div className={cl("footer")}>
                    <span className={cl("hints")}>↑↓ Seç · Enter Aç · Esc Kapat</span>
                    <span>{results.length} sonuç</span>
                </div>
            </div>
        </div>
    );
}

function SpotlightGlyphIcon() {
    return <span className={cl("header-glyph")} aria-hidden="true">⌕</span>;
}

function SpotlightHeaderButton() {
    return (
        <HeaderBarButton
            icon={SpotlightGlyphIcon}
            tooltip="Spotlight Komut Paleti (Ctrl+Shift+P)"
            aria-label="Spotlight Komut Paleti"
            onClick={toggleSpotlight}
        />
    );
}

function handleGlobalKeyDown(e: KeyboardEvent) {
    if (e.isComposing || e.repeat) return;

    const isCtrlShiftP = settings.store.shortcutCtrlShiftP &&
        (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "KeyP";
    const isAltSpace = settings.store.shortcutAltSpace &&
        e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === "Space";

    if (isCtrlShiftP || isAltSpace) {
        e.preventDefault();
        e.stopPropagation();
        toggleSpotlight();
        return;
    }

    if (openState && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setSpotlightOpen(false);
    }
}

export default definePlugin({
    name: "ESpotlight",
    description: "macOS Spotlight tarzı buzlu cam komut paleti. Hızlı eylemler, sunucular, DM'ler ve kanallar arasında anında geçiş sağlar.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Shortcuts"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: SpotlightGlyphIcon,
        render: () => <SpotlightHeaderButton />
    },

    start() {
        container = document.createElement("div");
        container.className = "vc-espotlight-root";
        document.body.append(container);
        root = createRoot(container);
        root.render(
            <ErrorBoundary noop>
                <SpotlightOverlay />
            </ErrorBoundary>
        );
        window.addEventListener("keydown", handleGlobalKeyDown, true);
    },

    stop() {
        window.removeEventListener("keydown", handleGlobalKeyDown, true);
        setSpotlightOpen(false);
        root?.unmount();
        container?.remove();
        root = undefined;
        container = undefined;
    }
});
