import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";
import {
    ChannelStore,
    NavigationRouter,
    SelectedChannelStore,
    showToast,
    UserStore,
    zustandCreate
} from "@webpack/common";

export const STORAGE_KEY = "ChannelTabs_tabs_v1";
const MAX_CLOSED_STACK = 25;

const logger = new Logger("ChannelTabs");

export const settings = definePluginSettings({
    showUnreadDots: {
        type: OptionType.BOOLEAN,
        description: "Show unread and mention indicators on inactive channel tabs.",
        default: true
    },
    maxTabs: {
        type: OptionType.SLIDER,
        description: "Maximum number of open unpinned tabs kept in the tab bar.",
        markers: [4, 6, 8, 10, 12, 14, 16],
        default: 10,
        stickToMarkers: false
    },
    compactMode: {
        type: OptionType.BOOLEAN,
        description: "Use a slimmer, more compact channel tab bar height.",
        default: false
    }
});

export interface ChannelTab {
    id: string;
    guildId: string | null;
    pinned: boolean;
    fallbackName: string;
}

interface TabsState {
    tabs: ChannelTab[];
    closedStack: ChannelTab[];
    loaded: boolean;
}

interface TabsStoreHook {
    <T>(selector: (state: TabsState) => T): T;
    getState(): TabsState;
    setState(partial: Partial<TabsState>): void;
}

export const useTabsStore: TabsStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        tabs: [],
        closedStack: [],
        loaded: false
    }))
);

let loadingPromise: Promise<void> | undefined;
let suppressedAutoOpenChannelId: string | null = null;

function isValidTab(value: unknown): value is ChannelTab {
    if (typeof value !== "object" || value === null) return false;
    const record = value as Record<string, unknown>;
    return (
        typeof record.id === "string" &&
        record.id.length > 0 &&
        (typeof record.guildId === "string" || record.guildId === null) &&
        typeof record.pinned === "boolean" &&
        typeof record.fallbackName === "string"
    );
}

function orderTabs(tabs: ChannelTab[]): ChannelTab[] {
    const pinned: ChannelTab[] = [];
    const regular: ChannelTab[] = [];
    for (const tab of tabs) {
        if (tab.pinned) pinned.push(tab);
        else regular.push(tab);
    }
    return [...pinned, ...regular];
}

function trimToMaxTabs(tabs: ChannelTab[], maxTabs: number, keepId?: string | null): ChannelTab[] {
    const limit = Math.max(4, Math.min(16, Math.round(maxTabs)));
    const next = [...tabs];
    while (next.length > limit) {
        const dropIndex = next.findIndex(tab => !tab.pinned && tab.id !== keepId);
        if (dropIndex === -1) break;
        next.splice(dropIndex, 1);
    }
    return next;
}

function persistTabs(tabs: ChannelTab[]): void {
    void DataStore.set(STORAGE_KEY, tabs).catch(err => {
        logger.warn("Failed to save channel tabs.", err);
    });
}

export function resolveChannelDisplayName(channelId: string, fallback = ""): string {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return fallback || channelId;

    if (channel.type === ChannelType.DM) {
        const recipientId = channel.recipients?.[0];
        const recipient = recipientId ? UserStore.getUser(recipientId) : undefined;
        return recipient?.globalName ?? recipient?.username ?? (fallback || t("Direct Message", "Direkt Mesaj"));
    }

    if (channel.type === ChannelType.GROUP_DM) {
        if (channel.name) return channel.name;
        const names = (channel.recipients ?? [])
            .map(id => {
                const user = UserStore.getUser(id);
                return user?.globalName ?? user?.username;
            })
            .filter((name): name is string => Boolean(name));
        return names.length ? names.join(", ") : (fallback || t("Group DM", "Grup Mesajı"));
    }

    return channel.name || fallback || channelId;
}

export function navigateToTab(tab: Pick<ChannelTab, "id" | "guildId">): void {
    suppressedAutoOpenChannelId = null;
    const channel = ChannelStore.getChannel(tab.id);
    const guildId = channel ? (channel.guild_id ?? null) : tab.guildId;
    const path = guildId ? `/channels/${guildId}/${tab.id}` : `/channels/@me/${tab.id}`;
    NavigationRouter.transitionTo(path);
}

export function loadTabs(): Promise<void> {
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
        try {
            const raw = await DataStore.get<unknown>(STORAGE_KEY);
            const seen = new Set<string>();
            const sanitized: ChannelTab[] = [];
            if (Array.isArray(raw)) {
                for (const entry of raw) {
                    if (!isValidTab(entry) || seen.has(entry.id)) continue;
                    seen.add(entry.id);
                    sanitized.push(entry);
                }
            }
            const ordered = orderTabs(sanitized);
            useTabsStore.setState({ tabs: ordered, loaded: true });
        } catch (err) {
            logger.warn("Failed to load channel tabs.", err);
            useTabsStore.setState({ tabs: [], loaded: true });
        }
    })();
    return loadingPromise;
}

export function resetTabsState(): void {
    loadingPromise = undefined;
    suppressedAutoOpenChannelId = null;
}

export function openChannelTab(
    channelId: string,
    guildId?: string | null,
    opts?: { force?: boolean; pin?: boolean; }
): void {
    if (!channelId) return;
    if (!opts?.force && suppressedAutoOpenChannelId === channelId) return;
    suppressedAutoOpenChannelId = null;

    const channel = ChannelStore.getChannel(channelId);
    const resolvedGuildId = channel ? (channel.guild_id ?? null) : (guildId ?? null);
    const fallbackName = resolveChannelDisplayName(channelId);
    const { tabs } = useTabsStore.getState();
    const existingIndex = tabs.findIndex(tab => tab.id === channelId);

    if (existingIndex !== -1) {
        const existing = tabs[existingIndex];
        const nextPinned = opts?.pin ? true : existing.pinned;
        const needsUpdate =
            existing.guildId !== resolvedGuildId ||
            existing.fallbackName !== fallbackName ||
            existing.pinned !== nextPinned;
        if (!needsUpdate) return;

        const updated = tabs.map(tab =>
            tab.id === channelId
                ? { ...tab, guildId: resolvedGuildId, fallbackName, pinned: nextPinned }
                : tab
        );
        const ordered = orderTabs(updated);
        useTabsStore.setState({ tabs: ordered });
        persistTabs(ordered);
        return;
    }

    const created: ChannelTab = {
        id: channelId,
        guildId: resolvedGuildId,
        pinned: Boolean(opts?.pin),
        fallbackName
    };

    const trimmed = trimToMaxTabs([...tabs, created], settings.store.maxTabs, channelId);
    const ordered = orderTabs(trimmed);
    useTabsStore.setState({ tabs: ordered });
    persistTabs(ordered);
}

export function addOrPinCurrentChannel(): void {
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) {
        showToast({
            text: t("Open a channel or DM first to add a tab.", "Sekme eklemek için önce bir kanal veya DM aç."),
            variant: "default"
        });
        return;
    }

    const { tabs } = useTabsStore.getState();
    const existing = tabs.find(tab => tab.id === channelId);
    if (!existing) {
        openChannelTab(channelId, undefined, { force: true });
        showToast({
            text: t("Channel added to tabs.", "Kanal sekmelere eklendi."),
            variant: "success"
        });
        return;
    }

    if (!existing.pinned) {
        togglePinTab(channelId);
        showToast({
            text: t("Current tab pinned.", "Mevcut sekme sabitlendi."),
            variant: "success"
        });
        return;
    }

    showToast({
        text: t("Current channel is already pinned.", "Mevcut kanal zaten sabitli."),
        variant: "default"
    });
}

export function togglePinTab(channelId: string): void {
    const { tabs } = useTabsStore.getState();
    if (!tabs.some(tab => tab.id === channelId)) return;

    const updated = orderTabs(
        tabs.map(tab => (tab.id === channelId ? { ...tab, pinned: !tab.pinned } : tab))
    );
    useTabsStore.setState({ tabs: updated });
    persistTabs(updated);
}

export function closeTab(channelId: string, activeChannelId?: string | null): void {
    const { tabs, closedStack } = useTabsStore.getState();
    const index = tabs.findIndex(tab => tab.id === channelId);
    if (index === -1) return;

    const removed = tabs[index];
    const nextTabs = tabs.filter(tab => tab.id !== channelId);
    const nextClosed = [removed, ...closedStack.filter(item => item.id !== removed.id)].slice(0, MAX_CLOSED_STACK);

    useTabsStore.setState({ tabs: nextTabs, closedStack: nextClosed });
    persistTabs(nextTabs);

    const currentId = activeChannelId ?? SelectedChannelStore.getChannelId();
    if (currentId === channelId) {
        if (nextTabs.length > 0) {
            const fallbackIndex = Math.min(index, nextTabs.length - 1);
            navigateToTab(nextTabs[fallbackIndex]);
        } else {
            suppressedAutoOpenChannelId = channelId;
        }
    }
}

export function closeOtherTabs(keepChannelId: string, activeChannelId?: string | null): void {
    const { tabs, closedStack } = useTabsStore.getState();
    const removed: ChannelTab[] = [];
    const kept: ChannelTab[] = [];

    for (const tab of tabs) {
        if (tab.id === keepChannelId || tab.pinned) {
            kept.push(tab);
        } else {
            removed.push(tab);
        }
    }

    if (removed.length === 0) return;

    const removedIds = new Set(removed.map(tab => tab.id));
    const nextClosed = [
        ...removed.reverse(),
        ...closedStack.filter(item => !removedIds.has(item.id))
    ].slice(0, MAX_CLOSED_STACK);

    useTabsStore.setState({ tabs: kept, closedStack: nextClosed });
    persistTabs(kept);

    const currentId = activeChannelId ?? SelectedChannelStore.getChannelId();
    if (currentId && !kept.some(tab => tab.id === currentId)) {
        const target = kept.find(tab => tab.id === keepChannelId) ?? kept[0];
        if (target) navigateToTab(target);
    }
}

export function reopenClosedTab(): boolean {
    const { closedStack } = useTabsStore.getState();
    const [latest, ...rest] = closedStack;
    if (!latest) return false;

    useTabsStore.setState({ closedStack: rest });
    openChannelTab(latest.id, latest.guildId, { force: true, pin: latest.pinned });
    navigateToTab(latest);
    return true;
}

export function cycleTab(direction: -1 | 1, activeChannelId?: string | null): boolean {
    const { tabs } = useTabsStore.getState();
    if (tabs.length < 2) return false;

    const currentId = activeChannelId ?? SelectedChannelStore.getChannelId();
    const currentIndex = tabs.findIndex(tab => tab.id === currentId);
    const nextIndex = currentIndex === -1
        ? (direction === 1 ? 0 : tabs.length - 1)
        : (currentIndex + direction + tabs.length) % tabs.length;

    navigateToTab(tabs[nextIndex]);
    return true;
}

export function enforceMaxTabsLimit(): void {
    const { tabs } = useTabsStore.getState();
    const activeId = SelectedChannelStore.getChannelId();
    const trimmed = trimToMaxTabs(tabs, settings.store.maxTabs, activeId);
    if (trimmed.length === tabs.length) return;
    useTabsStore.setState({ tabs: trimmed });
    persistTabs(trimmed);
}
