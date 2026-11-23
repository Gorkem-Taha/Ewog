const HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const EXTENSIONS = /\.(?:apng|avif|gif|jpe?g|png|webp|bmp|mp4|m4v|webm|ogv|mov|mkv)$/i;

export const SAVED_ALBUM = "00000000-0000-0000-0000-000000000000";

export interface Album {
    id: string;
    name: string;
    protected: boolean;
    locked: boolean;
}

export interface MediaItem {
    id: string;
    name: string;
    type: string;
    savedAt: number;
}

export function discordMedia(value: unknown) {
    if (typeof value !== "string" || value.length > 4096) return;
    const url = URL.parse(value);
    if (!url || url.protocol !== "https:" || url.username || url.password || url.port || !HOSTS.has(url.hostname)) return;
    if (!/^\/(?:attachments|ephemeral-attachments|external)\//.test(url.pathname)) return;
    if (!EXTENSIONS.test(url.pathname) && !url.pathname.startsWith("/external/")) return;
    url.hash = "";
    if (!url.pathname.startsWith("/external/")) {
        for (const key of ["format", "width", "height", "quality"]) url.searchParams.delete(key);
    }
    return url;
}

export function hoveredMedia(target: Element | null) {
    if (!target) return;
    const wrapper = target.closest('[class*="imageWrapper"], [class*="videoWrapper"], [class*="attachmentContentContainer"]');
    const media = target.closest("img, video") ?? wrapper?.querySelector("video, img");
    const link = media?.closest("a[href]") ?? target.closest("a[href]");
    if (media instanceof HTMLVideoElement) {
        return discordMedia(media.currentSrc || media.src || media.querySelector("source")?.src) ??
            discordMedia(link?.getAttribute("href")) ?? discordMedia(wrapper?.querySelector('a[href*="/attachments/"]')?.getAttribute("href"));
    }
    if (media instanceof HTMLImageElement) return discordMedia(link?.getAttribute("href")) ?? discordMedia(media.currentSrc || media.src);
    if (wrapper) return discordMedia(link?.getAttribute("href")) ?? discordMedia(wrapper.querySelector('a[href*="/attachments/"]')?.getAttribute("href"));
}
