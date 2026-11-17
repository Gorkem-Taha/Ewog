export function normalizeCorsProxyUrl(url?: string): string {
    return (url?.trim() ?? "").replace(/\/+$/, "");
}

export function toProxiedUrl(url: string, corsProxyUrl?: string): string {
    const proxy = normalizeCorsProxyUrl(corsProxyUrl);
    if (!proxy || proxy === "none") {
        return url;
    }
    return `${proxy}?url=${encodeURIComponent(url)}`;
}
