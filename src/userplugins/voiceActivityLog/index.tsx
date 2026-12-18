import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { VoiceState } from "@ewog/discord-types";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey, useLock } from "@userplugins/privacyLock/state";
import { ROUTE as INBOX_ROUTE } from "@userplugins/reportsHub/store";
import { requestInboxView } from "@userplugins/reportsHub/viewMeta";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import {
    Alerts,
    ChannelStore,
    GuildMemberStore,
    GuildStore,
    NavigationRouter,
    ReactDOM,
    RTCConnectionStore,
    SelectedChannelStore,
    showToast,
    Tooltip,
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
import type { CSSProperties, MouseEvent as ReactMouseEvent, RefObject } from "react";

import {
    appendVoiceEvent,
    clearChannelEventsSince,
    clearChannelThread,
    flushVoiceLogs,
    formatEventAsText,
    loadVoiceLogs,
    matchesEventFilter,
    pruneOldVoiceLogs,
    resetLoadState,
    resetTrollTracker,
    setRetentionDays,
    useVoiceLog,
    type VoiceEventKind,
    type VoiceFilterKind,
    type VoiceLogEvent
} from "./store";
import { FILTER_CHIPS, VoiceLogEventRow, VoiceLogView } from "./VoiceLogView";

export { VoiceLogView };

const cl = classNameFactory("vc-esesgunlugu-");

const settings = definePluginSettings({
    trackScope: {
        type: OptionType.SELECT,
        description: "Choose which voice channels to record.",
        options: [
            { label: "Only my current voice channel (Recommended)", value: "current", default: true },
            { label: "All visible voice channels", value: "all" }
        ]
    },
    logJoinLeave: {
        type: OptionType.BOOLEAN,
        description: "Record voice channel joins, leaves, and channel switches.",
        default: true
    },
    logMuteDeaf: {
        type: OptionType.BOOLEAN,
        description: "Record microphone mute and deafen changes.",
        default: true
    },
    logCameraStream: {
        type: OptionType.BOOLEAN,
        description: "Record camera and screen share (stream) changes.",
        default: true
    },
    trollThreshold: {
        type: OptionType.SELECT,
        description: "Rapid join/leave (troll) alert threshold within 60 seconds.",
        options: [
            { label: "3 actions (Recommended)", value: 3, default: true },
            { label: "4 actions", value: 4 },
            { label: "5 actions", value: 5 }
        ]
    },
    showTopLeftButton: {
        type: OptionType.BOOLEAN,
        description: "Show the live 'Voice Log' button in the top bar while in voice.",
        default: true
    },
    retentionDays: {
        type: OptionType.SELECT,
        description: "Automatically remove voice log entries older than this duration so old days/months do not pile up.",
        options: [
            { label: "1 day", value: 1 },
            { label: "3 days", value: 3 },
            { label: "7 days (Recommended)", value: 7, default: true },
            { label: "30 days", value: 30 },
            { label: "Keep forever (manual clear)", value: 0 }
        ],
        onChange: value => {
            pruneOldVoiceLogs(typeof value === "number" ? value : 7);
        }
    },
    drawerDefaultScope: {
        type: OptionType.SELECT,
        description: "Default time range shown in the live top-bar Voice Log drawer.",
        options: [
            { label: "Current voice session only (Recommended)", value: "session", default: true },
            { label: "All saved history for this channel", value: "all" }
        ]
    }
});

const HEADER_BTN_KEYS: ["showTopLeftButton", "drawerDefaultScope"] = ["showTopLeftButton", "drawerDefaultScope"];
const EMPTY_EVENTS: VoiceLogEvent[] = [];
const DRAWER_WIDTH = 520;
const VIEWPORT_MARGIN = 12;

interface TrackedVoiceState {
    channelId: string | null;
    selfMute: boolean;
    mute: boolean;
    selfDeaf: boolean;
    deaf: boolean;
    selfVideo: boolean;
    selfStream: boolean;
}

const MAX_PREV_STATES = 1000;
const prevStates = new Map<string, TrackedVoiceState>();

function setPrevState(userId: string, state: TrackedVoiceState) {
    if (prevStates.has(userId)) prevStates.delete(userId);
    prevStates.set(userId, state);
    while (prevStates.size > MAX_PREV_STATES) {
        const oldestKey = prevStates.keys().next().value;
        if (oldestKey === undefined) break;
        prevStates.delete(oldestKey);
    }
}

let myJoinedAt = 0;
let myCurrentChannelId: string | null = null;
const sessionListeners = new Set<() => void>();
const RETENTION_PRUNE_INTERVAL_MS = 30 * 60 * 1000;
let retentionPruneTimer: ReturnType<typeof setInterval> | null = null;

function setMySession(channelId: string | null, joinedAt: number) {
    myCurrentChannelId = channelId;
    myJoinedAt = joinedAt;
    for (const listener of sessionListeners) listener();
}

function toTrackedState(state: VoiceState): TrackedVoiceState {
    return {
        channelId: state.channelId ?? null,
        selfMute: Boolean(state.selfMute),
        mute: Boolean(state.mute),
        selfDeaf: Boolean(state.selfDeaf),
        deaf: Boolean(state.deaf),
        selfVideo: Boolean(state.selfVideo),
        selfStream: Boolean(state.selfStream)
    };
}

function seedChannelStates(channelId: string, excludeUserId?: string) {
    const states = VoiceStateStore.getVoiceStatesForChannel(channelId);
    if (!states) return;
    for (const state of Object.values(states)) {
        if (!state?.userId || state.userId === excludeUserId) continue;
        setPrevState(state.userId, toTrackedState(state));
    }
}

function seedFromVoiceStateStore() {
    prevStates.clear();
    const activeChannelId = SelectedChannelStore.getVoiceChannelId() ?? RTCConnectionStore.getChannelId() ?? null;
    if (activeChannelId !== myCurrentChannelId || (activeChannelId && myJoinedAt === 0) || (!activeChannelId && myJoinedAt !== 0)) {
        setMySession(activeChannelId, activeChannelId ? Date.now() : 0);
    }

    // In default "current" scope, only seed the connected voice channel (avoids scanning every guild on startup)
    if (settings.store.trackScope !== "all") {
        if (myCurrentChannelId) seedChannelStates(myCurrentChannelId);
        return;
    }

    const all = VoiceStateStore.getAllVoiceStates();
    if (!all) return;
    for (const guildStates of Object.values(all)) {
        if (!guildStates) continue;
        for (const state of Object.values(guildStates)) {
            if (!state?.userId || !state.channelId) continue;
            setPrevState(state.userId, toTrackedState(state));
        }
    }
}

function resolveChannelMeta(channelId: string, fallbackGuildId?: string) {
    const channel = ChannelStore.getChannel(channelId);
    const guildId = channel?.guild_id || fallbackGuildId || undefined;
    const guild = guildId ? GuildStore.getGuild(guildId) : undefined;

    let channelName = channel?.name?.trim() || "";
    if (!channelName && channel?.recipients?.length) {
        const names = channel.recipients
            .map(id => {
                const u = UserStore.getUser(id);
                return u?.globalName || u?.username;
            })
            .filter((name): name is string => Boolean(name));
        if (names.length > 0) channelName = names.join(", ");
    }
    if (!channelName) channelName = guildId ? t("Voice Channel", "Sesli Kanal") : t("Private Call", "Özel Arama");

    const guildName = guild?.name || (channel?.recipients && channel.recipients.length > 1 ? t("Group Call", "Grup Araması") : t("Private Call", "Özel Arama"));

    return { channelName, guildId, guildName };
}

function resolveUserMeta(userId: string, guildId?: string) {
    const user = UserStore.getUser(userId);
    const nick = guildId ? GuildMemberStore.getNick(guildId, userId) : undefined;
    const displayName = nick || user?.globalName || user?.username || t(`User ${userId}`, `Kullanıcı ${userId}`);
    const username = user?.username || userId;
    const avatarUrl = user?.getAvatarURL(guildId, 64, false);
    return { displayName, username, avatarUrl };
}

function shouldTrackChannel(channelId: string | null, myChannelId: string | null, fallbackGuildId?: string): boolean {
    if (!channelId) return false;
    if (settings.store.trackScope !== "all" && channelId !== myChannelId) return false;
    const channel = ChannelStore.getChannel(channelId);
    const guildId = channel?.guild_id || fallbackGuildId || undefined;
    if (isHiddenChannel(channelId) || isHiddenGuild(guildId)) return false;
    return true;
}

function recordVoiceEvent(
    channelId: string,
    userId: string,
    kind: VoiceEventKind,
    now: number,
    fallbackGuildId?: string,
    detail?: string
) {
    const { channelName, guildId, guildName } = resolveChannelMeta(channelId, fallbackGuildId);
    const { displayName, username, avatarUrl } = resolveUserMeta(userId, guildId);

    appendVoiceEvent(
        {
            time: now,
            channelId,
            channelName,
            guildId,
            guildName,
            userId,
            username,
            displayName,
            avatarUrl,
            kind,
            detail
        },
        {
            trollThreshold: Number(settings.store.trollThreshold) || 3
        }
    );
}

function handleVoiceStateUpdates({ voiceStates }: { voiceStates: VoiceState[]; }) {
    if (!Array.isArray(voiceStates) || voiceStates.length === 0) return;

    const myId = UserStore.getCurrentUser()?.id;
    let myChannelId = SelectedChannelStore.getVoiceChannelId() ?? RTCConnectionStore.getChannelId() ?? myCurrentChannelId;
    const trackAll = settings.store.trackScope === "all";
    const hasSelfUpdate = Boolean(myId && voiceStates.some(s => s?.userId === myId));
    // Skip all background guild voice traffic when not in voice and tracking only current channel
    if (!trackAll && !myChannelId && !hasSelfUpdate) return;

    const now = Date.now();
    let suppressInitialJoinBurst = now - myJoinedAt < 1500;

    for (const state of voiceStates) {
        const userId = state?.userId;
        if (!userId) continue;

        const prev = prevStates.get(userId);
        const prevChannelId = prev ? prev.channelId : (state.oldChannelId ?? null);
        const nextChannelId = state.channelId ?? null;

        if (userId === myId && prevChannelId !== nextChannelId) {
            if (nextChannelId && nextChannelId !== myCurrentChannelId && !trackAll) {
                const myPrev = prevStates.get(myId);
                prevStates.clear();
                if (myPrev) prevStates.set(myId, myPrev);
                seedChannelStates(nextChannelId, myId);
            }
            if (!nextChannelId || nextChannelId !== myCurrentChannelId || myJoinedAt === 0) {
                setMySession(nextChannelId, nextChannelId ? now : 0);
            }
            if (nextChannelId) {
                myChannelId = nextChannelId;
                suppressInitialJoinBurst = true;
            }
        }

        if (!trackAll && prevChannelId !== myChannelId && nextChannelId !== myChannelId) {
            continue;
        }

        const next = toTrackedState(state);

        if (isHiddenUser(userId)) {
            if (nextChannelId) setPrevState(userId, next);
            else prevStates.delete(userId);
            continue;
        }

        if (prevChannelId !== nextChannelId) {
            if (settings.store.logJoinLeave) {
                if (prevChannelId && nextChannelId) {
                    const oldMeta = resolveChannelMeta(prevChannelId, state.guildId);
                    const newMeta = resolveChannelMeta(nextChannelId, state.guildId);
                    const moveDetail = `${oldMeta.channelName} → ${newMeta.channelName}`;

                    if (shouldTrackChannel(prevChannelId, myChannelId, state.guildId)) {
                        recordVoiceEvent(prevChannelId, userId, "move", now, state.guildId, moveDetail);
                    }
                    if (shouldTrackChannel(nextChannelId, myChannelId, state.guildId)) {
                        recordVoiceEvent(nextChannelId, userId, "move", now, state.guildId, moveDetail);
                    }
                } else if (!prevChannelId && nextChannelId) {
                    const isBurstSync = suppressInitialJoinBurst && !prev && userId !== myId && nextChannelId === myChannelId;
                    if (!isBurstSync && shouldTrackChannel(nextChannelId, myChannelId, state.guildId)) {
                        recordVoiceEvent(nextChannelId, userId, "join", now, state.guildId);
                    }
                } else if (prevChannelId && !nextChannelId) {
                    if (shouldTrackChannel(prevChannelId, myChannelId, state.guildId)) {
                        recordVoiceEvent(prevChannelId, userId, "leave", now, state.guildId);
                    }
                }
            }
        } else if (prev && nextChannelId && shouldTrackChannel(nextChannelId, myChannelId, state.guildId)) {
            if (settings.store.logMuteDeaf) {
                if (next.selfMute !== prev.selfMute) {
                    recordVoiceEvent(nextChannelId, userId, next.selfMute ? "selfMute" : "selfUnmute", now, state.guildId);
                }
                if (next.mute !== prev.mute) {
                    recordVoiceEvent(nextChannelId, userId, next.mute ? "serverMute" : "serverUnmute", now, state.guildId);
                }
                if (next.selfDeaf !== prev.selfDeaf) {
                    recordVoiceEvent(nextChannelId, userId, next.selfDeaf ? "selfDeaf" : "selfUndeaf", now, state.guildId);
                }
                if (next.deaf !== prev.deaf) {
                    recordVoiceEvent(nextChannelId, userId, next.deaf ? "serverDeaf" : "serverUndeaf", now, state.guildId);
                }
            }

            if (settings.store.logCameraStream) {
                if (next.selfVideo !== prev.selfVideo) {
                    recordVoiceEvent(nextChannelId, userId, next.selfVideo ? "videoOn" : "videoOff", now, state.guildId);
                }
                if (next.selfStream !== prev.selfStream) {
                    recordVoiceEvent(nextChannelId, userId, next.selfStream ? "streamOn" : "streamOff", now, state.guildId);
                }
            }
        }

        if (nextChannelId) setPrevState(userId, next);
        else prevStates.delete(userId);
    }
}

function VoiceLogIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" strokeWidth="1.9" />
            <path
                d="M6 10.5a6 6 0 0 0 12 0M12 16.5V21M8.5 21h7"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

type DrawerScope = "session" | "all";

interface VoiceLogDrawerProps {
    channelName: string;
    guildName: string;
    totalVisibleCount: number;
    allHistoryCount: number;
    trollCount: number;
    visibleEvents: VoiceLogEvent[];
    query: string;
    filter: VoiceFilterKind;
    scope: DrawerScope;
    anchorRect: DOMRect | null;
    buttonRef: RefObject<HTMLButtonElement | null>;
    onQueryChange: (value: string) => void;
    onFilterChange: (filter: VoiceFilterKind) => void;
    onScopeChange: (scope: DrawerScope) => void;
    onCopy: () => void;
    onOpenReports: () => void;
    onClear: () => void;
    onClose: () => void;
}

const VoiceLogDrawer = ErrorBoundary.wrap(({
    channelName,
    guildName,
    totalVisibleCount,
    allHistoryCount,
    trollCount,
    visibleEvents,
    query,
    filter,
    scope,
    anchorRect,
    buttonRef,
    onQueryChange,
    onFilterChange,
    onScopeChange,
    onCopy,
    onOpenReports,
    onClear,
    onClose
}: VoiceLogDrawerProps) => {
    const lang = useEwogLanguage();
    const drawerRef = useRef<HTMLElement | null>(null);
    const drawerFeedRef = useRef<HTMLDivElement | null>(null);
    const [coords, setCoords] = useState<{ top: number; left: number; }>({ top: 44, left: VIEWPORT_MARGIN });

    const updatePosition = useCallback(() => {
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        const width = Math.min(DRAWER_WIDTH, viewportW - VIEWPORT_MARGIN * 2);
        const height = drawerRef.current?.offsetHeight ?? 420;
        const rect = buttonRef.current?.getBoundingClientRect() ?? anchorRect;

        let left = viewportW - width - VIEWPORT_MARGIN;
        let top = 44;

        if (rect) {
            left = rect.right - width;
            top = rect.bottom + 8;
        }

        left = Math.max(VIEWPORT_MARGIN, Math.min(left, viewportW - width - VIEWPORT_MARGIN));
        if (top + height > viewportH - VIEWPORT_MARGIN) {
            top = Math.max(VIEWPORT_MARGIN, viewportH - height - VIEWPORT_MARGIN);
        }

        setCoords({ top, left });
    }, [anchorRect, buttonRef]);

    useLayoutEffect(() => {
        updatePosition();
    }, [updatePosition, visibleEvents.length]);

    // Escape & outside-click dismissal
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };
        const onPointerDown = (event: MouseEvent) => {
            const { target } = event;
            if (!(target instanceof Node)) return;
            if (drawerRef.current?.contains(target)) return;
            if (buttonRef.current?.contains(target)) return;
            onClose();
        };

        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("resize", updatePosition);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
            window.removeEventListener("resize", updatePosition);
        };
    }, [onClose, updatePosition, buttonRef]);

    // Auto-scroll drawer feed to latest event when opening or receiving new entries
    useEffect(() => {
        const el = drawerFeedRef.current;
        if (!el) return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        if (nearBottom || el.scrollTop === 0) {
            requestAnimationFrame(() => {
                el.scrollTop = el.scrollHeight;
            });
        }
    }, [visibleEvents.length]);

    const drawerStyle: CSSProperties = {
        top: `${coords.top}px`,
        left: `${coords.left}px`
    };

    return ReactDOM.createPortal(
        <section
            ref={drawerRef}
            className={cl("drawer")}
            style={drawerStyle}
            role="dialog"
            aria-label={t(`Voice Log — ${channelName}`, `Ses Günlüğü — ${channelName}`, lang)}
        >
            <header className={cl("drawer-header")}>
                <div className={cl("drawer-title-group")}>
                    <div className={cl("drawer-title")}>
                        <span className={cl("live-dot")} aria-hidden="true" />
                        <span className={cl("drawer-channel-name")}>🔊 {channelName}</span>
                        <span className={cl("count-pill")}>{totalVisibleCount}</span>
                    </div>
                    <span className={cl("drawer-guild")}>{guildName}</span>
                </div>

                <div className={cl("drawer-actions")}>
                    <button type="button" className={cl("mini-btn")} onClick={onCopy}>
                        {t("Copy", "Kopyala", lang)}
                    </button>
                    <button type="button" className={cl("mini-btn", "mini-btn-accent")} onClick={onOpenReports}>
                        {t("Open in Reports", "Raporlarda Aç", lang)}
                    </button>
                    <button
                        type="button"
                        className={cl("mini-btn", "mini-btn-danger")}
                        disabled={totalVisibleCount === 0}
                        onClick={onClear}
                    >
                        {t("Clear", "Temizle", lang)}
                    </button>
                    <button
                        type="button"
                        className={cl("close-btn")}
                        onClick={onClose}
                        aria-label={t("Close", "Kapat", lang)}
                    >
                        ×
                    </button>
                </div>
            </header>

            <div className={cl("drawer-controls")}>
                <input
                    type="search"
                    className={cl("search-input")}
                    value={query}
                    onChange={e => onQueryChange(e.target.value)}
                    placeholder={t("Search name, @username, or ID...", "İsim, @kullanıcı veya ID ara...", lang)}
                    aria-label={t("Search voice log", "Ses günlüğünde ara", lang)}
                />

                <div className={cl("chips")} role="tablist" aria-label={t("Live log filter", "Canlı günlük filtresi", lang)}>
                    <button
                        type="button"
                        className={cl("chip", scope === "session" && "chip-active")}
                        onClick={() => onScopeChange(scope === "session" ? "all" : "session")}
                        title={
                            scope === "session"
                                ? t("Showing only events from this voice session. Click to view previous days.", "Yalnızca bu ses oturumundaki hareketler gösteriliyor. Önceki günleri görmek için tıkla.", lang)
                                : t("Showing all saved days for this channel. Click to show only this session.", "Bu kanalın kayıtlı tüm günleri gösteriliyor. Yalnızca bu oturum için tıkla.", lang)
                        }
                    >
                        {scope === "session"
                            ? t("This Session", "Bu Oturum", lang)
                            : t(`All Saved (${allHistoryCount})`, `Tüm Kayıtlar (${allHistoryCount})`, lang)}
                    </button>
                    {FILTER_CHIPS.map(chip => {
                        const active = filter === chip.id;
                        const isTrollChip = chip.id === "troll";
                        return (
                            <button
                                key={chip.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                className={cl(
                                    "chip",
                                    active && "chip-active",
                                    isTrollChip && "chip-troll"
                                )}
                                onClick={() => onFilterChange(chip.id)}
                            >
                                {t(chip.label, chip.labelTr, lang)}
                                {isTrollChip && trollCount > 0 ? ` (${trollCount})` : ""}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div ref={drawerFeedRef} className={cl("drawer-feed")}>
                {visibleEvents.length === 0 ? (
                    <div className={cl("drawer-empty")}>
                        {totalVisibleCount === 0
                            ? t("No activity recorded in this voice channel yet.", "Bu ses kanalında henüz hareket kaydedilmedi.", lang)
                            : t("No records match your search or filter.", "Arama veya filtreye uyan kayıt yok.", lang)}
                    </div>
                ) : (
                    visibleEvents.map(ev => (
                        <VoiceLogEventRow key={ev.id} event={ev} compact />
                    ))
                )}
            </div>
        </section>,
        document.body
    );
}, { noop: true });

function VoiceLogHeaderButtonInner() {
    const lang = useEwogLanguage();
    const { showTopLeftButton, drawerDefaultScope } = settings.use(HEADER_BTN_KEYS);
    const concealKey = useConcealKey();
    const locked = useLock(s => s.hasPin && s.locked);

    const voiceInfoKey = useStateFromStores(
        [RTCConnectionStore, ChannelStore, GuildStore],
        () => {
            if (!RTCConnectionStore.isConnected()) return "";
            const channelId = RTCConnectionStore.getChannelId();
            if (!channelId) return "";
            const { channelName, guildId, guildName } = resolveChannelMeta(channelId, RTCConnectionStore.getGuildId() ?? undefined);
            return `${channelId}\0${guildId ?? ""}\0${channelName}\0${guildName}`;
        }
    );

    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<VoiceFilterKind>("all");
    const [scope, setScope] = useState<DrawerScope>(drawerDefaultScope === "all" ? "all" : "session");
    const [sessionStartAt, setSessionStartAt] = useState<number>(() => myJoinedAt || Date.now());

    const buttonRef = useRef<HTMLButtonElement | null>(null);

    const [channelId, rawGuildId, channelName, guildName] = voiceInfoKey ? voiceInfoKey.split("\0") : ["", "", "", ""];
    const guildId = rawGuildId || undefined;

    // Reset session timestamp & scope whenever you join or switch to a voice channel
    useEffect(() => {
        if (!channelId) return;
        setSessionStartAt(myJoinedAt > 0 ? myJoinedAt : Date.now());
        setScope(drawerDefaultScope === "all" ? "all" : "session");
    }, [channelId, drawerDefaultScope]);

    useEffect(() => {
        const syncSession = () => {
            if (myJoinedAt > 0) setSessionStartAt(myJoinedAt);
        };
        sessionListeners.add(syncSession);
        return () => { sessionListeners.delete(syncSession); };
    }, []);

    const thread = useVoiceLog(s => (channelId ? s.threads[channelId] : undefined));

    const isBtnVisible = Boolean(
        showTopLeftButton &&
        channelId &&
        !locked &&
        !isHiddenChannel(channelId) &&
        !isHiddenGuild(guildId)
    );

    // Close drawer if disconnected, locked, hidden, or disabled
    useEffect(() => {
        if (!isBtnVisible) setOpen(false);
    }, [isBtnVisible]);

    const allVisibleEvents = useMemo(() => {
        void concealKey;
        const events = thread?.events ?? EMPTY_EVENTS;
        if (events.length === 0) return EMPTY_EVENTS;
        return events.filter(ev => !isHiddenUser(ev.userId));
    }, [thread, concealKey]);

    const scopedEvents = useMemo(() => {
        if (scope !== "session") return allVisibleEvents;
        const cutoff = sessionStartAt - 2_000;
        return allVisibleEvents.filter(ev => ev.time >= cutoff);
    }, [allVisibleEvents, scope, sessionStartAt]);

    const visibleEvents = useMemo(() => {
        if (scopedEvents.length === 0) return EMPTY_EVENTS;
        return scopedEvents.filter(ev => matchesEventFilter(ev, filter, query));
    }, [scopedEvents, filter, query]);

    const totalVisibleCount = scopedEvents.length;
    const allHistoryCount = allVisibleEvents.length;
    const trollCount = useMemo(
        () => scopedEvents.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0),
        [scopedEvents]
    );

    const handleToggle = useCallback((event: ReactMouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const rect = buttonRef.current?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(prev => !prev);
    }, []);

    const handleClose = useCallback(() => {
        setOpen(false);
    }, []);

    if (!isBtnVisible) return null;

    function handleCopy() {
        if (visibleEvents.length === 0) {
            showToast({ text: t("No records to copy.", "Kopyalanacak kayıt yok.", lang) });
            return;
        }
        const header = t(
            `=== ${guildName} · #${channelName} (${visibleEvents.length} records) ===`,
            `=== ${guildName} · #${channelName} (${visibleEvents.length} kayıt) ===`,
            lang
        );
        const text = `${header}\n${visibleEvents.map(ev => formatEventAsText(ev, lang)).join("\n")}`;
        void copyWithToast(text, t(`Copied ${visibleEvents.length} voice records.`, `${visibleEvents.length} ses kaydı kopyalandı.`, lang));
    }

    function handleOpenReports() {
        setOpen(false);
        requestInboxView("voiceLog");
        NavigationRouter.transitionTo(INBOX_ROUTE);
    }

    function handleClear() {
        const isSessionScope = scope === "session";
        const count = isSessionScope ? totalVisibleCount : allHistoryCount;
        if (count === 0) return;

        Alerts.show({
            title: isSessionScope
                ? t("Clear this session's log?", "Bu oturumun günlüğü temizlensin mi?", lang)
                : t("Clear this channel's log?", "Bu kanalın günlüğü temizlensin mi?", lang),
            body: isSessionScope
                ? t(
                    `${totalVisibleCount} events from this session in "${channelName}" will be permanently deleted.`,
                    `"${channelName}" kanalında bu oturumdaki ${totalVisibleCount} hareket kalıcı olarak silinecek.`,
                    lang
                )
                : t(
                    `${allHistoryCount} events in "${channelName}" will be permanently deleted.`,
                    `"${channelName}" kanalındaki ${allHistoryCount} hareket kalıcı olarak silinecek.`,
                    lang
                ),
            confirmText: t("Clear", "Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                if (isSessionScope) {
                    clearChannelEventsSince(channelId, sessionStartAt - 2_000);
                    showToast({
                        text: t(`Cleared session log for "${channelName}".`, `"${channelName}" oturum günlüğü temizlendi.`, lang),
                        variant: "success"
                    });
                } else {
                    clearChannelThread(channelId);
                    showToast({
                        text: t(`Cleared log for "${channelName}".`, `"${channelName}" günlüğü temizlendi.`, lang),
                        variant: "success"
                    });
                }
            }
        });
    }

    const tooltipText = trollCount > 0
        ? t(
            `Voice Log · ${channelName} (${totalVisibleCount} events, ⚠ ${trollCount} troll)`,
            `Ses Günlüğü · ${channelName} (${totalVisibleCount} hareket, ⚠ ${trollCount} troll)`,
            lang
        )
        : t(
            `Voice Log · ${channelName} (${totalVisibleCount} events)`,
            `Ses Günlüğü · ${channelName} (${totalVisibleCount} hareket)`,
            lang
        );

    return (
        <>
            <Tooltip text={tooltipText} position="bottom" shouldShow={!open}>
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        ref={buttonRef}
                        type="button"
                        className={cl("top-btn", open && "top-btn-open", trollCount > 0 && "top-btn-troll")}
                        onClick={handleToggle}
                        aria-expanded={open}
                        aria-haspopup="dialog"
                        aria-label={tooltipText}
                    >
                        <span className={cl("top-btn-icon")} aria-hidden="true">🎙</span>
                        <span className={cl("top-btn-label")}>{t("Voice Log", "Ses Günlüğü", lang)}</span>
                        <span className={cl("top-btn-count")}>{totalVisibleCount}</span>
                        {trollCount > 0 ? (
                            <span
                                className={cl("top-troll-dot")}
                                title={t(`${trollCount} rapid join/leave warnings`, `${trollCount} hızlı giriş/çıkış uyarısı`, lang)}
                            >
                                ⚠
                            </span>
                        ) : null}
                    </button>
                )}
            </Tooltip>

            {open ? (
                <VoiceLogDrawer
                    channelName={channelName}
                    guildName={guildName}
                    totalVisibleCount={totalVisibleCount}
                    allHistoryCount={allHistoryCount}
                    trollCount={trollCount}
                    visibleEvents={visibleEvents}
                    query={query}
                    filter={filter}
                    scope={scope}
                    anchorRect={anchorRect}
                    buttonRef={buttonRef}
                    onQueryChange={setQuery}
                    onFilterChange={setFilter}
                    onScopeChange={setScope}
                    onCopy={handleCopy}
                    onOpenReports={handleOpenReports}
                    onClear={handleClear}
                    onClose={handleClose}
                />
            ) : null}
        </>
    );
}

const VoiceLogHeaderButton = ErrorBoundary.wrap(VoiceLogHeaderButtonInner, { noop: true });

export default definePlugin({
    name: "VoiceActivityLog",
    description: "Logs voice channel joins, leaves, switches, camera, stream, mute, and deafen events with timestamps and user IDs in a live top-bar drawer and per-channel threads in ReportsHub.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Utility"],
    dependencies: ["HeaderBarAPI", "ReportsHub"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: VoiceLogIcon,
        render: () => <VoiceLogHeaderButton />,
        priority: 8
    },

    flux: {
        CONNECTION_OPEN() {
            seedFromVoiceStateStore();
        },

        VOICE_CHANNEL_SELECT({ channelId, currentVoiceChannelId }: { channelId: string | null; currentVoiceChannelId?: string | null; }) {
            const myId = UserStore.getCurrentUser()?.id;
            const prevChannel = currentVoiceChannelId ?? myCurrentChannelId;
            if (channelId !== prevChannel && settings.store.trackScope !== "all") {
                const myPrev = myId ? prevStates.get(myId) : undefined;
                prevStates.clear();
                if (myId && myPrev) prevStates.set(myId, myPrev);
            }
            if (channelId === null) {
                setMySession(null, 0);
            } else if (channelId !== prevChannel) {
                setMySession(channelId, Date.now());
                seedChannelStates(channelId, myId);
            } else {
                myCurrentChannelId = channelId;
            }
        },

        VOICE_STATE_UPDATES(event: { voiceStates: VoiceState[]; }) {
            handleVoiceStateUpdates(event);
        }
    },

    start() {
        setRetentionDays(typeof settings.store.retentionDays === "number" ? settings.store.retentionDays : 7);
        void loadVoiceLogs().then(() => {
            pruneOldVoiceLogs(typeof settings.store.retentionDays === "number" ? settings.store.retentionDays : 7);
        });
        seedFromVoiceStateStore();
        if (retentionPruneTimer !== null) clearInterval(retentionPruneTimer);
        retentionPruneTimer = setInterval(() => {
            pruneOldVoiceLogs(typeof settings.store.retentionDays === "number" ? settings.store.retentionDays : 7);
        }, RETENTION_PRUNE_INTERVAL_MS);
    },

    stop() {
        if (retentionPruneTimer !== null) {
            clearInterval(retentionPruneTimer);
            retentionPruneTimer = null;
        }
        prevStates.clear();
        resetTrollTracker();
        setMySession(null, 0);

        void flushVoiceLogs();
        resetLoadState();
    }
});
