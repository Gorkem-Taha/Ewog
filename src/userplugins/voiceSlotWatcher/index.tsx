import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import type { Channel } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelActions,
    ChannelStore,
    GuildStore,
    Menu,
    PermissionsBits,
    PermissionStore,
    React,
    ReactDOM,
    SelectedChannelStore,
    showToast,
    Tooltip,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore,
    zustandCreate
} from "@webpack/common";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-voiceslot-");
const logger = new Logger("VoiceSlotWatcher");

const VIEWPORT_MARGIN = 12;
const POPOVER_WIDTH = 312;
const BYPASS_DURATION_MS = 2000;
const VERIFY_JOIN_DELAY_MS = 1200;
const DELAY_PRESETS = [0, 150, 300, 500, 1000, 2000] as const;

interface GlobalWithVoiceFollow {
    __ewogVoiceFollowBypassUntil?: number;
}

interface VoiceChannelActionsShape {
    selectVoiceChannel?: (channelId: string | null) => unknown;
}

interface VoiceSlotState {
    watchedChannelId: string | null;
    joining: boolean;
    startedAt: number | null;
}

interface VoiceSlotStoreHook {
    <T>(selector: (state: VoiceSlotState) => T): T;
    getState(): VoiceSlotState;
    setState(partial: Partial<VoiceSlotState>): void;
}

const useVoiceSlotStore: VoiceSlotStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        watchedChannelId: null,
        joining: false,
        startedAt: null
    }))
);

const settings = definePluginSettings({
    joinDelayMs: {
        type: OptionType.SLIDER,
        description: "Delay in milliseconds after a voice slot opens before automatically joining.",
        markers: [0, 150, 300, 500, 1000, 2000, 3000],
        default: 150,
        stickToMarkers: false
    },
    notifyOnly: {
        type: OptionType.BOOLEAN,
        description: "Only show a notification when a slot opens instead of automatically joining.",
        default: false
    },
    retryIfTaken: {
        type: OptionType.BOOLEAN,
        description: "Keep watching automatically if another user takes the slot before you connect.",
        default: true
    },
    desktopNotification: {
        type: OptionType.BOOLEAN,
        description: "Show a desktop notification when a slot opens in the watched voice channel.",
        default: true
    }
});

const POPOVER_SETTING_KEYS: ["joinDelayMs", "notifyOnly", "retryIfTaken", "desktopNotification"] = [
    "joinDelayMs",
    "notifyOnly",
    "retryIfTaken",
    "desktopNotification"
];

let pluginRunning = false;
let joinTimer: ReturnType<typeof setTimeout> | undefined;
let verifyTimer: ReturnType<typeof setTimeout> | undefined;

function clearTimers() {
    if (joinTimer !== undefined) {
        clearTimeout(joinTimer);
        joinTimer = undefined;
    }
    if (verifyTimer !== undefined) {
        clearTimeout(verifyTimer);
        verifyTimer = undefined;
    }
}

function isVoiceChannel(channel: Channel | undefined): channel is Channel {
    return Boolean(channel && (channel.type === ChannelType.GUILD_VOICE || channel.type === ChannelType.GUILD_STAGE_VOICE));
}

function getOccupantCount(channelId: string): number {
    const states = VoiceStateStore?.getVoiceStatesForChannel?.(channelId);
    return states ? Object.keys(states).length : 0;
}

function getChannelDisplay(channelId: string, lang?: EwogLanguage): { name: string; guildName: string; limit: number; count: number; } {
    const channel = ChannelStore?.getChannel?.(channelId);
    const guild = channel?.guild_id ? GuildStore?.getGuild?.(channel.guild_id) : undefined;
    return {
        name: channel?.name ? `#${channel.name}` : t("Voice Channel", "Ses Kanalı", lang),
        guildName: guild?.name ?? t("Server", "Sunucu", lang),
        limit: channel?.userLimit ?? 0,
        count: getOccupantCount(channelId)
    };
}

function hasFreeSlot(channelId: string): boolean {
    const channel = ChannelStore?.getChannel?.(channelId);
    if (!channel) return false;
    const limit = channel.userLimit ?? 0;
    if (limit <= 0) return true;
    return getOccupantCount(channelId) < limit;
}

function performDirectJoin(channelId: string) {
    const actions = ChannelActions as VoiceChannelActionsShape;
    if (typeof actions.selectVoiceChannel !== "function") {
        logger.warn("ChannelActions.selectVoiceChannel is unavailable.");
        return;
    }
    (globalThis as GlobalWithVoiceFollow).__ewogVoiceFollowBypassUntil = Date.now() + BYPASS_DURATION_MS;
    actions.selectVoiceChannel(channelId);
}

function stopWatching(silent = false) {
    const prev = useVoiceSlotStore.getState().watchedChannelId;
    clearTimers();
    useVoiceSlotStore.setState({ watchedChannelId: null, joining: false, startedAt: null });
    if (!silent && prev) {
        const info = getChannelDisplay(prev);
        showToast({
            text: t(`Stopped watching ${info.name}.`, `${info.name} yer takibi durduruldu.`),
            variant: "default"
        });
    }
}

function triggerSlotAvailable(channelId: string) {
    if (!pluginRunning) return;
    if (useVoiceSlotStore.getState().watchedChannelId !== channelId) return;
    if (joinTimer !== undefined) return;

    const channel = ChannelStore?.getChannel?.(channelId);
    if (!channel) {
        stopWatching(true);
        return;
    }

    if (channel.guild_id && !PermissionStore.can(PermissionsBits.CONNECT, channel)) {
        stopWatching(true);
        showToast({
            text: t(
                `Cannot join #${channel.name} (missing Connect permission).`,
                `#${channel.name} kanalına girilemedi (Bağlan izni yok).`
            ),
            variant: "critical"
        });
        return;
    }

    const info = getChannelDisplay(channelId);

    if (settings.plain.notifyOnly) {
        stopWatching(true);
        if (settings.plain.desktopNotification) {
            showNotification({
                title: t("Voice slot opened!", "Ses kanalında yer açıldı!"),
                body: t(
                    `${info.guildName} › ${info.name} (${info.count}/${info.limit || "∞"}) — Click to join`,
                    `${info.guildName} › ${info.name} (${info.count}/${info.limit || "∞"}) — Katılmak için tıkla`
                ),
                onClick: () => performDirectJoin(channelId)
            });
        }
        showToast({
            text: t(`Slot opened in ${info.name}!`, `${info.name} kanalında yer açıldı!`),
            variant: "success"
        });
        return;
    }

    const delayMs = Math.max(0, Math.round(Number(settings.plain.joinDelayMs) || 0));
    useVoiceSlotStore.setState({ ...useVoiceSlotStore.getState(), joining: true });

    const executeJoin = () => {
        joinTimer = undefined;
        if (!pluginRunning) return;
        if (useVoiceSlotStore.getState().watchedChannelId !== channelId) return;

        if (!hasFreeSlot(channelId)) {
            useVoiceSlotStore.setState({ ...useVoiceSlotStore.getState(), joining: false });
            if (!settings.plain.retryIfTaken) {
                stopWatching(true);
                showToast({
                    text: t(`Slot in ${info.name} was taken before joining.`, `${info.name} kanalındaki boş yer başkası tarafından alındı.`),
                    variant: "default"
                });
            }
            return;
        }

        performDirectJoin(channelId);

        if (settings.plain.desktopNotification) {
            showNotification({
                title: t("Joined voice channel", "Ses kanalına katılındı"),
                body: t(
                    `A slot opened in ${info.guildName} › ${info.name}.`,
                    `${info.guildName} › ${info.name} kanalında yer açıldı ve katılındı.`
                )
            });
        }

        verifyTimer = setTimeout(() => {
            verifyTimer = undefined;
            if (!pluginRunning) return;
            if (useVoiceSlotStore.getState().watchedChannelId !== channelId) return;

            const currentVoiceId = SelectedChannelStore?.getVoiceChannelId?.()
                ?? VoiceStateStore?.getVoiceStateForUser?.(UserStore?.getCurrentUser?.()?.id ?? "")?.channelId
                ?? null;

            if (currentVoiceId === channelId) {
                stopWatching(true);
                showToast({
                    text: t(`Slot opened — joined ${info.name}!`, `Yer açıldı — ${info.name} kanalına katılındı!`),
                    variant: "success"
                });
            } else if (settings.plain.retryIfTaken) {
                useVoiceSlotStore.setState({ ...useVoiceSlotStore.getState(), joining: false });
            } else {
                stopWatching(true);
            }
        }, VERIFY_JOIN_DELAY_MS);
    };

    if (delayMs === 0) {
        executeJoin();
    } else {
        joinTimer = setTimeout(executeJoin, delayMs);
    }
}

function startWatching(channel: Channel) {
    const currentVoiceId = SelectedChannelStore?.getVoiceChannelId?.();
    if (currentVoiceId === channel.id) {
        showToast({
            text: t("You are already in this voice channel.", "Zaten bu ses kanalındasın."),
            variant: "default"
        });
        return;
    }

    if (channel.guild_id && !PermissionStore.can(PermissionsBits.CONNECT, channel)) {
        showToast({
            text: t(
                `You don't have permission to join #${channel.name}.`,
                `#${channel.name} kanalına bağlanma iznin yok.`
            ),
            variant: "critical"
        });
        return;
    }

    clearTimers();

    if (hasFreeSlot(channel.id)) {
        if (settings.plain.notifyOnly) {
            showToast({
                text: t(`#${channel.name} already has an open slot!`, `#${channel.name} kanalında zaten boş yer var!`),
                variant: "success"
            });
        } else {
            performDirectJoin(channel.id);
            showToast({
                text: t(`Slot already open — joining #${channel.name}.`, `Boş yer zaten var — #${channel.name} kanalına katılınıyor.`),
                variant: "success"
            });
        }
        return;
    }

    useVoiceSlotStore.setState({
        watchedChannelId: channel.id,
        joining: false,
        startedAt: Date.now()
    });

    const limit = channel.userLimit ?? 0;
    const count = getOccupantCount(channel.id);
    showToast({
        text: t(
            `Watching #${channel.name} (${count}/${limit}) — will join as soon as a slot opens.`,
            `#${channel.name} (${count}/${limit}) izleniyor — yer açılır açılmaz katılacaksın.`
        ),
        variant: "success"
    });
}

function toggleWatchChannel(channel: Channel) {
    if (useVoiceSlotStore.getState().watchedChannelId === channel.id) {
        stopWatching(false);
    } else {
        startWatching(channel);
    }
}

function SlotIcon({ width = 15, height = 15 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <polyline points="12 7 12 12 15 15" />
        </svg>
    );
}

interface PopoverProps {
    anchorRect: DOMRect;
    channelId: string;
    joining: boolean;
    onClose(): void;
}

const VoiceSlotPopover = ErrorBoundary.wrap(({ anchorRect, channelId, joining, onClose }: PopoverProps) => {
    const lang = useEwogLanguage();
    const s = settings.use(POPOVER_SETTING_KEYS);
    const popoverRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ top: number; left: number; }>(() => ({
        top: Math.round(anchorRect.bottom + 8),
        left: Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN, Math.round(anchorRect.right - POPOVER_WIDTH)))
    }));

    const voiceStores = useMemo(() => [VoiceStateStore, ChannelStore, GuildStore].filter(Boolean), []);
    const occKey = useStateFromStores(
        voiceStores,
        () => {
            const ch = ChannelStore?.getChannel?.(channelId);
            return `${ch?.name ?? ""}|${ch?.userLimit ?? 0}|${getOccupantCount(channelId)}`;
        },
        [channelId]
    );
    const info = useMemo(() => getChannelDisplay(channelId, lang), [channelId, occKey, lang]);

    useLayoutEffect(() => {
        const updatePos = () => {
            const width = popoverRef.current?.offsetWidth ?? POPOVER_WIDTH;
            const height = popoverRef.current?.offsetHeight ?? 280;
            const left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - width - VIEWPORT_MARGIN, Math.round(anchorRect.right - width)));
            const top = Math.max(VIEWPORT_MARGIN, Math.min(window.innerHeight - height - VIEWPORT_MARGIN, Math.round(anchorRect.bottom + 8)));
            setPos({ top, left });
        };
        updatePos();
        window.addEventListener("resize", updatePos);
        return () => window.removeEventListener("resize", updatePos);
    }, [anchorRect]);

    useEffect(() => {
        const onPointerDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (popoverRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest(`.${cl("pill")}`)) return;
            onClose();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [onClose]);

    const style: CSSProperties = { top: `${pos.top}px`, left: `${pos.left}px` };

    return ReactDOM.createPortal(
        <div ref={popoverRef} className={cl("popover")} style={style} role="dialog" aria-label={t("Voice Slot Watcher", "Ses Kanalı Yer Gözcüsü", lang)}>
            <div className={cl("pop-head")}>
                <div className={cl("pop-title-wrap")}>
                    <span className={cl("pulse-dot")} />
                    <div>
                        <div className={cl("pop-title")}>{info.name}</div>
                        <div className={cl("pop-sub")}>{info.guildName}</div>
                    </div>
                </div>
                <span className={cl("occ-badge")}>
                    {info.count}/{info.limit || "∞"}
                </span>
            </div>

            <div className={cl("status-line")}>
                {joining
                    ? t("Slot opened! Connecting...", "Yer açıldı! Bağlanılıyor...", lang)
                    : t("Waiting for a free slot...", "Boş yer açılması bekleniyor...", lang)}
            </div>

            <div className={cl("section")}>
                <div className={cl("section-lbl")}>{t("Join delay", "Katılım gecikmesi", lang)}</div>
                <div className={cl("chips")}>
                    {DELAY_PRESETS.map(ms => (
                        <button
                            key={ms}
                            type="button"
                            className={classes(cl("chip"), Number(s.joinDelayMs) === ms && cl("chip-active"))}
                            onClick={() => { settings.store.joinDelayMs = ms; }}
                        >
                            {ms === 0 ? t("Instant", "Anında", lang) : ms < 1000 ? `${ms}ms` : `${ms / 1000}s`}
                        </button>
                    ))}
                </div>
            </div>

            <div className={cl("toggles")}>
                <div className={cl("toggle-row")}>
                    <span>{t("Notify only (don't auto-join)", "Sadece bildir (otomatik girme)", lang)}</span>
                    <Switch checked={Boolean(s.notifyOnly)} onChange={v => { settings.store.notifyOnly = v; }} />
                </div>
                <div className={cl("toggle-row")}>
                    <span>{t("Retry if slot gets taken", "Yer kapılırsa tekrar bekle", lang)}</span>
                    <Switch checked={Boolean(s.retryIfTaken)} onChange={v => { settings.store.retryIfTaken = v; }} />
                </div>
            </div>

            <div className={cl("pop-foot")}>
                <Button
                    size="small"
                    variant="dangerSecondary"
                    onClick={() => {
                        stopWatching(false);
                        onClose();
                    }}
                >
                    {t("Stop Watching", "Takibi Durdur", lang)}
                </Button>
            </div>
        </div>,
        document.body
    );
}, { noop: true });

function VoiceSlotHeaderButtonInner() {
    const lang = useEwogLanguage();
    const watchedChannelId = useVoiceSlotStore(s => s.watchedChannelId);
    const joining = useVoiceSlotStore(s => s.joining);
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const btnRef = useRef<HTMLDivElement>(null);

    const voiceStores = useMemo(() => [VoiceStateStore, ChannelStore, GuildStore].filter(Boolean), []);
    const occKey = useStateFromStores(
        voiceStores,
        () => {
            if (!watchedChannelId) return "";
            const ch = ChannelStore?.getChannel?.(watchedChannelId);
            return `${ch?.name ?? ""}|${ch?.userLimit ?? 0}|${getOccupantCount(watchedChannelId)}`;
        },
        [watchedChannelId]
    );

    const info = useMemo(
        () => (watchedChannelId ? getChannelDisplay(watchedChannelId, lang) : null),
        [watchedChannelId, occKey, lang]
    );

    useEffect(() => {
        if (!watchedChannelId) setOpen(false);
    }, [watchedChannelId]);

    if (!watchedChannelId || !info) return null;

    function handleToggle(e: ReactMouseEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        if (open) {
            setOpen(false);
            return;
        }
        const rect = btnRef.current?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(true);
    }

    function handleStopClick(e: ReactMouseEvent<HTMLButtonElement>) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        stopWatching(false);
    }

    return (
        <>
            <Tooltip
                text={t(
                    `Watching ${info.guildName} › ${info.name} (${info.count}/${info.limit || "∞"})`,
                    `${info.guildName} › ${info.name} (${info.count}/${info.limit || "∞"}) yer bekleniyor`,
                    lang
                )}
            >
                {tooltipProps => (
                    <div
                        {...tooltipProps}
                        ref={btnRef}
                        role="button"
                        tabIndex={0}
                        className={classes(cl("pill"), joining && cl("pill-joining"))}
                        onClick={handleToggle}
                        onKeyDown={e => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                const rect = btnRef.current?.getBoundingClientRect();
                                if (rect) {
                                    setAnchorRect(rect);
                                    setOpen(prev => !prev);
                                }
                            }
                        }}
                    >
                        <span className={cl("pulse-dot")} />
                        <span className={cl("pill-name")}>{info.name}</span>
                        <span className={cl("pill-occ")}>{info.count}/{info.limit || "∞"}</span>
                        <button
                            type="button"
                            className={cl("pill-stop")}
                            aria-label={t("Stop watching voice slot", "Yer beklemeyi durdur", lang)}
                            onClick={handleStopClick}
                        >
                            ×
                        </button>
                    </div>
                )}
            </Tooltip>
            {open && anchorRect ? (
                <VoiceSlotPopover
                    anchorRect={anchorRect}
                    channelId={watchedChannelId}
                    joining={joining}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    );
}

const VoiceSlotHeaderButton = ErrorBoundary.wrap(VoiceSlotHeaderButtonInner, { noop: true });

export default definePlugin({
    name: "VoiceSlotWatcher",
    description: "Right-click any full voice channel to automatically join (or notify) the moment a slot opens.",
    tags: ["Voice", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: SlotIcon,
        render: () => <VoiceSlotHeaderButton />,
        priority: 6
    },

    contextMenus: {
        "channel-context"(children, { channel }: { channel?: Channel; }) {
            if (!isVoiceChannel(channel)) return;
            const watching = useVoiceSlotStore.getState().watchedChannelId === channel.id;
            const limit = channel.userLimit ?? 0;
            const count = getOccupantCount(channel.id);
            const isFull = limit > 0 && count >= limit;

            if (!watching && !isFull && limit === 0) return;

            children.push(
                <Menu.MenuCheckboxItem
                    id="vc-voiceslotwatcher-toggle"
                    label={watching
                        ? t("Stop Watching Voice Slot", "Yer Beklemeyi Durdur")
                        : t("Auto-Join When Slot Opens", "Yer Açılınca Gir")}
                    checked={watching}
                    action={() => toggleWatchChannel(channel)}
                />
            );
        }
    },

    flux: {
        VOICE_STATE_UPDATES() {
            if (!pluginRunning) return;
            const watchedId = useVoiceSlotStore.getState().watchedChannelId;
            if (!watchedId) return;
            if (hasFreeSlot(watchedId)) {
                triggerSlotAvailable(watchedId);
            }
        },

        CHANNEL_UPDATES({ channels }: { channels?: { id?: string; }[]; }) {
            if (!pluginRunning || !Array.isArray(channels)) return;
            const watchedId = useVoiceSlotStore.getState().watchedChannelId;
            if (!watchedId) return;
            if (channels.some(ch => ch?.id === watchedId) && hasFreeSlot(watchedId)) {
                triggerSlotAvailable(watchedId);
            }
        },

        VOICE_CHANNEL_SELECT({ channelId }: { channelId?: string | null; }) {
            if (!pluginRunning) return;
            const watchedId = useVoiceSlotStore.getState().watchedChannelId;
            if (watchedId && channelId === watchedId) {
                stopWatching(true);
            }
        }
    },

    start() {
        pluginRunning = true;
    },

    stop() {
        pluginRunning = false;
        clearTimers();
        useVoiceSlotStore.setState({ watchedChannelId: null, joining: false, startedAt: null });
    }
});
