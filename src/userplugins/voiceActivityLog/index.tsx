import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { addSurfacePropsProvider } from "@api/SurfaceClasses";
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
    createRoot,
    GuildMemberStore,
    GuildStore,
    NavigationRouter,
    RTCConnectionStore,
    SelectedChannelStore,
    showToast,
    Tooltip,
    useEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { Root } from "react-dom/client";

import {
    appendVoiceEvent,
    clearChannelThread,
    flushVoiceLogs,
    formatEventAsText,
    loadVoiceLogs,
    matchesEventFilter,
    resetLoadState,
    resetTrollTracker,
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
        description: "Show the live 'Voice Log' button in the top-left while in voice.",
        default: true
    }
});

const SHOW_TOP_LEFT_KEYS: ["showTopLeftButton"] = ["showTopLeftButton"];
const EMPTY_EVENTS: VoiceLogEvent[] = [];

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
const cleanups: (() => void)[] = [];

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
let portalContainer: HTMLDivElement | null = null;
let portalRoot: Root | null = null;
let headerBarHeight = 32;
let headerBarEl: HTMLElement | null = null;
const barHeightListeners = new Set<() => void>();

function updateHeaderBarHeight(el: HTMLElement | null) {
    headerBarEl = el;
    const measured = el?.getBoundingClientRect().height ?? 0;
    const next = measured >= 24 && measured <= 64 ? Math.round(measured) : 32;
    if (next !== headerBarHeight) {
        headerBarHeight = next;
        for (const listener of barHeightListeners) listener();
    }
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
    myCurrentChannelId = SelectedChannelStore.getVoiceChannelId() ?? RTCConnectionStore.getChannelId() ?? null;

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

    const myChannelId = SelectedChannelStore.getVoiceChannelId() ?? RTCConnectionStore.getChannelId() ?? myCurrentChannelId;
    const trackAll = settings.store.trackScope === "all";
    // Skip all background guild voice traffic when not in voice and tracking only current channel
    if (!trackAll && !myChannelId) return;

    const myId = UserStore.getCurrentUser()?.id;
    const now = Date.now();
    const suppressInitialJoinBurst = now - myJoinedAt < 1500;

    for (const state of voiceStates) {
        const userId = state?.userId;
        if (!userId) continue;

        const prev = prevStates.get(userId);
        const prevChannelId = prev ? prev.channelId : (state.oldChannelId ?? null);
        const nextChannelId = state.channelId ?? null;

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

function TopLeftVoiceLogOverlayInner() {
    const lang = useEwogLanguage();
    const { showTopLeftButton } = settings.use(SHOW_TOP_LEFT_KEYS);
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

    const [barHeight, setBarHeight] = useState(headerBarHeight);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<VoiceFilterKind>("all");

    const anchorRef = useRef<HTMLDivElement | null>(null);
    const drawerFeedRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const listener = () => setBarHeight(headerBarHeight);
        barHeightListeners.add(listener);
        if (headerBarEl) updateHeaderBarHeight(headerBarEl);
        return () => {
            barHeightListeners.delete(listener);
        };
    }, []);

    const [channelId, rawGuildId, channelName, guildName] = voiceInfoKey ? voiceInfoKey.split("\0") : ["", "", "", ""];
    const guildId = rawGuildId || undefined;

    const thread = useVoiceLog(s => (channelId ? s.threads[channelId] : undefined));

    // Close drawer if disconnected or locked
    useEffect(() => {
        if (!channelId || locked || !showTopLeftButton) setOpen(false);
    }, [channelId, locked, showTopLeftButton]);

    // Escape & outside-click dismissal
    useEffect(() => {
        if (!open) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpen(false);
        };
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (anchorRef.current && target && !anchorRef.current.contains(target)) {
                setOpen(false);
            }
        };

        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("mousedown", onPointerDown, true);
        return () => {
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("mousedown", onPointerDown, true);
        };
    }, [open]);

    const visibleEvents = useMemo(() => {
        void concealKey;
        const events = thread?.events ?? EMPTY_EVENTS;
        if (events.length === 0) return EMPTY_EVENTS;
        return events.filter(ev => !isHiddenUser(ev.userId) && matchesEventFilter(ev, filter, query));
    }, [thread, filter, query, concealKey]);

    const totalVisibleCount = useMemo(() => {
        void concealKey;
        const events = thread?.events ?? EMPTY_EVENTS;
        let count = 0;
        for (const ev of events) {
            if (!isHiddenUser(ev.userId)) count++;
        }
        return count;
    }, [thread, concealKey]);

    const trollCount = thread?.trollCount ?? 0;

    // Auto-scroll drawer feed to latest event when opening or receiving new entries
    useEffect(() => {
        if (!open) return;
        const el = drawerFeedRef.current;
        if (!el) return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        if (nearBottom || el.scrollTop === 0) {
            requestAnimationFrame(() => {
                el.scrollTop = el.scrollHeight;
            });
        }
    }, [open, visibleEvents.length]);

    const isBtnVisible = Boolean(
        showTopLeftButton &&
        channelId &&
        !locked &&
        !isHiddenChannel(channelId) &&
        !isHiddenGuild(guildId)
    );

    useEffect(() => {
        if (isBtnVisible) document.documentElement.dataset.esesgunluguBtn = "true";
        else delete document.documentElement.dataset.esesgunluguBtn;
        return () => {
            delete document.documentElement.dataset.esesgunluguBtn;
        };
    }, [isBtnVisible]);

    if (!isBtnVisible) return null;

    const btnTop = Math.max(4, Math.round((barHeight - 24) / 2));
    const drawerTop = Math.max(36, barHeight + 6);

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
        if (totalVisibleCount === 0) return;
        Alerts.show({
            title: t("Clear this channel's log?", "Bu kanalın günlüğü temizlensin mi?", lang),
            body: t(
                `${totalVisibleCount} events in "${channelName}" will be permanently deleted.`,
                `"${channelName}" kanalındaki ${totalVisibleCount} hareket kalıcı olarak silinecek.`,
                lang
            ),
            confirmText: t("Clear", "Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                clearChannelThread(channelId);
                showToast({ text: t(`Cleared log for "${channelName}".`, `"${channelName}" günlüğü temizlendi.`, lang), variant: "success" });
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
        <div ref={anchorRef} className={cl("top-anchor")}>
            <Tooltip text={tooltipText} position="bottom">
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        type="button"
                        className={cl("top-btn", open && "top-btn-open", trollCount > 0 && "top-btn-troll")}
                        style={{ top: `${btnTop}px` }}
                        onClick={() => setOpen(v => !v)}
                        aria-expanded={open}
                        aria-label={tooltipText}
                    >
                        <span className={cl("top-btn-icon")} aria-hidden="true">📋</span>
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
                <section
                    className={cl("drawer")}
                    style={{ top: `${drawerTop}px` }}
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
                            <button type="button" className={cl("mini-btn")} onClick={handleCopy}>
                                {t("Copy", "Kopyala", lang)}
                            </button>
                            <button type="button" className={cl("mini-btn", "mini-btn-accent")} onClick={handleOpenReports}>
                                {t("Open in Reports", "Raporlarda Aç", lang)}
                            </button>
                            <button
                                type="button"
                                className={cl("mini-btn", "mini-btn-danger")}
                                disabled={totalVisibleCount === 0}
                                onClick={handleClear}
                            >
                                {t("Clear", "Temizle", lang)}
                            </button>
                            <button
                                type="button"
                                className={cl("close-btn")}
                                onClick={() => setOpen(false)}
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
                            onChange={e => setQuery(e.target.value)}
                            placeholder={t("Search name, @username, or ID...", "İsim, @kullanıcı veya ID ara...", lang)}
                            aria-label={t("Search voice log", "Ses günlüğünde ara", lang)}
                        />

                        <div className={cl("chips")} role="tablist" aria-label={t("Live log filter", "Canlı günlük filtresi", lang)}>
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
                                        onClick={() => setFilter(chip.id)}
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
                </section>
            ) : null}
        </div>
    );
}

const TopLeftVoiceLogOverlay = ErrorBoundary.wrap(TopLeftVoiceLogOverlayInner, { noop: true });

export default definePlugin({
    name: "VoiceActivityLog",
    description: "Logs voice channel joins, leaves, switches, camera, stream, mute, and deafen events with timestamps and user IDs in a live top-left drawer and per-channel threads in ReportsHub.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Utility"],
    dependencies: ["SurfaceClassesAPI", "ReportsHub"],
    enabledByDefault: true,
    settings,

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
            if (channelId && channelId !== prevChannel) {
                myJoinedAt = Date.now();
                seedChannelStates(channelId, myId);
            }
            myCurrentChannelId = channelId ?? null;
        },

        VOICE_STATE_UPDATES(event: { voiceStates: VoiceState[]; }) {
            handleVoiceStateUpdates(event);
        }
    },

    start() {
        void loadVoiceLogs();
        seedFromVoiceStateStore();

        cleanups.push(
            addSurfacePropsProvider("headerBar", () => ({
                ref: updateHeaderBarHeight,
                "data-esesgunlugu-bar": "true"
            }))
        );

        portalContainer = document.createElement("div");
        portalContainer.className = cl("portal");
        document.body.append(portalContainer);
        portalRoot = createRoot(portalContainer);
        portalRoot.render(<TopLeftVoiceLogOverlay />);
    },

    stop() {
        for (const cleanup of cleanups.splice(0)) cleanup();
        delete document.documentElement.dataset.esesgunluguBtn;
        headerBarEl = null;
        barHeightListeners.clear();

        portalRoot?.unmount();
        portalContainer?.remove();
        portalRoot = null;
        portalContainer = null;

        prevStates.clear();
        resetTrollTracker();
        myJoinedAt = 0;
        myCurrentChannelId = null;

        void flushVoiceLogs();
        resetLoadState();
    }
});
