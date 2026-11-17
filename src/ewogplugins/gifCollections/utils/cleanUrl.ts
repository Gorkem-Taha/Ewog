export function cleanUrl(url: string): string {
    try {
        const urlObject = new URL(url);
        urlObject.search = "";
        return urlObject.href;
    } catch {
        return url;
    }
}
