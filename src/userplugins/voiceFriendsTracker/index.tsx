import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { RELATION_COLORS, relationshipColorsEnabled } from "@userplugins/usernameDisplay";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelActions,
    ChannelStore,
    GuildMemberStore,
    GuildStore,
    IconUtils,
    NavigationRouter,
    React,
    ReactDOM,
    RelationshipStore,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { Context, CSSProperties, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-esestakip-");

const PANEL_WIDTH = 368;
const VIEWPORT_MARGIN = 12;

const settings = definePluginSettings({
    showBadgeCount: {
        type: OptionType.BOOLEAN,
        description: "Show the number of friends currently in voice on the header bar button.",
        default: true
    },
    showJoinButton: {
        type: OptionType.BOOLEAN,
        description: "Show a direct 'Join' button on voice channels.",
        default: true
    }
});

const BADGE_SETTING_KEY: ["showBadgeCount"] = ["showBadgeCount"];
const JOIN_SETTING_KEY: ["showJoinButton"] = ["showJoinButton"];

type FilterMode = "all" | "streaming";

interface ButtonBadgeState {
    count: number;
    showPill: boolean;
}

interface FriendVoiceEntry {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl?: string;
    isStream: boolean;
    isVideo: boolean;
    isMute: boolean;
    isDeaf: boolean;
}

interface VoiceChannelGroup {
    channelId: string;
    guildId?: string;
    channelName: string;
    totalCount: number;
    isCurrentUserHere: boolean;
    friends: FriendVoiceEntry[];
}

interface GuildVoiceGroup {
    key: string;
    guildId?: string;
    isDm: boolean;
    guildName: string;
    guildIconUrl?: string;
    guildAcronym: string;
    friendCount: number;
    channels: VoiceChannelGroup[];
}

interface VoiceSnapshot {
    guilds: GuildVoiceGroup[];
    totalFriends: number;
    streamingFriends: number;
}

// Lazily initialized on first render to avoid calling React methods at module top-level
let ButtonBadgeContext: Context<ButtonBadgeState> | null = null;
function getButtonBadgeContext(): Context<ButtonBadgeState> {
    if (!ButtonBadgeContext) {
        ButtonBadgeContext = React.createContext<ButtonBadgeState>({ count: 0, showPill: false });
    }
    return ButtonBadgeContext;
}

function getGuildAcronym(name: string): string {
    const words = name
        .replace(/'s\b/gi, "")
        .replace(/[^\p{L}\p{N}\s]+/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return "?";
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return words.slice(0, 3).map(word => word[0]).join("").toUpperCase();
}

function countVisibleFriendsInVoice(): number {
    const myId = UserStore.getCurrentUser()?.id;
    const friendIds = RelationshipStore.getFriendIDs();
    let count = 0;

    for (let i = 0; i < friendIds.length; i++) {
        const userId = friendIds[i];
        if (!userId || userId === myId) continue;
        if (isHiddenUser(userId)) continue;

        const state = VoiceStateStore.getVoiceStateForUser(userId);
        const channelId = state?.channelId;
        if (!channelId) continue;

        const channel = ChannelStore.getChannel(channelId);
        const guildId = channel?.guild_id || state.guildId || undefined;
        if (isHiddenGuild(guildId) || isHiddenChannel(channelId)) continue;

        count++;
    }

    return count;
}

function collectVoiceSnapshot(lang: EwogLanguage): VoiceSnapshot {
    const myId = UserStore.getCurrentUser()?.id;
    const myChannelId = myId ? VoiceStateStore.getVoiceStateForUser(myId)?.channelId : undefined;
    const friendIds = RelationshipStore.getFriendIDs();
    const locale = lang === "tr" ? "tr" : "en";

    const guildMap = new Map<string, {
        guildId?: string;
        isDm: boolean;
        guildName: string;
        guildIconUrl?: string;
        guildAcronym: string;
        channels: Map<string, VoiceChannelGroup>;
    }>();

    let totalFriends = 0;
    let streamingFriends = 0;

    for (let i = 0; i < friendIds.length; i++) {
        const userId = friendIds[i];
        if (!userId || userId === myId) continue;
        if (isHiddenUser(userId)) continue;

        const state = VoiceStateStore.getVoiceStateForUser(userId);
        const channelId = state?.channelId;
        if (!channelId) continue;

        const channel = ChannelStore.getChannel(channelId);
        const guildId = channel?.guild_id || state.guildId || undefined;
        if (isHiddenGuild(guildId) || isHiddenChannel(channelId)) continue;

        const user = UserStore.getUser(userId);
        const member = guildId ? GuildMemberStore.getMember(guildId, userId) : undefined;
        const displayName = member?.nick || user?.globalName || user?.username || t("Unknown", "Bilinmeyen", lang);
        const isStream = Boolean(state.selfStream || state.stream);

        const friendEntry: FriendVoiceEntry = {
            userId,
            displayName,
            username: user?.username || "",
            avatarUrl: user?.getAvatarURL(guildId, 64, false),
            isStream,
            isVideo: Boolean(state.selfVideo),
            isDeaf: Boolean(state.selfDeaf || state.deaf),
            isMute: Boolean(state.selfMute || state.mute || state.suppress)
        };

        totalFriends++;
        if (isStream) streamingFriends++;

        const guildKey = guildId ?? "__dm__";
        let guildGroup = guildMap.get(guildKey);
        if (!guildGroup) {
            const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
            const guildName = guildId ? (guild?.name || t("Server", "Sunucu", lang)) : t("Private Voice Call", "Özel Sesli Arama", lang);
            const guildIconUrl = guild?.icon
                ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 48, canAnimate: false })
                : undefined;

            guildGroup = {
                guildId,
                isDm: !guildId,
                guildName,
                guildIconUrl,
                guildAcronym: guildId ? getGuildAcronym(guildName) : "DM",
                channels: new Map()
            };
            guildMap.set(guildKey, guildGroup);
        }

        let channelGroup = guildGroup.channels.get(channelId);
        if (!channelGroup) {
            const channelName = channel?.name
                || (guildId
                    ? t("Voice Channel", "Ses Kanalı", lang)
                    : (channel?.recipients && channel.recipients.length > 1
                        ? t("Group Voice Call", "Grup Sesli Arama", lang)
                        : t("Voice Call", "Sesli Görüşme", lang)));

            const rawStates = Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId) ?? {});
            let visibleTotal = 0;
            for (let j = 0; j < rawStates.length; j++) {
                if (!isHiddenUser(rawStates[j].userId)) visibleTotal++;
            }

            channelGroup = {
                channelId,
                guildId,
                channelName,
                totalCount: visibleTotal,
                isCurrentUserHere: Boolean(myChannelId && myChannelId === channelId),
                friends: []
            };
            guildGroup.channels.set(channelId, channelGroup);
        }

        channelGroup.friends.push(friendEntry);
    }

    const guilds: GuildVoiceGroup[] = [];
    for (const [key, group] of guildMap) {
        const channels: VoiceChannelGroup[] = [];
        let guildFriendCount = 0;

        for (const channel of group.channels.values()) {
            channel.friends.sort((a, b) => {
                if (a.isStream !== b.isStream) return a.isStream ? -1 : 1;
                return a.displayName.localeCompare(b.displayName, locale);
            });
            channel.totalCount = Math.max(channel.totalCount, channel.friends.length);
            guildFriendCount += channel.friends.length;
            channels.push(channel);
        }

        channels.sort((a, b) => {
            if (a.friends.length !== b.friends.length) return b.friends.length - a.friends.length;
            return a.channelName.localeCompare(b.channelName, locale);
        });

        guilds.push({
            key,
            guildId: group.guildId,
            isDm: group.isDm,
            guildName: group.guildName,
            guildIconUrl: group.guildIconUrl,
            guildAcronym: group.guildAcronym,
            friendCount: guildFriendCount,
            channels
        });
    }

    guilds.sort((a, b) => {
        if (a.friendCount !== b.friendCount) return b.friendCount - a.friendCount;
        if (a.isDm !== b.isDm) return a.isDm ? 1 : -1;
        return a.guildName.localeCompare(b.guildName, locale);
    });

    return { guilds, totalFriends, streamingFriends };
}

function HeadsetIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M4 13.2V12a8 8 0 0 1 16 0v1.2"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
            />
            <rect x="2.75" y="12.2" width="3.8" height="6.8" rx="1.9" fill="currentColor" />
            <rect x="17.45" y="12.2" width="3.8" height="6.8" rx="1.9" fill="currentColor" />
            <path
                d="M19.35 18.6v.4a2.5 2.5 0 0 1-2.5 2.5h-2.9"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
            <circle cx="12.6" cy="21.5" r="1.25" fill="currentColor" />
        </svg>
    );
}

function SpeakerIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M11.383 3.079A1 1 0 0 1 12 4v16a1 1 0 0 1-1.617.784L5.645 17H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2.645l4.738-3.784a1 1 0 0 1 1-.137ZM15.5 7.5a1 1 0 0 1 1.414 0 6.364 6.364 0 0 1 0 9 1 1 0 1 1-1.414-1.414 4.364 4.364 0 0 0 0-6.172 1 1 0 0 1 0-1.414Zm3.071-3.071a1 1 0 0 1 1.414 0 10.707 10.707 0 0 1 0 15.142 1 1 0 1 1-1.414-1.414 8.707 8.707 0 0 0 0-12.314 1 1 0 0 1 0-1.414Z" />
        </svg>
    );
}

function PhoneIcon({ size = 13 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2Z" />
        </svg>
    );
}

function SearchIcon() {
    return (
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
            <path d="m20 20-3.8-3.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function CloseIcon({ size = 14 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
    );
}

function JumpArrowIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M7 17 17 7M9 7h8v8"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function MutedMicIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a4 4 0 0 0-4 4v4.17l6.97 6.97A4 4 0 0 0 16 14.5V6a4 4 0 0 0-4-4ZM6.7 9.53a1 1 0 0 0-1.97.35A7.01 7.01 0 0 0 11 16.92V20H8a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2h-3v-3.08c.77-.1 1.5-.33 2.17-.68l-1.5-1.5A5 5 0 0 1 6.7 9.53Zm14.01 11.78L3.71 4.31a1 1 0 1 0-1.42 1.42l17 17a1 1 0 0 0 1.42-1.42Z" />
        </svg>
    );
}

function DeafenedIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 3a9 9 0 0 0-8.95 8.09l2.06 2.06A7 7 0 0 1 19 12v1h-2a2 2 0 0 0-2 2v4c0 .31.07.6.2.86l1.72 1.72c.03 0 .05.02.08.02h1a3 3 0 0 0 3-3v-6A9 9 0 0 0 12 3ZM3.71 4.29a1 1 0 0 0-1.42 1.42l1.2 1.2A8.96 8.96 0 0 0 3 12v6a3 3 0 0 0 3 3h1a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2H5v-1c0-.96.19-1.88.54-2.72l13.75 13.75a1 1 0 0 0 1.42-1.42l-17-17Z" />
        </svg>
    );
}

function CameraIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M4 6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1.38l4.45 2.67A1 1 0 0 0 23 15.43V8.57a1 1 0 0 0-1.55-.86L17 10.38V9a3 3 0 0 0-3-3H4Z" />
        </svg>
    );
}

function VoiceTrackerButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const { count, showPill } = React.useContext(getButtonBadgeContext());

    return (
        <span className={cl("icon-wrap", { active: count > 0, pill: showPill })}>
            <HeadsetIcon width={width} height={height} />
            {showPill ? (
                <span className={cl("count-pill")} aria-hidden="true">
                    <span className={cl("count-dot")} />
                    <span className={cl("count-num")}>{count > 99 ? "99+" : count}</span>
                </span>
            ) : null}
        </span>
    );
}

interface VoiceTrackerPanelProps {
    anchorRect: DOMRect | null;
    onClose: () => void;
}

const VoiceTrackerPanel = ErrorBoundary.wrap(({ anchorRect, onClose }: VoiceTrackerPanelProps) => {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const concealKey = useConcealKey();
    const { showJoinButton } = settings.use(JOIN_SETTING_KEY);
    const snapshot = useStateFromStores<VoiceSnapshot>(
        [VoiceStateStore, RelationshipStore, ChannelStore, GuildStore, UserStore, GuildMemberStore],
        () => {
            void concealKey;
            return collectVoiceSnapshot(lang);
        },
        [concealKey, lang]
    );

    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<FilterMode>("all");
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: VIEWPORT_MARGIN });
    const panelRef = useRef<HTMLDivElement>(null);

    const useFriendPurple = isPluginEnabled("UsernameDisplay") && relationshipColorsEnabled();
    const friendNameStyle = useMemo<CSSProperties>(
        () => ({ color: useFriendPurple ? RELATION_COLORS.friend : "#f5f6fa" }),
        [useFriendPurple]
    );

    const filteredGuilds = useMemo(() => {
        const needle = query.trim().toLocaleLowerCase(locale);
        const result: GuildVoiceGroup[] = [];

        for (const guild of snapshot.guilds) {
            const guildMatch = !needle || guild.guildName.toLocaleLowerCase(locale).includes(needle);
            const nextChannels: VoiceChannelGroup[] = [];
            let guildFriendCount = 0;

            for (const channel of guild.channels) {
                const channelMatch = guildMatch || channel.channelName.toLocaleLowerCase(locale).includes(needle);
                const nextFriends = channel.friends.filter(friend => {
                    if (filter === "streaming" && !friend.isStream) return false;
                    if (channelMatch) return true;
                    return (
                        friend.displayName.toLocaleLowerCase(locale).includes(needle)
                        || friend.username.toLocaleLowerCase(locale).includes(needle)
                    );
                });

                if (nextFriends.length > 0) {
                    guildFriendCount += nextFriends.length;
                    nextChannels.push({ ...channel, friends: nextFriends });
                }
            }

            if (nextChannels.length > 0) {
                result.push({ ...guild, friendCount: guildFriendCount, channels: nextChannels });
            }
        }

        return result;
    }, [snapshot.guilds, query, filter, locale]);

    const updatePosition = useCallback(() => {
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const width = Math.min(PANEL_WIDTH, viewportW - VIEWPORT_MARGIN * 2);
        const height = panelRef.current?.offsetHeight ?? 360;

        let left = viewportW - width - VIEWPORT_MARGIN;
        let top = 46;

        if (anchorRect) {
            left = anchorRect.right - width;
            top = anchorRect.bottom + 8;
        }

        left = Math.max(VIEWPORT_MARGIN, Math.min(left, viewportW - width - VIEWPORT_MARGIN));
        if (top + height > viewportH - VIEWPORT_MARGIN) {
            top = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
        }

        setCoords({ top, left });
    }, [anchorRect]);

    useLayoutEffect(() => {
        updatePosition();
    }, [updatePosition, filteredGuilds.length, snapshot.totalFriends]);

    useEffect(() => {
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (target.closest(`.${cl("header-btn")}`)) return;
            onClose();
        };

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };

        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("resize", updatePosition);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("resize", updatePosition);
        };
    }, [onClose, updatePosition]);

    const handleGoToChannel = (channel: VoiceChannelGroup) => {
        NavigationRouter.transitionTo(
            channel.guildId
                ? `/channels/${channel.guildId}/${channel.channelId}`
                : `/channels/@me/${channel.channelId}`
        );
        onClose();
    };

    const handleJoinChannel = (channelId: string) => {
        ChannelActions.selectVoiceChannel(channelId);
        onClose();
    };

    const handleOpenProfile = (userId: string) => {
        onClose();
        void openUserProfile(userId);
    };

    const panelStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    const emptyText = snapshot.totalFriends === 0
        ? t("None of your friends are in voice right now.", "Şu an seste olan arkadaşın yok.", lang)
        : filter === "streaming" && !query.trim()
            ? t("None of your friends are streaming right now.", "Şu an yayın yapan arkadaşın yok.", lang)
            : t("No friends or channels match your search.", "Aramayla eşleşen arkadaş veya kanal bulunamadı.", lang);

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
            className={cl("panel")}
            style={panelStyle}
            role="dialog"
            aria-label={t("Friends in Voice", "Sesteki Arkadaşlar", lang)}
        >
            <div className={cl("header")}>
                <div className={cl("title-row")}>
                    <div className={cl("title-group")}>
                        <span className={cl("title-icon")}>
                            <HeadsetIcon width={15} height={15} />
                        </span>
                        <span className={cl("title")}>{t("Friends in Voice", "Sesteki Arkadaşlar", lang)}</span>
                        <span className={cl("live-pill", { empty: snapshot.totalFriends === 0 })}>
                            <span className={cl("live-dot")} />
                            <span>{snapshot.totalFriends}</span>
                        </span>
                    </div>
                    <button
                        type="button"
                        className={cl("close-btn")}
                        onClick={onClose}
                        aria-label={t("Close panel", "Paneli kapat", lang)}
                        title={t("Close (Esc)", "Kapat (Esc)", lang)}
                    >
                        <CloseIcon size={14} />
                    </button>
                </div>

                <div className={cl("controls")}>
                    <label className={cl("search-box")}>
                        <span className={cl("search-icon")}>
                            <SearchIcon />
                        </span>
                        <input
                            type="text"
                            className={cl("search-input")}
                            placeholder={t("Search friend, server, or channel…", "Arkadaş, sunucu veya kanal ara…", lang)}
                            value={query}
                            onChange={e => setQuery(e.currentTarget.value)}
                            aria-label={t("Search friend, server, or channel", "Arkadaş, sunucu veya kanal ara", lang)}
                        />
                        {query ? (
                            <button
                                type="button"
                                className={cl("clear-btn")}
                                onClick={() => setQuery("")}
                                aria-label={t("Clear search", "Aramayı temizle", lang)}
                            >
                                <CloseIcon size={12} />
                            </button>
                        ) : null}
                    </label>

                    <div className={cl("filter-group")} role="tablist" aria-label={t("Filter", "Filtre", lang)}>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={filter === "all"}
                            className={cl("filter-btn", { active: filter === "all" })}
                            onClick={() => setFilter("all")}
                        >
                            {t("All", "Tümü", lang)}
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={filter === "streaming"}
                            className={cl("filter-btn", { active: filter === "streaming" })}
                            onClick={() => setFilter("streaming")}
                        >
                            <span>{t("Streaming", "Yayında", lang)}</span>
                            {snapshot.streamingFriends > 0 ? (
                                <span className={cl("filter-count")}>{snapshot.streamingFriends}</span>
                            ) : null}
                        </button>
                    </div>
                </div>
            </div>

            <div className={cl("body")}>
                {filteredGuilds.length === 0 ? (
                    <div className={cl("empty")}>
                        <span className={cl("empty-icon")}>
                            <HeadsetIcon width={24} height={24} />
                        </span>
                        <span className={cl("empty-text")}>{emptyText}</span>
                    </div>
                ) : (
                    filteredGuilds.map(guild => (
                        <section key={guild.key} className={cl("guild")}>
                            <div className={cl("guild-head")}>
                                {guild.guildIconUrl ? (
                                    <img
                                        className={cl("guild-icon")}
                                        src={guild.guildIconUrl}
                                        alt=""
                                        draggable={false}
                                    />
                                ) : (
                                    <span className={cl("guild-icon", "guild-fallback", { dm: guild.isDm })}>
                                        {guild.isDm ? <PhoneIcon size={12} /> : guild.guildAcronym}
                                    </span>
                                )}
                                <span className={cl("guild-name")} title={guild.guildName}>
                                    {guild.guildName}
                                </span>
                                <span className={cl("guild-badge")}>{guild.friendCount}</span>
                            </div>

                            <div className={cl("channels")}>
                                {guild.channels.map(channel => (
                                    <div key={channel.channelId} className={cl("channel")}>
                                        <div className={cl("channel-head")}>
                                            <div className={cl("channel-info")}>
                                                <span className={cl("channel-icon")}>
                                                    {channel.guildId ? <SpeakerIcon size={13} /> : <PhoneIcon size={12} />}
                                                </span>
                                                <div className={cl("channel-meta")}>
                                                    <span className={cl("channel-name")} title={channel.channelName}>
                                                        {channel.channelName}
                                                    </span>
                                                    <span className={cl("channel-counts")}>
                                                        {t(
                                                            `${channel.friends.length} ${channel.friends.length === 1 ? "friend" : "friends"} · ${channel.totalCount} ${channel.totalCount === 1 ? "user" : "users"}`,
                                                            `${channel.friends.length} arkadaş · ${channel.totalCount} kişi`,
                                                            lang
                                                        )}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className={cl("channel-actions")}>
                                                <button
                                                    type="button"
                                                    className={cl("action-btn", "goto-btn")}
                                                    onClick={() => handleGoToChannel(channel)}
                                                    title={t("View channel without joining voice", "Sese girmeden kanala git", lang)}
                                                >
                                                    <JumpArrowIcon />
                                                    <span>{t("View", "Kanala Git", lang)}</span>
                                                </button>
                                                {showJoinButton ? (
                                                    <button
                                                        type="button"
                                                        className={cl("action-btn", "join-btn", { joined: channel.isCurrentUserHere })}
                                                        onClick={() => handleJoinChannel(channel.channelId)}
                                                        title={channel.isCurrentUserHere
                                                            ? t("You are already in this voice channel", "Zaten bu ses kanalındasın", lang)
                                                            : t("Join voice channel", "Ses kanalına katıl", lang)}
                                                    >
                                                        <span>{t("Join", "Katıl", lang)}</span>
                                                    </button>
                                                ) : null}
                                            </div>
                                        </div>

                                        <div className={cl("friends")}>
                                            {channel.friends.map(friend => (
                                                <div key={friend.userId} className={cl("friend")}>
                                                    <button
                                                        type="button"
                                                        className={cl("friend-profile")}
                                                        onClick={() => handleOpenProfile(friend.userId)}
                                                        title={t(`Open ${friend.displayName}'s profile`, `${friend.displayName} profilini aç`, lang)}
                                                    >
                                                        {friend.avatarUrl ? (
                                                            <img
                                                                className={cl("avatar", { live: friend.isStream })}
                                                                src={friend.avatarUrl}
                                                                alt=""
                                                                draggable={false}
                                                            />
                                                        ) : (
                                                            <span className={cl("avatar", "avatar-fallback", { live: friend.isStream })}>
                                                                {friend.displayName[0]?.toUpperCase() ?? "?"}
                                                            </span>
                                                        )}
                                                        <span className={cl("friend-name")} style={friendNameStyle}>
                                                            {friend.displayName}
                                                        </span>
                                                    </button>

                                                    <span className={cl("flags")}>
                                                        {friend.isStream ? (
                                                            <span className={cl("stream-badge")}>{t("LIVE", "CANLI", lang)}</span>
                                                        ) : null}
                                                        {friend.isVideo ? (
                                                            <span className={cl("flag", "video")} title={t("Camera on", "Kamera açık", lang)}>
                                                                <CameraIcon />
                                                            </span>
                                                        ) : null}
                                                        {friend.isDeaf ? (
                                                            <span className={cl("flag", "deaf")} title={t("Deafened", "Sağırlaştırılmış", lang)}>
                                                                <DeafenedIcon />
                                                            </span>
                                                        ) : friend.isMute ? (
                                                            <span className={cl("flag", "mute")} title={t("Muted", "Susturulmuş", lang)}>
                                                                <MutedMicIcon />
                                                            </span>
                                                        ) : null}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>
                    ))
                )}
            </div>
        </div>,
        document.body
    );
}, { noop: true });

const VoiceTrackerHeaderButton = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const { showBadgeCount } = settings.use(BADGE_SETTING_KEY);
    // Subscribe ONLY to VoiceStateStore + RelationshipStore and return a primitive count so unrelated updates never re-render
    const friendCount = useStateFromStores<number>(
        [VoiceStateStore, RelationshipStore],
        () => {
            void concealKey;
            return countVisibleFriendsInVoice();
        },
        [concealKey]
    );

    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const buttonRef = useRef<HTMLDivElement>(null);

    const showPill = showBadgeCount && friendCount > 0;
    const badgeContextValue = useMemo<ButtonBadgeState>(
        () => ({ count: friendCount, showPill }),
        [friendCount, showPill]
    );

    const handleToggle = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = buttonRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(prev => !prev);
    }, []);

    const handleClose = useCallback(() => {
        setOpen(false);
    }, []);

    const tooltip = open
        ? null
        : friendCount > 0
            ? t(`Friends in Voice (${friendCount})`, `Sesteki Arkadaşlar (${friendCount})`, lang)
            : t("Friends in Voice", "Sesteki Arkadaşlar", lang);

    const ariaLabel = friendCount > 0
        ? t(`Friends in Voice: ${friendCount} in voice`, `Sesteki Arkadaşlar: ${friendCount} arkadaş seste`, lang)
        : t("Friends in Voice", "Sesteki Arkadaşlar", lang);

    const BadgeCtx = getButtonBadgeContext();

    return (
        <BadgeCtx.Provider value={badgeContextValue}>
            <HeaderBarButton
                ref={buttonRef}
                icon={VoiceTrackerButtonIcon}
                tooltip={tooltip}
                aria-label={ariaLabel}
                selected={open}
                className={cl("header-btn", { "has-pill": showPill, active: friendCount > 0 })}
                onClick={handleToggle}
                onContextMenu={handleToggle}
            />
            {open ? <VoiceTrackerPanel anchorRect={anchorRect} onClose={handleClose} /> : null}
        </BadgeCtx.Provider>
    );
}, { noop: true });

export default definePlugin({
    name: "VoiceFriendsTracker",
    description: "Displays a live list of friends in voice channels and private calls from the header bar, with one-click channel navigation and join.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Friends", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: HeadsetIcon,
        render: () => <VoiceTrackerHeaderButton />
    }
});
