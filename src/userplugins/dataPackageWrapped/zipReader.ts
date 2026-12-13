const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_HEADER_SIG = 0x02014b50;
const LOCAL_HEADER_SIG = 0x04034b50;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const MAX_EOCD_SEARCH = 65557;
const MAX_ACTIVITY_FILE_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGE_FILE_BYTES = 128 * 1024 * 1024;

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
    const lower = normalizedPath.toLowerCase();

    if (lower === "account/user.json") return "account";
    if (lower === "messages/index.json") return "messagesIndex";
    if (lower === "servers/index.json") return "serversIndex";

    if (lower.startsWith("messages/")) {
        if (lower.endsWith("/channel.json")) return "channelMeta";
        if (lower.endsWith("/messages.csv") && sizeBytes <= MAX_MESSAGE_FILE_BYTES) return "messagesCsv";
        if (lower.endsWith("/messages.json") && sizeBytes <= MAX_MESSAGE_FILE_BYTES) return "messagesJson";
        return null;
    }

    if (lower.startsWith("activity/") && lower.endsWith(".json") && sizeBytes <= MAX_ACTIVITY_FILE_BYTES) {
        return "activity";
    }

    return null;
}

function readUint64AsNumber(view: DataView, offset: number): number {
    const low = view.getUint32(offset, true);
    const high = view.getUint32(offset + 4, true);
    return high * 4294967296 + low;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
    if (typeof DecompressionStream === "undefined") {
        throw new Error("DecompressionStream is not supported in this runtime.");
    }

    const stream = new DecompressionStream("deflate-raw");
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const writeDone = writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
                chunks.push(value);
                totalBytes += value.byteLength;
            }
        }
        await writeDone;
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
    compressionMethod: number
): Promise<string> {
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
    const dataBuf = await file.slice(dataStart, dataStart + compressedSize).arrayBuffer();
    const rawBytes = new Uint8Array(dataBuf);

    if (compressionMethod === METHOD_STORED) {
        return utf8Decoder.decode(rawBytes);
    }

    if (compressionMethod === METHOD_DEFLATE) {
        const inflated = await inflateRawBytes(rawBytes);
        return utf8Decoder.decode(inflated);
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

    if (cdOffset + cdSize > file.size) {
        throw new Error("ZIP Central Directory extends past end of file.");
    }

    const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
    const cdView = new DataView(cdBuf);
    const cdBytes = new Uint8Array(cdBuf);

    const entries: PackageEntryRef[] = [];
    let cursor = 0;
    let totalFilesScanned = 0;

    while (cursor + 46 <= cdBuf.byteLength) {
        if (cdView.getUint32(cursor, true) !== CD_HEADER_SIG) break;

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
                entries.push({
                    normalizedPath,
                    kind,
                    uncompressedSize,
                    readText: () => readZipEntryText(file, entryOffset, entryCompressedSize, entryMethod)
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

        entries.push({
            normalizedPath,
            kind,
            uncompressedSize: file.size,
            readText: () => file.text()
        });
    }

    return {
        sourceName: rootFolderName,
        totalFilesScanned: fileArray.length,
        entries
    };
}
