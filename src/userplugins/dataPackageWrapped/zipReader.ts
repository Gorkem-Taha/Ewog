const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_HEADER_SIG = 0x02014b50;
const LOCAL_HEADER_SIG = 0x04034b50;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const MAX_EOCD_SEARCH = 65557;
const MAX_CD_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 100_000;
const MAX_METADATA_FILE_BYTES = 16 * 1024 * 1024;
const MAX_MESSAGE_FILE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_DECOMPRESSED_BYTES = 512 * 1024 * 1024;

interface DecompressionBudget {
    remaining: number;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

export type PackageEntryKind =
    | "account"
    | "messagesIndex"
    | "serversIndex"
    | "channelMeta"
    | "messagesCsv"
    | "messagesJson"
    | "activity";

export interface PackageEntryRef {
    normalizedPath: string;
    kind: PackageEntryKind;
    uncompressedSize: number;
    readText(): Promise<string>;
}

export interface IndexedPackage {
    sourceName: string;
    totalFilesScanned: number;
    entries: PackageEntryRef[];
}

function maxBytesForKind(kind: PackageEntryKind): number {
    return kind === "messagesCsv" || kind === "messagesJson"
        ? MAX_MESSAGE_FILE_BYTES
        : MAX_METADATA_FILE_BYTES;
}

export function normalizePackagePath(rawPath: string): string | null {
    const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
    if (!cleaned || cleaned.endsWith("/")) return null;

    const segments = cleaned.split("/").filter(Boolean);
    if (segments.length < 2) return null;

    const lowerSegments = segments.map(s => s.toLowerCase());
    const roots = ["account", "messages", "servers", "activity"];
    for (let i = 0; i < lowerSegments.length - 1; i++) {
        if (roots.includes(lowerSegments[i])) {
            return segments.slice(i).join("/");
        }
    }
    return null;
}

export function classifyPackagePath(normalizedPath: string, sizeBytes: number): PackageEntryKind | null {
    if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return null;
    const lower = normalizedPath.toLowerCase();

    if (lower === "account/user.json") return sizeBytes <= MAX_METADATA_FILE_BYTES ? "account" : null;
    if (lower === "messages/index.json") return sizeBytes <= MAX_METADATA_FILE_BYTES ? "messagesIndex" : null;
    if (lower === "servers/index.json") return sizeBytes <= MAX_METADATA_FILE_BYTES ? "serversIndex" : null;

    if (lower.startsWith("messages/")) {
        if (lower.endsWith("/channel.json")) return sizeBytes <= MAX_METADATA_FILE_BYTES ? "channelMeta" : null;
        if (lower.endsWith("/messages.csv") && sizeBytes <= MAX_MESSAGE_FILE_BYTES) return "messagesCsv";
        if (lower.endsWith("/messages.json") && sizeBytes <= MAX_MESSAGE_FILE_BYTES) return "messagesJson";
        return null;
    }

    if (lower.startsWith("activity/") && lower.endsWith(".json") && sizeBytes <= MAX_METADATA_FILE_BYTES) {
        return "activity";
    }

    return null;
}

function readUint64AsNumber(view: DataView, offset: number): number {
    const low = view.getUint32(offset, true);
    const high = view.getUint32(offset + 4, true);
    return high * 4294967296 + low;
}

async function inflateRawBytes(compressed: Uint8Array, maxBytes: number): Promise<Uint8Array> {
    if (typeof DecompressionStream === "undefined") {
        throw new Error("DecompressionStream is not supported in this runtime.");
    }

    const stream = new DecompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    let writeError: unknown;
    const writeDone = writer.write(copy)
        .then(() => writer.close())
        .catch(err => {
            writeError = err;
        });

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
                totalBytes += value.byteLength;
                if (totalBytes > maxBytes) {
                    await reader.cancel("Decompressed size limit exceeded.").catch(() => undefined);
                    await writer.abort("Decompressed size limit exceeded.").catch(() => undefined);
                    throw new Error("ZIP entry exceeds maximum allowed decompressed size.");
                }
                chunks.push(value);
            }
        }
        await writeDone;
        if (writeError !== undefined) throw writeError;
    } finally {
        reader.releaseLock();
    }

    const result = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

async function readZipEntryText(
    file: File,
    localHeaderOffset: number,
    compressedSize: number,
    compressionMethod: number,
    maxEntryBytes: number,
    budget: DecompressionBudget
): Promise<string> {
    if (
        !Number.isSafeInteger(localHeaderOffset)
        || !Number.isSafeInteger(compressedSize)
        || localHeaderOffset < 0
        || compressedSize < 0
        || localHeaderOffset + 30 > file.size
    ) {
        throw new Error("Invalid ZIP entry bounds.");
    }

    const maxBytes = Math.min(maxEntryBytes, budget.remaining);
    if (maxBytes <= 0) {
        throw new Error("ZIP package exceeds maximum total decompressed size.");
    }

    const headerBuf = await file.slice(localHeaderOffset, localHeaderOffset + 30).arrayBuffer();
    if (headerBuf.byteLength < 30) {
        throw new Error("Truncated ZIP local file header.");
    }

    const headerView = new DataView(headerBuf);
    if (headerView.getUint32(0, true) !== LOCAL_HEADER_SIG) {
        throw new Error("Invalid ZIP local file header signature.");
    }

    const fileNameLen = headerView.getUint16(26, true);
    const extraLen = headerView.getUint16(28, true);
    const dataStart = localHeaderOffset + 30 + fileNameLen + extraLen;
    if (dataStart < 0 || dataStart + compressedSize > file.size) {
        throw new Error("ZIP entry data extends past end of file.");
    }

    if (compressionMethod === METHOD_STORED && compressedSize > maxBytes) {
        throw new Error("ZIP entry exceeds maximum allowed size.");
    }

    const dataBuf = await file.slice(dataStart, dataStart + compressedSize).arrayBuffer();
    const rawBytes = new Uint8Array(dataBuf);

    if (compressionMethod === METHOD_STORED) {
        if (rawBytes.byteLength > maxBytes) {
            throw new Error("ZIP entry exceeds maximum allowed size.");
        }
        budget.remaining -= rawBytes.byteLength;
        return utf8Decoder.decode(rawBytes);
    }

    if (compressionMethod === METHOD_DEFLATE) {
        try {
            const inflated = await inflateRawBytes(rawBytes, maxBytes);
            budget.remaining -= inflated.byteLength;
            return utf8Decoder.decode(inflated);
        } catch (err) {
            if (err instanceof Error && err.message.includes("maximum allowed decompressed size")) {
                budget.remaining = Math.max(0, budget.remaining - maxBytes);
            }
            throw err;
        }
    }

    throw new Error(`Unsupported ZIP compression method: ${compressionMethod}`);
}

function parseZip64ExtraField(
    extra: DataView,
    needUncompressed: boolean,
    needCompressed: boolean,
    needOffset: boolean
): { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number; } {
    const out: { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number; } = {};
    let pos = 0;

    while (pos + 4 <= extra.byteLength) {
        const headerId = extra.getUint16(pos, true);
        const dataSize = extra.getUint16(pos + 2, true);
        pos += 4;
        if (pos + dataSize > extra.byteLength) break;

        if (headerId === 0x0001) {
            let cursor = pos;
            if (needUncompressed && cursor + 8 <= pos + dataSize) {
                out.uncompressedSize = readUint64AsNumber(extra, cursor);
                cursor += 8;
            }
            if (needCompressed && cursor + 8 <= pos + dataSize) {
                out.compressedSize = readUint64AsNumber(extra, cursor);
                cursor += 8;
            }
            if (needOffset && cursor + 8 <= pos + dataSize) {
                out.localHeaderOffset = readUint64AsNumber(extra, cursor);
            }
            break;
        }
        pos += dataSize;
    }

    return out;
}

export async function indexZipPackage(file: File): Promise<IndexedPackage> {
    if (file.size < 22) {
        throw new Error("File is too small to be a valid ZIP archive.");
    }

    const tailSize = Math.min(file.size, MAX_EOCD_SEARCH);
    const tailStart = file.size - tailSize;
    const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
    const tailView = new DataView(tailBuf);

    let eocdPos = -1;
    for (let i = tailBuf.byteLength - 22; i >= 0; i--) {
        if (tailView.getUint32(i, true) === EOCD_SIG) {
            const commentLen = tailView.getUint16(i + 20, true);
            if (i + 22 + commentLen === tailBuf.byteLength) {
                eocdPos = i;
                break;
            }
        }
    }

    if (eocdPos < 0) {
        throw new Error("ZIP End of Central Directory not found. Make sure this is a valid .zip file.");
    }

    let cdSize = tailView.getUint32(eocdPos + 12, true);
    let cdOffset = tailView.getUint32(eocdPos + 16, true);
    let totalEntries = tailView.getUint16(eocdPos + 10, true);

    const needsZip64 = cdSize === 0xffffffff || cdOffset === 0xffffffff || totalEntries === 0xffff;
    if (needsZip64 && eocdPos >= 20 && tailView.getUint32(eocdPos - 20, true) === ZIP64_LOCATOR_SIG) {
        const zip64EocdOffset = readUint64AsNumber(tailView, eocdPos - 12);
        if (Number.isSafeInteger(zip64EocdOffset) && zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= file.size) {
            const zip64Buf = await file.slice(zip64EocdOffset, zip64EocdOffset + 56).arrayBuffer();
            if (zip64Buf.byteLength >= 56) {
                const z64 = new DataView(zip64Buf);
                if (z64.getUint32(0, true) === ZIP64_EOCD_SIG) {
                    totalEntries = readUint64AsNumber(z64, 32);
                    cdSize = readUint64AsNumber(z64, 40);
                    cdOffset = readUint64AsNumber(z64, 48);
                }
            }
        }
    }

    if (!Number.isSafeInteger(cdSize) || !Number.isSafeInteger(cdOffset) || cdSize < 0 || cdOffset < 0 || cdOffset + cdSize > file.size) {
        throw new Error("ZIP Central Directory extends past end of file.");
    }
    if (cdSize > MAX_CD_BYTES) {
        throw new Error("ZIP Central Directory exceeds maximum allowed size.");
    }
    if (totalEntries > MAX_ZIP_ENTRIES) {
        throw new Error("ZIP archive contains too many entries.");
    }

    const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
    const cdView = new DataView(cdBuf);
    const cdBytes = new Uint8Array(cdBuf);

    const budget: DecompressionBudget = { remaining: MAX_TOTAL_DECOMPRESSED_BYTES };
    const entries: PackageEntryRef[] = [];
    let cursor = 0;
    let totalFilesScanned = 0;

    while (cursor + 46 <= cdBuf.byteLength) {
        if (cdView.getUint32(cursor, true) !== CD_HEADER_SIG) break;
        if (totalFilesScanned >= MAX_ZIP_ENTRIES) {
            throw new Error("ZIP archive contains too many entries.");
        }

        const compressionMethod = cdView.getUint16(cursor + 10, true);
        let compressedSize = cdView.getUint32(cursor + 20, true);
        let uncompressedSize = cdView.getUint32(cursor + 24, true);
        const fileNameLen = cdView.getUint16(cursor + 28, true);
        const extraLen = cdView.getUint16(cursor + 30, true);
        const commentLen = cdView.getUint16(cursor + 32, true);
        let localHeaderOffset = cdView.getUint32(cursor + 42, true);

        const nameStart = cursor + 46;
        const extraStart = nameStart + fileNameLen;
        const nextCursor = extraStart + extraLen + commentLen;
        if (nextCursor > cdBuf.byteLength) break;

        const rawName = utf8Decoder.decode(cdBytes.subarray(nameStart, extraStart));
        totalFilesScanned++;

        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
            const extraView = new DataView(cdBuf, extraStart, extraLen);
            const z64 = parseZip64ExtraField(
                extraView,
                uncompressedSize === 0xffffffff,
                compressedSize === 0xffffffff,
                localHeaderOffset === 0xffffffff
            );
            if (z64.uncompressedSize !== undefined) uncompressedSize = z64.uncompressedSize;
            if (z64.compressedSize !== undefined) compressedSize = z64.compressedSize;
            if (z64.localHeaderOffset !== undefined) localHeaderOffset = z64.localHeaderOffset;
        }

        const supportedMethod = compressionMethod === METHOD_STORED || compressionMethod === METHOD_DEFLATE;
        const normalizedPath = normalizePackagePath(rawName);
        if (supportedMethod && normalizedPath) {
            const kind = classifyPackagePath(normalizedPath, uncompressedSize);
            if (kind) {
                const entryOffset = localHeaderOffset;
                const entryCompressedSize = compressedSize;
                const entryMethod = compressionMethod;
                const entryMaxBytes = maxBytesForKind(kind);
                entries.push({
                    normalizedPath,
                    kind,
                    uncompressedSize,
                    readText: () => readZipEntryText(file, entryOffset, entryCompressedSize, entryMethod, entryMaxBytes, budget)
                });
            }
        }

        cursor = nextCursor;
    }

    return {
        sourceName: file.name,
        totalFilesScanned,
        entries
    };
}

export function indexFolderPackage(files: FileList | File[]): IndexedPackage {
    const fileArray = Array.from(files);
    const budget: DecompressionBudget = { remaining: MAX_TOTAL_DECOMPRESSED_BYTES };
    const entries: PackageEntryRef[] = [];
    let rootFolderName = "Extracted Folder";

    for (const file of fileArray) {
        const rel = file.webkitRelativePath || file.name;
        if (rootFolderName === "Extracted Folder" && rel.includes("/")) {
            const firstSeg = rel.split("/")[0];
            if (firstSeg) rootFolderName = firstSeg;
        }

        const normalizedPath = normalizePackagePath(rel);
        if (!normalizedPath) continue;
        const kind = classifyPackagePath(normalizedPath, file.size);
        if (!kind) continue;

        const entryMaxBytes = maxBytesForKind(kind);
        entries.push({
            normalizedPath,
            kind,
            uncompressedSize: file.size,
            readText: async () => {
                const limit = Math.min(entryMaxBytes, budget.remaining);
                if (file.size > limit) {
                    throw new Error("Package file exceeds maximum allowed size.");
                }
                budget.remaining -= file.size;
                return file.text();
            }
        });
    }

    return {
        sourceName: rootFolderName,
        totalFilesScanned: fileArray.length,
        entries
    };
}
