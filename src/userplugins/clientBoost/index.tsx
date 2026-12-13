import "./style.css";

import type { PreprocessAudioData } from "@api/AudioPlayer";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { parseUrl } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import {
    Alerts,
    ChannelActions,
    ChannelStore,
    SelectedChannelStore,
    showToast,
    VoiceStateStore
} from "@webpack/common";

const logger = new Logger("ClientBoost");

const DOM_ATTRS = {
    sleep: "data-ewog-boost-sleep",
    scroll: "data-ewog-boost-scroll",
    noFade: "data-ewog-boost-nofade"
} as const;

const DOUBLE_CLICK_WINDOW_MS = 2500;

const TRACKING_PARAMS = new Set([
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "igshid",
    "si",
    "mc_cid",
    "mc_eid",
    "ref_src",
    "ref_url",
    "spm",
    "_ga",
    "yclid",
    "tt_medium",
    "tt_content"
]);

const TWITTER_HOSTS = new Set([
    "twitter.com",
    "x.com",
    "vxtwitter.com",
    "fxtwitter.com"
]);

const CODE_SPLIT_RE = /(```[\s\S]*?```|`[^`]*`)/g;
const URL_RE = /https?:\/\/[^\s<>]+/gi;
const TRAILING_PUNCT_RE = /[.,!?;:'"\]]+$/;

type SelectVoiceChannelFn = (channelId: string | null, ...args: unknown[]) => unknown;

interface VoiceChannelActionsModule {
    selectVoiceChannel?: SelectVoiceChannelFn;
}

let pluginRunning = false;
let windowFocused = true;
let lastBroadcastSleeping: boolean | null = null;
let originalSelectVoiceChannel: SelectVoiceChannelFn | null = null;
let wrappedSelectVoiceChannel: SelectVoiceChannelFn | null = null;
let pendingVoiceClick: { channelId: string; timestamp: number; } | null = null;

function setOrRemoveAttr(attr: string, enabled: boolean) {
    const root = document.documentElement;
    if (!root) return;

    if (enabled) {
        if (root.getAttribute(attr) !== "true") root.setAttribute(attr, "true");
    } else if (root.hasAttribute(attr)) {
        root.removeAttribute(attr);
    }
}

function broadcastSleepState(sleeping: boolean) {
    if (lastBroadcastSleeping === sleeping) return;
    lastBroadcastSleeping = sleeping;

    window.dispatchEvent(
        new CustomEvent("ewog:sleep-changed", {
            detail: { sleeping }
        })
    );
}

function syncSleepState() {
    const sleeping = pluginRunning && settings.store.sleepOnBlur && (document.hidden || !windowFocused);
    setOrRemoveAttr(DOM_ATTRS.sleep, sleeping);
    broadcastSleepState(sleeping);
}

function syncStaticDomAttrs() {
    setOrRemoveAttr(DOM_ATTRS.scroll, pluginRunning && settings.store.isolatedScrolling);
    setOrRemoveAttr(DOM_ATTRS.noFade, pluginRunning && settings.store.noMessageFade);
}

function onWindowBlur() {
    windowFocused = false;
    syncSleepState();
}

function onWindowFocus() {
    windowFocused = true;
    syncSleepState();
}

function onVisibilityChange() {
    if (!document.hidden && document.hasFocus()) {
        windowFocused = true;
    }
    syncSleepState();
}

const settings = definePluginSettings({
    sleepOnBlur: {
        type: OptionType.BOOLEAN,
        description: "Pause background animations and media when the window loses focus or is hidden.",
        default: true,
        onChange() {
            if (pluginRunning) syncSleepState();
        }
    },
    isolatedScrolling: {
        type: OptionType.BOOLEAN,
        description: "Use CSS containment on message items for smoother scrolling in long channels.",
        default: true,
        onChange() {
            if (pluginRunning) syncStaticDomAttrs();
        }
    },
    noMessageFade: {
        type: OptionType.BOOLEAN,
        description: "Disable message and popout fade transitions for faster UI responsiveness.",
        default: false,
        onChange() {
            if (pluginRunning) syncStaticDomAttrs();
        }
    },
    electronMemoryBoost: {
        type: OptionType.BOOLEAN,
        description: "Enable Electron low-memory and GPU optimization flags on startup.",
        default: true,
        restartNeeded: true
    },
    voiceJoinGuard: {
        type: OptionType.SELECT,
        description: "Require a double click or confirmation dialog before joining a voice channel to prevent accidental joins.",
        options: [
            { label: "Off", value: "off" },
            { label: "Double-Click Guard", value: "double-click", default: true },
            { label: "Confirmation Dialog", value: "confirm" }
        ]
    },
    voiceGuardMinUsers: {
        type: OptionType.SLIDER,
        description: "Minimum number of users in a voice channel before the join guard activates.",
        markers: [0, 1, 2, 3, 5],
        default: 1,
        stickToMarkers: false
    },
    keepDmCalls: {
        type: OptionType.BOOLEAN,
        description: "Disable automatic idle timeout when alone in a DM call.",
        default: true,
        restartNeeded: true
    },
    noAfkMove: {
        type: OptionType.BOOLEAN,
        description: "Prevent servers from automatically moving you to the AFK voice channel while idle.",
        default: true,
        restartNeeded: true
    },
    spotifyKeepPlaying: {
        type: OptionType.BOOLEAN,
        description: "Prevent Spotify playback from automatically pausing while speaking in voice chat.",
        default: true,
        restartNeeded: true
    },
    keepSpotifyActivity: {
        type: OptionType.BOOLEAN,
        description: "Keep displaying your Spotify listening activity even when you go idle.",
        default: true,
        restartNeeded: true
    },
    systemSoundVolume: {
        type: OptionType.SLIDER,
        description: "Adjust Discord system and notification sound volume as a percentage without affecting voice chat.",
        markers: [0, 25, 50, 75, 100],
        default: 100,
        stickToMarkers: false
    },
    quickReactionsCount: {
        type: OptionType.SLIDER,
        description: "Number of emojis displayed in the message hover quick reactions bar.",
        markers: [3, 5, 6, 8, 10, 12],
        default: 6,
        stickToMarkers: true,
        restartNeeded: true
    },
    cleanTrackingLinks: {
        type: OptionType.BOOLEAN,
        description: "Strip tracking parameters from links in outgoing messages without touching code blocks.",
        default: true
    }
});

function isTwitterHost(hostname: string): boolean {
    const lower = hostname.toLowerCase();
    if (TWITTER_HOSTS.has(lower)) return true;
    for (const host of TWITTER_HOSTS) {
        if (lower.endsWith(`.${host}`)) return true;
    }
    return false;
}

function splitTrailingDelimiter(token: string): [string, string] {
    let urlPart = token;
    let suffix = "";

    const punctMatch = urlPart.match(TRAILING_PUNCT_RE);
    if (punctMatch) {
        suffix = punctMatch[0] + suffix;
        urlPart = urlPart.slice(0, -punctMatch[0].length);
    }

    while (urlPart.endsWith(")")) {
        let openCount = 0;
        let closeCount = 0;
        for (const ch of urlPart) {
            if (ch === "(") openCount++;
            else if (ch === ")") closeCount++;
        }
        if (closeCount <= openCount) break;
        suffix = ")" + suffix;
        urlPart = urlPart.slice(0, -1);
    }

    return [urlPart, suffix];
}

function cleanSingleUrl(token: string): string {
    const [rawUrl, suffix] = splitTrailingDelimiter(token);
    const parsed = parseUrl(rawUrl);
    if (!parsed) return token;

    const twitterHost = isTwitterHost(parsed.hostname);
    const keysToRemove: string[] = [];

    for (const key of parsed.searchParams.keys()) {
        const lower = key.toLowerCase();
        if (
            lower.startsWith("utm_") ||
            TRACKING_PARAMS.has(lower) ||
            (twitterHost && (lower === "s" || lower === "t"))
        ) {
            keysToRemove.push(key);
        }
    }

    if (keysToRemove.length === 0) return token;

    for (const key of keysToRemove) {
        parsed.searchParams.delete(key);
    }

    return parsed.toString() + suffix;
}

function cleanMessageLinks(content: string): string {
    const parts = content.split(CODE_SPLIT_RE);
    let modified = false;

    for (let i = 0; i < parts.length; i += 2) {
        const segment = parts[i];
        if (!segment || !segment.includes("://")) continue;

        const cleaned = segment.replace(URL_RE, cleanSingleUrl);
        if (cleaned !== segment) {
            parts[i] = cleaned;
            modified = true;
        }
    }

    return modified ? parts.join("") : content;
}

function installVoiceJoinGuard() {
    if (originalSelectVoiceChannel !== null) return;

    const actions = ChannelActions as VoiceChannelActionsModule;
    if (typeof actions.selectVoiceChannel !== "function") return;

    const orig = actions.selectVoiceChannel;
    const wrapped: SelectVoiceChannelFn = function (this: unknown, channelId, ...rest) {
        if (!pluginRunning) return orig.call(this, channelId, ...rest);

        const mode = settings.store.voiceJoinGuard;
        if (mode === "off") return orig.call(this, channelId, ...rest);

        if (!channelId || SelectedChannelStore.getVoiceChannelId() === channelId) {
            return orig.call(this, channelId, ...rest);
        }

        const voiceStates = VoiceStateStore.getVoiceStatesForChannel(channelId);
        const userCount = voiceStates ? Object.keys(voiceStates).length : 0;
        if (userCount < settings.store.voiceGuardMinUsers) {
            return orig.call(this, channelId, ...rest);
        }

        const channel = ChannelStore.getChannel(channelId);
        const channelLabel = channel?.name ? `#${channel.name}` : t("voice channel", "ses kanalı");
        const usersEn = userCount === 1 ? "user" : "users";

        if (mode === "double-click") {
            const now = Date.now();
            if (
                pendingVoiceClick &&
                pendingVoiceClick.channelId === channelId &&
                now - pendingVoiceClick.timestamp <= DOUBLE_CLICK_WINDOW_MS
            ) {
                pendingVoiceClick = null;
                return orig.call(this, channelId, ...rest);
            }

            pendingVoiceClick = { channelId, timestamp: now };
            showToast({
                text: t(
                    `Click again to join ${channelLabel} (${userCount} ${usersEn})`,
                    `Sese girmek için tekrar tıkla: ${channelLabel} (${userCount} kişi)`
                ),
                variant: "default"
            });
            return;
        }

        if (mode === "confirm") {
            Alerts.show({
                title: t("Join voice channel", "Ses kanalına katıl"),
                body: t(
                    `Do you want to join ${channelLabel}? (${userCount} ${usersEn} inside)`,
                    `${channelLabel} kanalına katılmak istiyor musun? (${userCount} kişi içeride)`
                ),
                confirmText: t("Join Voice", "Sese Katıl"),
                cancelText: t("Cancel", "Vazgeç"),
                onConfirm: () => {
                    orig.call(this, channelId, ...rest);
                }
            });
        }
    };

    try {
        actions.selectVoiceChannel = wrapped;
        originalSelectVoiceChannel = orig;
        wrappedSelectVoiceChannel = wrapped;
    } catch (err) {
        logger.warn("Failed to wrap ChannelActions.selectVoiceChannel:", err);
    }
}

function restoreVoiceJoinGuard() {
    pendingVoiceClick = null;
    if (originalSelectVoiceChannel === null) return;

    try {
        const actions = ChannelActions as VoiceChannelActionsModule;
        if (actions.selectVoiceChannel === wrappedSelectVoiceChannel) {
            actions.selectVoiceChannel = originalSelectVoiceChannel;
        }
    } catch (err) {
        logger.warn("Failed to restore ChannelActions.selectVoiceChannel:", err);
    }

    originalSelectVoiceChannel = null;
    wrappedSelectVoiceChannel = null;
}

export default definePlugin({
    name: "ClientBoost",
    description: "Provides background sleep mode, isolated scrolling, voice join guard, system sound volume control, tracking link cleanup, and uninterrupted call tools.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Voice", "Media", "Chat"],
    dependencies: ["AudioPlayerAPI", "MessageEventsAPI"],
    enabledByDefault: true,
    settings,

    patches: [
        {
            find: "this.idleTimeout.start(",
            predicate: () => settings.store.keepDmCalls,
            replacement: {
                match: /this\.idleTimeout\.(?:start|stop)/g,
                replace: "$self.noop"
            }
        },
        {
            find: "handleIdleUpdate(){",
            predicate: () => settings.store.noAfkMove,
            replacement: {
                match: /handleIdleUpdate\(\)\{/,
                replace: "handleIdleUpdate(){return;"
            }
        },
        {
            find: "}getPlayableComputerDevices(){",
            replacement: [
                {
                    predicate: () => settings.store.spotifyKeepPlaying,
                    match: /(?<=function \i\(\){)(?=.{0,200}SPOTIFY_AUTO_PAUSED\))/,
                    replace: "return;"
                },
                {
                    predicate: () => settings.store.keepSpotifyActivity,
                    match: /(shouldShowActivity\(\){.{0,50})&&!\i\.\i\.isIdle\(\)/,
                    replace: "$1"
                }
            ]
        },
        {
            find: "#{intl::MESSAGE_UTILITIES_A11Y_LABEL}),children",
            predicate: () => settings.store.quickReactionsCount > 3,
            replacement: {
                match: /(?<=length>=3\?.{0,40})\.slice\(0,3\)/,
                replace: ".slice(0,$self.getQuickReactionsCount())"
            }
        }
    ],

    noop() {},

    getQuickReactionsCount() {
        return Math.max(3, Math.min(12, Math.round(settings.store.quickReactionsCount)));
    },

    audioProcessor(data: PreprocessAudioData) {
        const pct = settings.store.systemSoundVolume;
        if (pct >= 100) return;
        data.volume = Math.max(0, Math.min(100, Math.round(data.volume * (pct / 100))));
    },

    onBeforeMessageSend(_channelId, msg) {
        if (!settings.store.cleanTrackingLinks || !msg.content) return;
        const cleaned = cleanMessageLinks(msg.content);
        if (cleaned !== msg.content) {
            msg.content = cleaned;
        }
    },

    start() {
        pluginRunning = true;
        windowFocused = document.hasFocus();
        lastBroadcastSleeping = null;

        window.addEventListener("blur", onWindowBlur);
        window.addEventListener("focus", onWindowFocus);
        document.addEventListener("visibilitychange", onVisibilityChange);

        syncStaticDomAttrs();
        syncSleepState();
        installVoiceJoinGuard();
    },

    stop() {
        pluginRunning = false;

        window.removeEventListener("blur", onWindowBlur);
        window.removeEventListener("focus", onWindowFocus);
        document.removeEventListener("visibilitychange", onVisibilityChange);

        restoreVoiceJoinGuard();

        setOrRemoveAttr(DOM_ATTRS.sleep, false);
        setOrRemoveAttr(DOM_ATTRS.scroll, false);
        setOrRemoveAttr(DOM_ATTRS.noFade, false);
        broadcastSleepState(false);
        lastBroadcastSleeping = null;
    }
});
