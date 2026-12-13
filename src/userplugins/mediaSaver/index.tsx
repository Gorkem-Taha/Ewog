import "./style.css";

import { findGroupChildrenByChildId, NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { copyToClipboard } from "@utils/clipboard";
import { EwogDevs } from "@utils/constants";
import { copyWithToast, openImageModal } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import { saveFile } from "@utils/web";
import { filters, mapMangledModuleLazy } from "@webpack";
import { ComponentDispatch, ContextMenuApi, Menu, showToast } from "@webpack/common";
import type { ReactNode, UIEvent } from "react";

const ctxMenuCallbacks = mapMangledModuleLazy('closest("[contenteditable=true]")', {
    contextMenuCallbackWeb: filters.byCode('"[contenteditable=true]"'),
    contextMenuCallbackNative: filters.byCode('.getPropertyValue("-webkit-user-select")')
});

const MEDIA_PROXY_URL = "https://media.discordapp.net";
const CDN_URL = "cdn.discordapp.com";

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|ogv|ogg)(?:$|[?#])/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)(?:$|[?#])/i;

const MIME_TO_EXT: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/bmp": "bmp",
    "image/svg+xml": "svg",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/ogg": "ogv"
};

const MODAL_MEDIA_SELECTOR = [
    '[role="dialog"]',
    '[class*="carouselModal"]',
    '[class*="zoomedCarouselModal"]',
    '[class*="mediaViewer"]',
    '[class*="imageZoom"]',
    '[class*="lightbox"]',
    '[class*="modal_"]'
].join(", ");

const VIDEO_WRAPPER_SELECTOR = [
    '[class*="wrapper_"]',
    '[class*="video"]',
    '[class*="mediaViewer"]',
    '[class*="carouselModal"]',
    '[class*="modal_"]',
    '[role="dialog"]'
].join(", ");

const PROFILE_CONTAINER_SELECTOR = [
    '[class*="userPopout"]',
    '[class*="userProfile"]',
    '[class*="profile_"]',
    '[class*="biteSize"]',
    '[class*="fullSize"]'
].join(", ");

const PROFILE_INTERACTIVE_IGNORE = [
    "button",
    '[role="button"]',
    "a",
    "input",
    "textarea",
    '[role="menuitem"]',
    '[role="tab"]',
    '[class*="status_"]',
    '[class*="editIcon"]',
    '[class*="pencil"]',
    '[class*="badge"]'
].join(", ");

const DISCORD_PROFILE_ASSET_RE = /\/(?:avatars|banners|icons)\/|\/guilds\/\d+\/users\/\d+\/(?:avatars|banners)\//i;
const DISCORD_BANNER_PATH_RE = /\/banners\//i;
const DISCORD_AVATAR_PATH_RE = /\/(?:avatars|embed\/avatars)\//i;
const CSS_BG_URL_RE = /url\(["']?(https?:\/\/[^"')]+)["']?\)/i;

const needsWebContextMenus = IS_VESKTOP || IS_EWOG_DESKTOP || IS_WEB;

const settings = definePluginSettings({
    preferOriginalQuality: {
        type: OptionType.BOOLEAN,
        description: "Strip Discord media proxy resizing parameters and request 4096px originals for avatars, banners, images, and videos.",
        default: true
    },
    enableProfileZoom: {
        type: OptionType.BOOLEAN,
        description: "Click a user's profile avatar or profile banner to enlarge it in full resolution with right-click save support.",
        default: true
    },
    enableLightboxFallback: {
        type: OptionType.BOOLEAN,
        description: "Open Ewog's media save context menu on enlarged images, videos, avatars, and banners if Discord's menu does not appear.",
        default: true
    }
});

type MediaKind = "media" | "avatar" | "banner";

interface ResolvedMedia {
    url: string;
    isVideo: boolean;
    kind?: MediaKind;
}

interface MediaContextMenuProps {
    src?: string;
    original?: string;
    href?: string;
    itemSrc?: string;
    itemHref?: string;
    contentType?: string;
    mediaItem?: { url?: string; };
}

function isHttpOrBlobUrl(url: string | null | undefined): url is string {
    return Boolean(url && /^(https?:|blob:)/i.test(url));
}

function isVideoUrl(url: string): boolean {
    if (VIDEO_EXT_RE.test(url)) return true;
    try {
        const parsed = new URL(url);
        const fmt = parsed.searchParams.get("format");
        if (fmt && /^(mp4|webm|mov)$/i.test(fmt)) return true;
        return VIDEO_EXT_RE.test(parsed.pathname);
    } catch {
        return false;
    }
}

function fixMediaUrl(urlString: string, isVideo = false): string {
    if (!settings.store.preferOriginalQuality || !urlString.startsWith("http")) return urlString;

    try {
        const url = new URL(urlString);
        if (url.host === CDN_URL) {
            if (!isVideo && DISCORD_PROFILE_ASSET_RE.test(url.pathname)) {
                const fileSegment = url.pathname.split("/").pop() ?? "";
                if (fileSegment.startsWith("a_") && !fileSegment.endsWith(".gif")) {
                    url.pathname = url.pathname.replace(/\.[a-z0-9]+$/i, ".gif");
                }
                url.searchParams.set("size", "4096");
                url.searchParams.delete("quality");
                return url.toString();
            }
            return urlString;
        }

        if (!isVideo) {
            url.searchParams.delete("width");
            url.searchParams.delete("height");
        }

        if (url.origin === MEDIA_PROXY_URL) {
            // Preserve signed CDN query parameters (ex, is, hm) while upgrading to original asset
            url.host = CDN_URL;
            url.searchParams.delete("size");
            url.searchParams.delete("quality");
            if (!isVideo) url.searchParams.delete("format");
            if (!isVideo && DISCORD_PROFILE_ASSET_RE.test(url.pathname)) {
                url.searchParams.set("size", "4096");
            }
        } else if (!isVideo && IMAGE_EXT_RE.test(url.pathname)) {
            url.searchParams.set("quality", "lossless");
        }

        return url.toString();
    } catch {
        return urlString;
    }
}

function deriveFilename(urlString: string, contentType: string | null, isVideo: boolean): string {
    let rawName = "";
    try {
        const parsed = new URL(urlString);
        const lastSegment = parsed.pathname.split("/").filter(Boolean).pop() ?? "";
        rawName = decodeURIComponent(lastSegment);
    } catch {
        rawName = "";
    }

    const sanitized = rawName.replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "_").replace(/^[._]+|[._]+$/g, "");
    const baseName = sanitized || (isVideo ? `ewog-video-${Date.now()}` : `ewog-image-${Date.now()}`);

    const cleanMime = (contentType ?? "").split(";")[0].trim().toLowerCase();
    const mimeExt = MIME_TO_EXT[cleanMime];
    const hasExt = /\.[a-z0-9]{2,5}$/i.test(baseName);

    if (hasExt) return baseName;
    if (mimeExt) return `${baseName}.${mimeExt}`;
    return `${baseName}.${isVideo ? "mp4" : "png"}`;
}

function openExternally(url: string) {
    if (!IS_WEB && typeof EwogNative !== "undefined" && EwogNative?.native?.openExternal) {
        void EwogNative.native.openExternal(url);
    } else {
        window.open(url, "_blank", "noopener,noreferrer");
    }
}

async function fetchMediaBlob(originalUrl: string, isVideo: boolean): Promise<{ blob: Blob; finalUrl: string; contentType: string | null; } | null> {
    const preferredUrl = fixMediaUrl(originalUrl, isVideo);
    const candidates = preferredUrl !== originalUrl ? [preferredUrl, originalUrl] : [originalUrl];

    for (const candidate of candidates) {
        try {
            const res = await fetch(candidate);
            if (!res.ok) continue;
            const blob = await res.blob();
            if (blob.size > 0) {
                return {
                    blob,
                    finalUrl: candidate,
                    contentType: res.headers.get("content-type") || blob.type || null
                };
            }
        } catch {
            // Try fallback candidate
        }
    }

    return null;
}

async function saveMedia(url: string, explicitVideo?: boolean) {
    if (!isHttpOrBlobUrl(url)) return;
    const isVideo = explicitVideo ?? isVideoUrl(url);

    showToast({
        text: isVideo
            ? t("Downloading video...", "Video indiriliyor...")
            : t("Downloading image...", "Resim indiriliyor..."),
        variant: "default"
    });

    const fetched = await fetchMediaBlob(url, isVideo);
    if (!fetched) {
        openExternally(url);
        showToast({
            text: t("Could not download directly; opened in browser.", "Doğrudan indirilemedi, dosya tarayıcıda açıldı."),
            variant: "default"
        });
        return;
    }

    const detectedVideo = isVideo || (fetched.contentType?.startsWith("video/") ?? false);
    const filename = deriveFilename(fetched.finalUrl, fetched.contentType, detectedVideo);

    try {
        if (typeof DiscordNative !== "undefined" && DiscordNative?.fileManager?.saveWithDialog) {
            const buffer = new Uint8Array(await fetched.blob.arrayBuffer());
            await DiscordNative.fileManager.saveWithDialog(buffer, filename);
        } else {
            const file = new File([fetched.blob], filename, { type: fetched.blob.type || (detectedVideo ? "video/mp4" : "image/png") });
            saveFile(file);
        }
        showToast({
            text: detectedVideo
                ? t(`Video saved: ${filename}`, `Video kaydedildi: ${filename}`)
                : t(`Image saved: ${filename}`, `Resim kaydedildi: ${filename}`),
            variant: "success"
        });
    } catch {
        const file = new File([fetched.blob], filename, { type: fetched.blob.type });
        saveFile(file);
    }
}

async function copyImageToClipboard(url: string) {
    if (!isHttpOrBlobUrl(url)) return;

    const fetched = await fetchMediaBlob(url, false);
    if (!fetched) {
        showToast({ text: t("Could not copy image.", "Resim kopyalanamadı."), variant: "critical" });
        return;
    }

    let imageData = fetched.blob;
    if (imageData.type !== "image/png") {
        const bitmap = await createImageBitmap(imageData);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.drawImage(bitmap, 0, 0);

        await new Promise<void>(done => {
            canvas.toBlob(data => {
                if (data) imageData = data;
                done();
            }, "image/png");
        });
    }

    if ((IS_VESKTOP || IS_EWOG_DESKTOP) && EwogDesktopNative?.clipboard?.copyImage) {
        EwogDesktopNative.clipboard.copyImage(await imageData.arrayBuffer(), fetched.finalUrl);
        showToast({ text: t("Image copied to clipboard.", "Resim panoya kopyalandı."), variant: "success" });
        return;
    }

    await navigator.clipboard.write([
        new ClipboardItem({ "image/png": imageData })
    ]);
    showToast({ text: t("Image copied to clipboard.", "Resim panoya kopyalandı."), variant: "success" });
}

function rectContainsPoint(rect: DOMRect, x: number, y: number): boolean {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function getVideoUrl(video: HTMLVideoElement): string | null {
    const candidate = video.currentSrc || video.src || video.querySelector("source")?.src;
    return isHttpOrBlobUrl(candidate) ? candidate : null;
}

function getImageUrl(img: HTMLImageElement): string | null {
    const anchor = img.closest("a[href]") as HTMLAnchorElement | null;
    if (anchor && isHttpOrBlobUrl(anchor.href) && (IMAGE_EXT_RE.test(anchor.href) || anchor.href.includes("discordapp."))) {
        return anchor.href;
    }
    const candidate = img.currentSrc || img.src;
    return isHttpOrBlobUrl(candidate) ? candidate : null;
}

function extractBgImageUrl(el: Element): string | null {
    const bg = window.getComputedStyle(el).backgroundImage;
    if (!bg || bg === "none") return null;
    const match = bg.match(CSS_BG_URL_RE);
    const candidate = match?.[1];
    return isHttpOrBlobUrl(candidate) ? candidate : null;
}

function resolveProfileAssetAtPoint(target: EventTarget | null, clientX: number, clientY: number): ResolvedMedia | null {
    if (!(target instanceof Element)) return null;
    if (target.closest('[role="menu"]')) return null;

    const profileRoot = target.closest(PROFILE_CONTAINER_SELECTOR);
    if (!profileRoot) return null;

    // 1. Check profile avatar <img> at click/contextmenu coordinates (covers SVG mask & hover overlays)
    const imgs = profileRoot.querySelectorAll("img");
    for (const img of imgs) {
        const rect = img.getBoundingClientRect();
        if (rect.width < 48 || rect.height < 48) continue;
        if (!rectContainsPoint(rect, clientX, clientY)) continue;
        const url = getImageUrl(img);
        if (!url) continue;
        if (DISCORD_AVATAR_PATH_RE.test(url)) {
            return { url: fixMediaUrl(url, false), isVideo: false, kind: "avatar" };
        }
        if (DISCORD_BANNER_PATH_RE.test(url)) {
            return { url: fixMediaUrl(url, false), isVideo: false, kind: "banner" };
        }
    }

    // 2. Walk up from target inside profileRoot to detect CSS background-image profile banners
    let cursor: Element | null = target;
    let depth = 0;
    while (cursor && depth < 8) {
        const bgUrl = extractBgImageUrl(cursor);
        if (bgUrl && DISCORD_BANNER_PATH_RE.test(bgUrl)) {
            return { url: fixMediaUrl(bgUrl, false), isVideo: false, kind: "banner" };
        }
        if (cursor === profileRoot) break;
        cursor = cursor.parentElement;
        depth++;
    }

    // 3. Fallback: scan banner elements inside profileRoot containing pointer coordinates
    const banners = profileRoot.querySelectorAll('[class*="banner"]');
    for (const banner of banners) {
        const rect = banner.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 48) continue;
        if (!rectContainsPoint(rect, clientX, clientY)) continue;
        const bgUrl = extractBgImageUrl(banner);
        if (bgUrl && DISCORD_BANNER_PATH_RE.test(bgUrl)) {
            return { url: fixMediaUrl(bgUrl, false), isVideo: false, kind: "banner" };
        }
    }

    return null;
}

function openEnlargedProfileAsset(url: string) {
    const original = fixMediaUrl(url, false);
    openImageModal({
        url: original,
        original
    });
}

function resolveMediaAtPoint(target: EventTarget | null, clientX: number, clientY: number): ResolvedMedia | null {
    if (!(target instanceof Element)) return null;
    if (target.closest('[role="menu"]')) return null;

    // 1. Direct <video> hit
    const directVideo = target.closest("video");
    if (directVideo instanceof HTMLVideoElement) {
        const url = getVideoUrl(directVideo);
        if (url) return { url, isVideo: true, kind: "media" };
    }

    // 2. Overlay inside a video player or lightbox modal
    const videoContainer = target.closest(VIDEO_WRAPPER_SELECTOR);
    if (videoContainer) {
        const videos = videoContainer.querySelectorAll("video");
        for (const video of videos) {
            if (rectContainsPoint(video.getBoundingClientRect(), clientX, clientY)) {
                const url = getVideoUrl(video);
                if (url) return { url, isVideo: true, kind: "media" };
            }
        }
    }

    // 3. Direct <img> hit (enlarged in modal/lightbox, or large media image)
    const inModal = Boolean(target.closest(MODAL_MEDIA_SELECTOR));
    const directImg = target.closest("img");
    if (directImg instanceof HTMLImageElement) {
        const rect = directImg.getBoundingClientRect();
        if (inModal || (rect.width >= 96 && rect.height >= 96 && !directImg.className.includes("avatar"))) {
            const url = getImageUrl(directImg);
            if (url) {
                const kind: MediaKind = DISCORD_BANNER_PATH_RE.test(url)
                    ? "banner"
                    : DISCORD_AVATAR_PATH_RE.test(url)
                        ? "avatar"
                        : "media";
                return { url, isVideo: isVideoUrl(url), kind };
            }
        }
    }

    // 4. Overlay on top of an enlarged <img> inside a lightbox/modal
    if (inModal) {
        const modalRoot = target.closest(MODAL_MEDIA_SELECTOR);
        if (modalRoot) {
            const imgs = modalRoot.querySelectorAll("img");
            for (const img of imgs) {
                const rect = img.getBoundingClientRect();
                if (rect.width >= 96 && rect.height >= 96 && rectContainsPoint(rect, clientX, clientY)) {
                    const url = getImageUrl(img);
                    if (url) {
                        const kind: MediaKind = DISCORD_BANNER_PATH_RE.test(url)
                            ? "banner"
                            : DISCORD_AVATAR_PATH_RE.test(url)
                                ? "avatar"
                                : "media";
                        return { url, isVideo: isVideoUrl(url), kind };
                    }
                }
            }
        }
    }

    // 5. Direct right-click on a profile avatar or profile banner inside a user profile popout/modal
    const profileAsset = resolveProfileAssetAtPoint(target, clientX, clientY);
    if (profileAsset) return profileAsset;

    return null;
}

function hasMenuItemId(children: unknown, targetId: string): boolean {
    if (!children) return false;
    if (Array.isArray(children)) return children.some(child => hasMenuItemId(child, targetId));
    if (typeof children === "object" && children !== null) {
        const node = children as { props?: { id?: string; children?: unknown; }; };
        if (node.props?.id === targetId) return true;
        if (node.props?.children) return hasMenuItemId(node.props.children, targetId);
    }
    return false;
}

function openMediaContextMenu(event: MouseEvent, media: ResolvedMedia, allowEnlarge = false) {
    const cleanUrl = fixMediaUrl(media.url, media.isVideo);
    const saveLabel = media.isVideo
        ? t("Save Video", "Videoyu Kaydet")
        : media.kind === "avatar"
            ? t("Save Avatar", "Profil Fotoğrafını Kaydet")
            : media.kind === "banner"
                ? t("Save Banner", "Profil Afişini Kaydet")
                : t("Save Image", "Resmi Kaydet");

    ContextMenuApi.openContextMenu(event as unknown as UIEvent, () => (
        <Menu.Menu
            navId="ewog-media-save-context"
            onClose={ContextMenuApi.closeContextMenu}
            aria-label={media.isVideo ? t("Video Actions", "Video İşlemleri") : t("Image Actions", "Resim İşlemleri")}
        >
            <Menu.MenuGroup>
                {allowEnlarge && !media.isVideo && (
                    <Menu.MenuItem
                        id="ewog-enlarge-media-item"
                        label={media.kind === "banner"
                            ? t("View Full Banner", "Profil Afişini Büyüt")
                            : t("View Full Avatar", "Profil Fotoğrafını Büyüt")}
                        action={() => openEnlargedProfileAsset(cleanUrl)}
                    />
                )}
                <Menu.MenuItem
                    id="ewog-save-media-item"
                    label={saveLabel}
                    action={() => void saveMedia(cleanUrl, media.isVideo)}
                />
                {!media.isVideo && (
                    <Menu.MenuItem
                        id="ewog-copy-media-item"
                        label={t("Copy Image", "Resmi Kopyala")}
                        action={() => void copyImageToClipboard(cleanUrl)}
                    />
                )}
            </Menu.MenuGroup>
            <Menu.MenuGroup>
                <Menu.MenuItem
                    id="ewog-copy-media-link"
                    label={media.isVideo ? t("Copy Video Link", "Video Bağlantısını Kopyala") : t("Copy Image Link", "Resim Bağlantısını Kopyala")}
                    action={() => void copyWithToast(cleanUrl, t("Link copied.", "Bağlantı kopyalandı."))}
                />
                <Menu.MenuItem
                    id="ewog-open-media-external"
                    label={t("Open in Browser", "Tarayıcıda Aç")}
                    action={() => openExternally(cleanUrl)}
                />
            </Menu.MenuGroup>
        </Menu.Menu>
    ));
}

const imageContextMenuPatch: NavContextMenuPatchCallback = (children, props: MediaContextMenuProps) => {
    const rawUrl = props?.src || props?.original || props?.href || props?.mediaItem?.url;
    if (!isHttpOrBlobUrl(rawUrl)) return;

    const isVideo = isVideoUrl(rawUrl) || Boolean(props?.contentType?.startsWith("video/"));
    if (!isVideo && hasMenuItemId(children, "save-image")) return;
    if (hasMenuItemId(children, "ewog-save-media-context")) return;

    const item: ReactNode = (
        <Menu.MenuItem
            key="ewog-save-media-context"
            id="ewog-save-media-context"
            label={isVideo ? t("Save Video", "Videoyu Kaydet") : t("Save Image", "Resmi Kaydet")}
            action={() => void saveMedia(rawUrl, isVideo)}
        />
    );

    const group = findGroupChildrenByChildId("copy-native-link", children)
        ?? findGroupChildrenByChildId("open-native-link", children)
        ?? findGroupChildrenByChildId("copy-image", children);

    if (group) {
        group.push(item);
    } else {
        children.push(<Menu.MenuGroup key="ewog-save-media-group">{item}</Menu.MenuGroup>);
    }
};

const messageContextMenuPatch: NavContextMenuPatchCallback = (children, props: MediaContextMenuProps) => {
    const rawUrl = props?.itemSrc || props?.itemHref || props?.mediaItem?.url;
    if (!isHttpOrBlobUrl(rawUrl)) return;

    const isVideo = isVideoUrl(rawUrl);
    if (!isVideo) return;
    if (hasMenuItemId(children, "ewog-save-video-message")) return;

    const item: ReactNode = (
        <Menu.MenuItem
            key="ewog-save-video-message"
            id="ewog-save-video-message"
            label={t("Save Video", "Videoyu Kaydet")}
            action={() => void saveMedia(rawUrl, true)}
        />
    );

    const group = findGroupChildrenByChildId("copy-native-link", children)
        ?? findGroupChildrenByChildId("open-native-link", children);

    if (group) {
        group.push(item);
    } else {
        children.push(<Menu.MenuGroup key="ewog-save-video-group">{item}</Menu.MenuGroup>);
    }
};

let boundContextMenuHandler: ((e: MouseEvent) => void) | null = null;
let boundProfileClickHandler: ((e: MouseEvent) => void) | null = null;

export default definePlugin({
    name: "MediaSaver",
    description: "Adds click-to-enlarge for profile avatars and banners plus right-click Save, Copy, and full-resolution downloads for enlarged images and videos.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Utility"],
    enabledByDefault: true,
    required: needsWebContextMenus,
    settings,

    contextMenus: {
        "image-context": imageContextMenuPatch,
        "message": messageContextMenuPatch
    },

    start() {
        if (needsWebContextMenus) {
            try {
                window.removeEventListener("contextmenu", ctxMenuCallbacks.contextMenuCallbackWeb);
                window.addEventListener("contextmenu", ctxMenuCallbacks.contextMenuCallbackNative);
                this.changedListeners = true;
            } catch {
                this.changedListeners = false;
            }
        }

        boundContextMenuHandler = (event: MouseEvent) => {
            if (!settings.store.enableLightboxFallback) return;
            // Bubble phase on `document` runs AFTER React `#app-mount` handlers and BEFORE `window` handlers.
            // If Discord already opened a React context menu, do not interfere.
            if (event.defaultPrevented) return;

            const media = resolveMediaAtPoint(event.target, event.clientX, event.clientY);
            if (!media) return;

            const allowEnlarge = (media.kind === "avatar" || media.kind === "banner")
                && Boolean(event.target instanceof Element && event.target.closest(PROFILE_CONTAINER_SELECTOR));

            event.preventDefault();
            event.stopPropagation();
            openMediaContextMenu(event, media, allowEnlarge);
        };

        boundProfileClickHandler = (event: MouseEvent) => {
            if (!settings.store.enableProfileZoom) return;
            if (event.button !== 0 || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (!(event.target instanceof Element)) return;
            if (event.target.closest(PROFILE_INTERACTIVE_IGNORE)) return;

            // Do not hijack clicks when already inside a media lightbox
            if (event.target.closest('[class*="carouselModal"], [class*="mediaViewer"], [class*="imageZoom"]')) return;

            const asset = resolveProfileAssetAtPoint(event.target, event.clientX, event.clientY);
            if (!asset) return;

            event.preventDefault();
            event.stopPropagation();
            openEnlargedProfileAsset(asset.url);
        };

        document.addEventListener("contextmenu", boundContextMenuHandler, false);
        document.addEventListener("click", boundProfileClickHandler, false);
    },

    stop() {
        if (boundContextMenuHandler) {
            document.removeEventListener("contextmenu", boundContextMenuHandler, false);
            boundContextMenuHandler = null;
        }
        if (boundProfileClickHandler) {
            document.removeEventListener("click", boundProfileClickHandler, false);
            boundProfileClickHandler = null;
        }

        if (this.changedListeners) {
            try {
                window.removeEventListener("contextmenu", ctxMenuCallbacks.contextMenuCallbackNative);
                window.addEventListener("contextmenu", ctxMenuCallbacks.contextMenuCallbackWeb);
            } catch {
                // ignore
            }
            this.changedListeners = false;
        }
    },

    patches: [
        // Re-enable Copy & Open Link on Ewog Desktop / Web
        {
            find: "open-native-link",
            predicate: () => needsWebContextMenus,
            replacement: [
                {
                    match: /if\(!\i\.\i\|\|null==/,
                    replace: "if(null=="
                },
                {
                    match: /\i\.\i\.copy/,
                    replace: "Ewog.Util.copyToClipboard"
                }
            ]
        },
        // Re-enable canSaveImage & canCopyImage on Ewog Desktop / Web
        {
            find: "Copy image not supported",
            predicate: () => needsWebContextMenus,
            replacement: [
                {
                    match: /(?<=(?:canSaveImage|canCopyImage)\(.{0,120}?)!\i\.isPlatformEmbedded/g,
                    replace: "false"
                },
                {
                    match: /(?<=canCopyImage\(.+?)typeof \i\.clipboard\.copyImage/,
                    replace: '"function"'
                }
            ]
        },
        // Re-enable Copy Image & Save Image menu items on Ewog Desktop / Web
        {
            find: 'id:"copy-image"',
            predicate: () => needsWebContextMenus,
            replacement: [
                {
                    match: /!\i\.isPlatformEmbedded/,
                    replace: "false"
                },
                {
                    match: /(#{intl::COPY_IMAGE_MENU_ITEM}\),.{0,75}?)action:/,
                    replace: "$1action:()=>$self.copyImage(arguments[0]),oldAction:"
                },
                {
                    match: /(#{intl::SAVE_IMAGE_MENU_ITEM}\),.{0,75}?)action:/,
                    replace: "$1action:()=>$self.saveImage(arguments[0]),oldAction:"
                }
            ]
        },
        // Re-enable Discord's image-context lightbox menu on Ewog Desktop / Web
        {
            find: 'navId:"image-context"',
            all: true,
            predicate: () => needsWebContextMenus,
            replacement: {
                match: /return \i\.\i(?=\?|&&)/,
                replace: "return true"
            }
        },
        // Re-enable link context menu on Ewog Desktop / Web
        {
            find: '"interactionUsernameProfile"',
            predicate: () => needsWebContextMenus,
            replacement: {
                match: /if\((?="A"===\i\.tagName&&""!==\i\.textContent)/,
                replace: "if(false&&"
            }
        },
        // Re-enable chat text-input context menu on Ewog Desktop / Web
        {
            find: 'getElementById("slate-toolbar"',
            predicate: () => needsWebContextMenus,
            replacement: {
                match: /(?<=handleContextMenu\(\i\)\{.{0,200}isPlatformEmbedded)\)/,
                replace: "||true)"
            }
        },
        {
            find: ".SLASH_COMMAND_SUGGESTIONS_TOGGLED,{",
            predicate: () => needsWebContextMenus,
            replacement: [
                {
                    match: /if\(!\i\.\i\)return null;/,
                    replace: ""
                },
                {
                    match: /\b\i\.\i\.(copy|cut|paste)/g,
                    replace: "$self.$1"
                }
            ]
        },
        {
            find: '"add-to-dictionary"',
            predicate: () => needsWebContextMenus,
            replacement: {
                match: /let\{text:\i=""/,
                replace: "return [null,null];$&"
            }
        },
        {
            find: "#{intl::COPY}),hint:",
            predicate: () => needsWebContextMenus,
            replacement: [
                {
                    match: /\i\.isPlatformEmbedded/,
                    replace: "true"
                },
                {
                    match: /\i\.\i\.copy(?=\(\i)/,
                    replace: "Ewog.Util.copyToClipboard"
                }
            ],
            all: true,
            noWarn: true
        }
    ],

    changedListeners: false,

    copyImage(url: string) {
        return copyImageToClipboard(url);
    },

    saveImage(url: string) {
        return saveMedia(url);
    },

    copy() {
        const selection = document.getSelection();
        if (!selection) return;
        copyToClipboard(selection.toString());
    },

    cut() {
        this.copy();
        ComponentDispatch.dispatch("INSERT_TEXT", { rawText: "" });
    },

    async paste() {
        const clip = (await navigator.clipboard.read())[0];
        if (!clip) return;

        const data = new DataTransfer();
        for (const type of clip.types) {
            if (type === "image/png") {
                const file = new File([await clip.getType(type)], "unknown.png", { type });
                data.items.add(file);
            } else if (type === "text/plain") {
                const blob = await clip.getType(type);
                data.setData(type, await blob.text());
            }
        }

        document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }));
    }
});
