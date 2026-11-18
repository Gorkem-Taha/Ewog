import { app, IpcMainInvokeEvent, shell } from "electron";
import { mkdir, writeFile } from "fs/promises";
import { join, normalize, sep } from "path";

const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_HTML_LENGTH = 300 * 1024 * 1024;

const archiveRoot = () => join(app.getPath("downloads"), "Ewog Arşiv");
const safeName = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "dosya";

function insideRoot(dir: unknown) {
    if (typeof dir !== "string") return null;
    const root = normalize(archiveRoot());
    const target = normalize(dir);
    return target.startsWith(root + sep) ? target : null;
}

export async function createArchive(_: IpcMainInvokeEvent, name: unknown) {
    if (typeof name !== "string" || !name || name.length > 200) return { success: false, error: "Geçersiz arşiv adı." };
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const dir = join(archiveRoot(), `${safeName(name)} ${stamp}`);
    try {
        await mkdir(join(dir, "dosyalar"), { recursive: true });
        return { success: true, dir };
    } catch {
        return { success: false, error: "Arşiv klasörü oluşturulamadı." };
    }
}

export async function saveAttachment(_: IpcMainInvokeEvent, dir: unknown, fileName: unknown, url: unknown) {
    const base = insideRoot(dir);
    if (!base || typeof fileName !== "string" || typeof url !== "string") return { success: false, error: "Geçersiz istek." };

    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { success: false, error: "Geçersiz adres." };
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) return { success: false, error: "İzin verilmeyen adres." };

    try {
        const res = await fetch(parsed, { redirect: "error" });
        if (!res.ok || !res.body) return { success: false, error: `İndirilemedi (${res.status}).` };
        if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) return { success: false, error: "Dosya çok büyük." };

        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > MAX_FILE_BYTES) return { success: false, error: "Dosya çok büyük." };
            chunks.push(chunk);
        }

        const name = safeName(fileName);
        await writeFile(join(base, "dosyalar", name), Buffer.concat(chunks));
        return { success: true, path: `dosyalar/${name}` };
    } catch {
        return { success: false, error: "İndirme sırasında hata oluştu." };
    }
}

export async function writeIndex(_: IpcMainInvokeEvent, dir: unknown, html: unknown) {
    const base = insideRoot(dir);
    if (!base || typeof html !== "string" || html.length > MAX_HTML_LENGTH) return { success: false, error: "Geçersiz istek." };
    try {
        await writeFile(join(base, "index.html"), html, "utf-8");
        return { success: true };
    } catch {
        return { success: false, error: "Arşiv dosyası yazılamadı." };
    }
}

export async function openArchive(_: IpcMainInvokeEvent, dir: unknown) {
    const base = insideRoot(dir);
    if (base) await shell.openPath(join(base, "index.html"));
}
