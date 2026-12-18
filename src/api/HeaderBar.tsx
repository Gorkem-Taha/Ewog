import { getEwogLanguage, t } from "@api/EwogI18n";
import ErrorBoundary from "@components/ErrorBoundary";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import { findComponentByCodeLazy, findCssClassesLazy } from "@webpack";
import { Clickable, ContextMenuApi, Menu, showToast, Tooltip, useEffect, useRef, useState } from "@webpack/common";
import type { ComponentType, CSSProperties, JSX, MouseEvent, MouseEventHandler, ReactNode } from "react";

import { Settings, useSettings } from "./Settings";

const logger = new Logger("HeaderBarAPI");

const HeaderBarClasses = findCssClassesLazy("clickable", "selected", "badge", "badgeContainer");
const HeaderBarIcon = findComponentByCodeLazy("tooltipPosition:", '"aria-haspopup":', '"data-jump-section":') as ComponentType<ChannelToolbarButtonProps>;

export interface HeaderBarButtonProps {
    /** The icon component to render inside the button */
    icon: ComponentType<any>;
    /** Tooltip text shown on hover. Pass null to disable tooltip */
    tooltip: ReactNode;
    /** Called when the button is clicked */
    onClick?: MouseEventHandler<HTMLDivElement>;
    /** Called when the button is right-clicked */
    onContextMenu?: MouseEventHandler<HTMLDivElement>;
    /** Additional CSS class names */
    className?: string;
    /** Size of the icon in pixels */
    iconSize?: number;
    /** Tooltip position relative to the button */
    position?: "top" | "bottom" | "left" | "right";
    /** Whether the button appears in a selected/active state */
    selected?: boolean;
    /** Aria label for accessibility */
    "aria-label"?: string;
}

export interface ChannelToolbarButtonProps extends HeaderBarButtonProps {
    /** CSS class name for the icon element */
    iconClassName?: string;
    /** Tooltip position relative to the button */
    position?: "top" | "bottom" | "left" | "right";
    /** Whether the button appears in a selected/active state */
    selected?: boolean;
    /** Whether the button is disabled */
    disabled?: boolean;
    /** Whether to show a notification badge */
    showBadge?: boolean;
    /** Position of the notification badge */
    badgePosition?: "top" | "bottom";
}

export type HeaderBarButtonFactory = () => JSX.Element | null;

export interface HeaderBarButtonData {
    /** Function that renders the button component */
    render: HeaderBarButtonFactory;
    /** Icon component used for settings UI display */
    icon: ComponentType<any>;
    /** Higher priority buttons appear further right. Default: 0 */
    priority?: number;
    /** Where to render the button. Default: "headerbar" */
    location?: "headerbar" | "channeltoolbar";
}

interface ButtonEntry {
    render: HeaderBarButtonFactory;
    priority: number;
    icon?: ComponentType<any>;
}

/**
 * Button component for the top header bar (title bar area).
 *
 * @example
 * <HeaderBarButton
 *     icon={MyIcon}
 *     tooltip="My Button"
 *     onClick={() => console.log("clicked")}
 * />
 */
export function HeaderBarButton(props: HeaderBarButtonProps & { ref?: React.RefObject<any>; }) {
    const {
        icon: Icon,
        tooltip,
        onClick,
        onContextMenu,
        className,
        iconSize = 18,
        position = "bottom",
        selected,
        ref,
        "aria-label": ariaLabel,
    } = props;

    const label = ariaLabel ?? (typeof tooltip === "string" ? tooltip : undefined);

    return (
        <Tooltip text={tooltip ?? ""} position={position} shouldShow={tooltip != null}>
            {({ onMouseEnter, onMouseLeave }) => (
                <Clickable
                    {...{ innerRef: ref } as any}
                    className={classes(HeaderBarClasses.clickable, className)}
                    style={{ width: Math.max(iconSize, 24), height: Math.max(iconSize, 24), boxSizing: "content-box", justifyContent: "center" }}
                    onClick={onClick}
                    onContextMenu={onContextMenu}
                    onMouseEnter={onMouseEnter}
                    onMouseLeave={onMouseLeave}
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    aria-expanded={selected}
                >
                    <Icon size="custom" width={iconSize} height={iconSize} color="currentColor" />
                </Clickable>
            )}
        </Tooltip>
    );
}

/**
 * Button component for the channel toolbar (below the search bar).
 * Automatically handles selected state styling.
 *
 * @example
 * <ChannelToolbarButton
 *     icon={MyIcon}
 *     tooltip={isOpen ? null : "My Button"}
 *     onClick={() => setOpen(v => !v)}
 *     selected={isOpen}
 * />
 */
export function ChannelToolbarButton(props: ChannelToolbarButtonProps) {
    return <HeaderBarIcon {...props} />;
}

export const HeaderBarButtonMap = new Map<string, ButtonEntry>();
export const ChannelToolbarButtonMap = new Map<string, ButtonEntry>();

const headerBarButtons = HeaderBarButtonMap;
const channelToolbarButtons = ChannelToolbarButtonMap;

const headerBarListeners = new Set<() => void>();
const channelToolbarListeners = new Set<() => void>();

const HEADER_BAR_SETTINGS_KEYS: Parameters<typeof useSettings>[0] = [
    "uiElements.headerBarButtons.*",
    "uiElements.headerBarOrder"
];
const CHANNEL_TOOLBAR_SETTINGS_KEYS: Parameters<typeof useSettings>[0] = [
    "uiElements.channelToolbarButtons.*",
    "uiElements.channelToolbarOrder"
];

let openUiElementsHandler: (() => void) | null = null;

export function registerOpenUIElementsHandler(handler: () => void) {
    openUiElementsHandler = handler;
}

export function sortOrderedButtons<T extends { priority?: number; }>(
    entries: [string, T][],
    order?: readonly string[]
): [string, T][] {
    const orderList = Array.isArray(order) ? order : [];
    return [...entries].sort(([idA, a], [idB, b]) => {
        const idxA = orderList.indexOf(idA);
        const idxB = orderList.indexOf(idB);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return (a.priority ?? 0) - (b.priority ?? 0);
    });
}

export function subscribeHeaderBarButtons(listener: () => void): () => void {
    headerBarListeners.add(listener);
    return () => { headerBarListeners.delete(listener); };
}

export function subscribeChannelToolbarButtons(listener: () => void): () => void {
    channelToolbarListeners.add(listener);
    return () => { channelToolbarListeners.delete(listener); };
}

/**
 * Adds a button to the header bar (title bar area).
 *
 * @param id - Unique identifier for the button (e.g., "my-plugin-button")
 * @param render - Function that returns the button JSX
 * @param priority - Higher values appear further right. Default: 0
 *
 * @example
 * addHeaderBarButton("my-button", () => (
 *     <HeaderBarButton
 *         icon={MyIcon}
 *         tooltip="My Button"
 *         onClick={handleClick}
 *     />
 * ));
 */
export function addHeaderBarButton(id: string, render: HeaderBarButtonFactory, priority = 0, icon?: ComponentType<any>) {
    headerBarButtons.set(id, { render, priority, icon });
    headerBarListeners.forEach(listener => listener());
}

/**
 * Removes a button from the header bar.
 *
 * @param id - The identifier used when adding the button
 */
export function removeHeaderBarButton(id: string) {
    headerBarButtons.delete(id);
    headerBarListeners.forEach(listener => listener());
}

/**
 * Adds a button to the channel toolbar (below the search bar, next to pins/members).
 *
 * @param id - Unique identifier for the button (e.g., "my-plugin-toolbar")
 * @param render - Function that returns the button JSX
 * @param priority - Higher values appear further right. Default: 0
 *
 * @example
 * addChannelToolbarButton("my-toolbar", () => (
 *     <ChannelToolbarButton
 *         icon={MyIcon}
 *         tooltip="My Button"
 *         onClick={handleClick}
 *     />
 * ));
 */
export function addChannelToolbarButton(id: string, render: HeaderBarButtonFactory, priority = 0, icon?: ComponentType<any>) {
    channelToolbarButtons.set(id, { render, priority, icon });
    channelToolbarListeners.forEach(listener => listener());
}

/**
 * Removes a button from the channel toolbar.
 *
 * @param id - The identifier used when adding the button
 */
export function removeChannelToolbarButton(id: string) {
    channelToolbarButtons.delete(id);
    channelToolbarListeners.forEach(listener => listener());
}

function HeaderBarButtonContextMenu({ id, isChannelToolbar }: { id: string; isChannelToolbar: boolean; }) {
    const lang = getEwogLanguage();
    const hideLabel = isChannelToolbar
        ? t("Hide this button from channel toolbar", "Bu butonu kanal çubuğundan gizle", lang)
        : t("Hide this button", "Bu butonu üst çubuktan gizle", lang);
    const manageLabel = t("Manage Top Bar Buttons...", "Üst Çubuk Butonlarını Yönet...", lang);

    const hideButton = () => {
        const sectionKey = isChannelToolbar ? "channelToolbarButtons" : "headerBarButtons";
        const group = Settings.uiElements[sectionKey] ?? (Settings.uiElements[sectionKey] = {});
        group[id] = { enabled: false };
        showToast({
            text: t(
                "Button hidden. Re-enable anytime in Ewog Settings → Top Bar & UI Buttons.",
                "Buton gizlendi. Ewog Ayarları → Üst Çubuk ve Arayüz Butonları'ndan geri açabilirsin.",
                lang
            ),
            variant: "success"
        });
    };

    return (
        <Menu.Menu
            navId={`vc-headerbar-button-menu-${id}`}
            onClose={ContextMenuApi.closeContextMenu}
            aria-label={manageLabel}
        >
            <Menu.MenuItem
                id={`vc-headerbar-hide-${id}`}
                label={hideLabel}
                color="danger"
                action={hideButton}
            />
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-headerbar-manage"
                label={manageLabel}
                action={() => openUiElementsHandler?.()}
            />
        </Menu.Menu>
    );
}

function openButtonContextMenu(e: MouseEvent<HTMLSpanElement>, id: string, isChannelToolbar: boolean) {
    if (e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    ContextMenuApi.openContextMenu(e, () => (
        <HeaderBarButtonContextMenu id={id} isChannelToolbar={isChannelToolbar} />
    ));
}

function HeaderBarButtons() {
    const [, forceUpdate] = useState(0);
    const railRef = useRef<HTMLDivElement | null>(null);
    const { uiElements } = useSettings(HEADER_BAR_SETTINGS_KEYS);
    const buttonSettings = uiElements?.headerBarButtons;
    const buttonOrder = uiElements?.headerBarOrder;

    useEffect(() => {
        const listener = () => forceUpdate(n => n + 1);
        headerBarListeners.add(listener);
        return () => { headerBarListeners.delete(listener); };
    }, []);

    const sorted = sortOrderedButtons(
        Array.from(headerBarButtons).filter(([id]) => buttonSettings?.[id]?.enabled !== false),
        buttonOrder
    );
    const hasButtons = sorted.length > 0;

    // Re-sync scroll offset on resize/fullscreen/layout changes and handle horizontal wheel scrolling with passive: false
    useEffect(() => {
        const rail = railRef.current;
        if (!hasButtons || !rail) return;

        let rafId: number | null = null;
        const syncRail = () => {
            if (rail.scrollWidth <= rail.clientWidth + 1) {
                rail.scrollLeft = 0;
            } else if (rail.scrollLeft > rail.scrollWidth - rail.clientWidth) {
                rail.scrollLeft = Math.max(0, rail.scrollWidth - rail.clientWidth);
            }
        };
        const scheduleSyncRail = () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                rafId = null;
                syncRail();
            });
        };

        const handleWheel = (e: globalThis.WheelEvent) => {
            if (rail.scrollWidth <= rail.clientWidth) return;
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                rail.scrollLeft += e.deltaY;
                e.preventDefault();
            }
        };

        rail.addEventListener("wheel", handleWheel, { passive: false });
        window.addEventListener("resize", scheduleSyncRail, { passive: true });
        document.addEventListener("fullscreenchange", scheduleSyncRail);

        let ro: ResizeObserver | null = null;
        if (typeof ResizeObserver !== "undefined") {
            ro = new ResizeObserver(scheduleSyncRail);
            ro.observe(rail);
        }

        scheduleSyncRail();

        return () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            rail.removeEventListener("wheel", handleWheel);
            window.removeEventListener("resize", scheduleSyncRail);
            document.removeEventListener("fullscreenchange", scheduleSyncRail);
            ro?.disconnect();
        };
    }, [hasButtons]);

    if (!hasButtons) return null;

    return (
        <div
            ref={railRef}
            className="vc-headerbar-buttons-rail"
            style={{
                display: "inline-flex",
                alignItems: "center",
                flex: "0 1 auto",
                minWidth: 0,
                maxWidth: "100%",
                gap: 4,
                overflowX: "auto",
                overflowY: "hidden",
                scrollbarWidth: "none",
                WebkitAppRegion: "no-drag"
            } as CSSProperties}
        >
            {sorted.map(([id, { render: Button }]) => (
                <span
                    key={id}
                    className="vc-headerbar-btn-wrap"
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        flexShrink: 0,
                        WebkitAppRegion: "no-drag"
                    } as CSSProperties}
                    onContextMenu={e => openButtonContextMenu(e, id, false)}
                >
                    <ErrorBoundary noop onError={e => logger.error(`Failed to render header bar button: ${id}`, e.error)}>
                        <Button />
                    </ErrorBoundary>
                </span>
            ))}
        </div>
    );
}

function ChannelToolbarButtons() {
    const [, forceUpdate] = useState(0);
    const { uiElements } = useSettings(CHANNEL_TOOLBAR_SETTINGS_KEYS);
    const buttonSettings = uiElements?.channelToolbarButtons;
    const buttonOrder = uiElements?.channelToolbarOrder;

    useEffect(() => {
        const listener = () => forceUpdate(n => n + 1);
        channelToolbarListeners.add(listener);
        return () => { channelToolbarListeners.delete(listener); };
    }, []);

    return sortOrderedButtons(
        Array.from(channelToolbarButtons).filter(([id]) => buttonSettings?.[id]?.enabled !== false),
        buttonOrder
    ).map(([id, { render: Button }]) => (
        <span
            key={id}
            className="vc-headerbar-btn-wrap"
            style={{ display: "contents" }}
            onContextMenu={e => openButtonContextMenu(e, id, true)}
        >
            <ErrorBoundary noop onError={e => logger.error(`Failed to render channel toolbar button: ${id}`, e.error)}>
                <Button />
            </ErrorBoundary>
        </span>
    ));
}

/** @internal Injected by HeaderBarAPI patch (do NOT call directly) */
export function _addHeaderBarButtons() {
    return [<HeaderBarButtons key="vc-header-bar-buttons" />];
}

/** @internal Injected by HeaderBarAPI patch (do NOT call directly) */
export function _addChannelToolbarButtons(toolbar: ReactNode[]) {
    toolbar.push(<ChannelToolbarButtons key="vc-channel-toolbar-buttons" />);
}
