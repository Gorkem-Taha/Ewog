import { extname, isAbsolute, normalize } from "path";

const ALLOWED_EXTENSIONS = new Set([".mp4", ".webm", ".gif", ".png", ".jpg", ".jpeg", ".webp"]);

let activeBackgroundPath: string | null = null;

export function isAllowedBackgroundFile(filePath: string): boolean {
    if (!filePath || !isAbsolute(filePath)) return false;
    const ext = extname(filePath).toLowerCase();
    return ALLOWED_EXTENSIONS.has(ext);
}

export function setBackgroundMediaPath(filePath: string | null): boolean {
    if (!filePath) {
        activeBackgroundPath = null;
        return true;
    }
    const normalized = normalize(filePath);
    if (!isAllowedBackgroundFile(normalized)) return false;
    activeBackgroundPath = normalized;
    return true;
}

export function getBackgroundMediaPath(): string | null {
    return activeBackgroundPath;
}
