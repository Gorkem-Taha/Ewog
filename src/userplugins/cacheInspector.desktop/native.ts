import { app, type IpcMainInvokeEvent, shell } from "electron";
import { lstat, readdir, realpath, unlink } from "fs/promises";
import { homedir } from "os";
import { isAbsolute, join, normalize, relative, sep } from "path";

const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_ENTRIES = 10_000;
const ELECTRON_CACHE_SUBDIRS = ["Cache", "Code Cache", "GPUCache"] as const;

export type DiskFolderId = "pictures" | "videos" | "ewogConfig" | "electronCache";
export type OpenableDiskFolderId = "pictures" | "videos" | "ewogConfig";

export interface DiskFolderStat {
    id: DiskFolderId;
    path: string;
    exists: boolean;
    bytes: number;
    fileCount: number;
    truncated: boolean;
}

export interface ScanDiskFoldersResult {
    ok: boolean;
    folders: DiskFolderStat[];
    totalBytes: number;
    error?: string;
}

export interface ClearElectronCacheResult {
    ok: boolean;
    freedBytes: number;
    deletedFiles: number;
    error?: string;
}

export interface OpenDiskFolderResult {
    ok: boolean;
    path?: string;
    error?: string;
}

interface ScanBudget {
    entries: number;
    bytes: number;
    fileCount: number;
    truncated: boolean;
}

function getPicturesDir(): string {
    return normalize(join(homedir(), "Pictures", "Ewog"));
}

function getVideosDir(): string {
    return normalize(join(homedir(), "Videos", "Ewog"));
}

function getEwogConfigDir(): string {
    if (process.platform === "win32") {
        const appData = process.env.APPDATA || app.getPath("appData");
        return normalize(join(appData, "ewog"));
    }
    const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
    return normalize(join(configHome, "ewog"));
}

function getOpenableFolderPath(folderId: OpenableDiskFolderId): string {
    switch (folderId) {
        case "pictures":
            return getPicturesDir();
        case "videos":
            return getVideosDir();
        case "ewogConfig":
            return getEwogConfigDir();
    }
}

function isOpenableFolderId(value: unknown): value is OpenableDiskFolderId {
    return value === "pictures" || value === "videos" || value === "ewogConfig";
}

function isStrictlyInside(parentDir: string, targetPath: string): boolean {
    const parentCmp = process.platform === "win32" ? normalize(parentDir).toLowerCase() : normalize(parentDir);
    const targetCmp = process.platform === "win32" ? normalize(targetPath).toLowerCase() : normalize(targetPath);
    const rel = relative(parentCmp, targetCmp);
    if (!rel || rel === "." || rel === "..") return false;
    if (isAbsolute(rel)) return false;
    return !rel.startsWith(`..${sep}`) && !rel.startsWith("../");
}

async function walkFolderStats(dir: string, depth: number, budget: ScanBudget): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || budget.entries >= MAX_SCAN_ENTRIES) {
        if (budget.entries >= MAX_SCAN_ENTRIES) budget.truncated = true;
        return;
    }

    let dirEntries;
    try {
        dirEntries = await readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }

    for (const entry of dirEntries) {
        if (budget.entries >= MAX_SCAN_ENTRIES) {
            budget.truncated = true;
            return;
        }
        budget.entries += 1;

        if (entry.isSymbolicLink()) continue;

        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (depth < MAX_SCAN_DEPTH) {
                await walkFolderStats(fullPath, depth + 1, budget);
            } else {
                budget.truncated = true;
            }
            continue;
        }

        if (!entry.isFile()) continue;

        try {
            const info = await lstat(fullPath);
            if (!info.isSymbolicLink() && info.isFile()) {
                budget.bytes += info.size;
                budget.fileCount += 1;
            }
        } catch {
            // Skip vanished or unreadable file entries
        }
    }
}

async function inspectSingleFolder(id: OpenableDiskFolderId, targetPath: string): Promise<DiskFolderStat> {
    let realTarget: string;
    try {
        const info = await lstat(targetPath);
        if (!info.isDirectory()) {
            return { id, path: targetPath, exists: false, bytes: 0, fileCount: 0, truncated: false };
        }
        realTarget = await realpath(targetPath);
    } catch {
        return { id, path: targetPath, exists: false, bytes: 0, fileCount: 0, truncated: false };
    }

    const budget: ScanBudget = { entries: 0, bytes: 0, fileCount: 0, truncated: false };
    await walkFolderStats(realTarget, 0, budget);

    return {
        id,
        path: targetPath,
        exists: true,
        bytes: budget.bytes,
        fileCount: budget.fileCount,
        truncated: budget.truncated
    };
}

async function inspectElectronCache(): Promise<DiskFolderStat> {
    const userDataPath = normalize(app.getPath("userData"));
    let realUserData: string;
    try {
        realUserData = await realpath(userDataPath);
    } catch {
        return {
            id: "electronCache",
            path: userDataPath,
            exists: false,
            bytes: 0,
            fileCount: 0,
            truncated: false
        };
    }

    const budget: ScanBudget = { entries: 0, bytes: 0, fileCount: 0, truncated: false };
    let anyExists = false;

    for (const subdir of ELECTRON_CACHE_SUBDIRS) {
        if (budget.entries >= MAX_SCAN_ENTRIES) {
            budget.truncated = true;
            break;
        }

        const candidate = normalize(join(realUserData, subdir));
        if (!isStrictlyInside(realUserData, candidate)) continue;

        try {
            const info = await lstat(candidate);
            if (info.isSymbolicLink() || !info.isDirectory()) continue;
            const realSubdir = await realpath(candidate);
            if (!isStrictlyInside(realUserData, realSubdir)) continue;

            anyExists = true;
            await walkFolderStats(realSubdir, 0, budget);
        } catch {
            // Subdirectory does not exist or cannot be inspected
        }
    }

    return {
        id: "electronCache",
        path: userDataPath,
        exists: anyExists,
        bytes: budget.bytes,
        fileCount: budget.fileCount,
        truncated: budget.truncated
    };
}

async function purgeFilesInsideDir(
    allowedRoot: string,
    dir: string,
    depth: number,
    state: { visited: number; freedBytes: number; deletedFiles: number; }
): Promise<void> {
    if (depth > MAX_SCAN_DEPTH || state.visited >= MAX_SCAN_ENTRIES) return;

    let dirEntries;
    try {
        dirEntries = await readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }

    for (const entry of dirEntries) {
        if (state.visited >= MAX_SCAN_ENTRIES) return;
        state.visited += 1;

        if (entry.isSymbolicLink()) continue;

        const fullPath = normalize(join(dir, entry.name));
        if (!isStrictlyInside(allowedRoot, fullPath)) continue;

        if (entry.isDirectory()) {
            if (depth < MAX_SCAN_DEPTH) {
                await purgeFilesInsideDir(allowedRoot, fullPath, depth + 1, state);
            }
            continue;
        }

        if (!entry.isFile()) continue;

        try {
            const info = await lstat(fullPath);
            if (info.isSymbolicLink() || !info.isFile()) continue;
            await unlink(fullPath);
            state.freedBytes += info.size;
            state.deletedFiles += 1;
        } catch {
            // Skip locked or in-use Chromium cache files gracefully
        }
    }
}

export async function scanDiskFolders(_event: IpcMainInvokeEvent): Promise<ScanDiskFoldersResult> {
    try {
        const folders = await Promise.all([
            inspectSingleFolder("pictures", getPicturesDir()),
            inspectSingleFolder("videos", getVideosDir()),
            inspectSingleFolder("ewogConfig", getEwogConfigDir()),
            inspectElectronCache()
        ]);
        const totalBytes = folders.reduce((sum, folder) => sum + folder.bytes, 0);
        return { ok: true, folders, totalBytes };
    } catch {
        return {
            ok: false,
            folders: [],
            totalBytes: 0,
            error: "Could not scan local disk folders."
        };
    }
}

export async function clearElectronCache(_event: IpcMainInvokeEvent): Promise<ClearElectronCacheResult> {
    try {
        const userDataPath = normalize(app.getPath("userData"));
        const realUserData = await realpath(userDataPath);
        const state = { visited: 0, freedBytes: 0, deletedFiles: 0 };

        for (const subdir of ELECTRON_CACHE_SUBDIRS) {
            const candidate = normalize(join(realUserData, subdir));
            if (!isStrictlyInside(realUserData, candidate)) continue;

            try {
                const info = await lstat(candidate);
                if (info.isSymbolicLink() || !info.isDirectory()) continue;
                const realSubdir = await realpath(candidate);
                if (!isStrictlyInside(realUserData, realSubdir)) continue;

                await purgeFilesInsideDir(realSubdir, realSubdir, 0, state);
            } catch {
                // Skip missing or inaccessible cache subdirectory
            }
        }

        return {
            ok: true,
            freedBytes: state.freedBytes,
            deletedFiles: state.deletedFiles
        };
    } catch {
        return {
            ok: false,
            freedBytes: 0,
            deletedFiles: 0,
            error: "Could not clear Chromium cache."
        };
    }
}

export async function openDiskFolder(
    _event: IpcMainInvokeEvent,
    folderId: OpenableDiskFolderId
): Promise<OpenDiskFolderResult> {
    if (!isOpenableFolderId(folderId)) {
        return { ok: false, error: "Invalid folder identifier." };
    }

    const targetPath = getOpenableFolderPath(folderId);
    try {
        const info = await lstat(targetPath);
        if (!info.isDirectory()) {
            return { ok: false, error: "Folder does not exist on disk." };
        }
        const resolved = await realpath(targetPath);
        const openError = await shell.openPath(resolved);
        if (openError) {
            return { ok: false, error: "Could not open folder." };
        }
        return { ok: true, path: resolved };
    } catch {
        return { ok: false, error: "Folder does not exist on disk." };
    }
}
