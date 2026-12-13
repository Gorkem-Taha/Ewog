import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { ChannelStore, zustandCreate } from "@webpack/common";

export const settings = definePluginSettings({
    lockOnStart: {
        type: OptionType.BOOLEAN,
        description: "Lock Ewog automatically on startup.",
        default: true
    },
    idleMinutes: {
        type: OptionType.SELECT,
        description: "Lock Ewog automatically after a period of inactivity.",
        options: [
            { label: "Off", value: 0 },
            { label: "5 minutes", value: 5 },
            { label: "10 minutes", value: 10, default: true },
            { label: "15 minutes", value: 15 },
            { label: "30 minutes", value: 30 },
            { label: "1 hour", value: 60 }
        ]
    },
    lockOnHide: {
        type: OptionType.BOOLEAN,
        description: "Lock Ewog when the window is minimized or hidden to the tray.",
        default: false
    },
    hotkey: {
        type: OptionType.BOOLEAN,
        description: "Lock immediately using the Ctrl+L shortcut.",
        default: true
    },
    lockSettings: {
        type: OptionType.BOOLEAN,
        description: "Require your PIN before opening settings.",
        default: true
    },
    secretsMinutes: {
        type: OptionType.SELECT,
        description: "Keep unlocked hidden servers and conversations visible for this duration.",
        options: [
            { label: "5 minutes", value: 5 },
            { label: "15 minutes", value: 15, default: true },
            { label: "30 minutes", value: 30 },
            { label: "1 hour", value: 60 }
        ]
    },
    voiceOnLock: {
        type: OptionType.SELECT,
        description: "Voice action to take when locked while in a voice channel. Restores upon unlocking.",
        options: [
            { label: "Mute microphone", value: "mute", default: true },
            { label: "Deafen", value: "deafen" },
            { label: "Disconnect from voice", value: "disconnect" },
            { label: "Do nothing", value: "none" }
        ]
    },
    systemLock: {
        type: OptionType.BOOLEAN,
        description: "Lock Ewog automatically when the system screen locks.",
        default: true
    },
    sanitizeNotifications: {
        type: OptionType.BOOLEAN,
        description: "Hide sender names and message content in notifications while locked.",
        default: true
    },
    anonymousDmNotifications: {
        type: OptionType.BOOLEAN,
        description: "Notify about new messages in hidden DMs and groups without showing sender or content.",
        default: true
    },
    hiddenGuilds: {
        type: OptionType.CUSTOM,
        description: "Hidden servers.",
        default: [] as string[]
    },
    hiddenChannels: {
        type: OptionType.CUSTOM,
        description: "Hidden DMs and group chats.",
        default: [] as string[]
    }
});

export interface PinPrompt {
    title: string;
    body: string;
    resolve(ok: boolean): void;
}

export interface LockState {
    hasPin: boolean;
    locked: boolean;
    guildsOpen: boolean;
    dmsOpen: boolean;
    settingsOpenUntil: number;
    prompt?: PinPrompt;
}

interface LockHook {
    <T>(selector: (state: LockState) => T): T;
    getState(): LockState;
    setState(partial: Partial<LockState>): void;
}

export const useLock: LockHook = proxyLazy(() => zustandCreate(() => ({ hasPin: false, locked: false, guildsOpen: false, dmsOpen: false, settingsOpenUntil: 0 })));

const active = () => isPluginEnabled("PrivacyLock") && useLock.getState().hasPin;

let guildsRef: string[] | undefined;
let guildsSet = new Set<string>();
function hiddenGuildSet() {
    const list = settings.store.hiddenGuilds;
    if (list !== guildsRef) {
        guildsRef = list;
        guildsSet = new Set(list);
    }
    return guildsSet;
}

let channelsRef: string[] | undefined;
let channelsSet = new Set<string>();
function hiddenChannelSet() {
    const list = settings.store.hiddenChannels;
    if (list !== channelsRef) {
        channelsRef = list;
        channelsSet = new Set(list);
    }
    return channelsSet;
}

export const isLocked = () => active() && useLock.getState().locked;
export const guildsLocked = () => active() && !useLock.getState().guildsOpen;
export const dmsLocked = () => active() && !useLock.getState().dmsOpen;
export const useConcealKey = () => useLock(s => `${s.hasPin}:${s.guildsOpen}:${s.dmsOpen}`);

export const isListedGuild = (id: string | null | undefined) => Boolean(id) && hiddenGuildSet().has(id as string);
export const isListedChannel = (id: string | null | undefined) => Boolean(id) && hiddenChannelSet().has(id as string);

export const isHiddenGuild = (id: string | null | undefined) => Boolean(id) && guildsLocked() && hiddenGuildSet().has(id as string);

export function isHiddenChannel(id: string | null | undefined) {
    if (!id || !active()) return false;
    if (dmsLocked() && hiddenChannelSet().has(id)) return true;
    return guildsLocked() && hiddenGuildSet().size > 0 && isHiddenGuild(ChannelStore.getChannel(id)?.guild_id);
}

export function isHiddenUser(id: string | null | undefined) {
    return Boolean(id) && dmsLocked() && hiddenChannelSet().size > 0 && hiddenChannelSet().has(ChannelStore.getDMFromUserId(id as string) ?? "");
}

const CHANNEL_PATH_RE = /^\/channels\/(@me|\d+)\/(\d+)/;
const TARGET_PATH_RE = /^\/channels\/(@me|\d+)(?:\/(\d+))?/;

export function isHiddenPath(path: string | undefined) {
    if (!path || !active() || (!guildsLocked() && !dmsLocked())) return false;
    const match = CHANNEL_PATH_RE.exec(path);
    if (!match) return false;
    return (match[1] !== "@me" && isHiddenGuild(match[1])) || isHiddenChannel(match[2]);
}

interface Target {
    guildId?: string | null;
    channelId?: string | null;
    userId?: string | null;
    jump?: string;
}

export const isProtectedDm = (id: string | null | undefined) => Boolean(id) && active() && hiddenChannelSet().has(id as string);

export function isProtectedTarget({ guildId, channelId, userId, jump }: Target) {
    if (!active() || (hiddenGuildSet().size === 0 && hiddenChannelSet().size === 0)) return false;
    const path = jump ? TARGET_PATH_RE.exec(jump) : null;
    const channel = channelId ?? path?.[2];
    const guild = guildId ?? (path?.[1] !== "@me" ? path?.[1] : undefined) ?? (channel && hiddenGuildSet().size > 0 ? ChannelStore.getChannel(channel)?.guild_id : undefined);
    return isListedGuild(guild) || isListedChannel(channel) ||
        Boolean(userId && hiddenChannelSet().size > 0 && hiddenChannelSet().has(ChannelStore.getDMFromUserId(userId) ?? ""));
}

export function isHiddenTarget({ guildId, channelId, userId, jump }: Target) {
    if (!active() || (!guildsLocked() && !dmsLocked())) return false;
    if (hiddenGuildSet().size === 0 && hiddenChannelSet().size === 0) return false;
    return isHiddenGuild(guildId) || isHiddenChannel(channelId) || isHiddenUser(userId) || isHiddenPath(jump);
}
