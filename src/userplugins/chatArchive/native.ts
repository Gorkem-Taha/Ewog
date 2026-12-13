import { app, IpcMainInvokeEvent, shell } from "electron";
import { lstat, mkdir, realpath, writeFile } from "fs/promises";
import { dirname, join, resolve, sep } from "path";

const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_HTML_LENGTH = 300 * 1024 * 1024;

const archiveRoot = () => join(app.getPath("downloads"), "Ewog Archive");
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";

async function insideRoot(dir: unknown): Promise<string | null> {
    if (typeof dir !== "string" || !dir) return null;
    try {
        const root = await realpath(archiveRoot());
        const target = resolve(dir);
        const parent = await realpath(dirname(target));
        if (parent !== root && !parent.startsWith(root + sep)) return null;
        const stat = await lstat(target);
        if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
        const resolved = await realpath(target);
        return resolved.startsWith(root + sep) ? resolved : null;
    } catch {
        return null;
    }
}

export async function createArchive(_: IpcMainInvokeEvent, name: unknown) {
    if (typeof name !== "string" || !name || name.length > 200) return { success: false, error: "Invalid archive name." };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const dir = join(archiveRoot(), `${safeName(name)} ${stamp}`);
    try {
        await mkdir(join(dir, "files"), { recursive: true });
        const verified = await insideRoot(dir);
        if (!verified) return { success: false, error: "Could not create archive folder." };
        return { success: true, dir: verified };
    } catch {
        return { success: false, error: "Could not create archive folder." };
    }
}

export async function saveAttachment(_: IpcMainInvokeEvent, dir: unknown, fileName: unknown, url: unknown) {
    const base = await insideRoot(dir);
    if (!base || typeof fileName !== "string" || typeof url !== "string") return { success: false, error: "Invalid request." };

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { success: false, error: "Invalid URL." };
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) return { success: false, error: "Disallowed URL." };

    try {
        const res = await fetch(parsed, { redirect: "error" });
        if (!res.ok || !res.body) return { success: false, error: `Download failed (${res.status}).` };
        if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) return { success: false, error: "File is too large." };

        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > MAX_FILE_BYTES) return { success: false, error: "File is too large." };
            chunks.push(chunk);
        }

        const filesDir = join(base, "files");
        const filesStat = await lstat(filesDir);
        if (filesStat.isSymbolicLink() || !filesStat.isDirectory() || await realpath(filesDir) !== filesDir) {
            return { success: false, error: "Invalid archive folder." };
        }

        const name = safeName(fileName);
        await writeFile(join(filesDir, name), Buffer.concat(chunks));
        return { success: true, path: `files/${name}` };
    } catch {
        return { success: false, error: "An error occurred while downloading." };
    }
}

export async function writeIndex(_: IpcMainInvokeEvent, dir: unknown, html: unknown) {
    const base = await insideRoot(dir);
    if (!base || typeof html !== "string" || html.length > MAX_HTML_LENGTH) return { success: false, error: "Invalid request." };
    try {
        await writeFile(join(base, "index.html"), html, "utf-8");
        return { success: true };
    } catch {
        return { success: false, error: "Could not write archive file." };
    }
}

export async function openArchive(_: IpcMainInvokeEvent, dir: unknown) {
    const base = await insideRoot(dir);
    if (base) await shell.openPath(join(base, "index.html"));
}
