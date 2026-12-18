import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { addHeaderBarButton, HeaderBarButton, removeHeaderBarButton } from "@api/HeaderBar";
import { showNotification } from "@api/Notifications";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, Guild, User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin, { type PluginNative } from "@utils/types";
import { ChannelStore, createRoot, FluxDispatcher, Menu, NavigationRouter, RelationshipStore, useMemo, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { closeAll, hiddenVersion, lock, openKind, PrivateChannelReadStateStore, PrivateChannelSortStore, requestPin, type SecretKind, toggleChannel, toggleGuild, toggleKind } from "./actions";
import { LOCK_PATHS, LockIcon, LockLayer } from "./LockLayer";
import { loadPin } from "./pin";
import { SettingsPanel } from "./SettingsPanel";
import { dmsLocked, guildsLocked, isHiddenChannel, isHiddenGuild, isHiddenUser, isListedChannel, isListedGuild, isLocked, isProtectedDm, settings, useLock } from "./state";

interface GuildNode {
    type: string;
    id: string | number;
    children: GuildNode[];
}

interface QuickSwitcherResult {
    type: string;
    record?: { id?: string; guild_id?: string; };
}

interface FluxAction {
    type: string;
    guildId?: string | null;
    channelId?: string | null;
    title?: string;
    body?: string;
    icon?: string;
    trackingProps?: { channel_id?: string; guild_id?: string; };
}

interface StoreWithIds {
    getPrivateChannelIds(): string[];
    getUnreadPrivateChannelIds(): string[];
}

const Native = EwogNative.pluginHelpers.PrivacyLock as PluginNative<typeof import("./native")>;

let root: Root | undefined;
let systemTimer: ReturnType<typeof setInterval> | undefined;
let checkingSystemLock = false;
let container: HTMLDivElement | undefined;
let lastActivity = Date.now();
let idleTimer: ReturnType<typeof setInterval> | undefined;
const restore: (() => void)[] = [];

function memoFilter(original: () => string[]) {
    let input: string[] | undefined;
    let version = -1;
    let output: string[] = [];
    return () => {
        const ids = original();
        if (!dmsLocked() && !guildsLocked()) return ids;
        if (ids !== input || version !== hiddenVersion) {
            input = ids;
            version = hiddenVersion;
            output = ids.filter(id => !isHiddenChannel(id));
        }
        return output;
    };
}

function wrapStore(store: StoreWithIds, method: "getPrivateChannelIds" | "getUnreadPrivateChannelIds") {
    const original = store[method];
    store[method] = memoFilter(original.bind(store));
    restore.push(() => store[method] = original);
}

function interceptor(action: FluxAction) {
    if (action.type === "CHANNEL_SELECT" && (isHiddenGuild(action.guildId) || isHiddenChannel(action.channelId))) {
        const kind: SecretKind = isHiddenGuild(action.guildId) ? "guilds" : "dms";
        const target = `/channels/${action.guildId ?? "@me"}/${action.channelId ?? ""}`;
        setTimeout(() => {
            NavigationRouter.transitionTo("/channels/@me");
            void openKind(kind).then(ok => ok && NavigationRouter.transitionTo(target));
        });
        return true;
    }

    if (action.type === "NOTIFICATION_CREATE") {
        const channelId = action.trackingProps?.channel_id ?? action.channelId;
        const guildId = action.trackingProps?.guild_id ?? action.guildId;
        if (isProtectedDm(channelId) || isHiddenGuild(guildId) || isHiddenChannel(channelId)) return true;
        if (isLocked() && settings.store.sanitizeNotifications) {
            action.title = "Ewog";
            action.body = t("You have a new notification.", "Yeni bir bildirimin var.");
            action.icon = undefined;
        }
    }
    return false;
}

function onActivity() {
    if (!settings.store.idleMinutes || useLock.getState().locked) return;
    lastActivity = Date.now();
}

function isBlocking() {
    const { locked, prompt, hasPin } = useLock.getState();
    return (locked && hasPin) || Boolean(prompt);
}

function shieldKeys(e: KeyboardEvent) {
    if (!isBlocking()) return;
    if (!container?.contains(e.target as Node)) e.preventDefault();
    e.stopImmediatePropagation();
}

function onKeyDown(e: KeyboardEvent) {
    if (isBlocking()) return shieldKeys(e);
    if (settings.store.hotkey && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        e.stopPropagation();
        lock();
    }
}

function onVisibility() {
    if (document.hidden && settings.store.lockOnHide && useLock.getState().hasPin) lock();
}

async function checkSystemLock() {
    if (checkingSystemLock) return;
    const { hasPin, locked } = useLock.getState();
    if (!settings.store.systemLock || !hasPin || locked) return;
    checkingSystemLock = true;
    try {
        if (await Native.isSystemLocked() && systemTimer) lock();
    } catch {
        // Ignore transient native lock check errors
    } finally {
        checkingSystemLock = false;
    }
}

function checkIdle() {
    const minutes = settings.store.idleMinutes;
    if (minutes && useLock.getState().hasPin && !useLock.getState().locked && Date.now() - lastActivity > minutes * 60_000) lock();
}

const HIDDEN_KEYS: ["hiddenGuilds"] = ["hiddenGuilds"];

function filterGuildNodes(nodes: GuildNode[], hidden: Set<string>): GuildNode[] {
    return nodes.flatMap(node => {
        if (node.type === "guild" && hidden.has(String(node.id))) return [];
        if (node.type !== "folder") return [node];
        const children = node.children.filter(child => !hidden.has(String(child.id)));
        return children.length ? [{ ...node, children }] : [];
    });
}

const guildMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild || !useLock.getState().hasPin) return;
    children.push(<Menu.MenuCheckboxItem id="vc-elock-guild" label={t("Hide (PrivacyLock)", "Gizle (PrivacyLock)")} checked={isListedGuild(guild.id)} action={() => toggleGuild(guild.id)} />);
};

const userMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dmId = channel?.isDM() ? channel.id : user && ChannelStore.getDMFromUserId(user.id);
    if (!dmId || !useLock.getState().hasPin) return;
    children.push(<Menu.MenuCheckboxItem id="vc-elock-dm" label={t("Hide DM (PrivacyLock)", "DM'i gizle (PrivacyLock)")} checked={isListedChannel(dmId)} action={() => toggleChannel(dmId)} />);
};

const groupMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel || !useLock.getState().hasPin) return;
    children.push(<Menu.MenuCheckboxItem id="vc-elock-group" label={t("Hide group (PrivacyLock)", "Grubu gizle (PrivacyLock)")} checked={isListedChannel(channel.id)} action={() => toggleChannel(channel.id)} />);
};

const KIND_PATHS = {
    guilds: "M3 3h13a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm2 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2ZM3 11h8v6H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Zm2 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z",
    dms: "M4 2h12a2 2 0 0 1 2 2v5h-2V4H4v9h2v3l3-3h2v2H9.6l-4.1 3.6A.9.9 0 0 1 4 17.9V15a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
};

function kindIcon(kind: SecretKind, open: boolean) {
    return function KindIcon() {
        return (
            <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor">
                <path fillRule="evenodd" d={KIND_PATHS[kind]} />
                <g transform="translate(11.5 10.5) scale(0.55)">
                    <path d={open ? LOCK_PATHS.open : LOCK_PATHS.closed} />
                </g>
            </svg>
        );
    };
}

const ICONS = {
    guilds: { open: kindIcon("guilds", true), closed: kindIcon("guilds", false) },
    dms: { open: kindIcon("dms", true), closed: kindIcon("dms", false) }
};

const LIST_KEYS: ["hiddenGuilds", "hiddenChannels"] = ["hiddenGuilds", "hiddenChannels"];

const AppLockButton = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const hasPin = useLock(s => s.hasPin);
    if (!hasPin) return null;
    return <HeaderBarButton icon={LockIcon} tooltip={t("Lock Ewog", "Ewog'u kilitle", lang)} onClick={lock} />;
}, { noop: true });

const KindLockButton = ErrorBoundary.wrap(({ kind }: { kind: SecretKind; }) => {
    const lang = useEwogLanguage();
    const hasPin = useLock(s => s.hasPin);
    const open = useLock(s => kind === "guilds" ? s.guildsOpen : s.dmsOpen);
    const { hiddenGuilds, hiddenChannels } = settings.use(LIST_KEYS);
    if (!hasPin) return null;

    const count = kind === "guilds" ? hiddenGuilds.length : hiddenChannels.length;
    const nameEn = kind === "guilds" ? "servers" : "DMs";
    const nameTr = kind === "guilds" ? "sunucular" : "DM'ler";
    const tooltip = !count
        ? t(
            `No hidden ${nameEn}. Right-click and choose "Hide (PrivacyLock)" to add one.`,
            `Gizli ${nameTr} yok. Sağ tıklayıp "Gizle (PrivacyLock)" ile ekleyebilirsin.`,
            lang
        )
        : open
            ? t(`Hidden ${nameEn} unlocked. Click to lock.`, `Gizli ${nameTr} açık. Kilitlemek için tıkla.`, lang)
            : t(`Hidden ${nameEn} locked (${count}). Click to unlock.`, `Gizli ${nameTr} kilitli (${count}). Açmak için tıkla.`, lang);

    return (
        <HeaderBarButton
            icon={open ? ICONS[kind].open : ICONS[kind].closed}
            tooltip={tooltip}
            selected={open}
            onClick={() => count ? toggleKind(kind) : undefined}
        />
    );
}, { noop: true });

const HEADER_BUTTONS = [
    { id: "vc-elock-dms", render: () => <KindLockButton kind="dms" />, priority: 1, icon: ICONS.dms.closed },
    { id: "vc-elock-guilds", render: () => <KindLockButton kind="guilds" />, priority: 2, icon: ICONS.guilds.closed },
    { id: "vc-elock-app", render: () => <AppLockButton />, priority: 3, icon: LockIcon }
];

export default definePlugin({
    name: "PrivacyLock",
    description: "Add a PIN lock to Ewog with startup and idle locking, hidden servers and chats, PIN-protected settings, and sanitized notifications while locked.",
    tags: ["Privacy", "Utility"],
    authors: [EwogDevs.OWog],
    settings,
    settingsAboutComponent: SettingsPanel,
    dependencies: ["HeaderBarAPI"],

    patches: [
        {
            find: '("guildsnav")',
            replacement: {
                match: /(\i)(\.map\(.{0,30}\}\),\i)/,
                replace: "$self.useVisibleGuildNodes($1)$2"
            }
        },
        {
            find: "#{intl::MfbDzS::raw}",
            replacement: {
                match: /(?<=renderResults\(\){.{0,100})let{query/,
                replace: "this.props.results=$self.filterSwitcherResults(this.props.results);$&"
            }
        },
        {
            find: "openUserSettings:async function(",
            replacement: {
                match: /openUserSettings:async function\(\i\){/,
                replace: "$&if(!await $self.allowSettings())return;"
            }
        }
    ],

    contextMenus: {
        "guild-context": guildMenu,
        "user-context": userMenu,
        "gdm-context": groupMenu
    },

    flux: {
        MESSAGE_CREATE({ message, optimistic }: {
            message: { channel_id: string; author: { id: string; }; };
            optimistic?: boolean;
        }) {
            if (optimistic || !settings.store.anonymousDmNotifications || !isProtectedDm(message.channel_id)) return;
            if (message.author.id === UserStore.getCurrentUser()?.id || RelationshipStore.isBlocked(message.author.id)) return;
            return showNotification({ title: "Ewog", body: t("New message in a hidden chat.", "Gizli bir sohbete yeni mesaj geldi."), noPersist: true });
        }
    },

    useVisibleGuildNodes(nodes: GuildNode[]) {
        const hidden = useLock(s => s.hasPin && !s.guildsOpen);
        const { hiddenGuilds } = settings.use(HIDDEN_KEYS);
        return useMemo(
            () => hidden && hiddenGuilds.length ? filterGuildNodes(nodes, new Set(hiddenGuilds)) : nodes,
            [nodes, hidden, hiddenGuilds]
        );
    },

    filterSwitcherResults(results: QuickSwitcherResult[]) {
        return results.filter(({ type, record }) => {
            if (!record) return true;
            if (type === "GUILD") return !isHiddenGuild(record.id);
            if (type === "USER") return !isHiddenUser(record.id);
            return !isHiddenGuild(record.guild_id) && !isHiddenChannel(record.id);
        });
    },

    async allowSettings() {
        const { hasPin, settingsOpenUntil } = useLock.getState();
        if (!hasPin || !settings.store.lockSettings || settingsOpenUntil > Date.now()) return true;
        const ok = await requestPin(
            t("Settings locked", "Ayarlar kilitli"),
            t("Enter your PIN to open settings.", "Ayarları açmak için PIN'ini gir.")
        );
        if (ok) useLock.setState({ settingsOpenUntil: Date.now() + 10 * 60_000 });
        return ok;
    },

    async start() {
        await loadPin();
        if (settings.store.lockOnStart && useLock.getState().hasPin) useLock.setState({ locked: true });

        container = document.createElement("div");
        container.className = "vc-elock-root";
        document.body.append(container);
        root = createRoot(container);
        root.render(<LockLayer />);

        wrapStore(PrivateChannelSortStore as StoreWithIds, "getPrivateChannelIds");
        wrapStore(PrivateChannelReadStateStore as StoreWithIds, "getUnreadPrivateChannelIds");
        FluxDispatcher.addInterceptor(interceptor);

        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("keypress", shieldKeys, true);
        window.addEventListener("keyup", shieldKeys, true);
        window.addEventListener("mousemove", onActivity, { passive: true });
        window.addEventListener("mousedown", onActivity, { passive: true });
        window.addEventListener("keydown", onActivity, { passive: true });
        window.addEventListener("wheel", onActivity, { passive: true });
        document.addEventListener("visibilitychange", onVisibility);
        void Native.initSystemLockMonitor?.();
        idleTimer = setInterval(checkIdle, 15_000);
        systemTimer = setInterval(checkSystemLock, 10_000);
        for (const { id, render, priority, icon } of HEADER_BUTTONS) addHeaderBarButton(id, render, priority, icon);
    },

    stop() {
        clearInterval(idleTimer);
        clearInterval(systemTimer);
        idleTimer = systemTimer = undefined;
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("keypress", shieldKeys, true);
        window.removeEventListener("keyup", shieldKeys, true);
        window.removeEventListener("mousemove", onActivity);
        window.removeEventListener("mousedown", onActivity);
        window.removeEventListener("keydown", onActivity);
        window.removeEventListener("wheel", onActivity);
        document.removeEventListener("visibilitychange", onVisibility);

        const interceptors = FluxDispatcher._interceptors ?? [];
        const index = interceptors.indexOf(interceptor);
        if (index !== -1) interceptors.splice(index, 1);
        restore.splice(0).forEach(fn => fn());

        for (const { id } of HEADER_BUTTONS) removeHeaderBarButton(id);
        closeAll();
        useLock.setState({ locked: false, prompt: undefined });
        root?.unmount();
        container?.remove();
        root = container = undefined;
    }
});
