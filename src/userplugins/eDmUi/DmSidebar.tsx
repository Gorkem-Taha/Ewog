import { isPluginEnabled } from "@api/PluginManager";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { shouldShowInDmList, UserActivityAvatar } from "@userplugins/eEtkinlikIkonu";
import { isUnread, ROUTE as INBOX_ROUTE, useInbox } from "@userplugins/eInbox/store";
import { RELATION_COLORS, relationOf, relationshipColorsEnabled } from "@userplugins/eKullaniciAdi";
import { toggleChannel } from "@userplugins/eLock/actions";
import { isHiddenChannel, isHiddenUser, isListedChannel, settings as lockSettings, useConcealKey, useLock } from "@userplugins/eLock/state";
import { shouldShowVoiceInDmList, UserVoiceBadge } from "@userplugins/eSesGosterge";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import {
    ChannelActionCreators,
    ChannelStore,
    ContextMenuApi,
    FluxDispatcher,
    IconUtils,
    Menu,
    MessageRequestStore,
    moment,
    NavigationRouter,
    PresenceStore,
    PrivateChannelSortStore,
    ReadStateStore,
    ReadStateUtils,
    RelationshipStore,
    SelectedChannelStore,
    TypingStore,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { MouseEvent } from "react";

import { moveFavoriteDm, settings, toggleFavoriteDm, useDmFavorites } from "./store";

const cl = classNameFactory("vc-edmui-");

type FilterTab = "all" | "favorites" | "unread" | "groups";

const SETTING_KEYS: ["density", "favoriteOrder", "showStatusText", "favoritesCollapsed"] = [
    "density", "favoriteOrder", "showStatusText", "favoritesCollapsed"
];
const LOCK_CHANNEL_KEYS: ["hiddenChannels"] = ["hiddenChannels"];

interface DmEntry {
    channel: Channel;
    isGroup: boolean;
    recipient?: User;
    title: string;
    groupSubtitle: string;
    searchBlob: string;
    avatarUrl?: string;
    groupAvatars?: string[];
    unread: boolean;
    mentions: number;
    lastTime: number;
    favorite: boolean;
}

function formatShortTime(ts: number) {
    if (!ts) return "";
    const diff = Date.now() - ts;
    if (diff < 60_000) return "şimdi";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}d`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}s`;
    const m = moment(ts);
    if (m.isSame(moment().subtract(1, "day"), "day")) return "Dün";
    return m.locale("tr").format("D MMM");
}

function channelDisplayName(channel: Channel, recipient?: User) {
    if (channel.type === ChannelType.GROUP_DM) {
        if (channel.name) return channel.name;
        const names = (channel.recipients ?? [])
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u))
            .map(u => u.globalName ?? u.username);
        return names.length ? names.join(", ") : "Grup Sohbeti";
    }
    return recipient ? recipient.globalName ?? recipient.username : "Bilinmeyen Kullanıcı";
}

function userSubtitle(user: User | undefined, showStatusText: boolean) {
    if (!showStatusText || !user) return "";
    const activities = PresenceStore.getActivities(user.id);
    const custom = activities?.find(a => a.type === 4);
    if (custom?.state) return custom.state;
    const playing = activities?.find(a => a.type === 0 && a.name);
    if (playing?.name) return `Oynuyor: ${playing.name}`;
    const listening = activities?.find(a => a.type === 2 && a.name);
    if (listening?.name) return `Dinliyor: ${listening.name}`;
    return `@${user.username}`;
}

function openDmMenu(event: MouseEvent, entry: DmEntry, favoriteOrder: string) {
    event.preventDefault();
    event.stopPropagation();
    const { channel, recipient, unread, favorite } = entry;
    const favs = useDmFavorites.getState().channelIds;
    const favIndex = favs.indexOf(channel.id);
    const hasPin = isPluginEnabled("ELock") && useLock.getState().hasPin;

    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu navId="vc-edmui-dm-menu" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuItem
                id="vc-edmui-toggle-fav"
                label={favorite ? "★ Favorilerden çıkar" : "☆ Favorilere ekle"}
                action={() => toggleFavoriteDm(channel.id)}
            />
            {favorite && favoriteOrder === "custom" && favIndex > 0 ? (
                <Menu.MenuItem
                    id="vc-edmui-move-up"
                    label="↑ Yukarı taşı"
                    action={() => moveFavoriteDm(channel.id, -1)}
                />
            ) : null}
            {favorite && favoriteOrder === "custom" && favIndex < favs.length - 1 ? (
                <Menu.MenuItem
                    id="vc-edmui-move-down"
                    label="↓ Aşağı taşı"
                    action={() => moveFavoriteDm(channel.id, 1)}
                />
            ) : null}
            <Menu.MenuSeparator />
            {unread ? (
                <Menu.MenuItem
                    id="vc-edmui-ack"
                    label="Okundu olarak işaretle"
                    action={() => ReadStateUtils.ackChannel(channel)}
                />
            ) : null}
            {recipient ? (
                <Menu.MenuItem
                    id="vc-edmui-profile"
                    label="Profili aç"
                    action={() => openUserProfile(recipient.id)}
                />
            ) : null}
            <Menu.MenuItem
                id="vc-edmui-copy-id"
                label={recipient ? "Kullanıcı ID'sini kopyala" : "Kanal ID'sini kopyala"}
                action={() => copyWithToast(recipient?.id ?? channel.id, recipient ? "Kullanıcı kimliği kopyalandı." : "Kanal kimliği kopyalandı.")}
            />
            {hasPin ? (
                <Menu.MenuCheckboxItem
                    id="vc-edmui-elock-hide"
                    label={entry.isGroup ? "Grubu gizle (ELock)" : "DM'i gizle (ELock)"}
                    checked={isListedChannel(channel.id)}
                    action={() => toggleChannel(channel.id)}
                />
            ) : null}
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-edmui-close"
                color="danger"
                label={entry.isGroup ? "Gruptan ayrıl / kapat" : "DM'i kapat"}
                action={() => ChannelActionCreators.closePrivateChannel?.(channel.id)}
            />
        </Menu.Menu>
    ));
}

function useInboxUnread() {
    const reports = useInbox(s => s.reports);
    const lastSeen = useInbox(s => s.lastSeen);
    return useMemo(() => {
        let count = 0;
        for (const report of reports) if (isUnread(report, lastSeen)) count++;
        return count;
    }, [reports, lastSeen]);
}

function FriendsGlyph() {
    return (
        <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7.5 1a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM9 13c-3.33 0-6 1.79-6 4v2h12v-2c0-2.21-2.67-4-6-4Zm7.5 1c-.68 0-1.31.1-1.88.28A4.9 4.9 0 0 1 16.5 18v1H22v-1.5c0-1.93-2.46-3.5-5.5-3.5Z" />
        </svg>
    );
}

function DmRow({
    entry,
    selected,
    favoriteOrder,
    showStatusText
}: {
    entry: DmEntry;
    selected: boolean;
    favoriteOrder: string;
    showStatusText: boolean;
}) {
    const { channel, isGroup, recipient, title, groupSubtitle, avatarUrl, groupAvatars, unread, mentions, lastTime, favorite } = entry;
    const recipientId = recipient?.id;

    // Subscribe surgically per row returning primitives so 1 user's presence/typing never rebuilds the whole DM list
    const status = useStateFromStores(
        [PresenceStore],
        () => (recipientId ? (PresenceStore.getStatus(recipientId) ?? "offline") : "offline"),
        [recipientId]
    );
    const liveSubtitle = useStateFromStores(
        [PresenceStore],
        () => (isGroup ? groupSubtitle : userSubtitle(recipient, showStatusText)),
        [isGroup, groupSubtitle, recipient, showStatusText]
    );
    const typing = useStateFromStores(
        [TypingStore],
        () => {
            const typingMap = TypingStore.getTypingUsers(channel.id);
            const keys = Object.keys(typingMap);
            if (!keys.length) return false;
            const me = UserStore.getCurrentUser()?.id;
            return keys.some(uid => uid !== me);
        },
        [channel.id]
    );

    const showActivity = !isGroup && recipient && isPluginEnabled("EEtkinlikIkonu") && shouldShowInDmList();
    const showVoice = !isGroup && recipient && isPluginEnabled("ESesGosterge") && shouldShowVoiceInDmList();
    const rel = !isGroup && recipient && !recipient.bot && isPluginEnabled("EKullaniciAdi") && relationshipColorsEnabled()
        ? relationOf(recipient.id)
        : undefined;
    const nameColor = rel ? RELATION_COLORS[rel] : undefined;

    return (
        <div
            role="button"
            tabIndex={0}
            className={cl("row", { selected, unread: unread && !selected, favorite })}
            onClick={() => NavigationRouter.transitionTo(`/channels/@me/${channel.id}`)}
            onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    NavigationRouter.transitionTo(`/channels/@me/${channel.id}`);
                }
            }}
            onContextMenu={event => openDmMenu(event, entry, favoriteOrder)}
        >
            <div className={cl("avatar-wrap")}>
                {avatarUrl ? (
                    <img className={cl("avatar")} src={avatarUrl} alt="" loading="lazy" draggable={false} />
                ) : groupAvatars?.length ? (
                    <div className={cl("group-stack")}>
                        {groupAvatars.slice(0, 2).map((src, i) => (
                            <img key={i} className={cl("group-mini", i === 0 ? "first" : "second")} src={src} alt="" loading="lazy" draggable={false} />
                        ))}
                    </div>
                ) : (
                    <div className={cl("avatar", "avatar-fallback")}>{title[0]?.toUpperCase() ?? "?"}</div>
                )}
                {!isGroup ? <span className={cl("status", `status-${status}`)} aria-hidden="true" /> : null}
            </div>

            <div className={cl("body")}>
                <div className={cl("top")}>
                    <span className={cl("name")} style={nameColor ? { color: nameColor } : undefined}>
                        {favorite ? <span className={cl("fav-inline")} aria-hidden="true">★</span> : null}
                        {title}
                    </span>
                    {showVoice ? <UserVoiceBadge userId={recipient.id} compact /> : null}
                    {showActivity ? <UserActivityAvatar userId={recipient.id} sizeOverride={16} /> : null}
                    {lastTime ? <span className={cl("time")}>{formatShortTime(lastTime)}</span> : null}
                </div>
                <div className={cl("bottom")}>
                    {typing ? (
                        <span className={cl("typing")}>
                            <span className={cl("typing-dots")} aria-hidden="true"><i /><i /><i /></span>
                            yazıyor…
                        </span>
                    ) : liveSubtitle ? (
                        <span className={cl("sub")}>{liveSubtitle}</span>
                    ) : (
                        <span className={cl("sub", "muted")}>{isGroup ? "Grup sohbeti" : "Direkt mesaj"}</span>
                    )}
                </div>
            </div>

            <div className={cl("right")}>
                {mentions > 0 ? (
                    <span className={cl("mention-badge")}>{mentions > 99 ? "99+" : mentions}</span>
                ) : unread && !selected ? (
                    <span className={cl("unread-dot")} aria-label="Okunmamış" />
                ) : null}

                <div className={cl("actions")} onClick={event => event.stopPropagation()}>
                    <button
                        type="button"
                        className={cl("action-btn", "star-btn", { active: favorite })}
                        title={favorite ? "Favorilerden çıkar" : "Favorilere ekle"}
                        aria-label={favorite ? "Favorilerden çıkar" : "Favorilere ekle"}
                        onClick={() => toggleFavoriteDm(channel.id)}
                    >
                        {favorite ? "★" : "☆"}
                    </button>
                    <button
                        type="button"
                        className={cl("action-btn", "close-btn")}
                        title={isGroup ? "Grubu kapat" : "DM'i kapat"}
                        aria-label={isGroup ? "Grubu kapat" : "DM'i kapat"}
                        onClick={() => ChannelActionCreators.closePrivateChannel?.(channel.id)}
                    >
                        ×
                    </button>
                </div>
            </div>
        </div>
    );
}

function DmSidebarInner() {
    const { density, favoriteOrder, showStatusText, favoritesCollapsed } = settings.use(SETTING_KEYS);
    const favoriteIds = useDmFavorites(s => s.channelIds);
    const concealKey = useConcealKey();
    lockSettings.use(LOCK_CHANNEL_KEYS);

    const [query, setQuery] = useState("");
    const [tab, setTab] = useState<FilterTab>("all");
    const [pathname, setPathname] = useState(() => location.pathname);

    useEffect(() => {
        const syncPath = () => setPathname(location.pathname);
        window.addEventListener("popstate", syncPath);
        window.navigation?.addEventListener("currententrychange", syncPath);
        return () => {
            window.removeEventListener("popstate", syncPath);
            window.navigation?.removeEventListener("currententrychange", syncPath);
        };
    }, []);

    const inboxEnabled = isPluginEnabled("EInbox");
    const inboxUnread = useInboxUnread();

    const selectedChannelId = useStateFromStores([SelectedChannelStore], () => SelectedChannelStore.getChannelId());
    const pendingFriends = useStateFromStores([RelationshipStore], () => RelationshipStore.getPendingCount());
    const messageRequests = useStateFromStores([MessageRequestStore], () => MessageRequestStore.getMessageRequestsCount());
    const channelIds = useStateFromStores([PrivateChannelSortStore], () => PrivateChannelSortStore.getPrivateChannelIds());

    // Only rebuild the DM entry list on channel/read-state updates; per-row Presence/Typing live inside DmRow
    const entries = useStateFromStores(
        [ChannelStore, ReadStateStore],
        () => {
            void concealKey;
            const favSet = new Set(favoriteIds);
            const list: DmEntry[] = [];

            for (const id of channelIds) {
                if (isHiddenChannel(id)) continue;
                const channel = ChannelStore.getChannel(id);
                if (!channel) continue;
                const isGroup = channel.type === ChannelType.GROUP_DM;
                const recipientId = !isGroup ? channel.getRecipientId?.() : undefined;
                if (recipientId && isHiddenUser(recipientId)) continue;
                const recipient = recipientId ? UserStore.getUser(recipientId) : undefined;

                const title = channelDisplayName(channel, recipient);
                const groupSubtitle = isGroup ? `${(channel.recipients?.length ?? 0) + 1} üye` : "";

                const avatarUrl = isGroup
                    ? (channel.icon ? IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 64 }) : undefined)
                    : (recipient ? recipient.getAvatarURL(undefined, 64, false) : undefined);

                const groupAvatars = isGroup && !avatarUrl
                    ? (channel.recipients ?? [])
                        .slice(0, 2)
                        .map(uid => UserStore.getUser(uid)?.getAvatarURL(undefined, 40, false))
                        .filter((url): url is string => Boolean(url))
                    : undefined;

                const unread = ReadStateStore.hasUnread(channel.id);
                const mentions = ReadStateStore.getMentionCount(channel.id);
                const lastTime = ReadStateStore.lastMessageTimestamp(channel.id) || 0;

                const memberNames = isGroup
                    ? (channel.recipients ?? []).map(uid => {
                        const u = UserStore.getUser(uid);
                        return u ? `${u.globalName ?? ""} ${u.username}` : "";
                    }).join(" ")
                    : `${recipient?.username ?? ""} ${recipient?.globalName ?? ""}`;

                list.push({
                    channel,
                    isGroup,
                    recipient,
                    title,
                    groupSubtitle,
                    searchBlob: `${title} ${memberNames} ${channel.id} ${recipient?.id ?? ""}`.toLocaleLowerCase("tr"),
                    avatarUrl,
                    groupAvatars,
                    unread,
                    mentions,
                    lastTime,
                    favorite: favSet.has(channel.id)
                });
            }
            return list;
        },
        [channelIds, favoriteIds, concealKey]
    );

    const { favorites, regular, unreadCount, groupCount, filtered } = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase("tr");
        const favOrderMap = new Map(favoriteIds.map((id, idx) => [id, idx]));

        const favs: DmEntry[] = [];
        const regs: DmEntry[] = [];
        let unreadTotal = 0;
        let groupTotal = 0;

        for (const item of entries) {
            if (item.unread || item.mentions > 0) unreadTotal++;
            if (item.isGroup) groupTotal++;
            if (needle && !item.searchBlob.includes(needle)) continue;
            if (item.favorite) favs.push(item);
            else regs.push(item);
        }

        if (favoriteOrder === "custom") {
            favs.sort((a, b) => (favOrderMap.get(a.channel.id) ?? 9999) - (favOrderMap.get(b.channel.id) ?? 9999));
        }

        const allMatched = [...favs, ...regs];
        const tabFiltered = tab === "favorites"
            ? favs
            : tab === "unread"
                ? allMatched.filter(item => item.unread || item.mentions > 0)
                : tab === "groups"
                    ? allMatched.filter(item => item.isGroup)
                    : allMatched;

        return {
            favorites: favs,
            regular: regs,
            unreadCount: unreadTotal,
            groupCount: groupTotal,
            filtered: tabFiltered
        };
    }, [entries, query, tab, favoriteIds, favoriteOrder]);

    const onFriends = pathname === "/channels/@me";
    const onInbox = pathname === INBOX_ROUTE;
    const onRequests = pathname === "/message-requests";

    return (
        <div className={cl("panel", density)}>
            <div className={cl("header")}>
                <div className={cl("header-top")}>
                    <span className={cl("brand")}>Direkt Mesajlar</span>
                    <span className={cl("count")}>{entries.length}</span>
                    <button
                        type="button"
                        className={cl("new-btn")}
                        title="Hızlı sohbet başlat (Ctrl+K)"
                        aria-label="Hızlı sohbet başlat"
                        onClick={() => FluxDispatcher.dispatch({ type: "QUICKSWITCHER_SHOW" })}
                    >
                        +
                    </button>
                </div>

                <div className={cl("search-wrap")}>
                    <span className={cl("search-icon")} aria-hidden="true">⌕</span>
                    <input
                        className={cl("search")}
                        type="text"
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder="Kişi, grup veya ID ara…"
                        aria-label="DM ara"
                    />
                    {query ? (
                        <button
                            type="button"
                            className={cl("search-clear")}
                            aria-label="Aramayı temizle"
                            onClick={() => setQuery("")}
                        >
                            ×
                        </button>
                    ) : null}
                </div>

                <div className={cl("nav-grid")}>
                    <button
                        type="button"
                        className={cl("nav-tile", { active: onFriends })}
                        onClick={() => NavigationRouter.transitionTo("/channels/@me")}
                    >
                        <FriendsGlyph />
                        <span>Arkadaşlar</span>
                        {pendingFriends > 0 ? <span className={cl("nav-badge")}>{pendingFriends}</span> : null}
                    </button>

                    {inboxEnabled ? (
                        <button
                            type="button"
                            className={cl("nav-tile", "reports", { active: onInbox })}
                            onClick={() => NavigationRouter.transitionTo(INBOX_ROUTE)}
                        >
                            <span className={cl("reports-emblem")} aria-hidden="true">E</span>
                            <span>Raporlar</span>
                            {inboxUnread > 0 ? <span className={cl("nav-badge", "accent")}>{inboxUnread > 99 ? "99+" : inboxUnread}</span> : null}
                        </button>
                    ) : null}

                    {messageRequests > 0 ? (
                        <button
                            type="button"
                            className={cl("nav-tile", "full", { active: onRequests })}
                            onClick={() => NavigationRouter.transitionTo("/message-requests")}
                        >
                            <span>Mesaj İstekleri</span>
                            <span className={cl("nav-badge")}>{messageRequests}</span>
                        </button>
                    ) : null}
                </div>

                <div className={cl("tabs")} role="tablist" aria-label="DM filtreleri">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "all"}
                        className={cl("tab", { active: tab === "all" })}
                        onClick={() => setTab("all")}
                    >
                        Tümü
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "favorites"}
                        className={cl("tab", { active: tab === "favorites" })}
                        onClick={() => setTab("favorites")}
                    >
                        ★ {favorites.length}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "unread"}
                        className={cl("tab", { active: tab === "unread" })}
                        onClick={() => setTab("unread")}
                    >
                        Yeni{unreadCount ? ` · ${unreadCount}` : ""}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "groups"}
                        className={cl("tab", { active: tab === "groups" })}
                        onClick={() => setTab("groups")}
                    >
                        Grup{groupCount ? ` · ${groupCount}` : ""}
                    </button>
                </div>
            </div>

            <div className={cl("list")}>
                {tab === "all" ? (
                    <>
                        {favorites.length > 0 ? (
                            <section className={cl("section")}>
                                <button
                                    type="button"
                                    className={cl("section-head")}
                                    aria-expanded={!favoritesCollapsed}
                                    onClick={() => { settings.store.favoritesCollapsed = !favoritesCollapsed; }}
                                >
                                    <span className={cl("section-star")}>★</span>
                                    <span>FAVORİLER</span>
                                    <span className={cl("section-count")}>{favorites.length}</span>
                                    <span className={cl("section-chevron")}>{favoritesCollapsed ? "▸" : "▾"}</span>
                                </button>
                                {!favoritesCollapsed ? (
                                    <div className={cl("section-items")}>
                                        {favorites.map(entry => (
                                            <DmRow
                                                key={entry.channel.id}
                                                entry={entry}
                                                selected={selectedChannelId === entry.channel.id && !onFriends && !onInbox}
                                                favoriteOrder={favoriteOrder}
                                                showStatusText={showStatusText}
                                            />
                                        ))}
                                    </div>
                                ) : null}
                            </section>
                        ) : null}

                        <section className={cl("section")}>
                            {favorites.length > 0 ? (
                                <div className={cl("section-head", "static")}>
                                    <span>SOHBETLER</span>
                                    <span className={cl("section-count")}>{regular.length}</span>
                                </div>
                            ) : null}
                            {regular.length > 0 ? (
                                <div className={cl("section-items")}>
                                    {regular.map(entry => (
                                        <DmRow
                                            key={entry.channel.id}
                                            entry={entry}
                                            selected={selectedChannelId === entry.channel.id && !onFriends && !onInbox}
                                            favoriteOrder={favoriteOrder}
                                            showStatusText={showStatusText}
                                        />
                                    ))}
                                </div>
                            ) : !favorites.length ? (
                                <div className={cl("empty")}>
                                    {query ? "Aramana uyan sohbet bulunamadı." : "Henüz açık bir DM yok."}
                                </div>
                            ) : null}
                        </section>
                    </>
                ) : filtered.length > 0 ? (
                    <div className={cl("section-items")}>
                        {filtered.map(entry => (
                            <DmRow
                                key={entry.channel.id}
                                entry={entry}
                                selected={selectedChannelId === entry.channel.id && !onFriends && !onInbox}
                                favoriteOrder={favoriteOrder}
                                showStatusText={showStatusText}
                            />
                        ))}
                    </div>
                ) : (
                    <div className={cl("empty")}>
                        {tab === "favorites"
                            ? "Henüz favori DM eklemedin. Bir sohbetin üzerine gelip ☆ simgesine tıkla veya sağ tık menüsünü kullan."
                            : tab === "unread"
                                ? "Okunmamış mesajın yok."
                                : tab === "groups"
                                    ? "Eşleşen grup sohbeti yok."
                                    : "Sonuç bulunamadı."}
                    </div>
                )}
            </div>
        </div>
    );
}

export const DmSidebar = ErrorBoundary.wrap(DmSidebarInner, { noop: true });
