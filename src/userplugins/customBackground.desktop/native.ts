import { getBackgroundMediaUrl, isAllowedBackgroundFile, setBackgroundMediaPath } from "@main/backgroundMedia";
import { DATA_DIR, SETTINGS_FILE } from "@main/utils/constants";
import { execFile } from "child_process";
import { randomUUID } from "crypto";
import { BrowserWindow, dialog, type IpcMainInvokeEvent } from "electron";
import { mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "fs/promises";
import { homedir } from "os";
import { basename, dirname, extname, isAbsolute, join, normalize } from "path";
import { fileURLToPath } from "url";
import { promisify } from "util";

export type BackgroundMediaKind = "video" | "gif" | "image";

export interface BackgroundMediaSuccess {
    ok: true;
    source: string;
    path: string;
    name: string;
    kind: BackgroundMediaKind;
    url: string;
    mtimeMs: number;
}

export interface BackgroundMediaFailure {
    ok: false;
    canceled?: boolean;
    error?: string;
}

export type BackgroundMediaResult = BackgroundMediaSuccess | BackgroundMediaFailure;

const execFileAsync = promisify(execFile);
const ALLOWED_EXTENSIONS = ["mp4", "webm", "gif", "png", "jpg", "jpeg", "webp"];
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const APPROVED_LIST_PATH = join(DATA_DIR, "ewog-approved-backgrounds.json");

let approvedPaths: Set<string> | null = null;
let approvedLoadPromise: Promise<Set<string>> | null = null;
let persistQueue = Promise.resolve();

function toApprovedKey(filePath: string): string {
    const clean = normalize(filePath);
    return process.platform === "win32" ? clean.toLowerCase() : clean;
}

function serializePersist(task: () => Promise<void>): Promise<void> {
    const next = persistQueue.then(task);
    persistQueue = next.then(() => undefined, () => undefined);
    return next;
}

async function persistApprovedPaths(set: Set<string>): Promise<void> {
    await serializePersist(async () => {
        const temp = `${APPROVED_LIST_PATH}.${randomUUID()}`;
        try {
            await mkdir(dirname(APPROVED_LIST_PATH), { recursive: true });
            await writeFile(temp, JSON.stringify([...set], null, 2), { mode: 0o600, flag: "wx" });
            await rename(temp, APPROVED_LIST_PATH);
        } catch {
            // Keep in-memory allowlist active if disk persistence fails
        } finally {
            await unlink(temp).catch(() => undefined);
        }
    });
}

async function seedApprovedFromSettings(set: Set<string>): Promise<void> {
    const settings = await readJsonFile(SETTINGS_FILE);
    if (!settings || typeof settings !== "object") return;
    const { plugins } = settings as Record<string, unknown>;
    if (!plugins || typeof plugins !== "object") return;
    const pluginCfg = (plugins as Record<string, unknown>).CustomBackground;
    if (!pluginCfg || typeof pluginCfg !== "object") return;

    const record = pluginCfg as Record<string, unknown>;
    const candidates: string[] = [];

    if (typeof record.customPath === "string" && record.customPath.trim()) {
        candidates.push(record.customPath.trim());
    }
    if (typeof record.configJson === "string" && record.configJson.trim()) {
        try {
            const parsed: unknown = JSON.parse(record.configJson);
            if (parsed && typeof parsed === "object") {
                const { customPath } = parsed as Record<string, unknown>;
                if (typeof customPath === "string" && customPath.trim()) {
                    candidates.push(customPath.trim());
                }
            }
        } catch {
            // Ignore malformed plugin configJson
        }
    }

    for (const candidate of candidates) {
        const expanded = expandUserPath(candidate);
        if (!expanded) continue;
        try {
            const resolved = await realpath(expanded);
            if (!isAllowedBackgroundFile(resolved) || !classifyMedia(resolved)) continue;
            const info = await stat(resolved);
            if (info.isFile()) {
                set.add(toApprovedKey(resolved));
            }
        } catch {
            // Skip nonexistent or unreadable legacy path
        }
    }
}

async function loadApprovedPaths(): Promise<Set<string>> {
    if (approvedPaths) return approvedPaths;
    if (approvedLoadPromise) return approvedLoadPromise;

    approvedLoadPromise = (async () => {
        const set = new Set<string>();
        try {
            const raw = await readFile(APPROVED_LIST_PATH, "utf8");
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    if (typeof item === "string" && isAbsolute(item) && isAllowedBackgroundFile(item)) {
                        set.add(toApprovedKey(item));
                    }
                }
            }
            approvedPaths = set;
            return set;
        } catch (err) {
            const code = err && typeof err === "object" && "code" in err
                ? (err as { code?: unknown; }).code
                : undefined;
            if (code === "ENOENT") {
                await seedApprovedFromSettings(set);
                approvedPaths = set;
                await persistApprovedPaths(set);
                return set;
            }
            approvedPaths = set;
            return set;
        } finally {
            approvedLoadPromise = null;
        }
    })();

    return approvedLoadPromise;
}

async function approvePath(resolvedPath: string): Promise<void> {
    const set = await loadApprovedPaths();
    const key = toApprovedKey(resolvedPath);
    if (set.has(key)) return;
    set.add(key);
    await persistApprovedPaths(set);
}

function classifyMedia(filePath: string): BackgroundMediaKind | null {
    const ext = extname(filePath).toLowerCase();
    if (VIDEO_EXTENSIONS.has(ext)) return "video";
    if (ext === ".gif") return "gif";
    if (IMAGE_EXTENSIONS.has(ext)) return "image";
    return null;
}

function hashPath(input: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
}

function expandUserPath(raw: string): string | null {
    let cleaned = raw.trim();
    if (!cleaned) return null;

    if (
        (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
        cleaned = cleaned.slice(1, -1).trim();
    }

    if (!cleaned) return null;

    if (cleaned.startsWith("file://")) {
        try {
            cleaned = fileURLToPath(cleaned);
        } catch {
            return null;
        }
    }

    if (process.platform === "win32" && cleaned.includes("%")) {
        cleaned = cleaned.replace(/%([^%]+)%/g, (match, name: string) => process.env[name] ?? match);
    }

    const home = homedir();
    if (cleaned === "~") {
        cleaned = home;
    } else if (cleaned.startsWith("~/")) {
        cleaned = join(home, cleaned.slice(2));
    } else if (cleaned.startsWith("$HOME/")) {
        cleaned = join(home, cleaned.slice(6));
    }

    return isAbsolute(cleaned) ? cleaned : null;
}

async function activateResolved(resolved: string, source: string): Promise<BackgroundMediaSuccess | null> {
    try {
        if (!isAllowedBackgroundFile(resolved)) return null;

        const kind = classifyMedia(resolved);
        if (!kind) return null;

        const info = await stat(resolved);
        if (!info.isFile()) return null;

        if (!setBackgroundMediaPath(resolved)) return null;

        const mtimeMs = Math.floor(info.mtimeMs);
        const url = await getBackgroundMediaUrl(`${mtimeMs}-${hashPath(resolved)}`);
        return {
            ok: true,
            source,
            path: resolved,
            name: basename(resolved),
            kind,
            url,
            mtimeMs
        };
    } catch {
        return null;
    }
}

async function resolveAndActivate(candidate: string, source: string): Promise<BackgroundMediaSuccess | null> {
    const expanded = expandUserPath(candidate);
    if (!expanded) return null;

    try {
        const resolved = await realpath(expanded);
        return await activateResolved(resolved, source);
    } catch {
        return null;
    }
}

async function runCommand(command: string, args: string[], timeout = 2500): Promise<string | null> {
    try {
        const { stdout } = await execFileAsync(command, args, {
            timeout,
            maxBuffer: 1024 * 1024,
            windowsHide: true
        });
        return typeof stdout === "string" ? stdout : null;
    } catch {
        return null;
    }
}

async function readTextFile(filePath: string): Promise<string | null> {
    try {
        return await readFile(filePath, "utf8");
    } catch {
        return null;
    }
}

async function readJsonFile(filePath: string): Promise<unknown | null> {
    const raw = await readTextFile(filePath);
    if (!raw) return null;
    try {
        const cleaned = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
        return JSON.parse(cleaned);
    } catch {
        return null;
    }
}

async function tryActivateLivelyEntry(entry: unknown): Promise<BackgroundMediaSuccess | null> {
    if (!entry || typeof entry !== "object") return null;
    const record = entry as Record<string, unknown>;

    if (typeof record.FilePath === "string" && record.FilePath.trim()) {
        const activated = await resolveAndActivate(record.FilePath, "Lively Wallpaper");
        if (activated) return activated;
    }

    if (typeof record.LivelyInfoPath === "string" && record.LivelyInfoPath.trim()) {
        const infoPathRaw = record.LivelyInfoPath.trim();
        const direct = await resolveAndActivate(infoPathRaw, "Lively Wallpaper");
        if (direct) return direct;

        const isJsonFile = infoPathRaw.toLowerCase().endsWith(".json");
        const infoJsonPath = isJsonFile ? infoPathRaw : join(infoPathRaw, "LivelyInfo.json");
        const infoFolder = isJsonFile ? dirname(infoPathRaw) : infoPathRaw;
        const info = await readJsonFile(infoJsonPath);
        if (info && typeof info === "object") {
            const fileName = (info as Record<string, unknown>).FileName;
            if (typeof fileName === "string" && fileName.trim()) {
                const candidate = isAbsolute(fileName) ? fileName : join(infoFolder, fileName);
                const activated = await resolveAndActivate(candidate, "Lively Wallpaper");
                if (activated) return activated;
            }
        }
    }

    return null;
}

async function detectWindowsLivelyWallpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "win32") return null;

    const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    const baseDirs = [
        join(localAppData, "Lively Wallpaper"),
        join(localAppData, "Packages", "12030rocksdanister.LivelyWallpaper_97hta09mmv6hy", "LocalCache", "Local", "Lively Wallpaper")
    ];
    const configNames = ["WallpaperLayout.json", "AppData.json"];

    for (const dir of baseDirs) {
        for (const fileName of configNames) {
            const parsed = await readJsonFile(join(dir, fileName));
            if (!parsed) continue;

            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    const activated = await tryActivateLivelyEntry(item);
                    if (activated) return activated;
                }
            } else if (typeof parsed === "object") {
                const direct = await tryActivateLivelyEntry(parsed);
                if (direct) return direct;

                for (const value of Object.values(parsed as Record<string, unknown>)) {
                    if (Array.isArray(value)) {
                        for (const item of value) {
                            const activated = await tryActivateLivelyEntry(item);
                            if (activated) return activated;
                        }
                    } else if (value && typeof value === "object") {
                        const activated = await tryActivateLivelyEntry(value);
                        if (activated) return activated;
                    }
                }
            }
        }
    }

    return null;
}

async function detectWindowsRegistryWallpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "win32") return null;

    const output = await runCommand("reg.exe", ["query", "HKCU\\Control Panel\\Desktop", "/v", "WallPaper"]);
    if (!output) return null;

    for (const rawLine of output.split(/\r?\n/)) {
        const match = rawLine.match(/^\s*WallPaper\s+REG_(?:EXPAND_)?SZ\s+(.+)$/i);
        if (!match?.[1]) continue;
        const activated = await resolveAndActivate(match[1].trim(), "Windows");
        if (activated) return activated;
    }

    return null;
}

function collectWallpaperEngineFiles(node: unknown, out: string[], depth = 0) {
    if (!node || typeof node !== "object" || depth > 6) return;

    if (Array.isArray(node)) {
        for (const item of node) {
            collectWallpaperEngineFiles(item, out, depth + 1);
        }
        return;
    }

    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key.toLowerCase() === "selectedwallpapers" && value && typeof value === "object") {
            for (const monitorEntry of Object.values(value as Record<string, unknown>)) {
                if (typeof monitorEntry === "string" && monitorEntry.trim()) {
                    out.push(monitorEntry.trim());
                } else if (monitorEntry && typeof monitorEntry === "object") {
                    const { file } = monitorEntry as Record<string, unknown>;
                    if (typeof file === "string" && file.trim()) {
                        out.push(file.trim());
                    }
                }
            }
            continue;
        }

        if (value && typeof value === "object") {
            collectWallpaperEngineFiles(value, out, depth + 1);
        }
    }
}

async function detectWindowsWallpaperEngine(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "win32") return null;

    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const configPaths = [
        join(programFilesX86, "Steam", "steamapps", "common", "wallpaper_engine", "config.json"),
        join(programFiles, "Steam", "steamapps", "common", "wallpaper_engine", "config.json")
    ];

    for (const configPath of configPaths) {
        const parsed = await readJsonFile(configPath);
        if (!parsed) continue;

        const candidates: string[] = [];
        collectWallpaperEngineFiles(parsed, candidates);

        for (const candidate of candidates) {
            const direct = await resolveAndActivate(candidate, "Wallpaper Engine");
            if (direct) return direct;

            if (candidate.toLowerCase().endsWith("project.json")) {
                const project = await readJsonFile(candidate);
                if (project && typeof project === "object") {
                    const mediaFile = (project as Record<string, unknown>).file;
                    if (typeof mediaFile === "string" && mediaFile.trim()) {
                        const resolvedMedia = isAbsolute(mediaFile) ? mediaFile : join(dirname(candidate), mediaFile);
                        const activated = await resolveAndActivate(resolvedMedia, "Wallpaper Engine");
                        if (activated) return activated;
                    }
                }
            }
        }
    }

    return null;
}

async function detectWindowsCachedWallpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "win32") return null;

    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    const cachedDir = join(appData, "Microsoft", "Windows", "Themes", "CachedFiles");

    let entries: string[];
    try {
        entries = await readdir(cachedDir);
    } catch {
        return null;
    }

    const candidates: { path: string; mtimeMs: number; }[] = [];
    for (const name of entries) {
        if (!classifyMedia(name)) continue;
        const fullPath = join(cachedDir, name);
        try {
            const info = await stat(fullPath);
            if (info.isFile()) {
                candidates.push({ path: fullPath, mtimeMs: info.mtimeMs });
            }
        } catch {
            // Skip unreadable entry
        }
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const candidate of candidates) {
        const activated = await resolveAndActivate(candidate.path, "Windows");
        if (activated) return activated;
    }

    return null;
}

async function detectMacOsWallpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "darwin") return null;

    const output = await runCommand("osascript", [
        "-e",
        'tell application "Finder" to get POSIX path of (desktop picture as alias)'
    ]);
    if (!output) return null;

    const candidate = output.trim();
    if (!candidate) return null;
    return resolveAndActivate(candidate, "macOS");
}

function splitShellArgs(line: string): string[] {
    const tokens: string[] = [];
    let current = "";
    let quote: "'" | '"' | null = null;
    let escaped = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }
        if (ch === "\\" && quote !== "'") {
            escaped = true;
            continue;
        }
        if (quote) {
            if (ch === quote) {
                quote = null;
            } else {
                current += ch;
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            continue;
        }
        if (/\s/.test(ch)) {
            if (current) {
                tokens.push(current);
                current = "";
            }
            continue;
        }
        current += ch;
    }

    if (current) tokens.push(current);
    return tokens;
}

async function detectCaelestia(): Promise<BackgroundMediaSuccess | null> {
    const base = join(homedir(), ".local", "state", "caelestia", "wallpaper");
    const pathText = await readTextFile(join(base, "path.txt"));
    if (pathText) {
        const firstLine = pathText.split(/\r?\n/)[0]?.trim();
        if (firstLine) {
            const activated = await resolveAndActivate(firstLine, "Caelestia");
            if (activated) return activated;
        }
    }

    return resolveAndActivate(join(base, "current"), "Caelestia");
}

async function detectSwwwOrAwww(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "linux") return null;

    for (const [bin, label] of [["swww", "swww"], ["awww", "awww"]] as const) {
        const output = await runCommand(bin, ["query"]);
        if (!output) continue;
        for (const rawLine of output.split(/\r?\n/)) {
            const match = rawLine.match(/currently displaying:\s*(?:image:\s*)?(.+)$/i) ?? rawLine.match(/\bimage:\s*(.+)$/i);
            if (!match?.[1]) continue;
            const activated = await resolveAndActivate(match[1].trim(), label);
            if (activated) return activated;
        }
    }
    return null;
}

async function detectMpvpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "linux") return null;

    const output = await runCommand("ps", ["-eo", "args"]);
    if (!output) return null;

    for (const rawLine of output.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || !line.includes("mpvpaper")) continue;

        const tokens = splitShellArgs(line);
        if (tokens.length < 2) continue;

        const exe = basename(tokens[0]);
        if (exe !== "mpvpaper") continue;

        const positional: string[] = [];
        for (let i = 1; i < tokens.length; i++) {
            const token = tokens[i];
            if (token === "-o" || token === "-n" || token === "-l" || token === "--mpv-options" || token === "--slideshow" || token === "--layer") {
                i++;
                continue;
            }
            if (token.startsWith("-")) continue;
            positional.push(token);
        }

        for (let i = positional.length - 1; i >= 0; i--) {
            const activated = await resolveAndActivate(positional[i], "mpvpaper");
            if (activated) return activated;
        }
    }

    return null;
}

async function detectHyprpaper(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "linux") return null;

    const activeOutput = await runCommand("hyprctl", ["hyprpaper", "listactive"]);
    if (activeOutput) {
        for (const rawLine of activeOutput.split(/\r?\n/)) {
            const eqIdx = rawLine.indexOf("=");
            const candidate = (eqIdx >= 0 ? rawLine.slice(eqIdx + 1) : rawLine).trim();
            if (!candidate) continue;
            const activated = await resolveAndActivate(candidate, "Hyprpaper");
            if (activated) return activated;
        }
    }

    const loadedOutput = await runCommand("hyprctl", ["hyprpaper", "listloaded"]);
    if (loadedOutput) {
        for (const rawLine of loadedOutput.split(/\r?\n/)) {
            const candidate = rawLine.trim();
            if (!candidate || candidate.toLowerCase().includes("no wallpapers")) continue;
            const activated = await resolveAndActivate(candidate, "Hyprpaper");
            if (activated) return activated;
        }
    }

    const conf = await readTextFile(join(homedir(), ".config", "hypr", "hyprpaper.conf"));
    if (conf) {
        const lines = conf.split(/\r?\n/);
        for (const rawLine of lines) {
            const line = rawLine.replace(/#.*$/, "").trim();
            const wallMatch = line.match(/^wallpaper\s*=\s*(?:[^,]*,)?\s*(.+)$/i);
            if (wallMatch?.[1]) {
                const candidate = wallMatch[1].replace(/^(?:contain|tile):/i, "").trim();
                const activated = await resolveAndActivate(candidate, "Hyprpaper");
                if (activated) return activated;
            }
        }
        for (const rawLine of lines) {
            const line = rawLine.replace(/#.*$/, "").trim();
            const preloadMatch = line.match(/^preload\s*=\s*(.+)$/i);
            if (preloadMatch?.[1]) {
                const activated = await resolveAndActivate(preloadMatch[1].trim(), "Hyprpaper");
                if (activated) return activated;
            }
        }
    }

    return null;
}

async function detectKdePlasma(): Promise<BackgroundMediaSuccess | null> {
    const conf = await readTextFile(join(homedir(), ".config", "plasma-org.kde.plasma.desktop-appletsrc"));
    if (!conf) return null;

    for (const rawLine of conf.split(/\r?\n/)) {
        const match = rawLine.match(/^\s*Image\s*=\s*(.+)$/i);
        if (!match?.[1]) continue;
        const activated = await resolveAndActivate(match[1].trim(), "KDE Plasma");
        if (activated) return activated;
    }

    return null;
}

async function detectGnome(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "linux") return null;

    for (const key of ["picture-uri-dark", "picture-uri"]) {
        const output = await runCommand("gsettings", ["get", "org.gnome.desktop.background", key]);
        if (!output) continue;
        const candidate = output.trim();
        if (!candidate || candidate === "''" || candidate === '""') continue;
        const activated = await resolveAndActivate(candidate, "GNOME");
        if (activated) return activated;
    }
    return null;
}

async function detectXfce(): Promise<BackgroundMediaSuccess | null> {
    if (process.platform !== "linux") return null;

    const output = await runCommand("xfconf-query", ["-c", "xfce4-desktop", "-l", "-v"]);
    if (!output) return null;

    for (const rawLine of output.split(/\r?\n/)) {
        const match = rawLine.match(/last-image\s+(.+)$/);
        if (!match?.[1]) continue;
        const activated = await resolveAndActivate(match[1].trim(), "XFCE");
        if (activated) return activated;
    }
    return null;
}

async function detectFehAndNitrogen(): Promise<BackgroundMediaSuccess | null> {
    const feh = await readTextFile(join(homedir(), ".fehbg"));
    if (feh) {
        for (const rawLine of feh.split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith("#")) continue;
            const tokens = splitShellArgs(line);
            for (let i = tokens.length - 1; i >= 0; i--) {
                const token = tokens[i];
                if (token.startsWith("-")) continue;
                const activated = await resolveAndActivate(token, "feh");
                if (activated) return activated;
            }
        }
    }

    const nitrogen = await readTextFile(join(homedir(), ".config", "nitrogen", "bg-saved.cfg"));
    if (nitrogen) {
        for (const rawLine of nitrogen.split(/\r?\n/)) {
            const match = rawLine.match(/^\s*file\s*=\s*(.+)$/i);
            if (!match?.[1]) continue;
            const activated = await resolveAndActivate(match[1].trim(), "Nitrogen");
            if (activated) return activated;
        }
    }

    return null;
}

export async function detectDesktopWallpaper(_event: IpcMainInvokeEvent): Promise<BackgroundMediaResult> {
    if (process.platform === "win32") {
        const winDetectors = [
            detectWindowsLivelyWallpaper,
            detectWindowsRegistryWallpaper,
            detectWindowsWallpaperEngine,
            detectWindowsCachedWallpaper
        ];

        for (const detector of winDetectors) {
            try {
                const result = await detector();
                if (result) {
                    await approvePath(result.path);
                    return result;
                }
            } catch {
                // Continue to next Windows wallpaper detector
            }
        }

        return {
            ok: false,
            error: "Could not detect Windows desktop wallpaper. No Lively Wallpaper, Windows Registry, Wallpaper Engine, or cached image was found."
        };
    }

    if (process.platform === "linux") {
        const linuxDetectors = [
            detectCaelestia,
            detectSwwwOrAwww,
            detectMpvpaper,
            detectHyprpaper,
            detectKdePlasma,
            detectGnome,
            detectXfce,
            detectFehAndNitrogen
        ];

        for (const detector of linuxDetectors) {
            try {
                const result = await detector();
                if (result) {
                    await approvePath(result.path);
                    return result;
                }
            } catch {
                // Continue to next Linux desktop wallpaper detector
            }
        }

        return {
            ok: false,
            error: "Could not detect desktop wallpaper. No Caelestia, swww/awww, mpvpaper, Hyprpaper, KDE, GNOME, XFCE, feh, or nitrogen wallpaper was found."
        };
    }

    if (process.platform === "darwin") {
        try {
            const macResult = await detectMacOsWallpaper();
            if (macResult) {
                await approvePath(macResult.path);
                return macResult;
            }
        } catch {
            // Fall through to macOS fallback error
        }

        return {
            ok: false,
            error: "Could not detect macOS desktop wallpaper. You can select media directly from the Custom tab."
        };
    }

    return {
        ok: false,
        error: "Automatic desktop wallpaper detection is not supported on this OS. Use the Custom tab instead."
    };
}

export async function pickCustomFile(event: IpcMainInvokeEvent): Promise<BackgroundMediaResult> {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
        title: "Select background media",
        properties: ["openFile"] as ("openFile")[],
        filters: [
            {
                name: "Media Files",
                extensions: ALLOWED_EXTENSIONS
            }
        ]
    };

    const result = owner
        ? await dialog.showOpenDialog(owner, options)
        : await dialog.showOpenDialog(options);

    if (result.canceled || !result.filePaths[0]) {
        return { ok: false, canceled: true };
    }

    const activated = await resolveAndActivate(result.filePaths[0], "Custom File");
    if (!activated) {
        return {
            ok: false,
            error: "Selected file is unsupported or could not be read (.mp4, .webm, .gif, .png, .jpg, .jpeg, .webp)."
        };
    }

    await approvePath(activated.path);
    return activated;
}

export async function activateLocalFile(_event: IpcMainInvokeEvent, filePath: unknown): Promise<BackgroundMediaResult> {
    if (typeof filePath !== "string" || !filePath.trim()) {
        return { ok: false, error: "Invalid file path." };
    }

    const expanded = expandUserPath(filePath);
    if (!expanded) {
        return { ok: false, error: "Invalid file path." };
    }

    const approved = await loadApprovedPaths();

    let resolved: string;
    try {
        resolved = await realpath(expanded);
    } catch {
        if (!approved.has(toApprovedKey(expanded))) {
            return {
                ok: false,
                error: "File not approved. Pick it via the file picker."
            };
        }
        return {
            ok: false,
            error: "Saved background file could not be found or is unsupported."
        };
    }

    if (!approved.has(toApprovedKey(resolved))) {
        return {
            ok: false,
            error: "File not approved. Pick it via the file picker."
        };
    }

    const activated = await activateResolved(resolved, "Custom File");
    if (!activated) {
        return {
            ok: false,
            error: "Saved background file could not be found or is unsupported."
        };
    }

    return activated;
}

export function clearLocalFile(_event: IpcMainInvokeEvent): boolean {
    setBackgroundMediaPath(null);
    return true;
}
