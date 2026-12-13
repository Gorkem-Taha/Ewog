import { randomBytes, timingSafeEqual } from "crypto";
import { app } from "electron";
import { createReadStream } from "fs";
import { realpath, stat } from "fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { basename, extname, isAbsolute, join, normalize, sep } from "path";

const ALLOWED_EXTENSIONS = new Set([".mp4", ".webm", ".gif", ".png", ".jpg", ".jpeg", ".webp"]);

const ALLOWED_ORIGINS = new Set([
    "https://discord.com",
    "https://canary.discord.com",
    "https://ptb.discord.com"
]);

const MIME_BY_EXT: Record<string, string> = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".gif": "image/gif",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp"
};

let activeBackgroundPath: string | null = null;
let server: Server | null = null;
let serverPort: number | null = null;
let serverStartPromise: Promise<number> | null = null;
const backgroundToken = randomBytes(24).toString("hex");
const backgroundTokenBuf = Buffer.from(backgroundToken, "utf8");
const captureToken = randomBytes(24).toString("hex");
const captureTokenBuf = Buffer.from(captureToken, "utf8");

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

function validToken(candidate: string | null, expectedBuf: Buffer): boolean {
    if (!candidate) return false;
    const buf = Buffer.from(candidate, "utf8");
    if (buf.length !== expectedBuf.length) return false;
    return timingSafeEqual(buf, expectedBuf);
}

function isWithinDir(filePath: string, dirPath: string): boolean {
    const cleanDir = dirPath.endsWith(sep) ? dirPath : dirPath + sep;
    if (process.platform === "win32") {
        return filePath.toLowerCase().startsWith(cleanDir.toLowerCase());
    }
    return filePath.startsWith(cleanDir);
}

async function resolveCapturePath(kind: string | null, file: string | null): Promise<string | null> {
    if ((kind !== "pictures" && kind !== "videos") || !file) return null;
    const cleanName = basename(file);
    if (!cleanName || cleanName !== file || cleanName.includes("..")) return null;
    const ext = extname(cleanName).toLowerCase();
    if (ext !== ".png" && ext !== ".webm" && ext !== ".mp4" && ext !== ".jpg" && ext !== ".jpeg" && ext !== ".webp" && ext !== ".gif") {
        return null;
    }

    const baseDir = join(app.getPath(kind), "Ewog");
    try {
        const realDir = await realpath(baseDir);
        const realFile = await realpath(join(realDir, cleanName));
        if (!isWithinDir(realFile, realDir)) return null;
        return realFile;
    } catch {
        return null;
    }
}

async function streamFileWithRanges(req: IncomingMessage, res: ServerResponse, filePath: string) {
    let info;
    try {
        info = await stat(filePath);
        if (!info.isFile()) {
            res.writeHead(404);
            res.end();
            return;
        }
    } catch {
        res.writeHead(404);
        res.end();
        return;
    }

    const total = info.size;
    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";

    const baseHeaders: Record<string, string | number> = {
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "Cross-Origin-Resource-Policy": "cross-origin",
        Vary: "Origin"
    };

    const { origin } = req.headers;
    if (typeof origin === "string" && ALLOWED_ORIGINS.has(origin)) {
        baseHeaders["Access-Control-Allow-Origin"] = origin;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, "").split("-");
        let start = rawStart ? Number.parseInt(rawStart, 10) : 0;
        let end = rawEnd ? Number.parseInt(rawEnd, 10) : total - 1;

        if (!rawStart && rawEnd) {
            const suffix = Number.parseInt(rawEnd, 10);
            start = Math.max(0, total - suffix);
            end = total - 1;
        }

        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
            res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${total}` });
            res.end();
            return;
        }

        end = Math.min(end, total - 1);
        const chunkSize = end - start + 1;
        res.writeHead(206, {
            ...baseHeaders,
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": chunkSize
        });

        if (req.method === "HEAD") {
            res.end();
            return;
        }

        const stream = createReadStream(filePath, { start, end });
        stream.on("error", () => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
        });
        req.on("close", () => stream.destroy());
        stream.pipe(res);
        return;
    }

    res.writeHead(200, {
        ...baseHeaders,
        "Content-Length": total
    });

    if (req.method === "HEAD") {
        res.end();
        return;
    }

    const stream = createReadStream(filePath);
    stream.on("error", () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
    });
    req.on("close", () => stream.destroy());
    stream.pipe(res);
}

async function handleRequest(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405);
        res.end();
        return;
    }

    let parsed: URL;
    try {
        parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
        res.writeHead(400);
        res.end();
        return;
    }

    const token = parsed.searchParams.get("token");

    if (parsed.pathname === "/background") {
        if (!validToken(token, backgroundTokenBuf)) {
            res.writeHead(403);
            res.end();
            return;
        }
        const mediaPath = getBackgroundMediaPath();
        if (!mediaPath) {
            res.writeHead(404);
            res.end();
            return;
        }
        await streamFileWithRanges(req, res, mediaPath);
        return;
    }

    if (parsed.pathname === "/capture") {
        if (!validToken(token, captureTokenBuf)) {
            res.writeHead(403);
            res.end();
            return;
        }
        const filePath = await resolveCapturePath(
            parsed.searchParams.get("kind"),
            parsed.searchParams.get("file")
        );
        if (!filePath) {
            res.writeHead(404);
            res.end();
            return;
        }
        await streamFileWithRanges(req, res, filePath);
        return;
    }

    res.writeHead(404);
    res.end();
}

export function ensureMediaServer(): Promise<number> {
    if (serverPort != null && server?.listening) {
        return Promise.resolve(serverPort);
    }
    if (serverStartPromise) return serverStartPromise;

    serverStartPromise = new Promise<number>((resolve, reject) => {
        const srv = createServer((req, res) => {
            void handleRequest(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500);
                res.end();
            });
        });

        srv.once("error", err => {
            serverStartPromise = null;
            reject(err);
        });

        srv.listen(0, "127.0.0.1", () => {
            const addr = srv.address() as AddressInfo | null;
            if (!addr || typeof addr.port !== "number") {
                serverStartPromise = null;
                reject(new Error("Media server failed to bind loopback port."));
                return;
            }
            server = srv;
            serverPort = addr.port;
            srv.unref();
            resolve(addr.port);
        });
    });

    return serverStartPromise;
}

export async function getBackgroundMediaUrl(versionTag: string): Promise<string> {
    const port = await ensureMediaServer();
    return `http://127.0.0.1:${port}/background?token=${backgroundToken}&v=${encodeURIComponent(versionTag)}`;
}

export async function getCaptureMediaUrl(kind: "pictures" | "videos", filename: string, versionTag?: string): Promise<string> {
    const port = await ensureMediaServer();
    const v = versionTag ? `&v=${encodeURIComponent(versionTag)}` : "";
    return `http://127.0.0.1:${port}/capture?token=${captureToken}&kind=${kind}&file=${encodeURIComponent(filename)}${v}`;
}
