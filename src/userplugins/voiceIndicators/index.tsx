import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import type { NicknameIconProps } from "@api/NicknameIcons";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { FluxStore } from "@ewog/discord-types";
import { isHiddenChannel, isHiddenGuild, useConcealKey } from "@userplugins/privacyLock/state";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore,
    GuildMemberStore,
    GuildStore,
    NavigationRouter,
    ReactDOM,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";

const cl = classNameFactory("vc-esesgosterge-");

const MAX_VISIBLE_MEMBERS = 12;
const CARD_WIDTH = 286;

const settings = definePluginSettings({
    inChat: {
        type: OptionType.BOOLEAN,
        description: "Show a voice indicator icon beside display names in chat messages.",
        default: true
    },
    inMemberList: {
        type: OptionType.BOOLEAN,
        description: "Show a voice indicator icon beside display names in the member list.",
        default: true
    },
    inDmList: {
        type: OptionType.BOOLEAN,
        description: "Show a voice indicator icon beside display names in the DM list.",
        default: true
    },
    inProfile: {
        type: OptionType.BOOLEAN,
        description: "Show a voice indicator icon beside display names on user profiles.",
        default: true
    },
    inFriendsList: {
        type: OptionType.BOOLEAN,
        description: "Show a voice indicator icon on rows in the friends list.",
        default: true
    }
});

const CHAT_KEY: ["inChat"] = ["inChat"];
const MEMBER_KEY: ["inMemberList"] = ["inMemberList"];
const PROFILE_KEY: ["inProfile"] = ["inProfile"];
const FRIENDS_KEY: ["inFriendsList"] = ["inFriendsList"];
const EMPTY_STORES: FluxStore[] = [];

let voiceStateStores: FluxStore[] | undefined;
let voiceCardStores: FluxStore[] | undefined;

function getVoiceStateStores(): FluxStore[] {
    if (!voiceStateStores && VoiceStateStore) voiceStateStores = [VoiceStateStore];
    return voiceStateStores ?? EMPTY_STORES;
}

function getVoiceCardStores(): FluxStore[] {
    if (!voiceCardStores && VoiceStateStore && UserStore && GuildMemberStore) {
        voiceCardStores = [VoiceStateStore, UserStore, GuildMemberStore];
    }
    return voiceCardStores ?? getVoiceStateStores();
}

export type VoiceBadgeVariant = "default" | "compact" | "profile" | "friend";

export interface UserVoiceBadgeProps {
    userId: string;
    compact?: boolean;
    variant?: VoiceBadgeVariant;
}

interface CardPos {
    left: number;
    top: number;
    placeAbove: boolean;
}

interface VoiceMemberEntry {
    userId: string;
    displayName: string;
    avatarUrl?: string;
    isTarget: boolean;
    isMute: boolean;
    isDeaf: boolean;
    isStream: boolean;
    isVideo: boolean;
}

function SpeakerIcon({ size = 11 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M11.383 3.079A1 1 0 0 1 12 4v16a1 1 0 0 1-1.617.784L5.645 17H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2.645l4.738-3.784a1 1 0 0 1 1-.137ZM15.5 7.5a1 1 0 0 1 1.414 0 6.364 6.364 0 0 1 0 9 1 1 0 1 1-1.414-1.414 4.364 4.364 0 0 0 0-6.172 1 1 0 0 1 0-1.414Zm3.071-3.071a1 1 0 0 1 1.414 0 10.707 10.707 0 0 1 0 15.142 1 1 0 1 1-1.414-1.414 8.707 8.707 0 0 0 0-12.314 1 1 0 0 1 0-1.414Z" />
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

interface VoiceHoverCardProps {
    channelId: string;
    guildId?: string;
    guildName: string;
    channelName: string;
    targetUserId: string;
    pos: CardPos;
}

function VoiceHoverCard({ channelId, guildId, guildName, channelName, targetUserId, pos }: VoiceHoverCardProps) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const members = useStateFromStores<VoiceMemberEntry[]>(
        getVoiceCardStores(),
        () => {
            const states = Object.values(VoiceStateStore.getVoiceStatesForChannel(channelId) ?? {});
            return states
                .map(vs => {
                    const user = UserStore.getUser(vs.userId);
                    const member = guildId ? GuildMemberStore.getMember(guildId, vs.userId) : undefined;
                    const displayName = member?.nick || user?.globalName || user?.username || t("Unknown", "Bilinmeyen", lang);
                    return {
                        userId: vs.userId,
                        displayName,
                        avatarUrl: user?.getAvatarURL(guildId, 48, false),
                        isTarget: vs.userId === targetUserId,
                        isDeaf: Boolean(vs.selfDeaf || vs.deaf),
                        isMute: Boolean(vs.selfMute || vs.mute || vs.suppress),
                        isStream: Boolean(vs.selfStream || vs.stream),
                        isVideo: Boolean(vs.selfVideo)
                    };
                })
                .sort((a, b) => {
                    if (a.isTarget !== b.isTarget) return a.isTarget ? -1 : 1;
                    return a.displayName.localeCompare(b.displayName, locale);
                });
        },
        [channelId, guildId, targetUserId, lang, locale]
    );

    const visible = members.slice(0, MAX_VISIBLE_MEMBERS);
    const overflow = Math.max(0, members.length - visible.length);

    const style: CSSProperties = pos.placeAbove
        ? { left: `${pos.left}px`, bottom: `${window.innerHeight - pos.top + 10}px` }
        : { left: `${pos.left}px`, top: `${pos.top + 10}px` };

    return ReactDOM.createPortal(
        <div className={cl("card")} style={style} role="tooltip">
            <div className={cl("head")}>
                <div className={cl("meta")}>
                    <span className={cl("guild")}>{guildName}</span>
                    <span className={cl("channel")}>
                        <span className={cl("channel-icon")} aria-hidden="true">
                            <SpeakerIcon size={13} />
                        </span>
                        <span className={cl("channel-name")}>{channelName}</span>
                    </span>
                </div>
                <span className={cl("count")}>
                    {members.length === 1
                        ? t("1 user in voice", "1 kişi seste", lang)
                        : t(`${members.length} users in voice`, `${members.length} kişi seste`, lang)}
                </span>
            </div>

            {visible.length > 0 ? (
                <div className={cl("list")}>
                    {visible.map(member => (
                        <div key={member.userId} className={cl("member", { target: member.isTarget })}>
                            {member.avatarUrl ? (
                                <img className={cl("avatar")} src={member.avatarUrl} alt="" draggable={false} />
                            ) : (
                                <span className={cl("avatar", "avatar-fallback")} aria-hidden="true">
                                    {member.displayName[0]?.toUpperCase() ?? "?"}
                                </span>
                            )}
                            <span className={cl("member-name")}>{member.displayName}</span>
                            <span className={cl("flags")}>
                                {member.isStream ? <span className={cl("live")}>{t("LIVE", "YAYIN", lang)}</span> : null}
                                {member.isVideo ? (
                                    <span className={cl("flag", "video")} title={t("Camera on", "Kamera açık", lang)}>
                                        <CameraIcon />
                                    </span>
                                ) : null}
                                {member.isDeaf ? (
                                    <span className={cl("flag", "deaf")} title={t("Deafened", "Sağırlaştırılmış", lang)}>
                                        <DeafenedIcon />
                                    </span>
                                ) : member.isMute ? (
                                    <span className={cl("flag", "mute")} title={t("Muted", "Susturulmuş", lang)}>
                                        <MutedMicIcon />
                                    </span>
                                ) : null}
                            </span>
                        </div>
                    ))}
                    {overflow > 0 ? <div className={cl("more")}>{t(`+${overflow} more`, `+${overflow} kişi daha`, lang)}</div> : null}
                </div>
            ) : null}

            <div className={cl("hint")}>{t("Click to view channel (without joining voice)", "Kanala gitmek için tıkla (sese girmeden)", lang)}</div>
        </div>,
        document.body
    );
}

export const UserVoiceBadge = ErrorBoundary.wrap(({ userId, compact, variant }: UserVoiceBadgeProps) => {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    // Return primitive key so unrelated VoiceStateStore updates across other servers never re-render this badge
    const voiceKey = useStateFromStores(
        getVoiceStateStores(),
        () => {
            const state = VoiceStateStore.getVoiceStateForUser(userId);
            const channelId = state?.channelId;
            if (!channelId) return "";
            const isStream = state.selfStream || state.stream ? "1" : "0";
            return `${channelId}|${state.guildId ?? ""}|${isStream}`;
        },
        [userId]
    );
    const [pos, setPos] = useState<CardPos | null>(null);

    const voiceInfo = useMemo(() => {
        void concealKey;
        if (!voiceKey) return null;
        const [channelId, rawGuildId, streamFlag] = voiceKey.split("|");
        const channel = ChannelStore.getChannel(channelId);
        const guildId = channel?.guild_id || rawGuildId || undefined;
        if (isHiddenGuild(guildId) || isHiddenChannel(channelId)) return null;

        const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
        const guildName = guildId ? (guild?.name || t("Server", "Sunucu", lang)) : t("Private Voice Call", "Özel Sesli Arama", lang);
        const channelName = channel?.name
            || (guildId
                ? t("Voice Channel", "Ses Kanalı", lang)
                : (channel?.recipients && channel.recipients.length > 1
                    ? t("Group Voice Call", "Grup Sesli Arama", lang)
                    : t("Voice Call", "Sesli Görüşme", lang)));

        return {
            channelId,
            guildId,
            guildName,
            channelName,
            isStream: streamFlag === "1"
        };
    }, [voiceKey, concealKey, lang]);

    if (!voiceInfo) return null;

    const handleEnter = (event: MouseEvent<HTMLSpanElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const left = Math.max(12, Math.min(window.innerWidth - CARD_WIDTH - 12, rect.left + rect.width / 2 - CARD_WIDTH / 2));
        const placeAbove = rect.top > 240;
        setPos({ left, top: placeAbove ? rect.top : rect.bottom, placeAbove });
    };

    const navigateToChannel = () => {
        setPos(null);
        NavigationRouter.transitionTo(
            voiceInfo.guildId
                ? `/channels/${voiceInfo.guildId}/${voiceInfo.channelId}`
                : `/channels/@me/${voiceInfo.channelId}`
        );
    };

    const handleClick = (event: MouseEvent<HTMLSpanElement>) => {
        event.preventDefault();
        event.stopPropagation();
        navigateToChannel();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            navigateToChannel();
        }
    };

    const resolvedVariant: VoiceBadgeVariant = variant ?? (compact ? "compact" : "default");
    const iconSize = resolvedVariant === "friend"
        ? 18
        : resolvedVariant === "profile"
            ? 12
            : resolvedVariant === "compact"
                ? 10
                : 11;

    return (
        <span
            role="button"
            tabIndex={0}
            className={cl("wrap", {
                compact: resolvedVariant === "compact",
                profile: resolvedVariant === "profile",
                friend: resolvedVariant === "friend",
                stream: voiceInfo.isStream
            })}
            onMouseEnter={handleEnter}
            onMouseLeave={() => setPos(null)}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            aria-label={`${voiceInfo.guildName} · ${voiceInfo.channelName}`}
        >
            <span className={cl("badge")}>
                <SpeakerIcon size={iconSize} />
            </span>
            {pos ? (
                <VoiceHoverCard
                    channelId={voiceInfo.channelId}
                    guildId={voiceInfo.guildId}
                    guildName={voiceInfo.guildName}
                    channelName={voiceInfo.channelName}
                    targetUserId={userId}
                    pos={pos}
                />
            ) : null}
        </span>
    );
}, { noop: true });

export function shouldShowVoiceInDmList() {
    return settings.store.inDmList;
}

const ChatVoiceBadge = ErrorBoundary.wrap(({ message }: MessageDecorationProps) => {
    const { inChat } = settings.use(CHAT_KEY);
    if (!inChat || !message?.author || message.author.bot || message.author.system) return null;
    return <UserVoiceBadge userId={message.author.id} />;
}, { noop: true });

const MemberVoiceBadge = ErrorBoundary.wrap(({ user }: DecoratorProps) => {
    const { inMemberList } = settings.use(MEMBER_KEY);
    if (!inMemberList || !user || user.bot || user.system) return null;
    return <UserVoiceBadge userId={user.id} compact />;
}, { noop: true });

const ProfileVoiceBadge = ErrorBoundary.wrap(({ userId }: NicknameIconProps) => {
    const { inProfile } = settings.use(PROFILE_KEY);
    if (!inProfile || !userId) return null;
    const user = UserStore.getUser(userId);
    if (user?.bot || user?.system) return null;
    return <UserVoiceBadge userId={userId} variant="profile" />;
}, { noop: true });

const FriendVoiceBadge = ErrorBoundary.wrap(({ userId }: { userId?: string; }) => {
    const { inFriendsList } = settings.use(FRIENDS_KEY);
    if (!inFriendsList || !userId) return null;
    const user = UserStore.getUser(userId);
    if (user?.bot || user?.system) return null;
    return <UserVoiceBadge userId={userId} variant="friend" />;
}, { noop: true });

export default definePlugin({
    name: "VoiceIndicators",
    description: "Shows a voice icon beside users currently in a voice channel; hover to view channel members and click to jump to the channel without joining.",
    tags: ["Voice", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["MessageDecorationsAPI", "MemberListDecoratorsAPI", "NicknameIconsAPI"],
    enabledByDefault: true,
    settings,

    patches: [
        {
            find: "null!=this.peopleListItemRef.current",
            replacement: {
                match: /\.isProvisional.{0,50}?className:\i\.\i,children:\[(?<=isFocused:(\i).+?)/,
                replace: "$&$self.renderFriendVoiceBadge(this?.props?.user?.id),"
            }
        }
    ],

    renderMessageDecoration(props) {
        return <ChatVoiceBadge {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberVoiceBadge {...props} />;
    },

    renderNicknameIcon(props) {
        return <ProfileVoiceBadge {...props} />;
    },

    renderFriendVoiceBadge(userId?: string) {
        return <FriendVoiceBadge userId={userId} />;
    }
});
