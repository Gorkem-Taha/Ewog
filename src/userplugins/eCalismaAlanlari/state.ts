import { isPluginEnabled } from "@api/PluginManager";
import { captureTabLayout, switchTabLayout, type TabLayout } from "@ewogplugins/channelTabs/util/tabs";
import { settings as dmSettings } from "@plugins/pinDms";
import { createLocalList } from "@userplugins/eInbox/localList";
import { loadPin } from "@userplugins/eLock/pin";
import { isHiddenTarget } from "@userplugins/eLock/state";
import { Logger } from "@utils/Logger";
import { ChannelStore, GuildStore, NavigationRouter, UserStore } from "@webpack/common";

export type WorkspacePin = { guildId: string; channelId?: string; };

export interface Workspace {
    ownerId: string;
    id: string;
    name: string;
    active: boolean;
    layout: TabLayout;
    pins: WorkspacePin[];
}

export const spaces = createLocalList<Workspace>("ECalismaAlanlari");
export const logger = new Logger("ECalismaAlanlari");
const emptyLayout: TabLayout = { tabs: [], selected: -1 };
let switching = false;

export const pinKey = (pin: WorkspacePin) => `${pin.guildId}/${pin.channelId ?? ""}`;
export const belongsTo = (ownerId: string) => spaces.useList.getState().items.filter(space => space.ownerId === ownerId);
export const activeSpace = (ownerId: string) => belongsTo(ownerId).find(space => space.active);

export const visiblePin = (pin: WorkspacePin) => !isHiddenTarget(pin);

export function pinLabel(pin: WorkspacePin) {
    if (!pin.channelId) return GuildStore.getGuild(pin.guildId)?.name ?? "Sunucu";
    const channel = ChannelStore.getChannel(pin.channelId);
    if (pin.guildId !== "@me") return channel ? `#${channel.name}` : "Kanal";
    const recipient = channel?.isDM() ? channel.getRecipientId() : undefined;
    const user = recipient ? UserStore.getUser(recipient) : undefined;
    return (user && (user.globalName ?? user.username)) || channel?.name || "Özel sohbet";
}

export function openPin(pin: WorkspacePin) {
    if (!visiblePin(pin)) return;
    if (pin.channelId) NavigationRouter.transitionTo(`/channels/${pin.guildId}/${pin.channelId}`);
    else NavigationRouter.transitionToGuild(pin.guildId);
}

function visibleLayout({ tabs, selected }: TabLayout): TabLayout {
    const visible = tabs.filter(visiblePin);
    return { tabs: visible, selected: visible.indexOf(tabs[selected]) };
}

function mergeLayout(current: TabLayout, saved: TabLayout): TabLayout {
    const next = visibleLayout(current);
    return { ...next, tabs: [...next.tabs, ...saved.tabs.filter(tab => !visiblePin(tab))] };
}

export async function loadWorkspaceLayout(ownerId: string) {
    await spaces.load();
    const space = activeSpace(ownerId);
    if (space && isPluginEnabled("ELock")) await loadPin();
    return space && visibleLayout(space.layout);
}

export function saveWorkspaceLayout(ownerId: string, current: TabLayout) {
    if (switching) return;
    const active = activeSpace(ownerId);
    if (!active) return;
    void spaces.update(items => {
        const workspace = items.find(item => item.id === active.id && item.ownerId === ownerId && item.active);
        if (!workspace) return items;
        const layout = mergeLayout(current, workspace.layout);
        const previous = workspace.layout;
        if (previous.selected === layout.selected && previous.tabs.length === layout.tabs.length &&
            previous.tabs.every((tab, index) => pinKey(tab) === pinKey(layout.tabs[index]) && tab.compact === layout.tabs[index].compact)) return items;
        return items.map(item => item === workspace ? { ...item, layout } : item);
    }).catch(error => logger.warn("Sekme düzeni kaydedilemedi.", error));
}

function initialPins(ownerId: string, layout: TabLayout) {
    const categories = isPluginEnabled("PinDMs") ? dmSettings.store.userBasedCategoryList[ownerId] ?? [] : [];
    const pins = [
        ...categories.flatMap(category => category.channels.map(channelId => ({ guildId: "@me", channelId }))),
        ...layout.tabs.filter(tab => tab.guildId !== "@me").map(tab => ({ guildId: tab.guildId }))
    ];
    return [...new Map(pins.map(pin => [pinKey(pin), pin])).values()].filter(visiblePin);
}

export async function activateSpace(ownerId: string, id: string, creating?: { name: string; copyCurrent: boolean; }) {
    if (switching || UserStore.getCurrentUser()?.id !== ownerId) return false;
    switching = true;
    try {
        let target: Workspace | undefined;
        await spaces.update(items => {
            const owned = items.filter(item => item.ownerId === ownerId);
            const previous = owned.find(item => item.active);
            const existing = owned.find(item => item.id === id);
            if (existing?.active || (!creating && !existing) || UserStore.getCurrentUser()?.id !== ownerId) return items;

            const live = captureTabLayout(ownerId) ?? previous?.layout ?? emptyLayout;
            const captured = previous ? mergeLayout(live, previous.layout) : visibleLayout(live);
            const next = items.map(item => item === previous ? { ...item, active: false, layout: captured } : item);
            if (creating) {
                if (!previous && !owned.length && !creating.copyCurrent && captured.tabs.length) {
                    next.push({ ownerId, id: crypto.randomUUID(), name: "Mevcut düzen", active: false, layout: captured, pins: initialPins(ownerId, captured) });
                }
                target = {
                    id, ownerId, name: creating.name, active: true,
                    layout: creating.copyCurrent ? visibleLayout(live) : emptyLayout,
                    pins: creating.copyCurrent ? previous?.pins.filter(visiblePin) ?? initialPins(ownerId, captured) : []
                };
                next.push(target);
            } else if (existing) {
                target = { ...existing, active: true };
                next[next.indexOf(existing)] = target;
            }
            return next;
        });
        if (!target || UserStore.getCurrentUser()?.id !== ownerId) return false;
        switchTabLayout(ownerId, visibleLayout(target.layout));
        return true;
    } finally {
        switching = false;
    }
}

export function toggleWorkspacePin(ownerId: string, spaceId: string, pin: WorkspacePin) {
    if (UserStore.getCurrentUser()?.id !== ownerId || !visiblePin(pin)) return Promise.resolve();
    return spaces.update(items => items.map(space => {
        if (space.ownerId !== ownerId || space.id !== spaceId) return space;
        const key = pinKey(pin);
        const pins = space.pins.some(item => pinKey(item) === key) ? space.pins.filter(item => pinKey(item) !== key) : [...space.pins, pin];
        return { ...space, pins };
    }));
}
