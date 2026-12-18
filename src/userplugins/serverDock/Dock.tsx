import { t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import ErrorBoundary from "@components/ErrorBoundary";
import type { FluxStore, Guild } from "@ewog/discord-types";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, settings as lockSettings, useConcealKey } from "@userplugins/privacyLock/state";
import { isUnread, ROUTE as INBOX_ROUTE, useInbox } from "@userplugins/reportsHub/store";
import { useBroadcastActive } from "@userplugins/streamPrivacy";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { filters, find } from "@webpack";
import {
    ActiveJoinedThreadsStore,
    ChannelStore,
    ContextMenuApi,
    FluxDispatcher,
    GuildChannelStore,
    GuildMemberStore,
    GuildReadStateStore,
    GuildStore,
    IconUtils,
    InviteActions,
    Menu,
    NavigationRouter,
    PermissionsBits,
    PermissionStore,
    ReactDOM,
    ReadStateStore,
    RelationshipStore,
    SelectedGuildStore,
    showToast,
    SortedGuildStore,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    UserGuildSettingsStore,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { ComponentType, CSSProperties, DragEvent, MouseEvent, RefObject, WheelEvent } from "react";

import {
    dissolveFolder,
    FOLDER_COLORS,
    isFavoriteGuild,
    mergeGuildsIntoFolder,
    recolorFolder,
    reconcileLayout,
    removeGuildFromFolder,
    renameFolder,
    reorderDockNode,
    settings,
    useDockStore
} from "./store";

const cl = classNameFactory("vc-edock-");

const DOCK_SETTING_KEYS: ["iconSize", "magnify", "autoHide", "showReportsShortcut"] = [
    "iconSize", "magnify", "autoHide", "showReportsShortcut"
];
const LOCK_KEYS: ["hiddenGuilds", "hiddenChannels"] = ["hiddenGuilds", "hiddenChannels"];
const MAX_VOICE_CHANNELS = 4;
const MAX_VOICE_MEMBERS = 6;
const SERVER_CARD_MAX_WIDTH = 312;
const EMPTY_STORES: FluxStore[] = [];

let voiceStateStores: FluxStore[] | undefined;
let selectedGuildStores: FluxStore[] | undefined;
let sortedGuildStores: FluxStore[] | undefined;
let dmMentionStores: FluxStore[] | undefined;
let readSentinelStores: FluxStore[] | undefined;

function getVoiceStateStores(): FluxStore[] {
    if (!voiceStateStores && VoiceStateStore) voiceStateStores = [VoiceStateStore];
    return voiceStateStores ?? EMPTY_STORES;
}

function getSelectedGuildStores(): FluxStore[] {
    if (!selectedGuildStores && SelectedGuildStore) selectedGuildStores = [SelectedGuildStore];
    return selectedGuildStores ?? EMPTY_STORES;
}

function getSortedGuildStores(): FluxStore[] {
    if (!sortedGuildStores && SortedGuildStore && GuildStore) {
        sortedGuildStores = [SortedGuildStore, GuildStore];
    }
    return sortedGuildStores ?? EMPTY_STORES;
}

function getDmMentionStores(): FluxStore[] {
    if (!dmMentionStores && GuildReadStateStore && RelationshipStore) {
        dmMentionStores = [GuildReadStateStore, RelationshipStore];
    }
    return dmMentionStores ?? EMPTY_STORES;
}

function getReadSentinelStores(): FluxStore[] {
    if (!readSentinelStores && GuildReadStateStore && UserGuildSettingsStore) {
        readSentinelStores = [GuildReadStateStore, UserGuildSettingsStore];
    }
    return readSentinelStores ?? EMPTY_STORES;
}

function getGuildVoiceSignature(guildId: string): string {
    const states = VoiceStateStore.getVoiceStates(guildId);
    if (!states) return "";
    let sig = "";
    for (const state of Object.values(states)) {
        if (!state?.channelId) continue;
        sig += `${state.userId}:${state.channelId}:${state.selfMute || state.mute || state.suppress ? 1 : 0}${state.selfDeaf || state.deaf ? 1 : 0}${state.selfStream || state.stream ? 1 : 0}${state.selfVideo ? 1 : 0};`;
    }
    return sig;
}

function initials(name: string) {
    return name
        .replace(/'s /g, " ")
        .replace(/\w+/g, word => word[0])
        .replace(/\s+/g, "")
        .slice(0, 3) || "?";
}

interface FolderEntry {
    id: string;
    name: string;
    color: string;
    guilds: Guild[];
}

type DockEntry =
    | { kind: "guild"; key: string; guild: Guild; }
    | { kind: "folder"; key: string; folder: FolderEntry; };

type DropHint = { targetKey: string; mode: "before" | "after" | "merge"; } | null;

interface VoiceMemberEntry {
    userId: string;
    name: string;
    avatarUrl: string;
    muted: boolean;
    deafened: boolean;
    streaming: boolean;
    video: boolean;
}

interface VoiceChannelGroup {
    id: string;
    name: string;
    position: number;
    members: VoiceMemberEntry[];
}

interface HoveredTarget {
    text: string;
    x: number;
    cardX: number;
    guild?: Guild;
}

interface AckChannelEntry {
    channelId: string;
    messageId: string;
    readStateType: number;
}

interface GuildNotificationActions {
    updateGuildNotificationSettings(
        guildId: string,
        settings: {
            muted: boolean;
            mute_config: { selected_time_window: number; end_time: string | null; } | null;
        }
    ): void;
}

function collectUnreadChannelsForGuild(guild: Guild, seen: Set<string>): AckChannelEntry[] {
    if (isHiddenGuild(guild.id)) return [];
    const guildChannels = GuildChannelStore.getChannels(guild.id);
    if (!guildChannels) return [];

    const threadGroups = ActiveJoinedThreadsStore?.getActiveJoinedThreadsForGuild?.(guild.id);
    const activeThreads = threadGroups
        ? Object.values(threadGroups).flatMap(group => Object.values(group))
        : [];

    const rawEntries: Array<{ channel?: { id?: string; }; }> = [
        ...(guildChannels.SELECTABLE ?? []),
        ...(guildChannels.VOCAL ?? []),
        ...activeThreads
    ];

    const out: AckChannelEntry[] = [];
    for (const entry of rawEntries) {
        const channelId = entry?.channel?.id;
        if (!channelId || seen.has(channelId) || isHiddenChannel(channelId)) continue;
        seen.add(channelId);

        if (!ReadStateStore.hasUnread(channelId) && ReadStateStore.getMentionCount(channelId) <= 0) continue;
        const messageId = ReadStateStore.lastMessageId(channelId);
        if (!messageId) continue;

        out.push({
            channelId,
            messageId,
            readStateType: 0
        });
    }

    return out;
}

function markGuildRead(guild: Guild) {
    const channels = collectUnreadChannelsForGuild(guild, new Set<string>());
    if (channels.length === 0) {
        showToast({ text: t("No unread channels in this server.", "Bu sunucuda okunmamış kanal yok.") });
        return;
    }

    FluxDispatcher.dispatch({
        type: "BULK_ACK",
        context: "APP",
        channels
    });

    showToast({
        text: t(`Marked ${guild.name} as read.`, `${guild.name} okundu olarak işaretlendi.`),
        variant: "success"
    });
}

function findInvitableChannel(guild: Guild) {
    const selectable = GuildChannelStore.getChannels(guild.id)?.SELECTABLE ?? [];
    for (const entry of selectable) {
        const channel = entry?.channel;
        if (!channel?.id || isHiddenChannel(channel.id)) continue;
        if (PermissionStore.can(PermissionsBits.CREATE_INSTANT_INVITE, channel)) return channel;
    }
    return undefined;
}

async function openGuildInvite(guild: Guild) {
    const inviteModalActions = find(filters.byProps("openCreateGuildInviteModal")) as
        | { openCreateGuildInviteModal?(guild: Guild): void; }
        | undefined;
    if (inviteModalActions?.openCreateGuildInviteModal) {
        inviteModalActions.openCreateGuildInviteModal(guild);
        return;
    }

    const channel = findInvitableChannel(guild);
    if (!channel) {
        showToast({ text: t("You do not have permission to create invites in this server.", "Bu sunucuda davet oluşturma iznin yok."), variant: "critical" });
        return;
    }

    try {
        const result = await InviteActions?.createInvite?.(
            channel.id,
            { max_age: 86400, max_uses: 0, temporary: false },
            "Guild Context Menu"
        );
        const code = result?.code ?? result?.body?.code;
        if (typeof code === "string" && code.length > 0) {
            copyWithToast(`https://discord.gg/${code}`, t("Invite link copied.", "Davet bağlantısı kopyalandı."));
        } else {
            showToast({ text: t("Failed to create invite link.", "Davet bağlantısı oluşturulamadı."), variant: "critical" });
        }
    } catch {
        showToast({ text: t("Failed to create invite link.", "Davet bağlantısı oluşturulamadı."), variant: "critical" });
    }
}

function openGuildMenu(event: MouseEvent, guild: Guild) {
    event.preventDefault();
    event.stopPropagation();

    const nativeItem = document.querySelector<HTMLElement>(
        `[data-list-item-id="guildsnav___${guild.id}"]`
    );
    if (nativeItem) {
        const synthetic = new window.MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: event.clientX,
            clientY: event.clientY,
            screenX: event.screenX,
            screenY: event.screenY,
            button: 2
        });
        nativeItem.dispatchEvent(synthetic);
        if (synthetic.defaultPrevented) return;
    }

    const NativeGuildContextMenu = find(
        filters.componentByCode('navId:"guild-context"', "onClose")
    ) as ComponentType<Record<string, unknown>> | undefined;
    if (NativeGuildContextMenu) {
        ContextMenuApi.openContextMenu(event, menuProps => (
            <NativeGuildContextMenu {...menuProps} guild={guild} />
        ));
        return;
    }

    const isMuted = UserGuildSettingsStore.isMuted(guild.id);
    const notifActions = find(
        filters.byProps("updateGuildNotificationSettings")
    ) as GuildNotificationActions | undefined;
    const canInvite = Boolean(findInvitableChannel(guild));

    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu
            navId="guild-context"
            onClose={ContextMenuApi.closeContextMenu}
            contextMenuAPIArguments={[{ guild }]}
        >
            <Menu.MenuGroup>
                <Menu.MenuItem
                    id="vc-edock-mark-read"
                    label={t("Mark as Read", "Okundu olarak işaretle")}
                    action={() => markGuildRead(guild)}
                />
                {canInvite ? (
                    <Menu.MenuItem
                        id="vc-edock-invite"
                        label={t("Invite People", "İnsanları davet et")}
                        action={() => void openGuildInvite(guild)}
                    />
                ) : null}
            </Menu.MenuGroup>
            {notifActions ? (
                <Menu.MenuGroup>
                    <Menu.MenuCheckboxItem
                        id="vc-edock-mute-guild"
                        label={t("Mute Server", "Sunucuyu sustur")}
                        checked={isMuted}
                        action={() => notifActions.updateGuildNotificationSettings(guild.id, {
                            muted: !isMuted,
                            mute_config: isMuted ? null : { selected_time_window: -1, end_time: null }
                        })}
                    />
                </Menu.MenuGroup>
            ) : null}
            <Menu.MenuGroup>
                <Menu.MenuItem
                    id="vc-edock-copy-id"
                    label={t("Copy Server ID", "Sunucu ID'sini kopyala")}
                    action={() => copyWithToast(guild.id, t("Server ID copied.", "Sunucu kimliği kopyalandı."))}
                />
            </Menu.MenuGroup>
        </Menu.Menu>
    ));
}

function openFolderMenu(event: MouseEvent, folder: FolderEntry, onOpen: () => void) {
    event.preventDefault();
    event.stopPropagation();

    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu navId="vc-edock-folder-menu" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuItem
                id="vc-edock-folder-open"
                label={t("Edit Folder", "Klasörü düzenle")}
                action={onOpen}
            />
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-edock-folder-dissolve"
                color="danger"
                label={t("Ungroup Folder", "Klasörü dağıt (sunucuları ayır)")}
                action={() => dissolveFolder(folder.id)}
            />
        </Menu.Menu>
    ));
}

function DirectMessagesGlyph() {
    return (
        <svg width={23} height={23} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M15.2 3.5h2.3A3.5 3.5 0 0 1 21 7v4.4a3.5 3.5 0 0 1-3.5 3.5h-.95v2.2a.75.75 0 0 1-1.28.53l-2.17-2.17"
                fill="currentColor"
                fillOpacity={0.38}
            />
            <path
                d="M6.5 6h8.2A3.3 3.3 0 0 1 18 9.3v4.4a3.3 3.3 0 0 1-3.3 3.3H9.35l-2.98 2.48a.75.75 0 0 1-1.23-.58V17H6.5A3.5 3.5 0 0 1 3 13.5V9.5A3.5 3.5 0 0 1 6.5 6Z"
                fill="currentColor"
            />
            <rect x={6.4} y={9.8} width={8.2} height={1.6} rx={0.8} fill="#141622" fillOpacity={0.34} />
            <rect x={6.4} y={12.6} width={5.4} height={1.6} rx={0.8} fill="#141622" fillOpacity={0.34} />
        </svg>
    );
}

function EwogReportsGlyph() {
    return (
        <svg width={22} height={22} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M12 2.75 19.25 5.9v5.45c0 4.58-3.04 8.58-7.25 9.9-4.21-1.32-7.25-5.32-7.25-9.9V5.9L12 2.75Z"
                fill="currentColor"
                fillOpacity={0.22}
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinejoin="round"
            />
            <path
                d="M7.6 12.6h2.25l1.55-3.45 2.1 5.35 1.45-2.65h1.55"
                stroke="currentColor"
                strokeWidth={1.9}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <circle cx={16.9} cy={11.85} r={1.25} fill="currentColor" />
        </svg>
    );
}

function SearchGlyph() {
    return (
        <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
            <circle cx={11} cy={11} r={6.5} />
            <path d="M16 16l4.5 4.5" />
        </svg>
    );
}

function DoubleCheckGlyph() {
    return (
        <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 12.5 7 17l9.5-10" />
            <path d="m11.5 17 9.5-10" />
        </svg>
    );
}

function markAllServersRead(guilds: Guild[]) {
    const channels: AckChannelEntry[] = [];
    const seen = new Set<string>();
    let guildCount = 0;

    for (const guild of guilds) {
        const guildUnread = collectUnreadChannelsForGuild(guild, seen);
        if (guildUnread.length === 0) continue;
        channels.push(...guildUnread);
        guildCount++;
    }

    if (channels.length === 0) {
        showToast({ text: t("No unread server notifications.", "Okunmamış sunucu bildirimi yok.") });
        return;
    }

    FluxDispatcher.dispatch({
        type: "BULK_ACK",
        context: "APP",
        channels
    });

    showToast({
        text: t(
            `Marked ${channels.length} channels across ${guildCount} servers as read.`,
            `${guildCount} sunucudaki ${channels.length} kanal okundu olarak işaretlendi.`
        ),
        variant: "success"
    });
}

function SpeakerGlyph({ size = 12 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M11.38 3.08A1 1 0 0 1 12 4v16a1 1 0 0 1-1.62.78L5.65 17H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h2.65l4.73-3.78a1 1 0 0 1 1-.14Zm4.24 4.19a1 1 0 0 1 1.41.05 6.97 6.97 0 0 1 0 9.36 1 1 0 1 1-1.46-1.36 4.97 4.97 0 0 0 0-6.64 1 1 0 0 1 .05-1.41Zm2.84-2.82a1 1 0 0 1 1.41.04 10.97 10.97 0 0 1 0 15.02 1 1 0 1 1-1.45-1.38 8.97 8.97 0 0 0 0-12.26 1 1 0 0 1 .04-1.42Z" />
        </svg>
    );
}

function MutedGlyph() {
    return (
        <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
            <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
            <path d="M19 10v2a7 7 0 0 1-12 4.9" />
            <path d="M5 10v2a7 7 0 0 0 .6 2.84" />
            <line x1={12} y1={19} x2={12} y2={22} />
            <line x1={3} y1={3} x2={21} y2={21} />
        </svg>
    );
}

function DeafenedGlyph() {
    return (
        <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 14.37-7.24" />
            <path d="M21 14v5a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z" />
            <line x1={3} y1={3} x2={21} y2={21} />
        </svg>
    );
}

function VideoGlyph() {
    return (
        <svg width={11} height={11} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M4 6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2.17l4.29 2.86A1 1 0 0 0 22 15.86V8.14a1 1 0 0 0-1.71-.83L16 10.17V8a2 2 0 0 0-2-2H4Z" />
        </svg>
    );
}

function Badge({ count, accent }: { count: number; accent?: boolean; }) {
    if (count <= 0) return null;
    return <span className={cl("badge", { accent: Boolean(accent) })}>{count > 99 ? "99+" : count}</span>;
}

function ServerVoiceHoverCard({
    guild,
    x,
    cardX,
    concealKey,
    portalStyle
}: {
    guild: Guild;
    x?: number;
    cardX?: number;
    concealKey: string;
    portalStyle?: CSSProperties;
}) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const { hiddenGuilds, hiddenChannels } = lockSettings.use(LOCK_KEYS);
    const voiceSignature = useStateFromStores(
        getVoiceStateStores(),
        () => (isHiddenGuild(guild.id) ? "" : getGuildVoiceSignature(guild.id)),
        [guild.id, hiddenGuilds]
    );

    const voicePreview = useMemo(() => {
        void voiceSignature;
        void concealKey;
        void hiddenGuilds;
        void hiddenChannels;
        if (!voiceSignature || isHiddenGuild(guild.id)) return null;

        const states = VoiceStateStore.getVoiceStates(guild.id);
        if (!states) return null;

        const byChannel = new Map<string, VoiceMemberEntry[]>();
        let totalUsers = 0;

        for (const state of Object.values(states)) {
            if (!state?.channelId) continue;
            if (isHiddenChannel(state.channelId) || isHiddenUser(state.userId)) continue;

            const user = UserStore.getUser(state.userId);
            const nick = GuildMemberStore.getNick(guild.id, state.userId);
            const name = nick || user?.globalName || user?.username || t("Unknown", "Bilinmeyen", lang);
            const avatarUrl = user
                ? user.getAvatarURL(guild.id, 40, false)
                : IconUtils.getDefaultAvatarURL(state.userId);

            let list = byChannel.get(state.channelId);
            if (!list) {
                list = [];
                byChannel.set(state.channelId, list);
            }
            list.push({
                userId: state.userId,
                name,
                avatarUrl,
                muted: Boolean(state.selfMute || state.mute || state.suppress),
                deafened: Boolean(state.selfDeaf || state.deaf),
                streaming: Boolean(state.selfStream || state.stream),
                video: Boolean(state.selfVideo)
            });
            totalUsers++;
        }

        if (totalUsers === 0) return null;

        const channels: VoiceChannelGroup[] = [];
        for (const [channelId, members] of byChannel) {
            const channel = ChannelStore.getChannel(channelId);
            members.sort((a, b) => a.name.localeCompare(b.name, locale));
            channels.push({
                id: channelId,
                name: channel?.name || t("Voice Channel", "Sesli Kanal", lang),
                position: channel?.position ?? Number.MAX_SAFE_INTEGER,
                members
            });
        }

        channels.sort((a, b) => (a.position - b.position) || (b.members.length - a.members.length));

        return { totalUsers, channels };
    }, [guild.id, voiceSignature, concealKey, hiddenGuilds, hiddenChannels, lang, locale]);

    const isPortal = Boolean(portalStyle);

    if (!voicePreview) {
        if (!isPortal) {
            return (
                <div className={cl("tooltip")} style={{ left: `${x ?? 0}px` }}>
                    {guild.name}
                </div>
            );
        }

        return ReactDOM.createPortal(
            <div
                className={cl("server-card", "portal", "server-card-empty")}
                style={portalStyle}
                role="tooltip"
            >
                <div className={cl("server-card-header")}>
                    <span className={cl("server-card-title")}>{guild.name}</span>
                    <span className={cl("server-card-pill", "empty")}>{t("No one in voice", "Seste kimse yok", lang)}</span>
                </div>
            </div>,
            document.body
        );
    }

    const card = (
        <div
            className={cl("server-card", { portal: isPortal })}
            style={isPortal ? portalStyle : { left: `${cardX ?? 0}px` }}
            role="tooltip"
        >
            <div className={cl("server-card-header")}>
                <span className={cl("server-card-title")}>{guild.name}</span>
                <span className={cl("server-card-pill")}>
                    <SpeakerGlyph size={11} />
                    {t(`${voicePreview.totalUsers} in voice`, `${voicePreview.totalUsers} kişi seste`, lang)}
                </span>
            </div>

            <div className={cl("server-card-channels")}>
                {voicePreview.channels.slice(0, MAX_VOICE_CHANNELS).map(channel => {
                    const extraMembers = channel.members.length - MAX_VOICE_MEMBERS;
                    return (
                        <div key={channel.id} className={cl("voice-channel")}>
                            <div className={cl("voice-channel-head")}>
                                <span className={cl("voice-channel-name")}>
                                    <SpeakerGlyph size={11} />
                                    <span>{channel.name}</span>
                                </span>
                                <span className={cl("voice-channel-count")}>{channel.members.length}</span>
                            </div>
                            <div className={cl("voice-members")}>
                                {channel.members.slice(0, MAX_VOICE_MEMBERS).map(member => (
                                    <span
                                        key={member.userId}
                                        className={cl("voice-chip", { streaming: member.streaming })}
                                    >
                                        <img
                                            className={cl("voice-avatar")}
                                            src={member.avatarUrl}
                                            alt=""
                                            draggable={false}
                                        />
                                        <span className={cl("voice-name")}>{member.name}</span>
                                        {member.streaming ? (
                                            <span className={cl("voice-live")}>{t("LIVE", "CANLI", lang)}</span>
                                        ) : null}
                                        {member.video ? (
                                            <span className={cl("voice-state", "voice-video")} aria-hidden="true">
                                                <VideoGlyph />
                                            </span>
                                        ) : null}
                                        {member.deafened ? (
                                            <span className={cl("voice-state", "voice-muted")} aria-hidden="true">
                                                <DeafenedGlyph />
                                            </span>
                                        ) : member.muted ? (
                                            <span className={cl("voice-state", "voice-muted")} aria-hidden="true">
                                                <MutedGlyph />
                                            </span>
                                        ) : null}
                                    </span>
                                ))}
                                {extraMembers > 0 ? (
                                    <span className={cl("voice-chip", "voice-more")}>
                                        +{extraMembers}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                    );
                })}
                {voicePreview.channels.length > MAX_VOICE_CHANNELS ? (
                    <div className={cl("server-card-more")}>
                        {t(
                            `+${voicePreview.channels.length - MAX_VOICE_CHANNELS} more channels`,
                            `+${voicePreview.channels.length - MAX_VOICE_CHANNELS} kanal daha`,
                            lang
                        )}
                    </div>
                ) : null}
            </div>
        </div>
    );

    return isPortal ? ReactDOM.createPortal(card, document.body) : card;
}

function GuildIcon({ guild, size, hover }: { guild: Guild; size: number; hover: boolean; }) {
    const iconUrl = guild.icon
        ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: Math.max(96, size * 2), canAnimate: hover })
        : undefined;

    if (iconUrl) {
        return <img className={cl("img")} src={iconUrl} alt="" draggable={false} />;
    }
    return <span className={cl("acronym")}>{initials(guild.name)}</span>;
}

function FolderIcon({ folder }: { folder: FolderEntry; }) {
    return (
        <div
            className={cl("folder-grid")}
            style={{ "--edock-folder-color": folder.color } as CSSProperties}
        >
            {folder.guilds.slice(0, 4).map(guild => {
                const iconUrl = guild.icon
                    ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 48, canAnimate: false })
                    : undefined;
                return iconUrl
                    ? <img key={guild.id} className={cl("folder-mini")} src={iconUrl} alt="" draggable={false} />
                    : <span key={guild.id} className={cl("folder-mini", "folder-mini-text")}>{initials(guild.name).slice(0, 2)}</span>;
            })}
        </div>
    );
}

interface FolderPopoutProps {
    folder: FolderEntry;
    x: number;
    popoutRef: RefObject<HTMLDivElement | null>;
    selectedGuildId: string | null | undefined;
    guildStatus: Map<string, { unread: boolean; mentions: number; }>;
    concealKey: string;
    broadcast: boolean;
    onClose: () => void;
    onOpenGuildMenu: (event: MouseEvent, guild: Guild) => void;
}

function FolderPopout({
    folder,
    x,
    popoutRef,
    selectedGuildId,
    guildStatus,
    concealKey,
    broadcast,
    onClose,
    onOpenGuildMenu
}: FolderPopoutProps) {
    const lang = useEwogLanguage();
    const [editingName, setEditingName] = useState(folder.name);
    const [hoveredGuild, setHoveredGuild] = useState<{ guild: Guild; style: CSSProperties; } | null>(null);
    const { hiddenGuilds, hiddenChannels } = lockSettings.use(LOCK_KEYS);
    const voiceCountsKey = useStateFromStores(
        getVoiceStateStores(),
        () => {
            void concealKey;
            void hiddenGuilds;
            void hiddenChannels;
            if (broadcast) return "";

            let key = "";
            for (const guild of folder.guilds) {
                if (isHiddenGuild(guild.id)) continue;
                const states = VoiceStateStore.getVoiceStates(guild.id);
                if (!states) continue;
                let count = 0;
                for (const state of Object.values(states)) {
                    if (!state?.channelId) continue;
                    if (isHiddenChannel(state.channelId) || isHiddenUser(state.userId)) continue;
                    count++;
                }
                if (count > 0) key += `${guild.id}:${count};`;
            }
            return key;
        },
        [folder.guilds, concealKey, hiddenGuilds, hiddenChannels, broadcast]
    );

    useEffect(() => {
        setEditingName(folder.name);
    }, [folder.id, folder.name]);

    useEffect(() => {
        if (broadcast) {
            setHoveredGuild(null);
            return;
        }
        setHoveredGuild(prev => prev && folder.guilds.some(g => g.id === prev.guild.id) ? prev : null);
    }, [folder.guilds, broadcast]);

    const voiceCounts = useMemo(() => {
        const counts = new Map<string, number>();
        if (!voiceCountsKey) return counts;

        for (const entry of voiceCountsKey.split(";")) {
            if (!entry) continue;
            const sep = entry.indexOf(":");
            if (sep <= 0) continue;
            const count = Number(entry.slice(sep + 1));
            if (count > 0) counts.set(entry.slice(0, sep), count);
        }
        return counts;
    }, [voiceCountsKey]);

    const computePortalStyle = useCallback((): CSSProperties => {
        const popoutRect = popoutRef.current?.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const margin = 12;
        const gap = 12;
        const cardWidth = Math.min(SERVER_CARD_MAX_WIDTH, vw - margin * 2);

        if (!popoutRect) {
            return {
                left: `${Math.round(Math.max(margin, (vw - cardWidth) / 2))}px`,
                bottom: "96px"
            };
        }

        const alignedBottom = Math.max(margin, Math.min(vh - margin - 80, vh - popoutRect.bottom));

        if (popoutRect.right + gap + cardWidth <= vw - margin) {
            return {
                left: `${Math.round(popoutRect.right + gap)}px`,
                bottom: `${Math.round(alignedBottom)}px`
            };
        }

        if (popoutRect.left - gap - cardWidth >= margin) {
            return {
                right: `${Math.round(vw - popoutRect.left + gap)}px`,
                bottom: `${Math.round(alignedBottom)}px`
            };
        }

        const centerX = popoutRect.left + popoutRect.width / 2;
        const clampedLeft = Math.max(margin, Math.min(vw - margin - cardWidth, centerX - cardWidth / 2));
        return {
            left: `${Math.round(clampedLeft)}px`,
            bottom: `${Math.round(Math.max(margin, vh - popoutRect.top + gap))}px`
        };
    }, [popoutRef]);

    const showGuildHover = (guild: Guild) => {
        if (broadcast) return;
        setHoveredGuild({ guild, style: computePortalStyle() });
    };

    const clearGuildHover = () => setHoveredGuild(null);

    return (
        <>
            <div
                ref={popoutRef}
                className={cl("popout")}
                style={{ left: `${x}px` }}
                role="dialog"
                aria-label={folder.name}
                onMouseLeave={clearGuildHover}
            >
                <div className={cl("popout-header")}>
                    <span className={cl("popout-dot")} style={{ backgroundColor: folder.color }} />
                    <input
                        className={cl("popout-name-input")}
                        value={editingName}
                        maxLength={32}
                        aria-label={t("Folder name", "Klasör adı", lang)}
                        onChange={event => setEditingName(event.target.value)}
                        onBlur={() => renameFolder(folder.id, editingName)}
                        onKeyDown={event => {
                            if (event.key === "Enter") {
                                renameFolder(folder.id, editingName);
                                event.currentTarget.blur();
                            }
                        }}
                    />
                    <span className={cl("popout-count")}>{folder.guilds.length}</span>
                </div>

                <div className={cl("popout-colors")}>
                    {FOLDER_COLORS.map(color => (
                        <button
                            key={color}
                            type="button"
                            className={cl("color-dot", { active: folder.color === color })}
                            style={{ backgroundColor: color }}
                            aria-label={t("Folder color", "Klasör rengi", lang)}
                            onClick={() => recolorFolder(folder.id, color)}
                        />
                    ))}
                </div>

                <div className={cl("popout-grid")} onMouseLeave={clearGuildHover}>
                    {folder.guilds.map(guild => {
                        const active = selectedGuildId === guild.id;
                        const status = guildStatus.get(guild.id);
                        const isFav = isFavoriteGuild(guild.id);
                        const voiceCount = voiceCounts.get(guild.id) ?? 0;
                        const isHovered = hoveredGuild?.guild.id === guild.id;

                        return (
                            <div key={guild.id} className={cl("popout-guild-wrap")}>
                                <button
                                    type="button"
                                    className={cl("popout-guild", { active, "has-voice": voiceCount > 0 })}
                                    onClick={() => {
                                        clearGuildHover();
                                        onClose();
                                        NavigationRouter.transitionToGuild(guild.id);
                                    }}
                                    onContextMenu={event => {
                                        clearGuildHover();
                                        onOpenGuildMenu(event, guild);
                                    }}
                                    onMouseEnter={() => showGuildHover(guild)}
                                    onMouseLeave={clearGuildHover}
                                    onFocus={() => showGuildHover(guild)}
                                    onBlur={clearGuildHover}
                                >
                                    <span className={cl("popout-icon")}>
                                        <GuildIcon guild={guild} size={44} hover={isHovered} />
                                        {isFav ? <span className={cl("star-pip")} aria-hidden="true">★</span> : null}
                                        <Badge count={status?.mentions ?? 0} />
                                        {!broadcast && voiceCount > 0 ? (
                                            <span
                                                className={cl("popout-voice-badge")}
                                                aria-label={t(`${voiceCount} in voice`, `${voiceCount} kişi seste`, lang)}
                                            >
                                                <SpeakerGlyph size={9} />
                                                <span>{voiceCount}</span>
                                            </span>
                                        ) : null}
                                    </span>
                                    <span className={cl("popout-name")}>{guild.name}</span>
                                </button>
                                <button
                                    type="button"
                                    className={cl("popout-eject")}
                                    title={t("Remove from folder", "Klasörden çıkar", lang)}
                                    aria-label={t("Remove from folder", "Klasörden çıkar", lang)}
                                    onClick={event => {
                                        event.stopPropagation();
                                        clearGuildHover();
                                        removeGuildFromFolder(folder.id, guild.id);
                                        if (folder.guilds.length <= 2) onClose();
                                    }}
                                >
                                    ↗
                                </button>
                            </div>
                        );
                    })}
                </div>
            </div>

            {hoveredGuild && !broadcast ? (
                <ServerVoiceHoverCard
                    guild={hoveredGuild.guild}
                    concealKey={concealKey}
                    portalStyle={hoveredGuild.style}
                />
            ) : null}
        </>
    );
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

function DockInner() {
    const lang = useEwogLanguage();
    const { iconSize, magnify, autoHide, showReportsShortcut } = settings.use(DOCK_SETTING_KEYS);
    const favoriteIds = useDockStore(s => s.guildIds);
    const savedLayout = useDockStore(s => s.layout);
    const concealKey = useConcealKey();
    lockSettings.use(LOCK_KEYS);
    const broadcast = useBroadcastActive();
    const inboxEnabled = isPluginEnabled("ReportsHub");
    const inboxUnread = useInboxUnread();

    const [hoveredKey, setHoveredKey] = useState<string | null>(null);
    const [hoveredLabel, setHoveredLabel] = useState<HoveredTarget | null>(null);
    const [openFolder, setOpenFolder] = useState<{ id: string; x: number; } | null>(null);
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const [dropHint, setDropHint] = useState<DropHint>(null);
    const [revealed, setRevealed] = useState(false);
    const [pathname, setPathname] = useState(() => location.pathname);

    const dockRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const popoutRef = useRef<HTMLDivElement>(null);
    const itemEls = useRef(new Map<string, HTMLButtonElement>());
    const rafRef = useRef(0);
    const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
        const syncPath = () => setPathname(location.pathname);
        window.addEventListener("popstate", syncPath);
        window.navigation?.addEventListener("currententrychange", syncPath);
        return () => {
            window.removeEventListener("popstate", syncPath);
            window.navigation?.removeEventListener("currententrychange", syncPath);
        };
    }, []);

    const selectedGuildId = useStateFromStores(getSelectedGuildStores(), () => SelectedGuildStore.getGuildId());
    const roots = useStateFromStores(getSortedGuildStores(), () => SortedGuildStore.getGuildsTree().getRoots());
    const allGuildIds = useStateFromStores(getSortedGuildStores(), () => SortedGuildStore.getFlattenedGuildIds());
    const dmMentions = useStateFromStores(
        getDmMentionStores(),
        () => GuildReadStateStore.getPrivateChannelMentionCount() + RelationshipStore.getPendingCount()
    );
    const readSentinel = useStateFromStores(
        getReadSentinelStores(),
        () => GuildReadStateStore.getStoreChangeSentinel()
    );

    const { favorites, regular, folderMap, visibleGuilds } = useMemo(() => {
        void concealKey;
        const favSet = new Set(favoriteIds);
        const favGuilds: Guild[] = [];
        const regEntries: DockEntry[] = [];
        const folders = new Map<string, FolderEntry>();
        const allVisible: Guild[] = [];
        const seenVisible = new Set<string>();
        const trackVisible = (g: Guild) => {
            if (seenVisible.has(g.id)) return;
            seenVisible.add(g.id);
            allVisible.push(g);
        };

        for (const id of favoriteIds) {
            if (isHiddenGuild(id)) continue;
            const guild = GuildStore.getGuild(id);
            if (guild) {
                favGuilds.push(guild);
                trackVisible(guild);
            }
        }

        const reconciled = reconcileLayout(savedLayout, allGuildIds, roots);
        for (const node of reconciled) {
            if (node.kind === "guild") {
                if (favSet.has(node.id) || isHiddenGuild(node.id)) continue;
                const guild = GuildStore.getGuild(node.id);
                if (guild) {
                    regEntries.push({ kind: "guild", key: `guild:${guild.id}`, guild });
                    trackVisible(guild);
                }
            } else {
                const guilds = node.guildIds
                    .filter(id => !favSet.has(id) && !isHiddenGuild(id))
                    .map(id => GuildStore.getGuild(id))
                    .filter((g): g is Guild => Boolean(g));
                for (const g of guilds) trackVisible(g);
                if (guilds.length >= 2) {
                    const folder: FolderEntry = {
                        id: node.id,
                        name: node.name,
                        color: node.color,
                        guilds
                    };
                    folders.set(node.id, folder);
                    regEntries.push({ kind: "folder", key: `folder:${node.id}`, folder });
                } else if (guilds.length === 1) {
                    regEntries.push({ kind: "guild", key: `guild:${guilds[0].id}`, guild: guilds[0] });
                }
            }
        }

        return { favorites: favGuilds, regular: regEntries, folderMap: folders, visibleGuilds: allVisible };
    }, [savedLayout, allGuildIds, roots, favoriteIds, concealKey]);

    const { guildStatus, unreadGuildCount } = useMemo(() => {
        void readSentinel;
        const map = new Map<string, { unread: boolean; mentions: number; }>();
        let unreadTotal = 0;
        for (const guild of visibleGuilds) {
            const muted = UserGuildSettingsStore.isMuted(guild.id);
            const mentions = GuildReadStateStore.getMentionCount(guild.id);
            const unread = !muted && GuildReadStateStore.hasUnread(guild.id);
            map.set(guild.id, { unread, mentions });
            if (unread || mentions > 0) unreadTotal++;
        }
        return { guildStatus: map, unreadGuildCount: unreadTotal };
    }, [visibleGuilds, readSentinel]);

    const activeFolder = openFolder ? folderMap.get(openFolder.id) : undefined;

    useEffect(() => {
        if (openFolder && !activeFolder) setOpenFolder(null);
    }, [openFolder, activeFolder]);

    useEffect(() => {
        if (!openFolder) return;
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (popoutRef.current?.contains(target) || dockRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest('[role="menu"]')) return;
            setOpenFolder(null);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpenFolder(null);
        };
        window.addEventListener("pointerdown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("pointerdown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [openFolder]);

    const resetMagnify = useCallback(() => {
        cancelAnimationFrame(rafRef.current);
        for (const el of itemEls.current.values()) {
            if (el.dataset.edockScaled === "1") {
                el.style.setProperty("--edock-scale", "1");
                el.style.setProperty("--edock-lift", "0px");
                el.dataset.edockScaled = "0";
            }
        }
    }, []);

    const updateMagnify = useCallback((clientX: number) => {
        if (!magnify || draggingKey) return;
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
            const radius = iconSize * 2.4;
            const measurements: Array<{ el: HTMLButtonElement; center: number; }> = [];
            // Pass 1: batch all DOM geometry reads to avoid layout thrashing
            for (const el of itemEls.current.values()) {
                const rect = el.getBoundingClientRect();
                measurements.push({ el, center: rect.left + rect.width / 2 });
            }
            // Pass 2: batch all style writes
            for (const { el, center } of measurements) {
                const dist = Math.abs(clientX - center);
                if (dist >= radius) {
                    if (el.dataset.edockScaled === "1") {
                        el.style.setProperty("--edock-scale", "1");
                        el.style.setProperty("--edock-lift", "0px");
                        el.dataset.edockScaled = "0";
                    }
                } else {
                    const t = Math.cos((dist / radius) * (Math.PI / 2));
                    const curve = t * t;
                    const scale = 1 + 0.36 * curve;
                    const lift = -(11 * curve);
                    el.style.setProperty("--edock-scale", scale.toFixed(3));
                    el.style.setProperty("--edock-lift", `${lift.toFixed(1)}px`);
                    el.dataset.edockScaled = "1";
                }
            }
        });
    }, [magnify, iconSize, draggingKey]);

    useEffect(() => {
        const handleViewportChange = () => {
            resetMagnify();
            setHoveredKey(null);
            setHoveredLabel(null);
            setOpenFolder(null);
            const scroller = scrollRef.current;
            if (scroller && scroller.scrollWidth <= scroller.clientWidth + 1) {
                scroller.scrollLeft = 0;
            }
        };
        window.addEventListener("resize", handleViewportChange, { passive: true });
        document.addEventListener("fullscreenchange", handleViewportChange);
        return () => {
            window.removeEventListener("resize", handleViewportChange);
            document.removeEventListener("fullscreenchange", handleViewportChange);
            cancelAnimationFrame(rafRef.current);
            clearTimeout(hideTimer.current);
        };
    }, [resetMagnify]);

    const registerItem = (key: string) => (el: HTMLButtonElement | null) => {
        if (el) itemEls.current.set(key, el);
        else itemEls.current.delete(key);
    };

    const showLabel = (key: string, text: string, el: HTMLElement | null, guild?: Guild) => {
        setHoveredKey(key);
        if (!el || !dockRef.current) return;
        const rect = el.getBoundingClientRect();
        const dockRect = dockRef.current.getBoundingClientRect();
        const rawViewportX = rect.left + rect.width / 2;
        const rawX = rawViewportX - dockRect.left;

        const margin = 12;
        const halfCard = Math.min(SERVER_CARD_MAX_WIDTH / 2, Math.max(0, (window.innerWidth - margin * 2) / 2));
        const minViewportX = margin + halfCard;
        const maxViewportX = window.innerWidth - margin - halfCard;
        const clampedViewportX = minViewportX <= maxViewportX
            ? Math.max(minViewportX, Math.min(maxViewportX, rawViewportX))
            : window.innerWidth / 2;
        const cardX = clampedViewportX - dockRect.left;

        setHoveredLabel({ text, x: rawX, cardX, guild });
    };

    const clearHover = () => {
        setHoveredKey(null);
        setHoveredLabel(null);
        resetMagnify();
        if (autoHide && !openFolder) {
            clearTimeout(hideTimer.current);
            hideTimer.current = setTimeout(() => setRevealed(false), 320);
        }
    };

    const enterDock = () => {
        clearTimeout(hideTimer.current);
        if (autoHide) setRevealed(true);
    };

    const onWheel = (event: WheelEvent<HTMLDivElement>) => {
        const scroller = scrollRef.current;
        if (!scroller || scroller.scrollWidth <= scroller.clientWidth) return;
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            scroller.scrollLeft += event.deltaY;
            event.preventDefault();
        }
    };

    const startDrag = (key: string) => (event: DragEvent<HTMLElement>) => {
        event.dataTransfer.setData("text/plain", key);
        event.dataTransfer.effectAllowed = "move";
        setDraggingKey(key);
        setHoveredLabel(null);
        resetMagnify();
    };

    const endDrag = () => {
        setDraggingKey(null);
        setDropHint(null);
    };

    const handleDragOver = (targetKey: string, allowMerge: boolean) => (event: DragEvent<HTMLElement>) => {
        if (!draggingKey || draggingKey === targetKey) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
        const sourceIsGuild = draggingKey.startsWith("guild:");
        const mode: "before" | "after" | "merge" =
            allowMerge && sourceIsGuild && ratio > 0.22 && ratio < 0.78
                ? "merge"
                : ratio < 0.5 ? "before" : "after";
        setDropHint(prev => prev?.targetKey === targetKey && prev.mode === mode ? prev : { targetKey, mode });
    };

    const handleDrop = (targetKey: string) => (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        const sourceKey = draggingKey || event.dataTransfer.getData("text/plain");
        const mode = dropHint?.targetKey === targetKey ? dropHint.mode : "after";
        endDrag();
        if (!sourceKey || sourceKey === targetKey) return;

        if (mode === "merge" && sourceKey.startsWith("guild:")) {
            mergeGuildsIntoFolder(sourceKey.slice("guild:".length), targetKey);
            setOpenFolder(null);
        } else {
            reorderDockNode(sourceKey, targetKey, mode === "before" ? "before" : "after");
        }
    };

    const onInbox = pathname === INBOX_ROUTE;
    const onHome = !selectedGuildId && !onInbox;
    const dockStyle = { "--edock-icon": `${iconSize}px` } as CSSProperties;

    const renderGuildButton = (guild: Guild, key: string, favorite: boolean) => {
        const active = selectedGuildId === guild.id;
        const status = guildStatus.get(guild.id);
        const mentions = status?.mentions ?? 0;
        const unread = Boolean(status?.unread);
        const isHovered = hoveredKey === key;
        const isDropTarget = dropHint?.targetKey === key;

        return (
            <button
                key={key}
                ref={registerItem(key)}
                type="button"
                draggable={!favorite}
                className={cl("item", {
                    active,
                    unread: unread && !active,
                    favorite,
                    dragging: draggingKey === key,
                    "drop-merge": isDropTarget && dropHint?.mode === "merge",
                    "drop-before": isDropTarget && dropHint?.mode === "before",
                    "drop-after": isDropTarget && dropHint?.mode === "after"
                })}
                aria-label={guild.name}
                onClick={() => {
                    setOpenFolder(null);
                    NavigationRouter.transitionToGuild(guild.id);
                }}
                onContextMenu={event => {
                    setHoveredLabel(null);
                    openGuildMenu(event, guild);
                }}
                onDragStart={!favorite ? startDrag(key) : undefined}
                onDragEnd={!favorite ? endDrag : undefined}
                onDragOver={!favorite ? handleDragOver(key, true) : undefined}
                onDrop={!favorite ? handleDrop(key) : undefined}
                onMouseEnter={event => showLabel(key, guild.name, event.currentTarget, guild)}
                onFocus={event => showLabel(key, guild.name, event.currentTarget, guild)}
                onBlur={() => setHoveredLabel(null)}
            >
                <span className={cl("icon-box")}>
                    <GuildIcon guild={guild} size={iconSize} hover={isHovered} />
                </span>
                {favorite ? <span className={cl("star-pip")} aria-hidden="true">★</span> : null}
                <Badge count={mentions} />
                <span className={cl("dot", { active, unread: unread && !active })} aria-hidden="true" />
            </button>
        );
    };

    return (
        <>
            {autoHide ? (
                <div
                    className={cl("hotzone")}
                    onMouseEnter={enterDock}
                    aria-hidden="true"
                />
            ) : null}

            <div
                ref={dockRef}
                className={cl("wrap", { autohide: autoHide, revealed: !autoHide || revealed || Boolean(openFolder) })}
                style={dockStyle}
                onMouseEnter={enterDock}
                onPointerMove={event => updateMagnify(event.clientX)}
                onMouseLeave={clearHover}
            >
                {hoveredLabel && !openFolder && !draggingKey ? (
                    hoveredLabel.guild && !broadcast ? (
                        <ServerVoiceHoverCard
                            guild={hoveredLabel.guild}
                            x={hoveredLabel.x}
                            cardX={hoveredLabel.cardX}
                            concealKey={concealKey}
                        />
                    ) : (
                        <div className={cl("tooltip")} style={{ left: `${hoveredLabel.x}px` }}>
                            {hoveredLabel.text}
                        </div>
                    )
                ) : null}

                {draggingKey ? (
                    <div className={cl("drag-hint")}>
                        {t(
                            "Drop on the center of a server to create a folder · Drop on the edge to reorder",
                            "Klasör yapmak için sunucunun ortasına bırak · Sıralamak için kenarına bırak",
                            lang
                        )}
                    </div>
                ) : null}

                {activeFolder && openFolder ? (
                    <FolderPopout
                        folder={activeFolder}
                        x={openFolder.x}
                        popoutRef={popoutRef}
                        selectedGuildId={selectedGuildId}
                        guildStatus={guildStatus}
                        concealKey={concealKey}
                        broadcast={broadcast}
                        onClose={() => setOpenFolder(null)}
                        onOpenGuildMenu={openGuildMenu}
                    />
                ) : null}

                <nav className={cl("dock")} aria-label={t("Ewog Server Dock", "Ewog Sunucu Dock", lang)}>
                    <button
                        ref={registerItem("home")}
                        type="button"
                        className={cl("item", "home", { active: onHome })}
                        aria-label={t("Direct Messages", "Direkt Mesajlar", lang)}
                        onClick={() => {
                            setOpenFolder(null);
                            NavigationRouter.transitionTo("/channels/@me");
                        }}
                        onMouseEnter={event => showLabel("home", t("Direct Messages", "Direkt Mesajlar", lang), event.currentTarget)}
                        onFocus={event => showLabel("home", t("Direct Messages", "Direkt Mesajlar", lang), event.currentTarget)}
                        onBlur={() => setHoveredLabel(null)}
                    >
                        <span className={cl("icon-box", "home-box")}>
                            <DirectMessagesGlyph />
                        </span>
                        {!broadcast ? <Badge count={dmMentions} /> : null}
                        <span className={cl("dot", { active: onHome })} aria-hidden="true" />
                    </button>

                    {inboxEnabled && showReportsShortcut ? (
                        <button
                            ref={registerItem("reports")}
                            type="button"
                            className={cl("item", "reports", { active: onInbox })}
                            aria-label={t("Ewog Reports", "Ewog Raporları", lang)}
                            onClick={() => {
                                setOpenFolder(null);
                                NavigationRouter.transitionTo(INBOX_ROUTE);
                            }}
                            onMouseEnter={event => showLabel("reports", t("Ewog Reports", "Ewog Raporları", lang), event.currentTarget)}
                            onFocus={event => showLabel("reports", t("Ewog Reports", "Ewog Raporları", lang), event.currentTarget)}
                            onBlur={() => setHoveredLabel(null)}
                        >
                            <span className={cl("icon-box", "reports-box")}>
                                <EwogReportsGlyph />
                            </span>
                            {!broadcast ? <Badge count={inboxUnread} /> : null}
                            <span className={cl("dot", { active: onInbox })} aria-hidden="true" />
                        </button>
                    ) : null}

                    <button
                        ref={registerItem("read-all")}
                        type="button"
                        className={cl("item", "readall", { "has-unread": unreadGuildCount > 0 })}
                        aria-label={unreadGuildCount > 0
                            ? t(`Mark all servers as read (${unreadGuildCount} unread)`, `Tüm sunucuları okundu yap (${unreadGuildCount} okunmamış)`, lang)
                            : t("All servers read", "Tüm sunucular okundu", lang)}
                        onClick={() => {
                            setOpenFolder(null);
                            markAllServersRead(visibleGuilds);
                        }}
                        onMouseEnter={event => showLabel(
                            "read-all",
                            unreadGuildCount > 0
                                ? t(`Mark All Read (${unreadGuildCount} servers)`, `Tümünü Okundu Yap (${unreadGuildCount} sunucu)`, lang)
                                : t("All servers read", "Tüm sunucular okundu", lang),
                            event.currentTarget
                        )}
                        onFocus={event => showLabel(
                            "read-all",
                            unreadGuildCount > 0
                                ? t(`Mark All Read (${unreadGuildCount} servers)`, `Tümünü Okundu Yap (${unreadGuildCount} sunucu)`, lang)
                                : t("All servers read", "Tüm sunucular okundu", lang),
                            event.currentTarget
                        )}
                        onBlur={() => setHoveredLabel(null)}
                    >
                        <span className={cl("icon-box", "readall-box")}>
                            <DoubleCheckGlyph />
                        </span>
                        {!broadcast && unreadGuildCount > 0 ? <Badge count={unreadGuildCount} accent /> : null}
                    </button>

                    <span className={cl("divider")} aria-hidden="true" />

                    <div ref={scrollRef} className={cl("scroll")} onWheel={onWheel}>
                        {favorites.length ? (
                            <>
                                {favorites.map(guild => renderGuildButton(guild, `fav:${guild.id}`, true))}
                                {regular.length ? <span className={cl("divider", "subtle")} aria-hidden="true" /> : null}
                            </>
                        ) : null}

                        {regular.map(entry => {
                            if (entry.kind === "guild") {
                                return renderGuildButton(entry.guild, entry.key, false);
                            }
                            const { folder } = entry;
                            const hasSelected = folder.guilds.some(g => g.id === selectedGuildId);
                            let folderMentions = 0;
                            let folderUnread = false;
                            for (const g of folder.guilds) {
                                const st = guildStatus.get(g.id);
                                if (!st) continue;
                                folderMentions += st.mentions;
                                if (st.unread) folderUnread = true;
                            }
                            const isOpen = openFolder?.id === folder.id;
                            const isDropTarget = dropHint?.targetKey === entry.key;

                            const toggleFolder = (targetEl: HTMLElement) => {
                                if (isOpen) {
                                    setOpenFolder(null);
                                    return;
                                }
                                const rect = targetEl.getBoundingClientRect();
                                const dockRect = dockRef.current?.getBoundingClientRect();
                                const rawX = dockRect ? rect.left + rect.width / 2 - dockRect.left : 0;
                                const clampedX = dockRect ? Math.max(150, Math.min(dockRect.width - 150, rawX)) : rawX;
                                setOpenFolder({ id: folder.id, x: clampedX });
                                setHoveredLabel(null);
                            };

                            return (
                                <button
                                    key={entry.key}
                                    ref={registerItem(entry.key)}
                                    type="button"
                                    draggable
                                    className={cl("item", "folder", {
                                        active: hasSelected || isOpen,
                                        unread: folderUnread && !hasSelected,
                                        dragging: draggingKey === entry.key,
                                        "drop-merge": isDropTarget && dropHint?.mode === "merge",
                                        "drop-before": isDropTarget && dropHint?.mode === "before",
                                        "drop-after": isDropTarget && dropHint?.mode === "after"
                                    })}
                                    aria-label={folder.name}
                                    aria-expanded={isOpen}
                                    onClick={event => toggleFolder(event.currentTarget)}
                                    onContextMenu={event => openFolderMenu(event, folder, () => toggleFolder(event.currentTarget))}
                                    onDragStart={startDrag(entry.key)}
                                    onDragEnd={endDrag}
                                    onDragOver={handleDragOver(entry.key, true)}
                                    onDrop={handleDrop(entry.key)}
                                    onMouseEnter={event => showLabel(entry.key, `${folder.name} (${folder.guilds.length})`, event.currentTarget)}
                                    onFocus={event => showLabel(entry.key, `${folder.name} (${folder.guilds.length})`, event.currentTarget)}
                                    onBlur={() => setHoveredLabel(null)}
                                >
                                    <span className={cl("icon-box", "folder-box")} style={{ "--edock-folder-color": folder.color } as CSSProperties}>
                                        <FolderIcon folder={folder} />
                                    </span>
                                    <Badge count={folderMentions} />
                                    <span className={cl("dot", { active: hasSelected || isOpen, unread: folderUnread && !hasSelected })} aria-hidden="true" />
                                </button>
                            );
                        })}
                    </div>

                    <span className={cl("divider")} aria-hidden="true" />

                    <button
                        ref={registerItem("switcher")}
                        type="button"
                        className={cl("item", "utility")}
                        aria-label={t("Quick Switcher (Ctrl+K)", "Hızlı geçiş (Ctrl+K)", lang)}
                        onClick={() => {
                            setOpenFolder(null);
                            FluxDispatcher.dispatch({ type: "QUICKSWITCHER_SHOW" });
                        }}
                        onMouseEnter={event => showLabel("switcher", t("Quick Switcher · Ctrl+K", "Hızlı geçiş · Ctrl+K", lang), event.currentTarget)}
                        onFocus={event => showLabel("switcher", t("Quick Switcher · Ctrl+K", "Hızlı geçiş · Ctrl+K", lang), event.currentTarget)}
                        onBlur={() => setHoveredLabel(null)}
                    >
                        <span className={cl("icon-box", "utility-box")}>
                            <SearchGlyph />
                        </span>
                    </button>
                </nav>
            </div>
        </>
    );
}

export const Dock = ErrorBoundary.wrap(DockInner, { noop: true });
