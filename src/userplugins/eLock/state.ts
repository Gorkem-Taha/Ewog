import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { ChannelStore, zustandCreate } from "@webpack/common";

export const settings = definePluginSettings({
    lockOnStart: {
        type: OptionType.BOOLEAN,
        description: "Ewog açılınca kilitle.",
        default: true
    },
    idleMinutes: {
        type: OptionType.SELECT,
        description: "Bu kadar süre işlem yapılmazsa kilitle.",
        options: [
            { label: "Kapalı", value: 0 },
            { label: "5 dakika", value: 5 },
            { label: "10 dakika", value: 10, default: true },
            { label: "15 dakika", value: 15 },
            { label: "30 dakika", value: 30 },
            { label: "1 saat", value: 60 }
        ]
    },
    lockOnHide: {
        type: OptionType.BOOLEAN,
        description: "Pencere küçültülünce ya da tepsiye gizlenince kilitle.",
        default: false
    },
    hotkey: {
        type: OptionType.BOOLEAN,
        description: "Ctrl+L ile hemen kilitle.",
        default: true
    },
    lockSettings: {
        type: OptionType.BOOLEAN,
        description: "Ayarları açmak için PIN iste.",
        default: true
    },
    secretsMinutes: {
        type: OptionType.SELECT,
        description: "Gizli sunucu ve sohbetler açıldıktan sonra ne kadar görünür kalsın?",
        options: [
            { label: "5 dakika", value: 5 },
            { label: "15 dakika", value: 15, default: true },
            { label: "30 dakika", value: 30 },
            { label: "1 saat", value: 60 }
        ]
    },
    voiceOnLock: {
        type: OptionType.SELECT,
        description: "Sesli kanaldayken kilitlenince ne olsun? Kilidi açınca eski haline döner.",
        options: [
            { label: "Mikrofonu kapat", value: "mute", default: true },
            { label: "Sağırlaştır", value: "deafen" },
            { label: "Sesten çık", value: "disconnect" },
            { label: "Hiçbir şey yapma", value: "none" }
        ]
    },
    systemLock: {
        type: OptionType.BOOLEAN,
        description: "Bilgisayar kilitlenince (Caelestia, hyprlock, swaylock) Ewog'u da kilitle.",
        default: true
    },
    sanitizeNotifications: {
        type: OptionType.BOOLEAN,
        description: "Kilitliyken bildirimlerde kimin ne yazdığını gösterme.",
        default: true
    },
    hiddenGuilds: {
        type: OptionType.CUSTOM,
        description: "Gizli sunucular.",
        default: [] as string[]
    },
    hiddenChannels: {
        type: OptionType.CUSTOM,
        description: "Gizli DM ve gruplar.",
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
    secretsOpen: boolean;
    settingsOpenUntil: number;
    prompt?: PinPrompt;
}

interface LockHook {
    <T>(selector: (state: LockState) => T): T;
    getState(): LockState;
    setState(partial: Partial<LockState>): void;
}

export const useLock: LockHook = proxyLazy(() => zustandCreate(() => ({ hasPin: false, locked: false, secretsOpen: false, settingsOpenUntil: 0 })));

const active = () => isPluginEnabled("ELock") && useLock.getState().hasPin;

export const isLocked = () => active() && useLock.getState().locked;
export const secretsHidden = () => active() && !useLock.getState().secretsOpen;
export const useSecretsHidden = () => useLock(s => s.hasPin && !s.secretsOpen) && isPluginEnabled("ELock");

export const isHiddenGuild = (id: string | null | undefined) => Boolean(id) && settings.store.hiddenGuilds.includes(id as string);

export function isHiddenChannel(id: string | null | undefined) {
    if (!id) return false;
    if (settings.store.hiddenChannels.includes(id)) return true;
    return isHiddenGuild(ChannelStore.getChannel(id)?.guild_id);
}

export function isHiddenUser(id: string | null | undefined) {
    return Boolean(id) && settings.store.hiddenChannels.includes(ChannelStore.getDMFromUserId(id as string) ?? "");
}

export function isHiddenPath(path: string | undefined) {
    const match = /^\/channels\/(@me|\d+)\/(\d+)/.exec(path ?? "");
    if (!match) return false;
    return (match[1] !== "@me" && isHiddenGuild(match[1])) || isHiddenChannel(match[2]);
}

export function isHiddenTarget({ guildId, channelId, userId, jump }: { guildId?: string | null; channelId?: string | null; userId?: string | null; jump?: string; }) {
    return isHiddenGuild(guildId) || isHiddenChannel(channelId) || isHiddenUser(userId) || isHiddenPath(jump);
}
