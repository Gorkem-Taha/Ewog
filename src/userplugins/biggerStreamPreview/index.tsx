import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { ApplicationStream, Stream, User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { openImageModal } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import {
    ApplicationStreamingStore,
    ApplicationStreamPreviewStore,
    Clickable,
    createRoot,
    Menu,
    showToast,
    Tooltip
} from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-biggerstreampreview-");

const HIDE_DELAY_MS = 140;
const STREAM_PREVIEW_URL_RE = /\/stream-previews?\//i;
const STREAM_CONTAINER_CLASS_RE = /stream|preview|tile|video|participant/i;

const settings = definePluginSettings({
    showFloatingButton: {
        type: OptionType.BOOLEAN,
        description: "Show a floating enlarge button when hovering over a Discord stream preview card.",
        default: true
    },
    clickPreviewToEnlarge: {
        type: OptionType.BOOLEAN,
        description: "Clicking directly on a hovered stream preview image opens the full-size modal instead of joining the stream.",
        default: false
    }
});

type StreamLike = Stream | ApplicationStream;

interface UserContextMenuProps {
    user?: User;
}

interface StreamContextMenuProps {
    stream?: StreamLike;
}

interface FloatingButtonState {
    url: string;
    top: number;
    left: number;
    width?: number;
    height?: number;
}

let hostEl: HTMLDivElement | null = null;
let overlayRoot: Root | null = null;
let currentTargetImg: HTMLImageElement | null = null;
let currentPreviewUrl: string | null = null;
let pointerInsideOverlay = false;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMoveFrame: number | null = null;
let lastMoveX = 0;
let lastMoveY = 0;

function buildStreamKey(stream: StreamLike): string {
    if (stream.guildId) {
        return `guild:${stream.guildId}:${stream.channelId}:${stream.ownerId}`;
    }
    return `call:${stream.channelId}:${stream.ownerId}`;
}

function resolvePreviewUrl(stream: StreamLike): string | undefined {
    const direct = ApplicationStreamPreviewStore.getPreviewURL(stream.guildId, stream.channelId, stream.ownerId);
    if (direct) return direct;
    return ApplicationStreamPreviewStore.getPreviewURLForStreamKey(buildStreamKey(stream));
}

function openPreviewModal(url: string | undefined, dimensions?: { width: number; height: number; }) {
    if (!url) {
        showToast({
            text: t(
                "Stream preview is not ready yet. Hover the stream briefly and try again.",
                "Yayın önizlemesi henüz hazır değil. Yayının üzerine kısa süre gelip tekrar dene."
            ),
            variant: "default"
        });
        return;
    }

    openImageModal({
        url,
        original: url,
        ...(dimensions && dimensions.width > 0 && dimensions.height > 0
            ? { width: dimensions.width, height: dimensions.height }
            : {})
    });
}

function openStreamPreviewForStream(stream: StreamLike) {
    openPreviewModal(resolvePreviewUrl(stream));
}

function collectKnownPreviewUrls(): Set<string> {
    const urls = new Set<string>();
    const streams: StreamLike[] = [
        ...ApplicationStreamingStore.getAllApplicationStreams(),
        ...ApplicationStreamingStore.getAllActiveStreams()
    ];

    for (const stream of streams) {
        const url = resolvePreviewUrl(stream);
        if (url) urls.add(url);
    }

    return urls;
}

function isStreamPreviewImage(img: HTMLImageElement, knownUrls: Set<string>): string | null {
    if (!img.isConnected || img.closest('[aria-modal="true"]')) return null;

    const src = img.currentSrc || img.src;
    if (!src) return null;

    const rect = img.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 56 || rect.width > window.innerWidth * 0.6) {
        return null;
    }

    if (knownUrls.has(src)) return src;
    if (STREAM_PREVIEW_URL_RE.test(src)) return src;

    return null;
}

function findStreamPreviewAtPoint(x: number, y: number): { img: HTMLImageElement; url: string; } | null {
    const knownUrls = collectKnownPreviewUrls();
    const elements = document.elementsFromPoint(x, y);

    for (const el of elements) {
        if (hostEl && hostEl.contains(el)) continue;
        if (el.closest('[role="menu"]')) return null;
        if (el instanceof HTMLImageElement) {
            const url = isStreamPreviewImage(el, knownUrls);
            if (url) return { img: el, url };
        }
    }

    return null;
}

function ExpandIcon() {
    return (
        <svg
            className={cl("icon")}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
        </svg>
    );
}

interface FloatingEnlargeButtonProps {
    state: FloatingButtonState;
    onEnter: () => void;
    onLeave: () => void;
    onEnlarge: () => void;
}

const FloatingEnlargeButton = ErrorBoundary.wrap(({ state, onEnter, onLeave, onEnlarge }: FloatingEnlargeButtonProps) => {
    const lang = useEwogLanguage();
    const label = t("View Stream Preview", "Yayın Önizlemesini Büyüt", lang);

    return (
        <div
            style={{
                position: "fixed",
                top: `${state.top}px`,
                left: `${state.left}px`,
                transform: "translate3d(-100%, 0, 0)"
            }}
            onMouseEnter={onEnter}
            onMouseLeave={onLeave}
        >
            <Tooltip text={label}>
                {tooltipProps => (
                    <Clickable
                        {...tooltipProps}
                        className={cl("btn")}
                        aria-label={label}
                        onClick={e => {
                            e.preventDefault();
                            e.stopPropagation();
                            onEnlarge();
                        }}
                    >
                        <ExpandIcon />
                        <span>{t("Enlarge", "Büyüt", lang)}</span>
                    </Clickable>
                )}
            </Tooltip>
        </div>
    );
}, { noop: true });

function clearHideTimer() {
    if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
    }
}

function unmountFloatingButton() {
    clearHideTimer();
    currentTargetImg = null;
    currentPreviewUrl = null;
    pointerInsideOverlay = false;

    if (overlayRoot) {
        overlayRoot.unmount();
        overlayRoot = null;
    }
    if (hostEl) {
        hostEl.remove();
        hostEl = null;
    }
}

function scheduleHide() {
    if (hideTimer !== null) return;
    hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!pointerInsideOverlay) {
            unmountFloatingButton();
        }
    }, HIDE_DELAY_MS);
}

function showFloatingButtonFor(img: HTMLImageElement, url: string) {
    clearHideTimer();
    currentTargetImg = img;
    currentPreviewUrl = url;

    const rect = img.getBoundingClientRect();
    const state: FloatingButtonState = {
        url,
        top: Math.max(8, Math.round(rect.top + 8)),
        left: Math.min(window.innerWidth - 8, Math.round(rect.right - 8)),
        width: img.naturalWidth || undefined,
        height: img.naturalHeight || undefined
    };

    if (!hostEl) {
        hostEl = document.createElement("div");
        hostEl.className = cl("host");
        document.body.append(hostEl);
        overlayRoot = createRoot(hostEl);
    }

    overlayRoot?.render(
        <FloatingEnlargeButton
            state={state}
            onEnter={() => {
                pointerInsideOverlay = true;
                clearHideTimer();
            }}
            onLeave={() => {
                pointerInsideOverlay = false;
                scheduleHide();
            }}
            onEnlarge={() => {
                const targetUrl = currentPreviewUrl ?? state.url;
                const dims = state.width && state.height ? { width: state.width, height: state.height } : undefined;
                unmountFloatingButton();
                openPreviewModal(targetUrl, dims);
            }}
        />
    );
}

function hasAnyStreams(): boolean {
    return ApplicationStreamingStore.getAllApplicationStreams().length > 0
        || ApplicationStreamingStore.getAllActiveStreams().length > 0;
}

function isLikelyNearStreamPreview(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLImageElement) return true;
    if (target.closest('[role="menu"]')) return false;

    let node: Element | null = target;
    for (let depth = 0; depth < 4 && node && node !== document.body; depth++) {
        if (node instanceof HTMLImageElement) return true;
        const cls = typeof node.className === "string" ? node.className : "";
        if (cls && STREAM_CONTAINER_CLASS_RE.test(cls)) {
            return true;
        }
        if (node.querySelector(":scope > img") !== null) {
            return true;
        }
        node = node.parentElement;
    }

    return false;
}

function processPointerMove() {
    pendingMoveFrame = null;
    if (!settings.plain.showFloatingButton) {
        if (hostEl) unmountFloatingButton();
        return;
    }

    if (pointerInsideOverlay) return;

    if (!hasAnyStreams()) {
        if (currentTargetImg) scheduleHide();
        return;
    }

    const match = findStreamPreviewAtPoint(lastMoveX, lastMoveY);
    if (match) {
        showFloatingButtonFor(match.img, match.url);
    } else if (currentTargetImg) {
        scheduleHide();
    }
}

function handlePointerMove(e: PointerEvent) {
    if (!settings.plain.showFloatingButton) {
        if (hostEl) unmountFloatingButton();
        return;
    }
    if (pointerInsideOverlay) return;
    if (e.target instanceof Element && hostEl && hostEl.contains(e.target)) return;

    const overlayOpen = Boolean(currentTargetImg || hostEl);
    if (!hasAnyStreams()) {
        if (overlayOpen) scheduleHide();
        return;
    }

    if (e.target instanceof Element && e.target.closest('[role="dialog"], [aria-modal="true"]')) {
        if (overlayOpen) scheduleHide();
        return;
    }

    if (!overlayOpen && !isLikelyNearStreamPreview(e.target)) {
        return;
    }

    lastMoveX = e.clientX;
    lastMoveY = e.clientY;
    if (pendingMoveFrame !== null) return;
    pendingMoveFrame = requestAnimationFrame(processPointerMove);
}

function handleDocumentClick(e: MouseEvent) {
    if (!settings.plain.clickPreviewToEnlarge) return;
    if (!hasAnyStreams()) return;
    if (e.button !== 0 || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof Element && hostEl && hostEl.contains(e.target)) return;
    if (e.target instanceof Element && e.target.closest('button, a, [role="menuitem"]')) return;

    const match = findStreamPreviewAtPoint(e.clientX, e.clientY);
    if (!match) return;

    e.preventDefault();
    e.stopPropagation();
    const dims = match.img.naturalWidth > 0 && match.img.naturalHeight > 0
        ? { width: match.img.naturalWidth, height: match.img.naturalHeight }
        : undefined;
    unmountFloatingButton();
    openPreviewModal(match.url, dims);
}

function handleWindowBlur() {
    unmountFloatingButton();
}

function appendStreamPreviewMenuItem(children: Parameters<NavContextMenuPatchCallback>[0], stream: StreamLike) {
    const item = (
        <Menu.MenuItem
            key="ewog-bigger-stream-preview"
            id="ewog-bigger-stream-preview"
            label={t("View Stream Preview", "Yayın Önizlemesini Büyüt")}
            action={() => openStreamPreviewForStream(stream)}
        />
    );

    const group = findGroupChildrenByChildId("user-profile", children)
        ?? findGroupChildrenByChildId("call", children)
        ?? findGroupChildrenByChildId("watch", children);

    if (group) {
        group.push(item);
    } else {
        children.push(<Menu.MenuGroup key="ewog-bigger-stream-preview-group">{item}</Menu.MenuGroup>);
    }
}

const userContextMenuPatch: NavContextMenuPatchCallback = (children, props: UserContextMenuProps) => {
    const userId = props?.user?.id;
    if (!userId) return;

    const stream = ApplicationStreamingStore.getAnyStreamForUser(userId);
    if (!stream) return;

    appendStreamPreviewMenuItem(children, stream);
};

const streamContextMenuPatch: NavContextMenuPatchCallback = (children, props: StreamContextMenuProps) => {
    const stream = props?.stream;
    if (!stream || !stream.channelId || !stream.ownerId) return;

    appendStreamPreviewMenuItem(children, stream);
};

export default definePlugin({
    name: "BiggerStreamPreview",
    description: "Inspect any active live stream preview at full modal size without joining the stream, via right-click or hovering a stream preview card.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Voice", "Utility"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "user-context": userContextMenuPatch,
        "stream-context": streamContextMenuPatch
    },

    start() {
        document.addEventListener("pointermove", handlePointerMove, true);
        document.addEventListener("click", handleDocumentClick, true);
        window.addEventListener("blur", handleWindowBlur);
    },

    stop() {
        document.removeEventListener("pointermove", handlePointerMove, true);
        document.removeEventListener("click", handleDocumentClick, true);
        window.removeEventListener("blur", handleWindowBlur);

        if (pendingMoveFrame !== null) {
            cancelAnimationFrame(pendingMoveFrame);
            pendingMoveFrame = null;
        }
        unmountFloatingButton();
    }
});
