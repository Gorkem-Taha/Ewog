import { IpcMainInvokeEvent } from "electron";

const ALLOWED_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const MAX_BYTES = 100 * 1024 * 1024;

export async function fetchAttachment(_: IpcMainInvokeEvent, url: unknown) {
    if (typeof url !== "string") return { success: false, error: "Geçersiz adres." };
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
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > MAX_BYTES) return { success: false, error: "Dosya çok büyük." };
            chunks.push(chunk);
        }
        return { success: true, data: new Uint8Array(Buffer.concat(chunks)) };
    } catch {
        return { success: false, error: "İndirme sırasında hata oluştu." };
    }
}
