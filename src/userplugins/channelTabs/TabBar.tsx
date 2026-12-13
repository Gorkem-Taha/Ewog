import { t, useEwogLanguage } from "@api/EwogI18n";
import ErrorBoundary from "@components/ErrorBoundary";
import { ChannelType } from "@ewog/discord-types/enums";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import {
    ChannelStore,
    ContextMenuApi,
    GuildStore,
    IconUtils,
    Menu,
    ReadStateStore,
    SelectedChannelStore,
    Tooltip,
    useEffect,
    useRef,
    UserStore,
    useStateFromStores
} from "@webpack/common";
import type { MouseEvent as ReactMouseEvent } from "react";

import {
    addOrPinCurrentChannel,
    type ChannelTab,
    closeOtherTabs,
    closeTab,
    navigateToTab,
    resolveChannelDisplayName,
    settings,
    togglePinTab,
    useTabsStore
} from "./store";

const cl = classNameFactory("vc-ctabs-");
const BAR_SETTING_KEYS: ["showUnreadDots", "compactMode"] = ["showUnreadDots", "compactMode"];

type TabIconKind = "text" | "voice" | "announcement" | "thread" | "forum" | "dm" | "group";

interface ResolvedTabMeta {
    id: string;
    name: string;
    guildName: string;
    iconKind: TabIconKind;
    avatarUrl: string | undefined;
    unread: boolean;
    mentions: number;
}

function getIconKind(type: number | undefined): TabIconKind {
    switch (type) {
        case ChannelType.DM:
            return "dm";
        case ChannelType.GROUP_DM:
            return "group";
        case ChannelType.GUILD_VOICE:
        case ChannelType.GUILD_STAGE_VOICE:
            return "voice";
        case ChannelType.GUILD_ANNOUNCEMENT:
            return "announcement";
        case ChannelType.PUBLIC_THREAD:
        case ChannelType.PRIVATE_THREAD:
        case ChannelType.ANNOUNCEMENT_THREAD:
            return "thread";
        case ChannelType.GUILD_FORUM:
        case ChannelType.GUILD_MEDIA:
            return "forum";
        default:
            return "text";
    }
}

function resolveTabMeta(tab: ChannelTab, activeChannelId: string | null, showUnreadDots: boolean): ResolvedTabMeta {
    const channel = ChannelStore.getChannel(tab.id);
    const iconKind = getIconKind(channel?.type);
    const name = resolveChannelDisplayName(tab.id, tab.fallbackName);
    const guild = channel?.guild_id
        ? GuildStore.getGuild(channel.guild_id)
        : tab.guildId
            ? GuildStore.getGuild(tab.guildId)
            : undefined;

    let avatarUrl: string | undefined;
    if (channel?.type === ChannelType.DM) {
        const recipientId = channel.recipients?.[0];
        const recipient = recipientId ? UserStore.getUser(recipientId) : undefined;
        if (recipient) avatarUrl = IconUtils.getUserAvatarURL(recipient, false, 32);
    } else if (channel?.type === ChannelType.GROUP_DM && channel.icon) {
        avatarUrl = IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 32 });
    }

    const isActive = tab.id === activeChannelId;
    const isVoice = iconKind === "voice";
    const mentions = showUnreadDots && !isActive && !isVoice ? ReadStateStore.getMentionCount(tab.id) || 0 : 0;
    const unread = showUnreadDots && !isActive && !isVoice && (mentions > 0 || ReadStateStore.hasUnread(tab.id));

    return {
        id: tab.id,
        name,
        guildName: guild?.name ?? "",
        iconKind,
        avatarUrl,
        unread,
        mentions
    };
}

function tabMetaEqual(a: { activeId: string | null; items: ResolvedTabMeta[]; }, b: { activeId: string | null; items: ResolvedTabMeta[]; }): boolean {
    if (a.activeId !== b.activeId || a.items.length !== b.items.length) return false;
    for (let i = 0; i < a.items.length; i++) {
        const left = a.items[i];
        const right = b.items[i];
        if (
            left.id !== right.id ||
            left.name !== right.name ||
            left.guildName !== right.guildName ||
            left.iconKind !== right.iconKind ||
            left.avatarUrl !== right.avatarUrl ||
            left.unread !== right.unread ||
            left.mentions !== right.mentions
        ) {
            return false;
        }
    }
    return true;
}

function TabIcon({ kind, avatarUrl }: { kind: TabIconKind; avatarUrl?: string; }) {
    if (avatarUrl) {
        return <img className={cl("avatar")} src={avatarUrl} alt="" loading="lazy" />;
    }

    switch (kind) {
        case "voice":
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M11.383 3.079A1 1 0 0 1 12 4v16a1 1 0 0 1-1.617.784L5.69 17H3a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h2.69l4.693-3.784a1 1 0 0 1 1-.137ZM15.5 8.5a1 1 0 0 1 1.414 0 4.95 4.95 0 0 1 0 7 1 1 0 1 1-1.414-1.414 2.95 2.95 0 0 0 0-4.172 1 1 0 0 1 0-1.414Zm2.828-2.828a1 1 0 0 1 1.415 0 8.95 8.95 0 0 1 0 12.656 1 1 0 1 1-1.415-1.414 6.95 6.95 0 0 0 0-9.828 1 1 0 0 1 0-1.414Z" />
                </svg>
            );
        case "announcement":
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M19 4a1 1 0 0 1 1 1v14a1 1 0 0 1-1.58.814L13.1 16H7a3 3 0 0 1-3-3v-2a3 3 0 0 1 3-3h6.1l5.32-3.814A1 1 0 0 1 19 4ZM7 18h2.5l.6 2.4a1 1 0 0 1-.97 1.24H7.8a1 1 0 0 1-.97-.76L6.1 18H7Z" />
                </svg>
            );
        case "thread":
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 4h14M5 10h10M5 16h14M9 20h10" />
                </svg>
            );
        case "forum":
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4 4v-4H6a2 2 0 0 1-2-2V5Z" />
                </svg>
            );
        case "dm":
        case "group":
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-3.86 0-7 2.01-7 4.5V20h14v-1.5c0-2.49-3.14-4.5-7-4.5Z" />
                </svg>
            );
        default:
            return (
                <svg className={cl("icon")} width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
                    <path d="M9.5 4 7.5 20M16.5 4l-2 16M4 9h16M3 15h16" />
                </svg>
            );
    }
}

function PinIcon() {
    return (
        <svg className={cl("pin-icon")} width={11} height={11} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M16 3a1 1 0 0 1 .707.293l4 4A1 1 0 0 1 20 9h-1.586l-3 3 .586 4a1 1 0 0 1-1.696.826L11 14.5l-5.293 5.293a1 1 0 0 1-1.414-1.414L9.586 13l-2.326-3.304A1 1 0 0 1 8.086 8l4 .586 3-3V4a1 1 0 0 1 .914-1Z" />
        </svg>
    );
}

function openTabMenu(event: ReactMouseEvent<HTMLElement>, tab: ChannelTab, activeId: string | null) {
    event.preventDefault();
    event.stopPropagation();

    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu
            navId="vc-ctabs-tab-menu"
            onClose={ContextMenuApi.closeContextMenu}
            aria-label={t("Tab Actions", "Sekme İşlemleri")}
        >
            <Menu.MenuItem
                id="vc-ctabs-pin"
                label={tab.pinned ? t("Unpin Tab", "Sabitlemeyi Kaldır") : t("Pin Tab", "Sekmeyi Sabitle")}
                action={() => togglePinTab(tab.id)}
            />
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-ctabs-close"
                label={t("Close Tab", "Sekmeyi Kapat")}
                action={() => closeTab(tab.id, activeId)}
            />
            <Menu.MenuItem
                id="vc-ctabs-close-others"
                label={t("Close Other Tabs", "Diğer Sekmeleri Kapat")}
                color="danger"
                action={() => closeOtherTabs(tab.id, activeId)}
            />
        </Menu.Menu>
    ));
}

export const ChannelTabsBar = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const { showUnreadDots, compactMode } = settings.use(BAR_SETTING_KEYS);
    const tabs = useTabsStore(state => state.tabs);
    const stripRef = useRef<HTMLDivElement>(null);

    const { activeId, items } = useStateFromStores(
        [SelectedChannelStore, ChannelStore, GuildStore, UserStore, ReadStateStore],
        () => {
            const currentActiveId = SelectedChannelStore.getChannelId() ?? null;
            return {
                activeId: currentActiveId,
                items: tabs.map(tab => resolveTabMeta(tab, currentActiveId, showUnreadDots))
            };
        },
        [tabs, showUnreadDots],
        tabMetaEqual
    );

    useEffect(() => {
        const strip = stripRef.current;
        if (!strip) return;
        const onWheel = (event: WheelEvent) => {
            if (strip.scrollWidth <= strip.clientWidth) return;
            if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                event.preventDefault();
                strip.scrollLeft += event.deltaY;
            }
        };
        strip.addEventListener("wheel", onWheel, { passive: false });
        return () => strip.removeEventListener("wheel", onWheel);
    }, []);

    const currentTab = activeId ? tabs.find(tab => tab.id === activeId) : undefined;
    const addTooltip = !currentTab
        ? t("Add current channel as a tab", "Mevcut kanalı sekme olarak ekle", lang)
        : !currentTab.pinned
            ? t("Pin current channel tab", "Mevcut kanal sekmesini sabitle", lang)
            : t("Current channel is pinned", "Mevcut kanal sabitli", lang);

    return (
        <nav
            className={classes(cl("bar"), compactMode && cl("compact"))}
            aria-label={t("Channel tabs", "Kanal sekmeleri", lang)}
        >
            <div ref={stripRef} className={cl("strip")} role="tablist">
                {tabs.length === 0 ? (
                    <span className={cl("empty")}>
                        {t("Click + to add the current channel as a tab", "Mevcut kanalı sekme olarak eklemek için + tıkla", lang)}
                    </span>
                ) : null}

                {tabs.map((tab, index) => {
                    const meta = items[index];
                    if (!meta) return null;

                    const isActive = tab.id === activeId;
                    const tooltipText = meta.guildName
                        ? `${meta.name} · ${meta.guildName}`
                        : meta.name;

                    return (
                        <Tooltip key={tab.id} text={tooltipText} position="bottom">
                            {tooltipProps => (
                                <div
                                    {...tooltipProps}
                                    role="tab"
                                    tabIndex={0}
                                    aria-selected={isActive}
                                    className={classes(
                                        cl("tab"),
                                        isActive && cl("active"),
                                        tab.pinned && cl("pinned"),
                                        meta.unread && cl("unread")
                                    )}
                                    onClick={() => navigateToTab(tab)}
                                    onKeyDown={event => {
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            navigateToTab(tab);
                                        }
                                    }}
                                    onMouseDown={event => {
                                        if (event.button === 1) event.preventDefault();
                                    }}
                                    onAuxClick={event => {
                                        if (event.button === 1) {
                                            event.preventDefault();
                                            closeTab(tab.id, activeId);
                                        }
                                    }}
                                    onContextMenu={event => openTabMenu(event, tab, activeId)}
                                >
                                    <TabIcon kind={meta.iconKind} avatarUrl={meta.avatarUrl} />
                                    {tab.pinned ? <PinIcon /> : null}
                                    <span className={cl("name")}>{meta.name}</span>
                                    {meta.mentions > 0 ? (
                                        <span className={cl("mention-badge")}>
                                            {meta.mentions > 99 ? "99+" : meta.mentions}
                                        </span>
                                    ) : meta.unread ? (
                                        <span className={cl("unread-dot")} aria-hidden="true" />
                                    ) : null}
                                    <button
                                        type="button"
                                        className={cl("close")}
                                        aria-label={t(`Close ${meta.name}`, `${meta.name} sekmesini kapat`, lang)}
                                        onClick={event => {
                                            event.stopPropagation();
                                            closeTab(tab.id, activeId);
                                        }}
                                    >
                                        ×
                                    </button>
                                </div>
                            )}
                        </Tooltip>
                    );
                })}
            </div>

            <Tooltip text={addTooltip} position="bottom">
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        type="button"
                        className={classes(cl("add-btn"), currentTab?.pinned && cl("add-btn-pinned"))}
                        onClick={addOrPinCurrentChannel}
                        aria-label={addTooltip}
                    >
                        +
                    </button>
                )}
            </Tooltip>
        </nav>
    );
}, { noop: true });
