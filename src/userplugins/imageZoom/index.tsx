import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { createRoot, lodash } from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-imagezoom-");

const MIN_IMAGE_EDGE_PX = 80;
const MIN_ZOOM = 1.5;
const MAX_ZOOM = 6;
const WHEEL_ZOOM_STEP = 0.25;
const HOLD_DELAY_MS = 130;
const CLICK_SUPPRESS_WINDOW_MS = 120;

const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"]';
const INTERACTIVE_IGNORE_SELECTOR = 'button, [role="button"], input, textarea, [role="menuitem"], [role="slider"], [role="tab"]';

const settings = definePluginSettings({
    triggerMode: {
        type: OptionType.SELECT,
        description: "Choose how the magnifying lens is activated on images.",
        options: [
            { label: "Hold click in lightbox or Shift + hover any image", value: "hold-or-shift", default: true },
            { label: "Shift + hover any image only", value: "shift-only" },
            { label: "Hold click in lightbox only", value: "hold-lightbox" }
        ]
    },
    defaultZoom: {
        type: OptionType.SLIDER,
        description: "Initial magnification level before adjusting with the mouse wheel.",
        markers: [1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5],
        default: 2.5,
        stickToMarkers: false
    },
    lensSize: {
        type: OptionType.SLIDER,
        description: "Diameter or side length of the magnifying lens in pixels.",
        markers: [160, 200, 240, 280, 320, 360],
        default: 240,
        stickToMarkers: false
    },
    lensShape: {
        type: OptionType.SELECT,
        description: "Visual shape of the magnifying lens.",
        options: [
            { label: "Circle", value: "circle", default: true },
            { label: "Rounded Square", value: "square" }
        ]
    }
});

type ActiveMode = "hold" | "shift";

interface LensRenderState {
    src: string;
    lensX: number;
    lensY: number;
    lensSize: number;
    lensShape: "circle" | "square";
    scaledWidth: number;
    scaledHeight: number;
    imgX: number;
    imgY: number;
    zoom: number;
}

interface LensProps {
    state: LensRenderState;
}

const LensOverlay = ErrorBoundary.wrap(({ state }: LensProps) => {
    const {
        src,
        lensX,
        lensY,
        lensSize,
        lensShape,
        scaledWidth,
        scaledHeight,
        imgX,
        imgY,
        zoom
    } = state;

    return (
        <div
            className={cl("lens", lensShape)}
            aria-hidden="true"
            style={{
                width: `${lensSize}px`,
                height: `${lensSize}px`,
                transform: `translate3d(${lensX}px, ${lensY}px, 0)`
            }}
        >
            <img
                className={cl("image")}
                src={src}
                alt=""
                draggable={false}
                style={{
                    width: `${scaledWidth}px`,
                    height: `${scaledHeight}px`,
                    transform: `translate3d(${imgX}px, ${imgY}px, 0)`
                }}
            />
            <span className={cl("badge")}>{`${zoom.toFixed(1)}×`}</span>
        </div>
    );
}, { noop: true });

const ImageZoomAbout = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    return (
        <div className={cl("about")}>
            {t(
                "Hold the left mouse button on an image inside a lightbox, or hold Shift while hovering over any chat image. Scroll the mouse wheel while zooming to adjust magnification between 1.5× and 6×.",
                "Büyütülmüş bir resmin üzerinde sol tıkı basılı tut veya herhangi bir sohbet resminin üzerindeyken Shift tuşuna basılı tut. Yakınlaştırırken fare tekerleği ile 1.5× ile 6× arasında yakınlaştırma oranını ayarlayabilirsin.",
                lang
            )}
        </div>
    );
}, { noop: true });

let hostEl: HTMLDivElement | null = null;
let lensRoot: Root | null = null;
let activeMode: ActiveMode | null = null;
let activeImg: HTMLImageElement | null = null;
let currentZoom = 2.5;
let pointerX = 0;
let pointerY = 0;
let hasPointer = false;
let pendingFrame: number | null = null;
let holdTimer: ReturnType<typeof setTimeout> | null = null;
let pendingHoldImg: HTMLImageElement | null = null;
let suppressClickUntil = 0;
let wheelListenerAttached = false;

function attachWheelListener() {
    if (wheelListenerAttached) return;
    document.addEventListener("wheel", handleWheel, { passive: false, capture: true });
    wheelListenerAttached = true;
}

function detachWheelListener() {
    if (!wheelListenerAttached) return;
    document.removeEventListener("wheel", handleWheel, true);
    wheelListenerAttached = false;
}

function isZoomableImage(img: HTMLImageElement, requireLightbox: boolean): boolean {
    if (!img.isConnected) return false;
    const src = img.currentSrc || img.src;
    if (!src) return false;
    if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) return false;

    const rect = img.getBoundingClientRect();
    if (rect.width < MIN_IMAGE_EDGE_PX || rect.height < MIN_IMAGE_EDGE_PX) return false;

    if (requireLightbox && !img.closest(MODAL_SELECTOR)) return false;
    return true;
}

function findImageAtPoint(x: number, y: number, requireLightbox: boolean): HTMLImageElement | null {
    const elements = document.elementsFromPoint(x, y);
    for (const el of elements) {
        if (hostEl && hostEl.contains(el)) continue;
        if (el.closest('[role="menu"]')) return null;
        if (el instanceof HTMLImageElement && isZoomableImage(el, requireLightbox)) {
            return el;
        }
    }
    return null;
}

function computeRenderedImageBox(img: HTMLImageElement) {
    const rect = img.getBoundingClientRect();
    const { objectFit } = window.getComputedStyle(img);

    if (objectFit === "contain" && img.naturalWidth > 0 && img.naturalHeight > 0 && rect.width > 0 && rect.height > 0) {
        const imageRatio = img.naturalWidth / img.naturalHeight;
        const boxRatio = rect.width / rect.height;
        if (imageRatio > boxRatio) {
            const { width } = rect;
            const height = width / imageRatio;
            return {
                left: rect.left,
                top: rect.top + (rect.height - height) / 2,
                width,
                height
            };
        }
        const { height } = rect;
        const width = height * imageRatio;
        return {
            left: rect.left + (rect.width - width) / 2,
            top: rect.top,
            width,
            height
        };
    }

    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
    };
}

function renderLensNow() {
    pendingFrame = null;
    if (!activeMode || !activeImg || !activeImg.isConnected) {
        deactivateLens();
        return;
    }

    const src = activeImg.currentSrc || activeImg.src;
    if (!src) {
        deactivateLens();
        return;
    }

    const box = computeRenderedImageBox(activeImg);
    if (box.width < MIN_IMAGE_EDGE_PX || box.height < MIN_IMAGE_EDGE_PX) {
        deactivateLens();
        return;
    }

    const lensSize = lodash.clamp(Number(settings.plain.lensSize) || 240, 160, 360);
    const lensShape = settings.plain.lensShape === "square" ? "square" : "circle";
    const half = lensSize / 2;

    const relX = lodash.clamp(pointerX - box.left, 0, box.width);
    const relY = lodash.clamp(pointerY - box.top, 0, box.height);
    const scaledWidth = box.width * currentZoom;
    const scaledHeight = box.height * currentZoom;

    const state: LensRenderState = {
        src,
        lensX: Math.round(pointerX - half),
        lensY: Math.round(pointerY - half),
        lensSize,
        lensShape,
        scaledWidth,
        scaledHeight,
        imgX: Math.round(half - relX * currentZoom),
        imgY: Math.round(half - relY * currentZoom),
        zoom: currentZoom
    };

    if (!hostEl) {
        hostEl = document.createElement("div");
        hostEl.className = cl("host");
        document.body.append(hostEl);
        lensRoot = createRoot(hostEl);
    }

    lensRoot?.render(<LensOverlay state={state} />);
}

function scheduleLensRender() {
    if (pendingFrame !== null) return;
    pendingFrame = requestAnimationFrame(renderLensNow);
}

function activateLens(mode: ActiveMode, img: HTMLImageElement, x: number, y: number) {
    const isNewSession = activeMode === null;
    activeMode = mode;
    activeImg = img;
    pointerX = x;
    pointerY = y;

    if (isNewSession) {
        currentZoom = lodash.clamp(Number(settings.plain.defaultZoom) || 2.5, MIN_ZOOM, MAX_ZOOM);
    }

    attachWheelListener();
    scheduleLensRender();
}

function clearHoldTimer() {
    if (holdTimer !== null) {
        clearTimeout(holdTimer);
        holdTimer = null;
    }
    pendingHoldImg = null;
}

function deactivateLens() {
    clearHoldTimer();
    detachWheelListener();
    activeMode = null;
    activeImg = null;

    if (pendingFrame !== null) {
        cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
    }

    if (lensRoot) {
        lensRoot.unmount();
        lensRoot = null;
    }
    if (hostEl) {
        hostEl.remove();
        hostEl = null;
    }
}

function allowHoldTrigger(): boolean {
    const mode = String(settings.plain.triggerMode);
    return mode === "hold-or-shift" || mode === "hold-lightbox";
}

function allowShiftTrigger(): boolean {
    const mode = String(settings.plain.triggerMode);
    return mode === "hold-or-shift" || mode === "shift-only";
}

function handleMouseDown(e: MouseEvent) {
    if (e.button !== 0 || e.defaultPrevented) return;
    if (!allowHoldTrigger()) return;
    if (!(e.target instanceof Element)) return;
    if (e.target.closest(INTERACTIVE_IGNORE_SELECTOR)) return;

    const img = findImageAtPoint(e.clientX, e.clientY, true);
    if (!img) return;

    pointerX = e.clientX;
    pointerY = e.clientY;
    hasPointer = true;
    pendingHoldImg = img;

    if (holdTimer !== null) clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!pendingHoldImg || !pendingHoldImg.isConnected) {
            pendingHoldImg = null;
            return;
        }
        const targetImg = pendingHoldImg;
        pendingHoldImg = null;
        suppressClickUntil = Date.now() + 30_000;
        activateLens("hold", targetImg, pointerX, pointerY);
    }, HOLD_DELAY_MS);
}

function handleMouseUp() {
    const wasHoldZoom = activeMode === "hold";
    clearHoldTimer();
    if (wasHoldZoom) {
        suppressClickUntil = Date.now() + CLICK_SUPPRESS_WINDOW_MS;
        deactivateLens();
    }
}

function handleClickCapture(e: MouseEvent) {
    if (suppressClickUntil === 0) return;
    if (Date.now() <= suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
    }
    suppressClickUntil = 0;
}

function handleMouseMove(e: MouseEvent) {
    pointerX = e.clientX;
    pointerY = e.clientY;
    hasPointer = true;

    if (activeMode === "hold") {
        scheduleLensRender();
        return;
    }

    if (e.shiftKey && allowShiftTrigger()) {
        const img = findImageAtPoint(e.clientX, e.clientY, false);
        if (img) {
            activateLens("shift", img, e.clientX, e.clientY);
        } else if (activeMode === "shift") {
            deactivateLens();
        }
        return;
    }

    if (activeMode === "shift") {
        deactivateLens();
    }
}

function handleWheel(e: WheelEvent) {
    if (!activeMode) return;
    e.preventDefault();
    e.stopPropagation();

    const direction = e.deltaY < 0 ? 1 : -1;
    const nextZoom = lodash.clamp(
        Math.round((currentZoom + direction * WHEEL_ZOOM_STEP) * 100) / 100,
        MIN_ZOOM,
        MAX_ZOOM
    );
    if (nextZoom === currentZoom) return;
    currentZoom = nextZoom;
    scheduleLensRender();
}

function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape" && activeMode) {
        deactivateLens();
        return;
    }

    if (e.key === "Shift" && !e.repeat && !activeMode && hasPointer && allowShiftTrigger()) {
        const img = findImageAtPoint(pointerX, pointerY, false);
        if (img) {
            activateLens("shift", img, pointerX, pointerY);
        }
    }
}

function handleKeyUp(e: KeyboardEvent) {
    if (e.key === "Shift" && activeMode === "shift") {
        deactivateLens();
    }
}

function handleDragStart(e: DragEvent) {
    if (activeMode === "hold" || holdTimer !== null) {
        e.preventDefault();
    }
}

function handleWindowBlur() {
    suppressClickUntil = 0;
    deactivateLens();
}

export default definePlugin({
    name: "ImageZoom",
    description: "Inspect images, screenshots, avatars, and lightbox media in detail with a smooth real-time magnifying lens and mouse-wheel zoom.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Utility"],
    enabledByDefault: true,
    settings,
    settingsAboutComponent: ImageZoomAbout,

    start() {
        document.addEventListener("mousedown", handleMouseDown, true);
        document.addEventListener("mouseup", handleMouseUp, true);
        document.addEventListener("click", handleClickCapture, true);
        document.addEventListener("mousemove", handleMouseMove, true);
        document.addEventListener("keydown", handleKeyDown, true);
        document.addEventListener("keyup", handleKeyUp, true);
        document.addEventListener("dragstart", handleDragStart, true);
        window.addEventListener("blur", handleWindowBlur);
    },

    stop() {
        document.removeEventListener("mousedown", handleMouseDown, true);
        document.removeEventListener("mouseup", handleMouseUp, true);
        document.removeEventListener("click", handleClickCapture, true);
        document.removeEventListener("mousemove", handleMouseMove, true);
        document.removeEventListener("keydown", handleKeyDown, true);
        document.removeEventListener("keyup", handleKeyUp, true);
        document.removeEventListener("dragstart", handleDragStart, true);
        window.removeEventListener("blur", handleWindowBlur);
        suppressClickUntil = 0;
        hasPointer = false;
        detachWheelListener();
        deactivateLens();
    }
});
