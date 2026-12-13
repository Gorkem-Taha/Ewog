import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType, RelationshipType } from "@ewog/discord-types/enums";
import { shouldShowInDmList, UserActivityAvatar } from "@userplugins/activityIcons";
import { shouldShowPlatformInDmList, UserPlatformIcon } from "@userplugins/platformIndicators";
import { isHiddenChannel, isHiddenUser, settings as lockSettings, useConcealKey } from "@userplugins/privacyLock/state";
import { isUnread, ROUTE as INBOX_ROUTE, useInbox } from "@userplugins/reportsHub/store";
import { RELATION_COLORS, relationOf, relationshipColorsEnabled } from "@userplugins/usernameDisplay";
import { shouldShowVoiceInDmList, UserVoiceBadge } from "@userplugins/voiceIndicators";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { filters, find, findAll } from "@webpack";
import {
    ChannelActionCreators,
    ChannelActions,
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
    UserGuildSettingsStore,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { ComponentType, MouseEvent as ReactMouseEvent } from "react";

import { settings, toggleFavoriteDm, useDmFavorites } from "./store";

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

function formatShortTime(ts: number, lang: EwogLanguage) {
    if (!ts) return "";
    const diff = Date.now() - ts;
    if (diff < 60_000) return t("now", "şimdi", lang);
    if (diff < 3_600_000) return t(`${Math.floor(diff / 60_000)}m`, `${Math.floor(diff / 60_000)}d`, lang);
    if (diff < 86_400_000) return t(`${Math.floor(diff / 3_600_000)}h`, `${Math.floor(diff / 3_600_000)}s`, lang);
    const m = moment(ts);
    if (m.isSame(moment().subtract(1, "day"), "day")) return t("Yesterday", "Dün", lang);
    return m.locale(lang === "tr" ? "tr" : "en").format("D MMM");
}

function channelDisplayName(channel: Channel, lang: EwogLanguage, recipient?: User) {
    if (channel.type === ChannelType.GROUP_DM) {
        if (channel.name) return channel.name;
        const names = (channel.recipients ?? [])
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u))
            .map(u => u.globalName ?? u.username);
        return names.length ? names.join(", ") : t("Group Chat", "Grup Sohbeti", lang);
    }
    return recipient ? recipient.globalName ?? recipient.username : t("Unknown User", "Bilinmeyen Kullanıcı", lang);
}

function userSubtitle(user: User | undefined, showStatusText: boolean, lang: EwogLanguage) {
    if (!showStatusText || !user) return "";
    const activities = PresenceStore.getActivities(user.id);
    const custom = activities?.find(a => a.type === 4);
    if (custom?.state) return custom.state;
    const playing = activities?.find(a => a.type === 0 && a.name);
    if (playing?.name) return t(`Playing: ${playing.name}`, `Oynuyor: ${playing.name}`, lang);
    const listening = activities?.find(a => a.type === 2 && a.name);
    if (listening?.name) return t(`Listening: ${listening.name}`, `Dinliyor: ${listening.name}`, lang);
    return `@${user.username}`;
}

interface RelationshipActionsModule {
    addRelationship?(args: { userId: string; context?: { location: string; }; }): Promise<void> | void;
    removeRelationship?(userId: string, context?: { location: string; }): Promise<void> | void;
    blockUser?(userId: string, context?: { location: string; }): Promise<void> | void;
    unblockUser?(userId: string, context?: { location: string; }): Promise<void> | void;
}

interface ChannelSettingsActionsModule {
    updateChannelOverrideSettings?(guildId: string | null, channelId: string, settings: { muted: boolean; }): Promise<void> | void;
}

let cachedRelationshipActions: RelationshipActionsModule | undefined;
function getRelationshipActions(): RelationshipActionsModule | undefined {
    cachedRelationshipActions ??= findAll(filters.byProps("removeRelationship", "addRelationship"))[0];
    return cachedRelationshipActions;
}

let cachedChannelSettingsActions: ChannelSettingsActionsModule | undefined;
function getChannelSettingsActions(): ChannelSettingsActionsModule | undefined {
    cachedChannelSettingsActions ??= findAll(filters.byProps("updateChannelOverrideSettings"))[0];
    return cachedChannelSettingsActions;
}

function openFallbackDmMenu(event: ReactMouseEvent, entry: DmEntry) {
    const { channel, isGroup, recipient, unread } = entry;
    const me = UserStore.getCurrentUser()?.id;
    const muted = UserGuildSettingsStore?.isChannelMuted(null, channel.id) ?? false;
    const channelSettingsActions = getChannelSettingsActions();
    const canMute = Boolean(channelSettingsActions?.updateChannelOverrideSettings);

    if (isGroup) {
        ContextMenuApi.openContextMenu(event, () => (
            <Menu.Menu
                navId="gdm-context"
                contextMenuAPIArguments={[{ channel }]}
                onClose={ContextMenuApi.closeContextMenu}
            >
                <Menu.MenuGroup>
                    <Menu.MenuItem
                        id="message"
                        label={t("Open chat", "Sohbete git")}
                        action={() => NavigationRouter.transitionTo(`/channels/@me/${channel.id}`)}
                    />
                    <Menu.MenuItem
                        id="call"
                        label={t("Voice call", "Sesli ara")}
                        action={() => ChannelActions.selectVoiceChannel(channel.id)}
                    />
                </Menu.MenuGroup>

                {unread || canMute ? (
                    <Menu.MenuGroup>
                        {unread ? (
                            <Menu.MenuItem
                                id="mark-channel-read"
                                label={t("Mark as read", "Okundu olarak işaretle")}
                                action={() => ReadStateUtils.ackChannel(channel)}
                            />
                        ) : null}
                        {canMute ? (
                            <Menu.MenuItem
                                id="mute-channel"
                                label={muted ? t("Unmute", "Susturmayı kaldır") : t("Mute group", "Grubu sustur")}
                                action={() => channelSettingsActions?.updateChannelOverrideSettings?.(null, channel.id, { muted: !muted })}
                            />
                        ) : null}
                    </Menu.MenuGroup>
                ) : null}

                <Menu.MenuGroup>
                    <Menu.MenuItem
                        id="leave-channel"
                        color="danger"
                        label={t("Leave group", "Gruptan ayrıl")}
                        action={() => ChannelActionCreators.closePrivateChannel?.(channel.id)}
                    />
                    <Menu.MenuItem
                        id="devmode-copy-id"
                        label={t("Copy channel ID", "Kanal ID'sini kopyala")}
                        action={() => copyWithToast(channel.id, t("Channel ID copied.", "Kanal kimliği kopyalandı."))}
                    />
                </Menu.MenuGroup>
            </Menu.Menu>
        ));
        return;
    }

    const relType = recipient ? RelationshipStore.getRelationshipType(recipient.id) : RelationshipType.NONE;
    const isBlocked = recipient ? RelationshipStore.isBlocked(recipient.id) : false;
    const isSelf = Boolean(recipient && me && recipient.id === me);
    const relActions = getRelationshipActions();

    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu
            navId="user-context"
            contextMenuAPIArguments={[{ user: recipient, channel }]}
            onClose={ContextMenuApi.closeContextMenu}
        >
            <Menu.MenuGroup>
                {recipient ? (
                    <Menu.MenuItem
                        id="user-profile"
                        label={t("View profile", "Profili aç")}
                        action={() => openUserProfile(recipient.id)}
                    />
                ) : null}
                <Menu.MenuItem
                    id="message"
                    label={t("Send message", "Mesaj gönder")}
                    action={() => NavigationRouter.transitionTo(`/channels/@me/${channel.id}`)}
                />
                <Menu.MenuItem
                    id="call"
                    label={t("Voice call", "Sesli ara")}
                    action={() => ChannelActions.selectVoiceChannel(channel.id)}
                />
            </Menu.MenuGroup>

            {unread || canMute ? (
                <Menu.MenuGroup>
                    {unread ? (
                        <Menu.MenuItem
                            id="mark-channel-read"
                            label={t("Mark as read", "Okundu olarak işaretle")}
                            action={() => ReadStateUtils.ackChannel(channel)}
                        />
                    ) : null}
                    {canMute ? (
                        <Menu.MenuItem
                            id="mute-channel"
                            label={muted ? t("Unmute", "Susturmayı kaldır") : t("Mute chat", "Sohbeti sustur")}
                            action={() => channelSettingsActions?.updateChannelOverrideSettings?.(null, channel.id, { muted: !muted })}
                        />
                    ) : null}
                </Menu.MenuGroup>
            ) : null}

            {recipient && !isSelf && relActions ? (
                <Menu.MenuGroup>
                    {relType === RelationshipType.FRIEND ? (
                        <Menu.MenuItem
                            id="remove-friend"
                            color="danger"
                            label={t("Remove friend", "Arkadaşlıktan çıkar")}
                            action={() => relActions.removeRelationship?.(recipient.id, { location: "ContextMenu" })}
                        />
                    ) : relType === RelationshipType.OUTGOING_REQUEST ? (
                        <Menu.MenuItem
                            id="cancel-friend-request"
                            label={t("Cancel friend request", "Arkadaşlık isteğini iptal et")}
                            action={() => relActions.removeRelationship?.(recipient.id, { location: "ContextMenu" })}
                        />
                    ) : relType === RelationshipType.INCOMING_REQUEST ? (
                        <Menu.MenuItem
                            id="accept-friend-request"
                            label={t("Accept friend request", "Arkadaşlık isteğini kabul et")}
                            action={() => relActions.addRelationship?.({ userId: recipient.id, context: { location: "ContextMenu" } })}
                        />
                    ) : !isBlocked && !recipient.bot ? (
                        <Menu.MenuItem
                            id="add-friend"
                            label={t("Add friend", "Arkadaş ekle")}
                            action={() => relActions.addRelationship?.({ userId: recipient.id, context: { location: "ContextMenu" } })}
                        />
                    ) : null}

                    {isBlocked ? (
                        <Menu.MenuItem
                            id="unblock"
                            label={t("Unblock", "Engeli kaldır")}
                            action={() => (relActions.unblockUser ?? relActions.removeRelationship)?.(recipient.id, { location: "ContextMenu" })}
                        />
                    ) : (
                        <Menu.MenuItem
                            id="block"
                            color="danger"
                            label={t("Block", "Engelle")}
                            action={() => relActions.blockUser?.(recipient.id, { location: "ContextMenu" })}
                        />
                    )}
                </Menu.MenuGroup>
            ) : null}

            <Menu.MenuGroup>
                <Menu.MenuItem
                    id="close-dm"
                    color="danger"
                    label={t("Close DM", "DM'i kapat")}
                    action={() => ChannelActionCreators.closePrivateChannel?.(channel.id)}
                />
                {recipient ? (
                    <Menu.MenuItem
                        id="devmode-copy-id"
                        label={t("Copy user ID", "Kullanıcı ID'sini kopyala")}
                        action={() => copyWithToast(recipient.id, t("User ID copied.", "Kullanıcı kimliği kopyalandı."))}
                    />
                ) : null}
                <Menu.MenuItem
                    id="devmode-copy-channel-id"
                    label={t("Copy channel ID", "Kanal ID'sini kopyala")}
                    action={() => copyWithToast(channel.id, t("Channel ID copied.", "Kanal kimliği kopyalandı."))}
                />
            </Menu.MenuGroup>
        </Menu.Menu>
    ));
}

type NativeMenuComponent = ComponentType<Record<string, unknown>>;

let cachedNativeDmUserMenu: NativeMenuComponent | null | undefined;
function getNativeDmUserMenu(): NativeMenuComponent | null {
    if (cachedNativeDmUserMenu !== undefined) return cachedNativeDmUserMenu;
    cachedNativeDmUserMenu =
        (find(filters.componentByCode('navId:"user-context"', "useChannelHideEntry")) as NativeMenuComponent | undefined)
        ?? (find(filters.componentByCode('navId:"user-context"', "DMUserContextMenu")) as NativeMenuComponent | undefined)
        ?? null;
    return cachedNativeDmUserMenu;
}

let cachedNativeGdmMenu: NativeMenuComponent | null | undefined;
function getNativeGdmMenu(): NativeMenuComponent | null {
    if (cachedNativeGdmMenu !== undefined) return cachedNativeGdmMenu;
    cachedNativeGdmMenu =
        (find(filters.componentByCode('navId:"gdm-context"', "onClose")) as NativeMenuComponent | undefined)
        ?? null;
    return cachedNativeGdmMenu;
}

function openDmMenu(event: ReactMouseEvent, entry: DmEntry) {
    event.preventDefault();
    event.stopPropagation();
    const { channel, isGroup, recipient } = entry;

    // Primary path: render Discord's real native DM / Group DM context menu component directly
    // (runs all Discord items AND all Ewog context-menu patches, without keeping duplicate hidden DM rows painted).
    if (isGroup) {
        const NativeGdmMenu = getNativeGdmMenu();
        if (NativeGdmMenu) {
            ContextMenuApi.openContextMenu(event, menuProps => (
                <NativeGdmMenu {...menuProps} channel={channel} selected={false} />
            ));
            return;
        }
    } else if (recipient) {
        const NativeDmUserMenu = getNativeDmUserMenu();
        if (NativeDmUserMenu) {
            ContextMenuApi.openContextMenu(event, menuProps => (
                <NativeDmUserMenu {...menuProps} user={recipient} channel={channel} showModalItems />
            ));
            return;
        }
    }

    // Fallback: full native-equivalent menu under user-context / gdm-context so all Ewog patches still run.
    openFallbackDmMenu(event, entry);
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
    showStatusText,
    lang
}: {
    entry: DmEntry;
    selected: boolean;
    showStatusText: boolean;
    lang: EwogLanguage;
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
        () => (isGroup ? groupSubtitle : userSubtitle(recipient, showStatusText, lang)),
        [isGroup, groupSubtitle, recipient, showStatusText, lang]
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

    const showActivity = !isGroup && recipient && isPluginEnabled("ActivityIcons") && shouldShowInDmList();
    const showVoice = !isGroup && recipient && isPluginEnabled("VoiceIndicators") && shouldShowVoiceInDmList();
    const showPlatform = !isGroup && recipient && isPluginEnabled("PlatformIndicators") && shouldShowPlatformInDmList();
    const rel = !isGroup && recipient && !recipient.bot && isPluginEnabled("UsernameDisplay") && relationshipColorsEnabled()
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
            onContextMenu={event => openDmMenu(event, entry)}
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
                    {showPlatform ? <UserPlatformIcon userId={recipient.id} compact /> : null}
                    {showVoice ? <UserVoiceBadge userId={recipient.id} compact /> : null}
                    {showActivity ? <UserActivityAvatar userId={recipient.id} sizeOverride={16} /> : null}
                    {lastTime ? <span className={cl("time")}>{formatShortTime(lastTime, lang)}</span> : null}
                </div>
                <div className={cl("bottom")}>
                    {typing ? (
                        <span className={cl("typing")}>
                            <span className={cl("typing-dots")} aria-hidden="true"><i /><i /><i /></span>
                            {t("typing...", "yazıyor…", lang)}
                        </span>
                    ) : liveSubtitle ? (
                        <span className={cl("sub")}>{liveSubtitle}</span>
                    ) : (
                        <span className={cl("sub", "muted")}>{isGroup ? t("Group chat", "Grup sohbeti", lang) : t("Direct message", "Direkt mesaj", lang)}</span>
                    )}
                </div>
            </div>

            <div className={cl("right")}>
                {mentions > 0 ? (
                    <span className={cl("mention-badge")}>{mentions > 99 ? "99+" : mentions}</span>
                ) : unread && !selected ? (
                    <span className={cl("unread-dot")} aria-label={t("Unread", "Okunmamış", lang)} />
                ) : null}

                <div className={cl("actions")} onClick={event => event.stopPropagation()}>
                    <button
                        type="button"
                        className={cl("action-btn", "star-btn", { active: favorite })}
                        title={favorite ? t("Remove from favorites", "Favorilerden çıkar", lang) : t("Add to favorites", "Favorilere ekle", lang)}
                        aria-label={favorite ? t("Remove from favorites", "Favorilerden çıkar", lang) : t("Add to favorites", "Favorilere ekle", lang)}
                        onClick={() => toggleFavoriteDm(channel.id)}
                    >
                        {favorite ? "★" : "☆"}
                    </button>
                    <button
                        type="button"
                        className={cl("action-btn", "close-btn")}
                        title={isGroup ? t("Close group", "Grubu kapat", lang) : t("Close DM", "DM'i kapat", lang)}
                        aria-label={isGroup ? t("Close group", "Grubu kapat", lang) : t("Close DM", "DM'i kapat", lang)}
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
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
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

    const inboxEnabled = isPluginEnabled("ReportsHub");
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

                const title = channelDisplayName(channel, lang, recipient);
                const memberCount = (channel.recipients?.length ?? 0) + 1;
                const groupSubtitle = isGroup ? t(`${memberCount} members`, `${memberCount} üye`, lang) : "";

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
                    searchBlob: `${title} ${memberNames} ${channel.id} ${recipient?.id ?? ""}`.toLocaleLowerCase(locale),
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
        [channelIds, favoriteIds, concealKey, lang, locale]
    );

    const { favorites, regular, unreadCount, groupCount, filtered } = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase(locale);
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
    }, [entries, query, tab, favoriteIds, favoriteOrder, locale]);

    const onFriends = pathname === "/channels/@me";
    const onInbox = pathname === INBOX_ROUTE;
    const onRequests = pathname === "/message-requests";

    return (
        <div className={cl("panel", density)}>
            <div className={cl("header")}>
                <div className={cl("header-top")}>
                    <span className={cl("brand")}>{t("Direct Messages", "Direkt Mesajlar", lang)}</span>
                    <span className={cl("count")}>{entries.length}</span>
                    <button
                        type="button"
                        className={cl("new-btn")}
                        title={t("Start quick chat (Ctrl+K)", "Hızlı sohbet başlat (Ctrl+K)", lang)}
                        aria-label={t("Start quick chat", "Hızlı sohbet başlat", lang)}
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
                        placeholder={t("Search people, groups, or ID...", "Kişi, grup veya ID ara…", lang)}
                        aria-label={t("Search DMs", "DM ara", lang)}
                    />
                    {query ? (
                        <button
                            type="button"
                            className={cl("search-clear")}
                            aria-label={t("Clear search", "Aramayı temizle", lang)}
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
                        <span>{t("Friends", "Arkadaşlar", lang)}</span>
                        {pendingFriends > 0 ? <span className={cl("nav-badge")}>{pendingFriends}</span> : null}
                    </button>

                    {inboxEnabled ? (
                        <button
                            type="button"
                            className={cl("nav-tile", "reports", { active: onInbox })}
                            onClick={() => NavigationRouter.transitionTo(INBOX_ROUTE)}
                        >
                            <span className={cl("reports-emblem")} aria-hidden="true">
                                <svg width={13} height={13} viewBox="0 0 24 24" fill="none">
                                    <path
                                        d="M12 2.75 19.25 5.9v5.45c0 4.58-3.04 8.58-7.25 9.9-4.21-1.32-7.25-5.32-7.25-9.9V5.9L12 2.75Z"
                                        fill="currentColor"
                                        fillOpacity={0.22}
                                        stroke="currentColor"
                                        strokeWidth={1.9}
                                        strokeLinejoin="round"
                                    />
                                    <path
                                        d="M7.6 12.6h2.25l1.55-3.45 2.1 5.35 1.45-2.65h1.55"
                                        stroke="currentColor"
                                        strokeWidth={2}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                            </span>
                            <span>{t("Reports", "Raporlar", lang)}</span>
                            {inboxUnread > 0 ? <span className={cl("nav-badge", "accent")}>{inboxUnread > 99 ? "99+" : inboxUnread}</span> : null}
                        </button>
                    ) : null}

                    {messageRequests > 0 ? (
                        <button
                            type="button"
                            className={cl("nav-tile", "full", { active: onRequests })}
                            onClick={() => NavigationRouter.transitionTo("/message-requests")}
                        >
                            <span>{t("Message Requests", "Mesaj İstekleri", lang)}</span>
                            <span className={cl("nav-badge")}>{messageRequests}</span>
                        </button>
                    ) : null}
                </div>

                <div className={cl("tabs")} role="tablist" aria-label={t("DM filters", "DM filtreleri", lang)}>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "all"}
                        className={cl("tab", { active: tab === "all" })}
                        onClick={() => setTab("all")}
                    >
                        {t("All", "Tümü", lang)}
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
                        {t("Unread", "Yeni", lang)}{unreadCount ? ` · ${unreadCount}` : ""}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "groups"}
                        className={cl("tab", { active: tab === "groups" })}
                        onClick={() => setTab("groups")}
                    >
                        {t("Groups", "Grup", lang)}{groupCount ? ` · ${groupCount}` : ""}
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
                                    <span>{t("FAVORITES", "FAVORİLER", lang)}</span>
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
                                                showStatusText={showStatusText}
                                                lang={lang}
                                            />
                                        ))}
                                    </div>
                                ) : null}
                            </section>
                        ) : null}

                        <section className={cl("section")}>
                            {favorites.length > 0 ? (
                                <div className={cl("section-head", "static")}>
                                    <span>{t("CHATS", "SOHBETLER", lang)}</span>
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
                                            showStatusText={showStatusText}
                                            lang={lang}
                                        />
                                    ))}
                                </div>
                            ) : !favorites.length ? (
                                <div className={cl("empty")}>
                                    {query
                                        ? t("No chats match your search.", "Aramana uyan sohbet bulunamadı.", lang)
                                        : t("No open DMs yet.", "Henüz açık bir DM yok.", lang)}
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
                                showStatusText={showStatusText}
                                lang={lang}
                            />
                        ))}
                    </div>
                ) : (
                    <div className={cl("empty")}>
                        {tab === "favorites"
                            ? t(
                                "No favorite DMs yet. Hover a chat and click ☆ or use the right-click menu.",
                                "Henüz favori DM eklemedin. Bir sohbetin üzerine gelip ☆ simgesine tıkla veya sağ tık menüsünü kullan.",
                                lang
                            )
                            : tab === "unread"
                                ? t("You have no unread messages.", "Okunmamış mesajın yok.", lang)
                                : tab === "groups"
                                    ? t("No matching group chats.", "Eşleşen grup sohbeti yok.", lang)
                                    : t("No results found.", "Sonuç bulunamadı.", lang)}
                    </div>
                )}
            </div>
        </div>
    );
}

export const DmSidebar = ErrorBoundary.wrap(DmSidebarInner, { noop: true });
