import "./style.css";

import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import type { Channel, User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { isTruthy } from "@utils/guards";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelActions,
    ChannelStore,
    GuildStore,
    IconUtils,
    Menu,
    PermissionsBits,
    PermissionStore,
    React,
    ReactDOM,
    RelationshipStore,
    SelectedChannelStore,
    showToast,
    TextInput,
    Tooltip,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    UserStore,
    UserUtils,
    useState,
    useStateFromStores,
    VoiceStateStore,
    zustandCreate
} from "@webpack/common";
import type { CSSProperties, FormEvent, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-voicefollow-");
const logger = new Logger("VoiceFollow");

const RECENT_STORAGE_KEY = "VoiceFollow_recent_v1";
const MAX_RECENT_USERS = 5;
const PANEL_WIDTH = 364;
const VIEWPORT_MARGIN = 12;
const RATE_LIMIT_WINDOW_MS = 30_000;
const RATE_LIMIT_MAX_MOVES = 8;
const RATE_LIMIT_TOAST_COOLDOWN_MS = 5_000;
const BYPASS_DURATION_MS = 2_000;

const DELAY_PRESETS = [0, 0.5, 1, 2, 3, 5] as const;
const JITTER_PRESETS = [0, 1, 2] as const;

const USER_ID_PATTERN = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

interface GlobalWithVoiceFollow {
    __ewogVoiceFollowBypassUntil?: number;
}

interface VoiceChannelActionsShape {
    selectVoiceChannel?: (channelId: string | null) => void;
}

interface VoiceStateUpdateEntry {
    userId: string;
    channelId?: string | null;
    guildId?: string | null;
}

interface VoiceFollowStoreState {
    targetUserId: string | null;
    pendingChannelId: string | null;
    pendingAction: "join" | "disconnect" | null;
    pendingAt: number | null;
    recentUserIds: string[];
}

interface VoiceFollowStoreHook {
    <T>(selector: (state: VoiceFollowStoreState) => T): T;
    getState(): VoiceFollowStoreState;
    setState(state: VoiceFollowStoreState): void;
}

interface FriendPickEntry {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    channelId: string | null;
    channelLabel: string;
}

const useVoiceFollowStore: VoiceFollowStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        targetUserId: null,
        pendingChannelId: null,
        pendingAction: null,
        pendingAt: null,
        recentUserIds: []
    }))
);

const settings = definePluginSettings({
    delaySeconds: {
        type: OptionType.SLIDER,
        description: "Base delay in seconds before following into a voice channel.",
        markers: [0, 0.5, 1, 2, 3, 5, 8, 10],
        default: 1,
        stickToMarkers: false
    },
    randomJitterSeconds: {
        type: OptionType.SLIDER,
        description: "Optional random extra delay (0 to N seconds) added on top of the base delay.",
        markers: [0, 0.5, 1, 2, 3, 5],
        default: 0,
        stickToMarkers: false
    },
    joinImmediately: {
        type: OptionType.BOOLEAN,
        description: "If the user is already in a voice channel when you start following, join them right away after the configured delay.",
        default: true
    },
    disconnectOnLeave: {
        type: OptionType.BOOLEAN,
        description: "Also disconnect from voice when the followed user leaves voice completely.",
        default: false
    },
    stopOnManualDisconnect: {
        type: OptionType.BOOLEAN,
        description: "Automatically stop following if you manually disconnect from voice.",
        default: false
    },
    showToastFeedback: {
        type: OptionType.BOOLEAN,
        description: "Show subtle toast notifications when following or switching channels.",
        default: true
    }
});

const POPOVER_SETTING_KEYS: (
    | "delaySeconds"
    | "randomJitterSeconds"
    | "joinImmediately"
    | "disconnectOnLeave"
)[] = ["delaySeconds", "randomJitterSeconds", "joinImmediately", "disconnectOnLeave"];

const SETTINGS_SUMMARY_KEYS: (
    | "delaySeconds"
    | "randomJitterSeconds"
    | "disconnectOnLeave"
)[] = ["delaySeconds", "randomJitterSeconds", "disconnectOnLeave"];

let pluginRunning = false;
let pendingTimer: ReturnType<typeof setTimeout> | undefined;
let lastTargetChannelId: string | null | undefined;
let lastMyChannelId: string | null = null;
let lastDeniedChannelId: string | null = null;
let programmaticDisconnectUntil = 0;
let lastRateLimitToastAt = 0;
let moveTimestamps: number[] = [];

function patchFollowStore(patch: Partial<VoiceFollowStoreState>) {
    const prev = useVoiceFollowStore.getState();
    useVoiceFollowStore.setState({ ...prev, ...patch });
}

function clearPendingTimer() {
    if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer);
        pendingTimer = undefined;
    }
    const state = useVoiceFollowStore.getState();
    if (state.pendingChannelId !== null || state.pendingAction !== null || state.pendingAt !== null) {
        patchFollowStore({
            pendingChannelId: null,
            pendingAction: null,
            pendingAt: null
        });
    }
}

function parseUserIdInput(raw: string): string | null {
    const trimmed = raw.trim();
    const match = USER_ID_PATTERN.exec(trimmed);
    if (!match) return null;
    return match[1] ?? match[2] ?? null;
}

function sanitizeRecentIds(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (typeof item !== "string") continue;
        const parsed = parseUserIdInput(item);
        if (!parsed || seen.has(parsed)) continue;
        seen.add(parsed);
        cleaned.push(parsed);
        if (cleaned.length >= MAX_RECENT_USERS) break;
    }
    return cleaned;
}

async function loadRecentUsers(): Promise<void> {
    try {
        const raw = await DataStore.get<unknown>(RECENT_STORAGE_KEY);
        if (!pluginRunning) return;
        const recent = sanitizeRecentIds(raw);
        patchFollowStore({ recentUserIds: recent });
    } catch (err) {
        logger.warn("Failed to load recent VoiceFollow users.", err);
    }
}

function recordRecentUser(userId: string) {
    const prev = useVoiceFollowStore.getState().recentUserIds;
    const next = [userId, ...prev.filter(id => id !== userId)].slice(0, MAX_RECENT_USERS);
    patchFollowStore({ recentUserIds: next });
    void DataStore.set(RECENT_STORAGE_KEY, next).catch(err => {
        logger.warn("Failed to persist recent VoiceFollow users.", err);
    });
}

function getUserDisplayName(user: User | undefined, fallbackId?: string): string {
    if (user?.globalName) return user.globalName;
    if (user?.username) return user.username;
    return fallbackId ?? t("User", "Kullanıcı");
}

function getUserAvatarUrl(user: User | undefined): string | null {
    if (!user) return null;
    return IconUtils.getUserAvatarURL(user, false, 64);
}

function getMyVoiceChannelId(): string | null {
    const selected = SelectedChannelStore?.getVoiceChannelId?.();
    if (selected) return selected;
    const myId = UserStore?.getCurrentUser?.()?.id;
    if (!myId) return null;
    return VoiceStateStore?.getVoiceStateForUser?.(myId)?.channelId ?? null;
}

function formatChannelLocation(channel: Channel | undefined, lang?: EwogLanguage): string {
    if (!channel) return t("Voice Channel", "Ses Kanalı", lang);
    if (channel.guild_id) {
        const guild = GuildStore?.getGuild?.(channel.guild_id);
        const chName = channel.name ? `#${channel.name}` : t("Voice Channel", "Ses Kanalı", lang);
        return guild?.name ? `${chName} · ${guild.name}` : chName;
    }
    return channel.name || t("DM Call", "DM Araması", lang);
}

function formatShortChannelName(channel: Channel | undefined, lang?: EwogLanguage): string {
    if (!channel) return t("voice channel", "ses kanalı", lang);
    if (channel.guild_id) {
        return channel.name ? `#${channel.name}` : t("voice channel", "ses kanalı", lang);
    }
    return channel.name || t("DM call", "DM araması", lang);
}

function formatSeconds(value: number, lang?: EwogLanguage): string {
    const rounded = Math.round(value * 10) / 10;
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return t(`${text}s`, `${text} sn`, lang);
}

function canConnectToChannel(channel: Channel): boolean {
    if (!channel.guild_id) return true;
    return PermissionStore.can(PermissionsBits.CONNECT, channel);
}

function pruneAndCheckRateLimit(now: number): boolean {
    moveTimestamps = moveTimestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
    if (moveTimestamps.length < RATE_LIMIT_MAX_MOVES) return true;

    if (now - lastRateLimitToastAt >= RATE_LIMIT_TOAST_COOLDOWN_MS) {
        lastRateLimitToastAt = now;
        showToast({
            text: t(
                "Too many voice switches in 30 seconds. Voice Follow paused briefly.",
                "30 saniyede çok fazla ses kanalı geçişi oldu. Ses Takipçisi kısa süreliğine yavaşlatıldı."
            ),
            variant: "critical"
        });
    }
    return false;
}

function performVoiceSelect(channelId: string | null) {
    const actions = ChannelActions as VoiceChannelActionsShape;
    if (typeof actions.selectVoiceChannel !== "function") {
        logger.warn("ChannelActions.selectVoiceChannel is unavailable.");
        return;
    }

    const now = Date.now();
    (globalThis as GlobalWithVoiceFollow).__ewogVoiceFollowBypassUntil = now + BYPASS_DURATION_MS;
    if (channelId === null) {
        programmaticDisconnectUntil = now + BYPASS_DURATION_MS;
    }

    actions.selectVoiceChannel(channelId);
}

function computeDelayMs(): number {
    const delay = Math.max(0, settings.plain.delaySeconds);
    const jitter = Math.max(0, settings.plain.randomJitterSeconds);
    return Math.max(0, Math.round((delay + Math.random() * jitter) * 1000));
}

function scheduleFollowMove(targetId: string, channelId: string | null, minDelayMs = 0, currentMyChannel?: string | null) {
    if (!pluginRunning) return;

    const existing = useVoiceFollowStore.getState();
    if (
        channelId !== null &&
        pendingTimer !== undefined &&
        existing.pendingAction === "join" &&
        existing.pendingChannelId === channelId
    ) {
        return;
    }

    clearPendingTimer();

    const myId = UserStore?.getCurrentUser?.()?.id;
    if (!myId || targetId === myId) return;

    const myChannelId = currentMyChannel !== undefined ? currentMyChannel : getMyVoiceChannelId();

    if (channelId !== null) {
        if (myChannelId === channelId) return;

        const channel = ChannelStore.getChannel(channelId);
        if (!channel) {
            if (settings.plain.showToastFeedback && lastDeniedChannelId !== channelId) {
                lastDeniedChannelId = channelId;
                showToast({
                    text: t(
                        "Cannot follow into this voice channel because it is inaccessible.",
                        "Bu ses kanalına erişilemediği için takip edilemedi."
                    ),
                    variant: "default"
                });
            }
            return;
        }

        if (!canConnectToChannel(channel)) {
            if (lastDeniedChannelId !== channelId) {
                lastDeniedChannelId = channelId;
                const chLabel = formatShortChannelName(channel);
                showToast({
                    text: t(
                        `Cannot follow into ${chLabel} (no Connect permission).`,
                        `${chLabel} kanalına girilemedi (Bağlan izni yok).`
                    ),
                    variant: "default"
                });
            }
            return;
        }

        lastDeniedChannelId = null;

        if (!pruneAndCheckRateLimit(Date.now())) return;

        const totalDelayMs = Math.max(minDelayMs, computeDelayMs());

        const executeJoin = () => {
            patchFollowStore({
                pendingChannelId: null,
                pendingAction: null,
                pendingAt: null
            });

            if (!pluginRunning) return;
            if (useVoiceFollowStore.getState().targetUserId !== targetId) return;

            const liveTargetChannelId = VoiceStateStore.getVoiceStateForUser(targetId)?.channelId ?? null;
            if (liveTargetChannelId !== channelId) return;
            if (getMyVoiceChannelId() === channelId) return;

            const liveChannel = ChannelStore.getChannel(channelId);
            if (!liveChannel || !canConnectToChannel(liveChannel)) return;

            const now = Date.now();
            if (!pruneAndCheckRateLimit(now)) return;
            moveTimestamps.push(now);

            performVoiceSelect(channelId);

            if (settings.plain.showToastFeedback) {
                const targetName = getUserDisplayName(UserStore.getUser(targetId), targetId);
                const chLabel = formatShortChannelName(liveChannel);
                showToast({
                    text: t(
                        `Followed ${targetName} into ${chLabel}.`,
                        `${targetName} ile ${chLabel} kanalına geçildi.`
                    ),
                    variant: "success"
                });
            }
        };

        if (totalDelayMs === 0) {
            executeJoin();
            return;
        }

        patchFollowStore({
            pendingChannelId: channelId,
            pendingAction: "join",
            pendingAt: Date.now() + totalDelayMs
        });

        pendingTimer = setTimeout(() => {
            pendingTimer = undefined;
            executeJoin();
        }, totalDelayMs);
        return;
    }

    lastDeniedChannelId = null;

    if (!settings.plain.disconnectOnLeave) return;
    if (!myChannelId) return;

    const totalDelayMs = Math.max(minDelayMs, computeDelayMs());

    const executeDisconnect = () => {
        patchFollowStore({
            pendingChannelId: null,
            pendingAction: null,
            pendingAt: null
        });

        if (!pluginRunning || !settings.plain.disconnectOnLeave) return;
        if (useVoiceFollowStore.getState().targetUserId !== targetId) return;

        const liveTargetChannelId = VoiceStateStore.getVoiceStateForUser(targetId)?.channelId ?? null;
        if (liveTargetChannelId !== null) return;
        if (!getMyVoiceChannelId()) return;

        performVoiceSelect(null);

        if (settings.plain.showToastFeedback) {
            const targetName = getUserDisplayName(UserStore.getUser(targetId), targetId);
            showToast({
                text: t(
                    `${targetName} left voice, so you disconnected.`,
                    `${targetName} sesten ayrıldığı için bağlantın kesildi.`
                ),
                variant: "default"
            });
        }
    };

    if (totalDelayMs === 0) {
        executeDisconnect();
        return;
    }

    patchFollowStore({
        pendingChannelId: null,
        pendingAction: "disconnect",
        pendingAt: Date.now() + totalDelayMs
    });

    pendingTimer = setTimeout(() => {
        pendingTimer = undefined;
        executeDisconnect();
    }, totalDelayMs);
}

function startFollowing(userId: string): boolean {
    const myId = UserStore?.getCurrentUser?.()?.id;
    if (myId && userId === myId) {
        showToast({
            text: t("You cannot follow yourself.", "Kendini takip edemezsin."),
            variant: "critical"
        });
        return false;
    }

    if (useVoiceFollowStore.getState().targetUserId === userId) {
        return true;
    }

    clearPendingTimer();
    moveTimestamps = [];
    lastDeniedChannelId = null;

    const cachedUser = UserStore.getUser(userId);
    if (!cachedUser) {
        void UserUtils.getUser(userId).catch(() => null);
    }

    recordRecentUser(userId);

    const currentChannelId = VoiceStateStore.getVoiceStateForUser(userId)?.channelId ?? null;
    lastTargetChannelId = currentChannelId;

    patchFollowStore({
        targetUserId: userId,
        pendingChannelId: null,
        pendingAction: null,
        pendingAt: null
    });

    if (settings.plain.showToastFeedback) {
        const displayName = getUserDisplayName(cachedUser, userId);
        showToast({
            text: t(`Following ${displayName} in voice.`, `${displayName} seste takip ediliyor.`),
            variant: "success"
        });
    }

    if (settings.plain.joinImmediately && currentChannelId !== null) {
        scheduleFollowMove(userId, currentChannelId);
    }

    return true;
}

function stopFollowing(reason: "manual" | "manual-disconnect" | "silent" = "manual") {
    const prevTargetId = useVoiceFollowStore.getState().targetUserId;
    clearPendingTimer();
    lastTargetChannelId = undefined;
    lastDeniedChannelId = null;

    if (!prevTargetId) return;

    patchFollowStore({
        targetUserId: null,
        pendingChannelId: null,
        pendingAction: null,
        pendingAt: null
    });

    if (reason === "silent" || !settings.plain.showToastFeedback) return;

    const displayName = getUserDisplayName(UserStore.getUser(prevTargetId), prevTargetId);
    if (reason === "manual-disconnect") {
        showToast({
            text: t(
                `Stopped following ${displayName} because you left voice.`,
                `Sesten çıktığın için ${displayName} takibi durduruldu.`
            ),
            variant: "default"
        });
        return;
    }

    showToast({
        text: t(`Stopped following ${displayName}.`, `${displayName} takibi durduruldu.`),
        variant: "default"
    });
}

function toggleFollowUser(userId: string) {
    if (useVoiceFollowStore.getState().targetUserId === userId) {
        stopFollowing("manual");
        return;
    }
    startFollowing(userId);
}

function areFriendEntriesEqual(a: FriendPickEntry[], b: FriendPickEntry[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const left = a[i];
        const right = b[i];
        if (
            left.userId !== right.userId ||
            left.displayName !== right.displayName ||
            left.channelId !== right.channelId ||
            left.channelLabel !== right.channelLabel ||
            left.avatarUrl !== right.avatarUrl
        ) {
            return false;
        }
    }
    return true;
}

function collectFriendEntries(lang: EwogLanguage): FriendPickEntry[] {
    const myId = UserStore?.getCurrentUser?.()?.id;
    const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
    const locale = lang === "tr" ? "tr" : "en";
    const entries: FriendPickEntry[] = [];

    for (let i = 0; i < friendIds.length; i++) {
        const userId = friendIds[i];
        if (!userId || userId === myId) continue;
        const user = UserStore.getUser(userId);
        if (!user) continue;

        const channelId = VoiceStateStore.getVoiceStateForUser(userId)?.channelId ?? null;
        const channel = channelId ? ChannelStore.getChannel(channelId) : undefined;
        const channelLabel = channelId ? formatChannelLocation(channel, lang) : "";

        entries.push({
            userId,
            displayName: getUserDisplayName(user, userId),
            username: user.username,
            avatarUrl: IconUtils.getUserAvatarURL(user, false, 64),
            channelId,
            channelLabel
        });
    }

    entries.sort((a, b) => {
        const aInVoice = a.channelId !== null ? 0 : 1;
        const bInVoice = b.channelId !== null ? 0 : 1;
        if (aInVoice !== bInVoice) return aInVoice - bInVoice;
        return a.displayName.localeCompare(b.displayName, locale, { sensitivity: "base" });
    });

    return entries;
}

function usePendingCountdown(pendingAt: number | null): number | null {
    const [remainingMs, setRemainingMs] = useState<number | null>(() =>
        pendingAt === null ? null : Math.max(0, pendingAt - Date.now())
    );

    useEffect(() => {
        if (pendingAt === null) {
            setRemainingMs(null);
            return;
        }

        const update = () => {
            setRemainingMs(Math.max(0, pendingAt - Date.now()));
        };

        update();
        const interval = setInterval(update, 100);
        return () => clearInterval(interval);
    }, [pendingAt]);

    return remainingMs;
}

function TargetIcon({ width = 16, height = 16 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.9" />
            <circle cx="12" cy="12" r="4.25" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="1.4" fill="currentColor" />
            <path
                d="M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function CloseIcon({ size = 14 }: { size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
    );
}

interface VoiceFollowPopoverProps {
    anchorRect: DOMRect | null;
    onClose: () => void;
}

const VoiceFollowPopover = ErrorBoundary.wrap(({ anchorRect, onClose }: VoiceFollowPopoverProps) => {
    const lang = useEwogLanguage();
    const { delaySeconds, randomJitterSeconds, joinImmediately, disconnectOnLeave } = settings.use(POPOVER_SETTING_KEYS);
    const targetUserId = useVoiceFollowStore(s => s.targetUserId);
    const pendingChannelId = useVoiceFollowStore(s => s.pendingChannelId);
    const pendingAction = useVoiceFollowStore(s => s.pendingAction);
    const pendingAt = useVoiceFollowStore(s => s.pendingAt);
    const recentUserIds = useVoiceFollowStore(s => s.recentUserIds);

    const remainingMs = usePendingCountdown(pendingAt);

    const [idInput, setIdInput] = useState("");
    const [friendFilter, setFriendFilter] = useState("");
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: VIEWPORT_MARGIN });
    const panelRef = useRef<HTMLDivElement>(null);

    const targetUser = useStateFromStores(
        [UserStore],
        () => (targetUserId ? UserStore.getUser(targetUserId) : undefined),
        [targetUserId]
    );

    const targetChannelId = useStateFromStores(
        [VoiceStateStore],
        () => (targetUserId ? VoiceStateStore.getVoiceStateForUser(targetUserId)?.channelId ?? null : null),
        [targetUserId]
    );

    const targetChannelLabel = useStateFromStores(
        [ChannelStore, GuildStore],
        () => (targetChannelId ? formatChannelLocation(ChannelStore.getChannel(targetChannelId), lang) : ""),
        [targetChannelId, lang]
    );

    const pendingChannelLabel = useStateFromStores(
        [ChannelStore],
        () => (pendingChannelId ? formatShortChannelName(ChannelStore.getChannel(pendingChannelId), lang) : ""),
        [pendingChannelId, lang]
    );

    const friends = useStateFromStores<FriendPickEntry[]>(
        [RelationshipStore, VoiceStateStore, UserStore, ChannelStore, GuildStore].filter(isTruthy),
        () => collectFriendEntries(lang),
        [lang],
        areFriendEntriesEqual
    );

    const recentUsers = useStateFromStores(
        [UserStore],
        () => recentUserIds.map(id => {
            const user = UserStore.getUser(id);
            return {
                id,
                name: getUserDisplayName(user, id),
                avatarUrl: getUserAvatarUrl(user)
            };
        }),
        [recentUserIds],
        (a, b) => a.length === b.length && a.every((item, idx) => item.id === b[idx].id && item.name === b[idx].name && item.avatarUrl === b[idx].avatarUrl)
    );

    const updatePosition = useCallback(() => {
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const width = Math.min(PANEL_WIDTH, viewportW - VIEWPORT_MARGIN * 2);
        const height = panelRef.current?.offsetHeight ?? 480;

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
    }, [updatePosition, targetUserId, pendingAction, friends.length, recentUsers.length]);

    useEffect(() => {
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (panelRef.current?.contains(target)) return;
            if (target.closest(`.${cl("pill")}`)) return;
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

    const handleFollowById = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const parsedId = parseUserIdInput(idInput);
        if (!parsedId) {
            showToast({
                text: t(
                    "Enter a valid Discord User ID or mention.",
                    "Geçerli bir Discord Kullanıcı Kimliği (ID) veya etiket gir."
                ),
                variant: "critical"
            });
            return;
        }
        if (startFollowing(parsedId)) {
            setIdInput("");
        }
    };

    const normalizedFilter = friendFilter.trim().toLowerCase();
    const visibleFriends = normalizedFilter
        ? friends.filter(
            entry =>
                entry.displayName.toLowerCase().includes(normalizedFilter) ||
                entry.username.toLowerCase().includes(normalizedFilter) ||
                entry.channelLabel.toLowerCase().includes(normalizedFilter)
        )
        : friends;

    const friendsInVoiceCount = friends.reduce((count, entry) => (entry.channelId !== null ? count + 1 : count), 0);
    const targetAvatarUrl = getUserAvatarUrl(targetUser);
    const targetName = targetUserId ? getUserDisplayName(targetUser, targetUserId) : "";

    const pendingCountdownText = remainingMs !== null ? formatSeconds(remainingMs / 1000, lang) : "";
    const panelStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    return ReactDOM.createPortal(
        <div
            ref={panelRef}
            className={cl("popover")}
            style={panelStyle}
            role="dialog"
            aria-label={t("Voice Follow", "Ses Takipçisi", lang)}
        >
            <div className={cl("popover-header")}>
                <div className={cl("title-group")}>
                    <span className={cl("title-icon")} aria-hidden="true">
                        <TargetIcon width={15} height={15} />
                    </span>
                    <span className={cl("popover-title")}>{t("Voice Follow", "Ses Takipçisi", lang)}</span>
                    {targetUserId ? (
                        <span className={cl("status-chip")}>{t("Active", "Aktif", lang)}</span>
                    ) : null}
                </div>
                <button
                    type="button"
                    className={cl("icon-close")}
                    onClick={onClose}
                    aria-label={t("Close", "Kapat", lang)}
                    title={t("Close (Esc)", "Kapat (Esc)", lang)}
                >
                    <CloseIcon size={14} />
                </button>
            </div>

            {targetUserId ? (
                <div className={cl("banner")}>
                    <div className={cl("banner-top")}>
                        {targetAvatarUrl ? (
                            <img className={cl("banner-avatar")} src={targetAvatarUrl} alt="" />
                        ) : (
                            <span className={cl("banner-avatar-fallback")} aria-hidden="true">
                                <TargetIcon width={18} height={18} />
                            </span>
                        )}
                        <div className={cl("banner-info")}>
                            <span className={cl("banner-name")}>{targetName}</span>
                            <span className={cl("banner-channel", { "in-voice": targetChannelId !== null })}>
                                {targetChannelId !== null
                                    ? `🔊 ${targetChannelLabel}`
                                    : t("Not in voice yet", "Henüz seste değil", lang)}
                            </span>
                        </div>
                    </div>

                    {pendingAction !== null && remainingMs !== null ? (
                        <div className={cl("pending-row")}>
                            <span className={cl("pending-dot")} aria-hidden="true" />
                            <span>
                                {pendingAction === "join"
                                    ? t(
                                        `Joining ${pendingChannelLabel} in ${pendingCountdownText}...`,
                                        `${pendingChannelLabel} kanalına ${pendingCountdownText} içinde giriliyor...`,
                                        lang
                                    )
                                    : t(
                                        `Disconnecting in ${pendingCountdownText}...`,
                                        `${pendingCountdownText} içinde sesten çıkılıyor...`,
                                        lang
                                    )}
                            </span>
                        </div>
                    ) : null}

                    <Button
                        size="small"
                        variant="dangerPrimary"
                        className={cl("stop-btn")}
                        onClick={() => stopFollowing("manual")}
                    >
                        {t("Stop Following", "Takibi Durdur", lang)}
                    </Button>
                </div>
            ) : null}

            <div className={cl("popover-body")}>
                <div className={cl("section")}>
                    <div className={cl("section-label")}>
                        {t("Follow by User ID", "Kullanıcı Kimliği (ID) ile Takip Et", lang)}
                    </div>
                    <form className={cl("id-form")} onSubmit={handleFollowById}>
                        <div className={cl("id-input-wrap")}>
                            <TextInput
                                value={idInput}
                                onChange={setIdInput}
                                placeholder={t("User ID or <@id>", "Kullanıcı ID veya <@id>", lang)}
                                aria-label={t("User ID or mention", "Kullanıcı ID veya etiket", lang)}
                            />
                        </div>
                        <Button type="submit" size="small" variant="primary">
                            {t("Follow", "Takip Et", lang)}
                        </Button>
                    </form>
                </div>

                {recentUsers.length > 0 ? (
                    <div className={cl("section")}>
                        <div className={cl("section-label")}>
                            {t("Recent", "Son Takip Edilenler", lang)}
                        </div>
                        <div className={cl("recent-row")}>
                            {recentUsers.map(item => {
                                const isActive = targetUserId === item.id;
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={cl("recent-chip", { active: isActive })}
                                        onClick={() => toggleFollowUser(item.id)}
                                        aria-pressed={isActive}
                                    >
                                        {item.avatarUrl ? (
                                            <img className={cl("recent-avatar")} src={item.avatarUrl} alt="" />
                                        ) : null}
                                        <span className={cl("recent-name")}>{item.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ) : null}

                <div className={cl("section")}>
                    <div className={cl("section-row")}>
                        <span className={cl("section-label")}>
                            {t("Friends", "Arkadaşlar", lang)}
                        </span>
                        <span className={cl("section-value")}>
                            {friendsInVoiceCount > 0
                                ? t(`${friendsInVoiceCount} in voice`, `${friendsInVoiceCount} kişi seste`, lang)
                                : t(`${friends.length} total`, `${friends.length} kişi`, lang)}
                        </span>
                    </div>

                    {friends.length > 5 ? (
                        <TextInput
                            value={friendFilter}
                            onChange={setFriendFilter}
                            placeholder={t("Filter friends...", "Arkadaş ara...", lang)}
                            aria-label={t("Filter friends", "Arkadaş ara", lang)}
                        />
                    ) : null}

                    {visibleFriends.length > 0 ? (
                        <div className={cl("friend-list")}>
                            {visibleFriends.map(entry => {
                                const isActive = targetUserId === entry.userId;
                                const inVoice = entry.channelId !== null;
                                return (
                                    <button
                                        key={entry.userId}
                                        type="button"
                                        className={cl("friend-row", { "in-voice": inVoice, active: isActive })}
                                        onClick={() => toggleFollowUser(entry.userId)}
                                        aria-pressed={isActive}
                                    >
                                        <img className={cl("friend-avatar")} src={entry.avatarUrl} alt="" />
                                        <span className={cl("friend-meta")}>
                                            <span className={cl("friend-name")}>{entry.displayName}</span>
                                            <span className={cl("friend-sub")}>
                                                {inVoice
                                                    ? entry.channelLabel
                                                    : `@${entry.username}`}
                                            </span>
                                        </span>
                                        {isActive ? (
                                            <span className={cl("following-tag")}>
                                                {t("Following", "Takipte", lang)}
                                            </span>
                                        ) : inVoice ? (
                                            <span className={cl("voice-badge")} aria-label={t("In voice", "Seste", lang)}>
                                                🔊
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className={cl("empty-hint")}>
                            {friends.length === 0
                                ? t("No cached friends found. Enter a User ID above or right-click any user.", "Önbellekte arkadaş bulunamadı. Yukarıdan ID gir veya herhangi bir kullanıcıya sağ tıkla.", lang)
                                : t("No friends match your filter.", "Aramanla eşleşen arkadaş bulunamadı.", lang)}
                        </div>
                    )}
                </div>

                <div className={cl("section")}>
                    <div className={cl("section-label")}>
                        {t("Quick Controls", "Hızlı Ayarlar", lang)}
                    </div>
                    <div className={cl("controls-box")}>
                        <div className={cl("preset-block")}>
                            <div className={cl("section-row")}>
                                <span className={cl("toggle-label")}>{t("Follow Delay", "Takip Gecikmesi", lang)}</span>
                                <span className={cl("section-value")}>{formatSeconds(delaySeconds, lang)}</span>
                            </div>
                            <div className={cl("preset-grid")} role="group" aria-label={t("Follow Delay", "Takip Gecikmesi", lang)}>
                                {DELAY_PRESETS.map(sec => {
                                    const active = Math.abs(delaySeconds - sec) < 0.05;
                                    return (
                                        <button
                                            key={sec}
                                            type="button"
                                            className={cl("preset-pill", { active })}
                                            onClick={() => {
                                                settings.store.delaySeconds = sec;
                                            }}
                                            aria-pressed={active}
                                        >
                                            {`${sec}s`}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className={cl("preset-block")}>
                            <div className={cl("section-row")}>
                                <span className={cl("toggle-label")}>{t("Random Jitter", "Rastgele Sapma", lang)}</span>
                                <span className={cl("section-value")}>
                                    {randomJitterSeconds > 0
                                        ? `+0..${formatSeconds(randomJitterSeconds, lang)}`
                                        : t("Off", "Kapalı", lang)}
                                </span>
                            </div>
                            <div className={cl("preset-grid", "jitter-grid")} role="group" aria-label={t("Random Jitter", "Rastgele Sapma", lang)}>
                                {JITTER_PRESETS.map(sec => {
                                    const active = Math.abs(randomJitterSeconds - sec) < 0.05;
                                    return (
                                        <button
                                            key={sec}
                                            type="button"
                                            className={cl("preset-pill", { active })}
                                            onClick={() => {
                                                settings.store.randomJitterSeconds = sec;
                                            }}
                                            aria-pressed={active}
                                        >
                                            {`${sec}s`}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className={cl("toggle-row")}>
                            <span className={cl("toggle-label")}>
                                {t("Disconnect when they leave", "Sesten çıkınca ben de çık", lang)}
                            </span>
                            <Switch
                                checked={disconnectOnLeave}
                                onChange={checked => {
                                    settings.store.disconnectOnLeave = checked;
                                }}
                            />
                        </div>

                        <div className={cl("toggle-row")}>
                            <span className={cl("toggle-label")}>
                                {t("Join immediately", "Hemen katıl", lang)}
                            </span>
                            <Switch
                                checked={joinImmediately}
                                onChange={checked => {
                                    settings.store.joinImmediately = checked;
                                }}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}, { noop: true });

function VoiceFollowHeaderButtonInner() {
    const lang = useEwogLanguage();
    const targetUserId = useVoiceFollowStore(s => s.targetUserId);
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const idleButtonRef = useRef<HTMLButtonElement>(null);

    const targetUser = useStateFromStores(
        [UserStore],
        () => (targetUserId ? UserStore.getUser(targetUserId) : undefined),
        [targetUserId]
    );

    const targetInVoice = useStateFromStores(
        [VoiceStateStore],
        () => (targetUserId ? VoiceStateStore.getVoiceStateForUser(targetUserId)?.channelId != null : false),
        [targetUserId]
    );

    const handleToggle = useCallback((event: ReactMouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const rect =
            containerRef.current?.getBoundingClientRect() ??
            idleButtonRef.current?.getBoundingClientRect() ??
            event.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(prev => !prev);
    }, []);

    const handleStopClick = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        stopFollowing("manual");
    }, []);

    const handleClose = useCallback(() => {
        setOpen(false);
    }, []);

    if (!targetUserId) {
        const idleTooltip = open ? null : t("Voice Follow", "Ses Takipçisi", lang);
        return (
            <>
                <Tooltip text={idleTooltip ?? ""} position="bottom" shouldShow={idleTooltip !== null}>
                    {tooltipProps => (
                        <button
                            {...tooltipProps}
                            ref={idleButtonRef}
                            type="button"
                            className={cl("pill", "idle", { open })}
                            onClick={handleToggle}
                            onContextMenu={handleToggle}
                            aria-expanded={open}
                            aria-haspopup="dialog"
                            aria-label={t("Voice Follow", "Ses Takipçisi", lang)}
                        >
                            <TargetIcon width={15} height={15} />
                        </button>
                    )}
                </Tooltip>
                {open ? <VoiceFollowPopover anchorRect={anchorRect} onClose={handleClose} /> : null}
            </>
        );
    }

    const displayName = getUserDisplayName(targetUser, targetUserId);
    const avatarUrl = getUserAvatarUrl(targetUser);
    const activeTooltip = open
        ? null
        : t(`Following ${displayName} in voice`, `${displayName} seste takip ediliyor`, lang);

    return (
        <>
            <div ref={containerRef} className={cl("pill", "active", { open })}>
                <Tooltip text={activeTooltip ?? ""} position="bottom" shouldShow={activeTooltip !== null}>
                    {tooltipProps => (
                        <button
                            {...tooltipProps}
                            type="button"
                            className={cl("pill-main")}
                            onClick={handleToggle}
                            onContextMenu={handleToggle}
                            aria-expanded={open}
                            aria-haspopup="dialog"
                            aria-label={t(`Voice Follow: ${displayName}`, `Ses Takipçisi: ${displayName}`, lang)}
                        >
                            <span className={cl("pill-avatar-wrap")} aria-hidden="true">
                                {avatarUrl ? (
                                    <img className={cl("pill-avatar")} src={avatarUrl} alt="" />
                                ) : (
                                    <TargetIcon width={14} height={14} />
                                )}
                                {targetInVoice ? <span className={cl("pill-live-dot")} /> : null}
                            </span>
                            <span className={cl("pill-name")}>{displayName}</span>
                        </button>
                    )}
                </Tooltip>
                <Tooltip text={t("Stop Following", "Takibi Durdur", lang)} position="bottom">
                    {stopTooltipProps => (
                        <button
                            {...stopTooltipProps}
                            type="button"
                            className={cl("pill-stop")}
                            onClick={handleStopClick}
                            aria-label={t("Stop Following", "Takibi Durdur", lang)}
                        >
                            <CloseIcon size={10} />
                        </button>
                    )}
                </Tooltip>
            </div>
            {open ? <VoiceFollowPopover anchorRect={anchorRect} onClose={handleClose} /> : null}
        </>
    );
}

const VoiceFollowHeaderButton = ErrorBoundary.wrap(VoiceFollowHeaderButtonInner, { noop: true });

function SettingsAboutInner() {
    const lang = useEwogLanguage();
    const { delaySeconds, randomJitterSeconds, disconnectOnLeave } = settings.use(SETTINGS_SUMMARY_KEYS);
    const targetUserId = useVoiceFollowStore(s => s.targetUserId);
    const [idInput, setIdInput] = useState("");

    const targetUser = useStateFromStores(
        [UserStore],
        () => (targetUserId ? UserStore.getUser(targetUserId) : undefined),
        [targetUserId]
    );

    const targetChannelId = useStateFromStores(
        [VoiceStateStore],
        () => (targetUserId ? VoiceStateStore.getVoiceStateForUser(targetUserId)?.channelId ?? null : null),
        [targetUserId]
    );

    const targetChannelLabel = useStateFromStores(
        [ChannelStore, GuildStore],
        () => (targetChannelId ? formatChannelLocation(ChannelStore.getChannel(targetChannelId), lang) : ""),
        [targetChannelId, lang]
    );

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const parsed = parseUserIdInput(idInput);
        if (!parsed) {
            showToast({
                text: t(
                    "Enter a valid Discord User ID or mention.",
                    "Geçerli bir Discord Kullanıcı Kimliği (ID) veya etiket gir.",
                    lang
                ),
                variant: "critical"
            });
            return;
        }
        if (startFollowing(parsed)) {
            setIdInput("");
        }
    };

    const avatarUrl = getUserAvatarUrl(targetUser);
    const displayName = targetUserId ? getUserDisplayName(targetUser, targetUserId) : "";

    return (
        <div className={cl("settings-card")}>
            <div className={cl("settings-header")}>
                <div>
                    <div className={cl("settings-title")}>
                        {t("Voice Follow Status", "Ses Takipçisi Durumu", lang)}
                    </div>
                    <div className={cl("settings-sub")}>
                        {t(
                            "Right-click any user and choose Follow in Voice, or use the target button in the top header bar.",
                            "Herhangi bir kullanıcıya sağ tıklayıp Seste Takip Et seçeneğini seç veya üst çubuktaki hedef düğmesini kullan.",
                            lang
                        )}
                    </div>
                </div>
            </div>

            {targetUserId ? (
                <div className={cl("settings-target")}>
                    <div className={cl("settings-target-info")}>
                        {avatarUrl ? (
                            <img className={cl("banner-avatar")} src={avatarUrl} alt="" />
                        ) : (
                            <span className={cl("banner-avatar-fallback")} aria-hidden="true">
                                <TargetIcon width={16} height={16} />
                            </span>
                        )}
                        <div className={cl("banner-info")}>
                            <span className={cl("banner-name")}>{displayName}</span>
                            <span className={cl("banner-channel", { "in-voice": targetChannelId !== null })}>
                                {targetChannelId !== null
                                    ? `🔊 ${targetChannelLabel}`
                                    : t("Not in voice yet", "Henüz seste değil", lang)}
                            </span>
                        </div>
                    </div>
                    <Button size="small" variant="dangerPrimary" onClick={() => stopFollowing("manual")}>
                        {t("Stop Following", "Takibi Durdur", lang)}
                    </Button>
                </div>
            ) : (
                <div className={cl("settings-sub")}>
                    {t(
                        `Not following anyone right now. Current delay: ${formatSeconds(delaySeconds, lang)}${randomJitterSeconds > 0 ? ` (+0..${formatSeconds(randomJitterSeconds, lang)})` : ""}${disconnectOnLeave ? " · Disconnect on leave enabled." : "."}`,
                        `Şu anda kimse takip edilmiyor. Mevcut gecikme: ${formatSeconds(delaySeconds, lang)}${randomJitterSeconds > 0 ? ` (+0..${formatSeconds(randomJitterSeconds, lang)})` : ""}${disconnectOnLeave ? " · Sesten çıkınca ayrılma açık." : "."}`,
                        lang
                    )}
                </div>
            )}

            <form className={cl("id-form")} onSubmit={handleSubmit}>
                <div className={cl("id-input-wrap")}>
                    <TextInput
                        value={idInput}
                        onChange={setIdInput}
                        placeholder={t("Follow by User ID or <@id>", "Kullanıcı ID veya <@id> ile takip et", lang)}
                    />
                </div>
                <Button type="submit" size="small" variant="primary">
                    {t("Follow", "Takip Et", lang)}
                </Button>
            </form>
        </div>
    );
}

const SettingsAbout = ErrorBoundary.wrap(SettingsAboutInner, { noop: true });

export default definePlugin({
    name: "VoiceFollow",
    description: "Automatically follows a chosen Discord user across voice channels by right-click or User ID, with customizable delay, random jitter, and leave behavior.",
    tags: ["Voice", "Friends", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,
    settingsAboutComponent: SettingsAbout,

    headerBarButton: {
        icon: TargetIcon,
        render: () => <VoiceFollowHeaderButton />,
        priority: 7
    },

    contextMenus: {
        "user-context"(children, { user }: { user?: User; }) {
            if (!user) return;
            const myId = UserStore.getCurrentUser()?.id;
            if (!myId || user.id === myId) return;

            const isFollowing = useVoiceFollowStore.getState().targetUserId === user.id;

            children.push(
                <Menu.MenuCheckboxItem
                    id="vc-voicefollow-toggle"
                    label={t("Follow in Voice", "Seste Takip Et")}
                    checked={isFollowing}
                    action={() => toggleFollowUser(user.id)}
                />
            );
        }
    },

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates?: VoiceStateUpdateEntry[]; }) {
            if (!pluginRunning || !Array.isArray(voiceStates) || voiceStates.length === 0) return;

            const targetId = useVoiceFollowStore.getState().targetUserId;
            if (!targetId) return;

            const myId = UserStore?.getCurrentUser?.()?.id;

            for (let i = 0; i < voiceStates.length; i++) {
                const state = voiceStates[i];
                if (state.userId === targetId) {
                    const nextChannelId = state.channelId ?? null;
                    if (nextChannelId === lastTargetChannelId) continue;

                    lastTargetChannelId = nextChannelId;
                    scheduleFollowMove(targetId, nextChannelId);
                    continue;
                }

                if (myId && state.userId === myId) {
                    const myNextChannel = state.channelId ?? null;
                    lastMyChannelId = myNextChannel;
                    if (Date.now() < programmaticDisconnectUntil) continue;
                    if (myNextChannel === null && settings.plain.stopOnManualDisconnect) continue;

                    const targetChannelId = VoiceStateStore.getVoiceStateForUser(targetId)?.channelId ?? null;
                    if (targetChannelId !== null && myNextChannel !== targetChannelId) {
                        scheduleFollowMove(targetId, targetChannelId, 350, myNextChannel);
                    }
                }
            }
        },

        VOICE_CHANNEL_SELECT({ channelId, currentVoiceChannelId }: { channelId?: string | null; currentVoiceChannelId?: string | null; }) {
            if (!pluginRunning) return;

            const nextChannelId = channelId ?? null;
            const wasInVoice = (currentVoiceChannelId ?? lastMyChannelId) !== null;
            lastMyChannelId = nextChannelId;

            const targetId = useVoiceFollowStore.getState().targetUserId;
            if (!targetId) return;
            if (Date.now() < programmaticDisconnectUntil) return;

            if (nextChannelId === null && wasInVoice && settings.plain.stopOnManualDisconnect) {
                stopFollowing("manual-disconnect");
                return;
            }

            const targetChannelId = VoiceStateStore.getVoiceStateForUser(targetId)?.channelId ?? null;
            if (targetChannelId !== null && nextChannelId !== targetChannelId) {
                scheduleFollowMove(targetId, targetChannelId, 350, nextChannelId);
            }
        }
    },

    start() {
        pluginRunning = true;
        lastMyChannelId = getMyVoiceChannelId();
        lastTargetChannelId = undefined;
        lastDeniedChannelId = null;
        moveTimestamps = [];
        programmaticDisconnectUntil = 0;
        lastRateLimitToastAt = 0;
        void loadRecentUsers();
    },

    stop() {
        pluginRunning = false;
        clearPendingTimer();
        lastTargetChannelId = undefined;
        lastMyChannelId = null;
        lastDeniedChannelId = null;
        moveTimestamps = [];
        programmaticDisconnectUntil = 0;
        lastRateLimitToastAt = 0;
        (globalThis as GlobalWithVoiceFollow).__ewogVoiceFollowBypassUntil = undefined;
        useVoiceFollowStore.setState({
            targetUserId: null,
            pendingChannelId: null,
            pendingAction: null,
            pendingAt: null,
            recentUserIds: []
        });
    }
});
