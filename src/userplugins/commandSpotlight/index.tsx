import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { lock } from "@userplugins/privacyLock/actions";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, isLocked, useLock } from "@userplugins/privacyLock/state";
import { cyclePalette, getCurrentPalette } from "@userplugins/themePalette";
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
        description: "Open the Spotlight command palette with Ctrl+Shift+P.",
        default: true
    },
    shortcutAltSpace: {
        type: OptionType.BOOLEAN,
        description: "Open the Spotlight command palette with Alt+Space.",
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

const CATEGORY_META: Record<CategoryId, { labelEn: string; labelTr: string; }> = {
    all: { labelEn: "All", labelTr: "Tümü" },
    actions: { labelEn: "Quick Actions", labelTr: "Hızlı Eylemler" },
    guilds: { labelEn: "Servers", labelTr: "Sunucular" },
    dms: { labelEn: "DMs & Groups", labelTr: "DM ve Gruplar" },
    channels: { labelEn: "Channels", labelTr: "Kanallar" }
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

function channelDisplayName(channel: Channel, lang: EwogLanguage, recipient?: User): string {
    if (channel.type === ChannelType.GROUP_DM) {
        if (channel.name) return channel.name;
        const memberNames = (channel.recipients ?? [])
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u))
            .map(u => u.globalName ?? u.username);
        return memberNames.length ? memberNames.join(", ") : t("Group Chat", "Grup Sohbeti", lang);
    }
    return recipient ? recipient.globalName ?? recipient.username : t("Unknown User", "Bilinmeyen Kullanıcı", lang);
}

function isVoiceChannel(channel: Channel): boolean {
    return channel.type === ChannelType.GUILD_VOICE || channel.type === ChannelType.GUILD_STAGE_VOICE;
}

function buildSpotlightItems(lang: EwogLanguage): SpotlightItem[] {
    const items: SpotlightItem[] = [];
    const currentPalette = getCurrentPalette();
    const actionBadge = t("Action", "Eylem", lang);

    items.push(
        {
            id: "action:reports",
            category: "actions",
            title: t("Open ReportsHub", "Ewog Raporları'nı Aç", lang),
            subtitle: t("Notifications and event reports center", "ReportsHub bildirim ve olay raporları", lang),
            searchText: normalizeTr("Open ReportsHub Ewog Raporları'nı Aç ReportsHub reports raporlar notifications bildirimler /ewog-raporlar"),
            badge: actionBadge,
            iconText: "▤",
            execute: () => NavigationRouter.transitionTo("/ewog-raporlar")
        },
        {
            id: "action:friends",
            category: "actions",
            title: t("Go to Friends", "Arkadaşlar Sayfasına Git", lang),
            subtitle: t("Home and friends list", "Ana sayfa ve arkadaş listesi", lang),
            searchText: normalizeTr("Go to Friends Arkadaşlar Sayfasına Git home ana sayfa friends /channels/@me"),
            badge: actionBadge,
            iconText: "◎",
            execute: () => NavigationRouter.transitionTo("/channels/@me")
        },
        {
            id: "action:palette",
            category: "actions",
            title: t("Switch Theme Palette", "Tema Paletini Değiştir", lang),
            subtitle: t(`Current: ${currentPalette.name}`, `Mevcut: ${currentPalette.name}`, lang),
            searchText: normalizeTr(`Switch Theme Palette Tema Paletini Değiştir color renk palette palet theme gorunum tema ${currentPalette.name}`),
            badge: actionBadge,
            iconText: "◐",
            execute: () => {
                cyclePalette();
            }
        }
    );

    if (isPluginEnabled("PrivacyLock") && useLock.getState().hasPin) {
        items.push({
            id: "action:lock",
            category: "actions",
            title: t("Lock Ewog", "Ewog'u Kilitle", lang),
            subtitle: t("Open the PrivacyLock screen immediately", "PrivacyLock kilit ekranını hemen aç", lang),
            searchText: normalizeTr("Lock Ewog Ewog'u Kilitle PrivacyLock lock kilit pin privacy gizlilik"),
            badge: actionBadge,
            iconText: "⛨",
            execute: () => lock()
        });
    }

    items.push({
        id: "action:settings",
        category: "actions",
        title: t("Open User Settings", "Kullanıcı Ayarlarını Aç", lang),
        subtitle: t("Account, theme, and plugin settings", "Hesap, tema ve eklenti ayarları", lang),
        searchText: normalizeTr("Open User Settings Kullanıcı Ayarlarını Aç ayarlar settings account hesap profile profil"),
        badge: actionBadge,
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
            subtitle: t("Go to server", "Sunucuya git", lang),
            searchText: normalizeTr(`${guild.name} ${guild.id} server sunucu`),
            badge: t("Server", "Sunucu", lang),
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

        const title = channelDisplayName(channel, lang, recipient);
        const memberCount = (channel.recipients?.length ?? 0) + 1;
        const subtitle = isGroup
            ? t(`Group · ${memberCount} members`, `Grup · ${memberCount} üye`, lang)
            : recipient ? `@${recipient.username}` : t("Direct Message", "Direkt Mesaj", lang);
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
            badge: isGroup ? t("Group", "Grup", lang) : "DM",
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
                ? `${activeGuild?.name ?? t("Server", "Sunucu", lang)} · ${parentName}`
                : (activeGuild?.name ?? t("Current server", "Mevcut sunucu", lang));

            items.push({
                id: `channel:${channel.id}`,
                category: "channels",
                title: channel.name,
                subtitle,
                searchText: normalizeTr(`${channel.name} ${parentName ?? ""} ${channel.id} channel kanal`),
                badge: voice ? t("Voice", "Sesli", lang) : t("Text", "Metin", lang),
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
    const lang = useEwogLanguage();
    const [open, setOpen] = useState(openState);
    const [query, setQuery] = useState("");
    const [category, setCategory] = useState<CategoryId>("all");
    const [activeIndex, setActiveIndex] = useState(0);
    const [allItems, setAllItems] = useState<SpotlightItem[]>([]);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
    const lastPointerRef = useRef<{ x: number; y: number; }>({ x: -1, y: -1 });
    const langRef = useRef<EwogLanguage>(lang);
    langRef.current = lang;

    useEffect(() => {
        const listener = (nextOpen: boolean) => {
            setOpen(nextOpen);
            if (nextOpen) {
                setQuery("");
                setCategory("all");
                setActiveIndex(0);
                setAllItems(buildSpotlightItems(langRef.current));
            }
        };
        openListeners.add(listener);
        return () => {
            openListeners.delete(listener);
        };
    }, []);

    useEffect(() => {
        if (open) setAllItems(buildSpotlightItems(lang));
    }, [open, lang]);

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
                    {t(CATEGORY_META[item.category].labelEn, CATEGORY_META[item.category].labelTr, lang)}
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
            <div className={cl("panel")} role="dialog" aria-modal="true" aria-label={t("Ewog Spotlight Command Palette", "Ewog Spotlight Komut Paleti", lang)}>
                <div className={cl("search-row")}>
                    <span className={cl("search-glyph")} aria-hidden="true">⌕</span>
                    <input
                        ref={inputRef}
                        type="text"
                        className={cl("input")}
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder={t("Search actions, servers, DMs, or channels...", "Eylem, sunucu, DM veya kanal ara...", lang)}
                        aria-label={t("Search actions, servers, DMs, or channels", "Eylem, sunucu, DM veya kanal ara", lang)}
                        spellCheck={false}
                        autoComplete="off"
                    />
                    {query ? (
                        <button
                            type="button"
                            className={cl("clear")}
                            aria-label={t("Clear search", "Aramayı temizle", lang)}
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

                <div className={cl("pills")} role="tablist" aria-label={t("Categories", "Kategoriler", lang)}>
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
                            <span>{t(CATEGORY_META[pillId].labelEn, CATEGORY_META[pillId].labelTr, lang)}</span>
                            <span className={cl("pill-count")}>{counts[pillId]}</span>
                        </button>
                    ))}
                </div>

                <div className={cl("list")} role="listbox" aria-label={t("Search results", "Arama sonuçları", lang)}>
                    {rows.length > 0 ? rows : (
                        <div className={cl("empty")}>
                            {t(`No matching results for "${query}".`, `"${query}" için eşleşen sonuç bulunamadı.`, lang)}
                        </div>
                    )}
                </div>

                <div className={cl("footer")}>
                    <span className={cl("hints")}>{t("↑↓ Navigate · Enter Open · Esc Close", "↑↓ Seç · Enter Aç · Esc Kapat", lang)}</span>
                    <span>{t(`${results.length} ${results.length === 1 ? "result" : "results"}`, `${results.length} sonuç`, lang)}</span>
                </div>
            </div>
        </div>
    );
}

function SpotlightGlyphIcon() {
    return <span className={cl("header-glyph")} aria-hidden="true">⌕</span>;
}

function SpotlightHeaderButton() {
    const lang = useEwogLanguage();
    return (
        <HeaderBarButton
            icon={SpotlightGlyphIcon}
            tooltip={t("Spotlight Command Palette (Ctrl+Shift+P)", "Spotlight Komut Paleti (Ctrl+Shift+P)", lang)}
            aria-label={t("Spotlight Command Palette", "Spotlight Komut Paleti", lang)}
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
    name: "CommandSpotlight",
    description: "Frosted glass command palette for jumping instantly between quick actions, servers, DMs, and channels.",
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
