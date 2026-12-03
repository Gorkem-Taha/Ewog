import { app, clipboard, desktopCapturer, type IpcMainInvokeEvent, nativeImage, shell } from "electron";
import { mkdir, realpath, writeFile } from "fs/promises";
import { isAbsolute, join, relative, sep } from "path";

const MAX_SCREENSHOT_BYTES = 40 * 1024 * 1024;
const MAX_RECORDING_BYTES = 500 * 1024 * 1024;

export interface CaptureSource {
    id: string;
    name: string;
    kind: "screen" | "window";
    thumbnail: string;
}

function getScreenshotsDir(): string {
    return join(app.getPath("pictures"), "Ewog");
}

function getRecordingsDir(): string {
    return join(app.getPath("videos"), "Ewog");
}

function formatTimestamp(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    return [
        date.getFullYear(),
        pad(date.getMonth() + 1),
        pad(date.getDate()),
        pad(date.getHours()),
        pad(date.getMinutes()),
        pad(date.getSeconds())
    ].join("-");
}

function toBufferView(bytes: Uint8Array): Buffer {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function writeUniqueCaptureFile(
    dir: string,
    prefix: string,
    ext: string,
    data: Buffer
): Promise<{ filePath: string; filename: string; }> {
    await mkdir(dir, { recursive: true });
    const stamp = formatTimestamp();

    for (let attempt = 0; attempt < 50; attempt++) {
        const suffix = attempt === 0 ? "" : `-${attempt + 1}`;
        const filename = `${prefix}-${stamp}${suffix}.${ext}`;
        const filePath = join(dir, filename);
        try {
            await writeFile(filePath, data, { flag: "wx" });
            return { filePath, filename };
        } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code === "EEXIST") continue;
            throw err;
        }
    }

    const fallbackName = `${prefix}-${stamp}-${Date.now()}.${ext}`;
    const fallbackPath = join(dir, fallbackName);
    await writeFile(fallbackPath, data, { flag: "wx" });
    return { filePath: fallbackPath, filename: fallbackName };
}

function isStrictlyInside(parentDir: string, targetPath: string): boolean {
    const parentCmp = process.platform === "win32" ? parentDir.toLowerCase() : parentDir;
    const targetCmp = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
    const rel = relative(parentCmp, targetCmp);
    if (!rel || rel === "." || rel === "..") return false;
    if (isAbsolute(rel)) return false;
    return !rel.startsWith(`..${sep}`) && !rel.startsWith("../");
}

export async function listSources(_event: IpcMainInvokeEvent): Promise<
    { ok: true; sources: CaptureSource[]; } | { ok: false; error: string; sources: CaptureSource[]; }
> {
    try {
        const rawSources = await desktopCapturer.getSources({
            types: ["screen", "window"],
            thumbnailSize: { width: 192, height: 108 },
            fetchWindowIcons: false
        });

        const mapped: CaptureSource[] = rawSources.map(src => {
            const kind: "screen" | "window" = src.id.startsWith("screen:") ? "screen" : "window";
            return {
                id: src.id,
                name: src.name?.trim() || (kind === "screen" ? "Ekran" : "Pencere"),
                kind,
                thumbnail: src.thumbnail.isEmpty() ? "" : src.thumbnail.toDataURL()
            };
        });

        mapped.sort((a, b) => {
            if (a.kind === b.kind) return 0;
            return a.kind === "screen" ? -1 : 1;
        });

        return { ok: true, sources: mapped };
    } catch {
        return {
            ok: false,
            error: "Ekran ve pencere kaynakları listelenemedi. Ekran paylaşım izinlerini kontrol et.",
            sources: []
        };
    }
}

export async function saveScreenshot(
    _event: IpcMainInvokeEvent,
    pngBytes: Uint8Array,
    copyToClipboard: boolean
): Promise<
    { ok: true; filePath: string; filename: string; copied: boolean; } | { ok: false; error: string; }
> {
    if (!(pngBytes instanceof Uint8Array) || pngBytes.byteLength === 0) {
        return { ok: false, error: "Geçersiz ekran görüntüsü verisi." };
    }
    if (pngBytes.byteLength > MAX_SCREENSHOT_BYTES) {
        return { ok: false, error: "Ekran görüntüsü 40 MB sınırını aşıyor." };
    }

    try {
        const buffer = toBufferView(pngBytes);
        const { filePath, filename } = await writeUniqueCaptureFile(
            getScreenshotsDir(),
            "ewog-ekran",
            "png",
            buffer
        );

        let copied = false;
        if (copyToClipboard === true) {
            try {
                const img = nativeImage.createFromBuffer(buffer);
                if (!img.isEmpty()) {
                    clipboard.writeImage(img);
                    copied = true;
                }
            } catch {
                copied = false;
            }
        }

        return { ok: true, filePath, filename, copied };
    } catch {
        return { ok: false, error: "Ekran görüntüsü diske kaydedilemedi." };
    }
}

export async function saveRecording(
    _event: IpcMainInvokeEvent,
    webmBytes: Uint8Array
): Promise<
    { ok: true; filePath: string; filename: string; } | { ok: false; error: string; }
> {
    if (!(webmBytes instanceof Uint8Array) || webmBytes.byteLength === 0) {
        return { ok: false, error: "Geçersiz kayıt verisi." };
    }
    if (webmBytes.byteLength > MAX_RECORDING_BYTES) {
        return { ok: false, error: "Ekran kaydı 500 MB sınırını aşıyor." };
    }

    try {
        const buffer = toBufferView(webmBytes);
        const { filePath, filename } = await writeUniqueCaptureFile(
            getRecordingsDir(),
            "ewog-kayit",
            "webm",
            buffer
        );
        return { ok: true, filePath, filename };
    } catch {
        return { ok: false, error: "Ekran kaydı diske kaydedilemedi." };
    }
}

export async function revealFile(
    _event: IpcMainInvokeEvent,
    filePath: string
): Promise<{ ok: true; } | { ok: false; error: string; }> {
    if (typeof filePath !== "string" || !filePath.trim() || !isAbsolute(filePath)) {
        return { ok: false, error: "Geçersiz dosya yolu." };
    }

    try {
        const resolvedTarget = await realpath(filePath);
        const allowedDirs: string[] = [];

        for (const candidate of [getScreenshotsDir(), getRecordingsDir()]) {
            try {
                allowedDirs.push(await realpath(candidate));
            } catch {
                // Directory might not exist yet
            }
        }

        const isAllowed = allowedDirs.some(dir => isStrictlyInside(dir, resolvedTarget));
        if (!isAllowed) {
            return { ok: false, error: "Bu dosya Ewog yakalama klasörlerinin dışında." };
        }

        shell.showItemInFolder(resolvedTarget);
        return { ok: true };
    } catch {
        return { ok: false, error: "Dosya klasörde gösterilemedi." };
    }
}

export async function openCapturesFolder(
    _event: IpcMainInvokeEvent,
    kind: "pictures" | "videos"
): Promise<{ ok: true; dir: string; } | { ok: false; error: string; }> {
    if (kind !== "pictures" && kind !== "videos") {
        return { ok: false, error: "Geçersiz klasör türü." };
    }

    try {
        const dir = kind === "pictures" ? getScreenshotsDir() : getRecordingsDir();
        await mkdir(dir, { recursive: true });
        const openError = await shell.openPath(dir);
        if (openError) {
            return { ok: false, error: "Klasör açılamadı." };
        }
        return { ok: true, dir };
    } catch {
        return { ok: false, error: "Klasör açılamadı." };
    }
}
