export function getUrlExtension(url: string) {
    if (!url.startsWith("https:")) url = "https:" + url;
    return new URL(url).pathname.split(".").pop();
}
