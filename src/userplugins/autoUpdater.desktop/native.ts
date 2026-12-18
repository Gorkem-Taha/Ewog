import { DATA_DIR, THEMES_DIR } from "@main/utils/constants";
import { createHash, randomUUID } from "crypto";
import { app, type IpcMainInvokeEvent, safeStorage, shell } from "electron";
import { unzipSync } from "fflate";
import { access, constants as fsConstants, mkdir, readFile, rename, stat, unlink, writeFile } from "fs/promises";
import { homedir } from "os";
import { basename, join, resolve } from "path";

const DEFAULT_REPO = "Gorkem-Taha/Ewog";
const ALLOWED_REPOS = new Set([DEFAULT_REPO]);
const ALLOWED_DOWNLOAD_HOSTS = new Set([
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com"
]);
const GITHUB_WEB_HOSTS = new Set(["github.com"]);
const GITHUB_API_HOSTS = new Set(["api.github.com"]);
const REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_REGEX = /^[0-9a-f]{64}$/i;
const DESKTOP_FILE_REGEX = /^[A-Za-z0-9._-]+$/;
const THEME_FILE_REGEX = /^[A-Za-z0-9._ -]+$/;
const MANIFEST_ASSET_NAME = "ewog-update-manifest.json";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_BUNDLE_EXTRACTED_BYTES = 35 * 1024 * 1024;
const MAX_BUNDLE_ENTRIES = 32;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const CHECK_TIMEOUT_MS = 8000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const RENAME_MAX_ATTEMPTS = 3;
const RENAME_BACKOFF_MS = 150;
const RELAUNCH_EXIT_FALLBACK_MS = 2500;
const USER_AGENT = "EwogUpdater/1.0";
const GITHUB_TOKEN_SECRET_PATH = join(DATA_DIR, "ewog-updater-secret.enc");
const MAX_TOKEN_LENGTH = 512;

interface GitHubReleaseAsset {
    name: string;
    url: string;
    browser_download_url: string;
    size?: number;
}

interface GitHubReleaseResponse {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    published_at?: string;
    assets?: GitHubReleaseAsset[];
}

interface ManifestFileEntry {
    asset: string;
    sha256: string;
}

interface UpdateManifest {
    version?: string;
    bundle?: ManifestFileEntry;
    files?: {
        desktop?: Record<string, ManifestFileEntry>;
        themes?: Record<string, ManifestFileEntry>;
    };
}

export type UpdateCheckResult =
    | {
        ok: true;
        hasUpdate: boolean;
        currentVersion: string;
        latestVersion: string;
        releaseName: string;
        releaseNotes: string;
        releaseUrl: string;
        publishedAt: string | null;
        canDirectUpdate: boolean;
        installerUrl: string | null;
    }
    | {
        ok: false;
        error: string;
        currentVersion: string;
    };

export type ApplyUpdateResult =
    | {
        ok: true;
        version: string;
        updatedCount: number;
    }
    | {
        ok: false;
        error: string;
    };

export interface UpdaterSecretStatus {
    available: boolean;
    configured: boolean;
    backend?: string;
}

export type UpdaterSecretWriteResult =
    | { ok: true; configured: boolean; }
    | { ok: false; error: string; };

let applyInFlight = false;
let secretQueue = Promise.resolve();

function serialSecret<T>(operation: () => Promise<T>): Promise<T> {
    const result = secretQueue.then(operation);
    secretQueue = result.then(() => undefined, () => undefined);
    return result;
}

function getKeyringInfo(): { available: boolean; backend?: string; } {
    let backend: string | undefined;
    if (process.platform === "linux" && typeof safeStorage.getSelectedStorageBackend === "function") {
        try {
            backend = safeStorage.getSelectedStorageBackend();
        } catch {
            backend = undefined;
        }
    }

    if (!safeStorage.isEncryptionAvailable()) {
        return backend !== undefined ? { available: false, backend } : { available: false };
    }

    if (process.platform === "linux" && (backend === "basic_text" || backend === "unknown")) {
        return { available: false, backend };
    }

    return backend !== undefined ? { available: true, backend } : { available: true };
}

function isEnoent(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isRetryableFsError(error: unknown): boolean {
    if (typeof error !== "object" || error === null || !("code" in error)) return false;
    const { code } = error as { code?: unknown; };
    return code === "EBUSY" || code === "EPERM";
}

function delay(ms: number): Promise<void> {
    return new Promise(resolveDelay => setTimeout(resolveDelay, ms));
}

async function renameWithRetry(src: string, dest: string): Promise<void> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= RENAME_MAX_ATTEMPTS; attempt++) {
        try {
            await rename(src, dest);
            return;
        } catch (error) {
            lastError = error;
            if (!isRetryableFsError(error) || attempt === RENAME_MAX_ATTEMPTS) {
                throw error;
            }
            await delay(RENAME_BACKOFF_MS * attempt);
        }
    }
    throw lastError;
}

async function resolveDesktopDir(): Promise<string> {
    if (typeof __dirname === "string" && __dirname) {
        const candidate = resolve(__dirname);
        const patcherPath = join(candidate, "patcher.js");
        try {
            const info = await stat(patcherPath);
            if (info.isFile()) {
                await access(candidate, fsConstants.W_OK);
                await access(patcherPath, fsConstants.W_OK);
                return candidate;
            }
        } catch {
            // Fall back to DATA_DIR/dist when __dirname does not hold a writable patcher.js
        }
    }
    return join(DATA_DIR, "dist");
}

async function readSecretPayload(): Promise<string | null> {
    try {
        const raw = (await readFile(GITHUB_TOKEN_SECRET_PATH, "utf8")).trim();
        return raw || null;
    } catch {
        return null;
    }
}

async function deleteSecretFile(): Promise<void> {
    try {
        await unlink(GITHUB_TOKEN_SECRET_PATH);
    } catch (error) {
        if (!isEnoent(error)) throw error;
    }
}

async function loadStoredGithubToken(): Promise<string | undefined> {
    if (!getKeyringInfo().available) return undefined;
    const raw = await readSecretPayload();
    if (!raw) return undefined;
    try {
        const decrypted = safeStorage.decryptString(Buffer.from(raw, "base64"));
        return normalizeToken(decrypted);
    } catch {
        return undefined;
    }
}

export function hasGithubToken(_event: IpcMainInvokeEvent): Promise<UpdaterSecretStatus> {
    return serialSecret(async () => {
        const info = getKeyringInfo();
        const configured = info.available
            ? Boolean(await loadStoredGithubToken())
            : Boolean(await readSecretPayload());
        return info.backend !== undefined
            ? { available: info.available, configured, backend: info.backend }
            : { available: info.available, configured };
    });
}

export function setGithubToken(_event: IpcMainInvokeEvent, value: unknown): Promise<UpdaterSecretWriteResult> {
    return serialSecret(async () => {
        if (typeof value !== "string") {
            return { ok: false, error: "GitHub token must be a string." };
        }
        const trimmed = value.trim();
        if (!trimmed) {
            try {
                await deleteSecretFile();
                return { ok: true, configured: false };
            } catch {
                return { ok: false, error: "Could not clear stored GitHub token." };
            }
        }
        if (trimmed.length > MAX_TOKEN_LENGTH || /[\r\n]/.test(trimmed)) {
            return { ok: false, error: "GitHub token is invalid." };
        }
        if (!getKeyringInfo().available) {
            return { ok: false, error: "OS secure keyring is unavailable on this system." };
        }

        const tempPath = `${GITHUB_TOKEN_SECRET_PATH}.${randomUUID()}`;
        try {
            const encrypted = safeStorage.encryptString(trimmed).toString("base64");
            await mkdir(DATA_DIR, { recursive: true });
            await writeFile(tempPath, encrypted, { mode: 0o600, flag: "wx", encoding: "utf8" });
            await rename(tempPath, GITHUB_TOKEN_SECRET_PATH);
            return { ok: true, configured: true };
        } catch {
            return { ok: false, error: "Could not save encrypted GitHub token." };
        } finally {
            await unlink(tempPath).catch(() => undefined);
        }
    });
}

export function clearGithubToken(_event: IpcMainInvokeEvent): Promise<UpdaterSecretWriteResult> {
    return serialSecret(async () => {
        try {
            await deleteSecretFile();
            return { ok: true, configured: false };
        } catch {
            return { ok: false, error: "Could not remove stored GitHub token." };
        }
    });
}

function normalizeRepo(input: unknown): string | null {
    const raw = typeof input === "string" ? input.trim() : "";
    const candidate = raw || DEFAULT_REPO;
    if (!REPO_REGEX.test(candidate)) return null;

    const lowered = candidate.toLowerCase();
    for (const allowed of ALLOWED_REPOS) {
        if (allowed.toLowerCase() === lowered) {
            return allowed;
        }
    }

    return null;
}

function normalizeToken(input: unknown): string | undefined {
    if (typeof input !== "string") return undefined;
    const trimmed = input.trim();
    if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH || /[\r\n]/.test(trimmed)) return undefined;
    return trimmed;
}

function stripLeadingV(tag: string): string {
    return tag.trim().replace(/^v/i, "");
}

function formatVersionTag(tag: string): string {
    const cleaned = stripLeadingV(tag);
    return cleaned ? `v${cleaned}` : "v0.0.0";
}

function resolveCurrentVersion(input: unknown): string {
    if (typeof input === "string" && input.trim()) {
        return formatVersionTag(input);
    }
    return formatVersionTag(typeof VERSION === "string" ? VERSION : "0.0.0");
}

function compareTags(a: string, b: string): number {
    const [aCoreRaw, ...aPreParts] = stripLeadingV(a).split("-");
    const [bCoreRaw, ...bPreParts] = stripLeadingV(b).split("-");

    const aNums = aCoreRaw.split(".").map(part => {
        const parsed = Number.parseInt(part, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    });
    const bNums = bCoreRaw.split(".").map(part => {
        const parsed = Number.parseInt(part, 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    });

    const maxLen = Math.max(aNums.length, bNums.length);
    for (let i = 0; i < maxLen; i++) {
        const av = aNums[i] ?? 0;
        const bv = bNums[i] ?? 0;
        if (av !== bv) return av > bv ? 1 : -1;
    }

    const aPre = aPreParts.join("-");
    const bPre = bPreParts.join("-");
    if (!aPre && !bPre) return 0;
    if (!aPre && bPre) return 1;
    if (aPre && !bPre) return -1;
    if (aPre === bPre) return 0;
    return aPre > bPre ? 1 : -1;
}

function buildGithubHeaders(accept: string, token?: string): Record<string, string> {
    const headers: Record<string, string> = {
        Accept: accept,
        "User-Agent": USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28"
    };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    return headers;
}

function parseAllowedHttpsUrl(rawUrl: string, allowedHosts: ReadonlySet<string>): URL | null {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }

    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) return null;
    return parsed;
}

async function fetchLatestRelease(
    repo: string,
    token: string | undefined,
    timeoutMs: number
): Promise<{ ok: true; release: GitHubReleaseResponse; } | { ok: false; error: string; }> {
    let response: Response;
    try {
        response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
            headers: buildGithubHeaders("application/vnd.github+json", token),
            signal: AbortSignal.timeout(timeoutMs)
        });
    } catch (error) {
        const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        return {
            ok: false,
            error: isTimeout
                ? "GitHub did not respond (timed out). Please try again."
                : "Could not connect to GitHub. Check your internet connection."
        };
    }

    if (response.status === 404) {
        return {
            ok: false,
            error: "No published release was found in the official Gorkem-Taha/Ewog repository."
        };
    }
    if (response.status === 401) {
        return {
            ok: false,
            error: "GitHub access token is invalid or expired."
        };
    }
    if (response.status === 403) {
        const remaining = response.headers.get("x-ratelimit-remaining");
        return {
            ok: false,
            error: remaining === "0"
                ? "GitHub API rate limit reached. Please try again later."
                : "Access to this repository was denied (403)."
        };
    }
    if (!response.ok) {
        return {
            ok: false,
            error: `Failed to fetch GitHub release info (HTTP ${response.status}).`
        };
    }

    let data: GitHubReleaseResponse;
    try {
        data = (await response.json()) as GitHubReleaseResponse;
    } catch {
        return { ok: false, error: "Could not parse the GitHub release response." };
    }

    if (!data || typeof data.tag_name !== "string" || !data.tag_name.trim()) {
        return { ok: false, error: "Received an invalid release tag." };
    }

    return { ok: true, release: data };
}

function findInstallerUrl(assets: GitHubReleaseAsset[]): string | null {
    const valid = assets.filter(
        asset => typeof asset.name === "string" && typeof asset.browser_download_url === "string"
    );

    const pick = (predicate: (name: string) => boolean) =>
        valid.find(asset => predicate(asset.name.toLowerCase()));

    let match: GitHubReleaseAsset | undefined;
    if (process.platform === "win32") {
        match =
            pick(name => name === "ewogsetup.exe") ??
            pick(name => name.includes("ewog") && name.endsWith(".exe")) ??
            pick(name => name.endsWith(".exe"));
    } else if (process.platform === "linux") {
        match =
            pick(name => name === "ewog-setup-linux") ??
            pick(name => name.includes("ewog-setup-linux")) ??
            pick(name => name.includes("linux") && name.includes("ewog"));
    }

    match ??=
        pick(name => name === "ewogsetup.exe") ??
        pick(name => name === "ewog-setup-linux");

    if (!match) {
        return null;
    }
    const parsedUrl = parseAllowedHttpsUrl(match.browser_download_url, GITHUB_WEB_HOSTS);
    return parsedUrl ? parsedUrl.toString() : null;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
        const declared = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declared) && declared > maxBytes) {
            throw new Error(`File size exceeds the allowed limit (${Math.round(maxBytes / (1024 * 1024))} MB).`);
        }
    }

    if (!response.body) {
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.byteLength > maxBytes) {
            throw new Error(`File size exceeds the allowed limit (${Math.round(maxBytes / (1024 * 1024))} MB).`);
        }
        return buf;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel();
                throw new Error(`File size exceeds the allowed limit (${Math.round(maxBytes / (1024 * 1024))} MB).`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    return Buffer.concat(chunks, total);
}

async function downloadAssetBuffer(
    asset: GitHubReleaseAsset,
    token: string | undefined,
    maxBytes: number
): Promise<Buffer> {
    if (typeof asset.size === "number" && asset.size > maxBytes) {
        throw new Error(`File "${asset.name}" exceeds the allowed size limit.`);
    }

    const apiAssetUrl = token && typeof asset.url === "string"
        ? parseAllowedHttpsUrl(asset.url, GITHUB_API_HOSTS)
        : null;
    let currentUrl = apiAssetUrl ?? (
        typeof asset.browser_download_url === "string"
            ? parseAllowedHttpsUrl(asset.browser_download_url, ALLOWED_DOWNLOAD_HOSTS)
            : null
    );

    if (!currentUrl) {
        throw new Error(`No trusted download URL found for "${asset.name}".`);
    }

    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);

    for (let redirects = 0; ; redirects++) {
        const isApiHost = currentUrl.hostname.toLowerCase() === "api.github.com";
        const headers = isApiHost && token
            ? buildGithubHeaders("application/octet-stream", token)
            : { "User-Agent": USER_AGENT };

        let response: Response;
        try {
            response = await fetch(currentUrl.toString(), {
                headers,
                redirect: "manual",
                signal
            });
        } catch {
            throw new Error(`Failed to download "${asset.name}". Check your internet connection.`);
        }

        if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel().catch(() => undefined);
            if (redirects >= MAX_REDIRECTS) {
                throw new Error(`Too many redirects while downloading "${asset.name}".`);
            }
            const location = response.headers.get("location");
            if (!location) {
                throw new Error(`Invalid redirect while downloading "${asset.name}".`);
            }
            let resolvedLocation: string;
            try {
                resolvedLocation = new URL(location, currentUrl).toString();
            } catch {
                throw new Error(`Invalid redirect URL while downloading "${asset.name}".`);
            }
            const nextUrl = parseAllowedHttpsUrl(resolvedLocation, ALLOWED_DOWNLOAD_HOSTS);
            if (!nextUrl) {
                throw new Error(`Redirected to an untrusted host while downloading "${asset.name}".`);
            }
            currentUrl = nextUrl;
            continue;
        }

        if (!response.ok) {
            throw new Error(`Failed to download "${asset.name}" (HTTP ${response.status}).`);
        }

        return readResponseWithLimit(response, maxBytes);
    }
}

function isSafeTargetFileName(name: string, kind: "desktop" | "themes"): boolean {
    if (!name || name === "." || name === "..") return false;
    if (name.includes("/") || name.includes("\\") || name.includes("\0")) return false;
    if (basename(name) !== name) return false;
    if (name.startsWith(".")) return false;
    return kind === "desktop" ? DESKTOP_FILE_REGEX.test(name) : THEME_FILE_REGEX.test(name);
}

function sha256Hex(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex").toLowerCase();
}

async function getThemeDirectories(): Promise<string[]> {
    const dirs = [THEMES_DIR];
    if (process.platform === "linux") {
        const linuxAltThemesDir = join(homedir(), ".config", "ewog", "themes");
        if (resolve(linuxAltThemesDir) !== resolve(THEMES_DIR)) {
            const exists = await stat(linuxAltThemesDir)
                .then(info => info.isDirectory())
                .catch(() => false);
            if (exists) {
                dirs.push(linuxAltThemesDir);
            }
        }
    }
    return dirs;
}

export async function checkUpdate(
    _event: IpcMainInvokeEvent,
    currentVersion: string,
    repo: string,
    token?: string
): Promise<UpdateCheckResult> {
    const resolvedCurrent = resolveCurrentVersion(currentVersion);
    const cleanRepo = normalizeRepo(repo);
    if (!cleanRepo) {
        return {
            ok: false,
            error: "Only updates from the official Gorkem-Taha/Ewog repository are allowed.",
            currentVersion: resolvedCurrent
        };
    }

    const storedToken = await serialSecret(() => loadStoredGithubToken());
    const cleanToken = storedToken ?? normalizeToken(token);
    const fetched = await fetchLatestRelease(cleanRepo, cleanToken, CHECK_TIMEOUT_MS);
    if (!fetched.ok) {
        return {
            ok: false,
            error: fetched.error,
            currentVersion: resolvedCurrent
        };
    }

    const { release } = fetched;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const latestVersion = formatVersionTag(release.tag_name ?? "");
    const hasUpdate = compareTags(latestVersion, resolvedCurrent) > 0;
    const canDirectUpdate = assets.some(asset => asset.name === MANIFEST_ASSET_NAME);
    const installerUrl = findInstallerUrl(assets);
    const parsedReleaseUrl = typeof release.html_url === "string"
        ? parseAllowedHttpsUrl(release.html_url, GITHUB_WEB_HOSTS)
        : null;
    const releaseUrl = parsedReleaseUrl
        ? parsedReleaseUrl.toString()
        : `https://github.com/${cleanRepo}/releases/latest`;

    return {
        ok: true,
        hasUpdate,
        currentVersion: resolvedCurrent,
        latestVersion,
        releaseName: (typeof release.name === "string" && release.name.trim()) || latestVersion,
        releaseNotes: typeof release.body === "string" ? release.body.trim() : "",
        releaseUrl,
        publishedAt: typeof release.published_at === "string" ? release.published_at : null,
        canDirectUpdate,
        installerUrl
    };
}

export async function applyUpdate(
    _event: IpcMainInvokeEvent,
    repo: string,
    token?: string
): Promise<ApplyUpdateResult> {
    if (applyInFlight) {
        return { ok: false, error: "An update is already in progress." };
    }

    const cleanRepo = normalizeRepo(repo);
    if (!cleanRepo) {
        return { ok: false, error: "Only updates from the official Gorkem-Taha/Ewog repository are allowed." };
    }

    applyInFlight = true;
    const pendingTempFiles: string[] = [];

    try {
        const storedToken = await serialSecret(() => loadStoredGithubToken());
        const cleanToken = storedToken ?? normalizeToken(token);
        const fetched = await fetchLatestRelease(cleanRepo, cleanToken, DOWNLOAD_TIMEOUT_MS);
        if (!fetched.ok) {
            return { ok: false, error: fetched.error };
        }

        const { release } = fetched;
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const assetByName = new Map<string, GitHubReleaseAsset>();
        for (const asset of assets) {
            if (typeof asset.name === "string" && asset.name) {
                assetByName.set(asset.name, asset);
            }
        }

        const manifestAsset = assetByName.get(MANIFEST_ASSET_NAME);
        if (!manifestAsset) {
            return {
                ok: false,
                error: "Direct update manifest (ewog-update-manifest.json) was not found in this release. You can update using the installer."
            };
        }

        const manifestBuffer = await downloadAssetBuffer(manifestAsset, cleanToken, MAX_MANIFEST_BYTES);
        let manifest: UpdateManifest;
        try {
            manifest = JSON.parse(manifestBuffer.toString("utf8")) as UpdateManifest;
        } catch {
            return { ok: false, error: "Update manifest is not valid JSON." };
        }

        if (!manifest || typeof manifest !== "object" || !manifest.files || typeof manifest.files !== "object") {
            return { ok: false, error: "Update manifest is missing the expected file list." };
        }

        interface PlannedFile {
            kind: "desktop" | "themes";
            fileName: string;
            assetRef: string;
            expectedSha256: string;
        }

        const plan: PlannedFile[] = [];
        const groups: Array<{ kind: "desktop" | "themes"; entries: Record<string, ManifestFileEntry> | undefined; }> = [
            { kind: "desktop", entries: manifest.files.desktop },
            { kind: "themes", entries: manifest.files.themes }
        ];

        for (const group of groups) {
            if (!group.entries) continue;
            if (typeof group.entries !== "object" || Array.isArray(group.entries)) {
                return { ok: false, error: `Invalid "${group.kind}" section in update manifest.` };
            }

            for (const [fileName, entry] of Object.entries(group.entries)) {
                if (!isSafeTargetFileName(fileName, group.kind)) {
                    return { ok: false, error: `Manifest contains an invalid file name: "${fileName}".` };
                }
                if (
                    !entry ||
                    typeof entry !== "object" ||
                    typeof entry.asset !== "string" ||
                    typeof entry.sha256 !== "string" ||
                    !SHA256_REGEX.test(entry.sha256)
                ) {
                    return { ok: false, error: `Manifest entry for "${fileName}" is invalid or missing SHA-256.` };
                }

                plan.push({
                    kind: group.kind,
                    fileName,
                    assetRef: entry.asset,
                    expectedSha256: entry.sha256.toLowerCase()
                });
            }
        }

        if (plan.length === 0) {
            return { ok: false, error: "No files to update were found in the manifest." };
        }

        // Download and strictly verify SHA-256 of EVERY file BEFORE touching disk
        const verifiedFiles: Array<{ kind: "desktop" | "themes"; fileName: string; buffer: Buffer; }> = [];

        if (manifest.bundle && typeof manifest.bundle === "object") {
            if (
                typeof manifest.bundle.asset !== "string" ||
                typeof manifest.bundle.sha256 !== "string" ||
                !SHA256_REGEX.test(manifest.bundle.sha256)
            ) {
                return { ok: false, error: "Update manifest bundle entry is invalid or missing SHA-256." };
            }
            const bundleAsset = assetByName.get(manifest.bundle.asset);
            if (!bundleAsset) {
                return { ok: false, error: `Missing release bundle asset: "${manifest.bundle.asset}".` };
            }

            const bundleBuffer = await downloadAssetBuffer(bundleAsset, cleanToken, MAX_FILE_BYTES);
            const actualBundleSha = sha256Hex(bundleBuffer);
            if (actualBundleSha !== manifest.bundle.sha256.toLowerCase()) {
                return {
                    ok: false,
                    error: "Security verification failed (SHA-256 mismatch) on update bundle. No files were modified."
                };
            }

            let entryCount = 0;
            let totalExtracted = 0;
            let extracted: Record<string, Uint8Array>;
            try {
                extracted = unzipSync(new Uint8Array(bundleBuffer), {
                    filter(file) {
                        if (
                            !file.name ||
                            file.name.includes("..") ||
                            file.name.startsWith("/") ||
                            file.name.includes("\\")
                        ) {
                            throw new Error(`Unsafe archive entry path: ${file.name}`);
                        }
                        entryCount++;
                        if (entryCount > MAX_BUNDLE_ENTRIES) {
                            throw new Error("Update bundle exceeds maximum entry count.");
                        }
                        totalExtracted += file.originalSize;
                        if (file.originalSize > MAX_FILE_BYTES || totalExtracted > MAX_BUNDLE_EXTRACTED_BYTES) {
                            throw new Error("Update bundle exceeds maximum extracted size limit.");
                        }
                        return true;
                    }
                });
            } catch (zipErr) {
                return {
                    ok: false,
                    error: zipErr instanceof Error ? zipErr.message : "Failed to extract update bundle."
                };
            }

            for (const item of plan) {
                const rawBytes = extracted[item.assetRef] ?? extracted[`${item.kind}/${item.fileName}`] ?? extracted[item.fileName];
                if (!rawBytes) {
                    return { ok: false, error: `Missing file "${item.fileName}" inside update bundle.` };
                }
                const buffer = Buffer.from(rawBytes);
                const actualSha256 = sha256Hex(buffer);
                if (actualSha256 !== item.expectedSha256) {
                    return {
                        ok: false,
                        error: `Security verification failed (SHA-256 mismatch): "${item.fileName}". No files were modified.`
                    };
                }
                verifiedFiles.push({
                    kind: item.kind,
                    fileName: item.fileName,
                    buffer
                });
            }
        } else {
            for (const item of plan) {
                const asset = assetByName.get(item.assetRef);
                if (!asset) {
                    return {
                        ok: false,
                        error: `Missing release asset: "${item.assetRef}". Please run the latest Ewog installer once to upgrade the updater.`
                    };
                }
                const buffer = await downloadAssetBuffer(asset, cleanToken, MAX_FILE_BYTES);
                const actualSha256 = sha256Hex(buffer);
                if (actualSha256 !== item.expectedSha256) {
                    return {
                        ok: false,
                        error: `Security verification failed (SHA-256 mismatch): "${item.fileName}". No files were modified.`
                    };
                }
                verifiedFiles.push({
                    kind: item.kind,
                    fileName: item.fileName,
                    buffer
                });
            }
        }

        const desktopDir = await resolveDesktopDir();
        const themeDirs = await getThemeDirectories();

        interface StagedFile {
            targetPath: string;
            tempPath: string;
            backupPath: string;
            hadOriginal: boolean;
            swapped: boolean;
        }

        const staged: StagedFile[] = [];

        // Phase 1: Stage all verified buffers to temporary files before mutating any live target
        for (const file of verifiedFiles) {
            const targetDirs = file.kind === "desktop" ? [desktopDir] : themeDirs;
            for (const dir of targetDirs) {
                await mkdir(dir, { recursive: true });
                const targetPath = join(dir, file.fileName);
                const tempPath = `${targetPath}.tmp`;
                const backupPath = `${targetPath}.ewog-bak`;
                pendingTempFiles.push(tempPath);
                await writeFile(tempPath, file.buffer);
                staged.push({
                    targetPath,
                    tempPath,
                    backupPath,
                    hadOriginal: false,
                    swapped: false
                });
            }
        }

        // Phase 2: Swap staged files into place with .ewog-bak backups and full rollback on failure
        try {
            for (const entry of staged) {
                await unlink(entry.backupPath).catch(() => {});
                try {
                    await renameWithRetry(entry.targetPath, entry.backupPath);
                    entry.hadOriginal = true;
                } catch (backupErr) {
                    if (!isEnoent(backupErr)) {
                        throw backupErr;
                    }
                    entry.hadOriginal = false;
                }

                await renameWithRetry(entry.tempPath, entry.targetPath);
                entry.swapped = true;
                const idx = pendingTempFiles.indexOf(entry.tempPath);
                if (idx !== -1) pendingTempFiles.splice(idx, 1);
            }
        } catch (swapErr) {
            for (let i = staged.length - 1; i >= 0; i--) {
                const entry = staged[i];
                if (entry.swapped) {
                    if (entry.hadOriginal) {
                        await renameWithRetry(entry.backupPath, entry.targetPath).catch(() => {});
                    } else {
                        await unlink(entry.targetPath).catch(() => {});
                    }
                } else if (entry.hadOriginal) {
                    await renameWithRetry(entry.backupPath, entry.targetPath).catch(() => {});
                }
            }
            throw swapErr;
        }

        // Phase 3: Remove backups after all targets swapped cleanly
        for (const entry of staged) {
            if (entry.hadOriginal) {
                await unlink(entry.backupPath).catch(() => {});
            }
        }

        const updatedCount = verifiedFiles.length;

        const version = formatVersionTag(
            (typeof manifest.version === "string" && manifest.version.trim()) || release.tag_name || ""
        );
        return {
            ok: true,
            version,
            updatedCount
        };
    } catch (error) {
        return {
            ok: false,
            error: error instanceof Error ? error.message : "An unexpected error occurred while applying the update."
        };
    } finally {
        for (const tempPath of pendingTempFiles) {
            await unlink(tempPath).catch(() => {});
        }
        applyInFlight = false;
    }
}

export function relaunchApp(_event: IpcMainInvokeEvent) {
    app.relaunch();
    app.quit();
    const timer = setTimeout(() => app.exit(0), RELAUNCH_EXIT_FALLBACK_MS);
    if (typeof timer === "object" && timer !== null && "unref" in timer) {
        timer.unref();
    }
}

export async function openReleasePage(_event: IpcMainInvokeEvent, url: string) {
    if (typeof url !== "string") {
        return false;
    }
    const parsedUrl = parseAllowedHttpsUrl(url, GITHUB_WEB_HOSTS);
    if (!parsedUrl) {
        return false;
    }
    await shell.openExternal(parsedUrl.toString());
    return true;
}
