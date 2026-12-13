import { t } from "@api/EwogI18n";
import { findStoreLazy } from "@webpack";
import { ChannelActions, MediaEngineStore, NavigationRouter, SelectedChannelStore, SelectedGuildStore, showToast, VoiceActions } from "@webpack/common";

import { isHiddenChannel, isHiddenGuild, settings, useLock } from "./state";

interface ChangeableStore {
    emitChange(): void;
}

export const PrivateChannelSortStore = findStoreLazy("PrivateChannelSortStore");
export const PrivateChannelReadStateStore = findStoreLazy("PrivateChannelReadStateStore");

export let hiddenVersion = 0;

export function refreshLists() {
    hiddenVersion++;
    (PrivateChannelSortStore as ChangeableStore).emitChange();
    (PrivateChannelReadStateStore as ChangeableStore).emitChange();
}

function leaveHiddenChannel() {
    if (isHiddenGuild(SelectedGuildStore.getGuildId()) || isHiddenChannel(SelectedChannelStore.getChannelId())) {
        NavigationRouter.transitionTo("/channels/@me");
    }
}

export function requestPin(title: string, body: string) {
    if (!useLock.getState().hasPin) return Promise.resolve(true);
    useLock.getState().prompt?.resolve(false);
    return new Promise<boolean>(resolve => useLock.setState({ prompt: { title, body, resolve } }));
}

export type SecretKind = "guilds" | "dms";

function getKindPrompt(kind: SecretKind) {
    return kind === "guilds"
        ? {
            title: t("Hidden servers", "Gizli sunucular"),
            body: t("Enter your PIN to reveal your hidden servers.", "Gizlediğin sunucuları göstermek için PIN'ini gir.")
        }
        : {
            title: t("Hidden DMs", "Gizli DM'ler"),
            body: t("Enter your PIN to reveal your hidden DMs and groups.", "Gizlediğin DM'leri ve grupları göstermek için PIN'ini gir.")
        };
}

const timers: Partial<Record<SecretKind, ReturnType<typeof setTimeout>>> = {};

export const isOpen = (kind: SecretKind) => kind === "guilds" ? useLock.getState().guildsOpen : useLock.getState().dmsOpen;
const setOpen = (kind: SecretKind, open: boolean) => useLock.setState(kind === "guilds" ? { guildsOpen: open } : { dmsOpen: open });

export function closeKind(kind: SecretKind) {
    clearTimeout(timers[kind]);
    delete timers[kind];
    if (!isOpen(kind)) return;
    setOpen(kind, false);
    refreshLists();
    leaveHiddenChannel();
}

export async function openKind(kind: SecretKind) {
    if (isOpen(kind)) return true;
    const prompt = getKindPrompt(kind);
    const ok = await requestPin(prompt.title, prompt.body);
    if (!ok) return false;
    setOpen(kind, true);
    refreshLists();
    timers[kind] = setTimeout(() => closeKind(kind), settings.store.secretsMinutes * 60_000);
    return true;
}

export const toggleKind = (kind: SecretKind) => isOpen(kind) ? closeKind(kind) : void openKind(kind);

export function closeAll() {
    closeKind("guilds");
    closeKind("dms");
}

let mutedByLock = false;
let deafenedByLock = false;

function applyVoiceLock() {
    if (!SelectedChannelStore.getVoiceChannelId()) return;
    const mode = settings.store.voiceOnLock;
    if (mode === "mute" && !MediaEngineStore.isSelfMute()) {
        VoiceActions.toggleSelfMute();
        mutedByLock = true;
    } else if (mode === "deafen" && !MediaEngineStore.isSelfDeaf()) {
        VoiceActions.toggleSelfDeaf();
        deafenedByLock = true;
    } else if (mode === "disconnect") {
        ChannelActions.selectVoiceChannel(null);
    }
}

function restoreVoice() {
    if (mutedByLock && MediaEngineStore.isSelfMute()) VoiceActions.toggleSelfMute();
    if (deafenedByLock && MediaEngineStore.isSelfDeaf()) VoiceActions.toggleSelfDeaf();
    mutedByLock = deafenedByLock = false;
}

export function unlock() {
    useLock.setState({ locked: false });
    restoreVoice();
}

export function lock() {
    if (!useLock.getState().hasPin) {
        showToast({ text: t("Set a PIN in PrivacyLock settings first.", "Önce PrivacyLock ayarlarından bir PIN belirle."), variant: "critical" });
        return;
    }
    useLock.getState().prompt?.resolve(false);
    if (useLock.getState().locked) return;
    useLock.setState({ locked: true, prompt: undefined, settingsOpenUntil: 0 });
    closeAll();
    applyVoiceLock();
}

function toggle(key: "hiddenGuilds" | "hiddenChannels", id: string) {
    const list = settings.store[key];
    settings.store[key] = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
    refreshLists();
    leaveHiddenChannel();
}

export const toggleGuild = (id: string) => toggle("hiddenGuilds", id);
export const toggleChannel = (id: string) => toggle("hiddenChannels", id);
