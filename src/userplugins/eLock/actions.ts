import { findStoreLazy } from "@webpack";
import { NavigationRouter, SelectedChannelStore, SelectedGuildStore, showToast } from "@webpack/common";

import { isHiddenChannel, isHiddenGuild, settings, useLock } from "./state";

interface ChangeableStore {
    emitChange(): void;
}

export const PrivateChannelSortStore = findStoreLazy("PrivateChannelSortStore");
export const PrivateChannelReadStateStore = findStoreLazy("PrivateChannelReadStateStore");

let secretsTimer: ReturnType<typeof setTimeout> | undefined;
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

export function closeSecrets() {
    clearTimeout(secretsTimer);
    secretsTimer = undefined;
    if (!useLock.getState().secretsOpen) return;
    useLock.setState({ secretsOpen: false });
    leaveHiddenChannel();
    refreshLists();
}

export async function openSecrets() {
    if (useLock.getState().secretsOpen) return true;
    const ok = await requestPin("Gizli sohbetler", "Gizlediğin sunucuları ve sohbetleri göstermek için PIN'ini gir.");
    if (!ok) return false;
    useLock.setState({ secretsOpen: true });
    refreshLists();
    secretsTimer = setTimeout(closeSecrets, settings.store.secretsMinutes * 60_000);
    return true;
}

export function lock() {
    if (!useLock.getState().hasPin) {
        showToast({ text: "Önce ELock ayarlarından bir PIN belirle.", variant: "critical" });
        return;
    }
    useLock.getState().prompt?.resolve(false);
    useLock.setState({ locked: true, prompt: undefined, settingsOpenUntil: 0 });
    closeSecrets();
}

function toggle(key: "hiddenGuilds" | "hiddenChannels", id: string) {
    const list = settings.store[key];
    settings.store[key] = list.includes(id) ? list.filter(x => x !== id) : [...list, id];
    refreshLists();
    if (!useLock.getState().secretsOpen) leaveHiddenChannel();
}

export const toggleGuild = (id: string) => toggle("hiddenGuilds", id);
export const toggleChannel = (id: string) => toggle("hiddenChannels", id);
