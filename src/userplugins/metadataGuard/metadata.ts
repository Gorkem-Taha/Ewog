import { t } from "@api/EwogI18n";

export type FindingKind = "location" | "device" | "date" | "software" | "author" | "serial" | "comment" | "other";

export interface Finding {
    kind: FindingKind;
    label: string;
    value: string;
}

export interface CleanResult {
    findings: Finding[];
    blob?: Blob;
    cleaned: boolean;
    note?: string;
}

const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/\0+$/, "").trim();
const concat = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
};

const TIFF_TAGS: Record<number, [FindingKind, string, string]> = {
    0x010F: ["device", "Device make", "Cihaz üreticisi"],
    0x0110: ["device", "Device model", "Cihaz modeli"],
    0x0131: ["software", "Software", "Yazılım"],
    0x0132: ["date", "Modified date", "Değiştirilme tarihi"],
    0x013B: ["author", "Artist / author", "Sanatçı / yazar"],
    0x8298: ["author", "Copyright", "Telif hakkı"],
    0x010E: ["comment", "Image description", "Görsel açıklaması"],
    0x9003: ["date", "Date taken", "Çekim tarihi"],
    0x9004: ["date", "Digitized date", "Dijitalleştirme tarihi"],
    0xA430: ["author", "Camera owner", "Cihaz sahibi"],
    0xA431: ["serial", "Body serial number", "Gövde seri numarası"],
    0xA433: ["device", "Lens make", "Lens üreticisi"],
    0xA434: ["device", "Lens model", "Lens modeli"],
    0xA435: ["serial", "Lens serial number", "Lens seri numarası"],
    0xA420: ["serial", "Image unique ID", "Görsel kimliği"],
    0x9286: ["comment", "User comment", "Kullanıcı yorumu"]
};

interface TiffResult {
    findings: Finding[];
    orientation?: number;
}

export function parseTiff(bytes: Uint8Array): TiffResult {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const little = ascii(bytes, 0, 2) === "II";
    if (!little && ascii(bytes, 0, 2) !== "MM") return { findings: [] };

    const u16 = (o: number) => view.getUint16(o, little);
    const u32 = (o: number) => view.getUint32(o, little);
    const findings: Finding[] = [];
    const gps: Record<number, number[] | string> = {};
    let orientation: number | undefined;
    const seen = new Set<number>();

    const readValue = (entry: number) => {
        const type = u16(entry + 2);
        const count = u32(entry + 4);
        const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 } as Record<number, number>)[type] ?? 1;
        const offset = size * count > 4 ? u32(entry + 8) : entry + 8;
        if (offset + size * count > bytes.length) return undefined;
        if (type === 2 || type === 7) return text(bytes.subarray(offset, offset + count));
        if (type === 3) return Array.from({ length: count }, (_, i) => u16(offset + i * 2));
        if (type === 4) return Array.from({ length: count }, (_, i) => u32(offset + i * 4));
        if (type === 5 || type === 10) return Array.from({ length: count }, (_, i) => u32(offset + i * 8) / (u32(offset + i * 8 + 4) || 1));
        return undefined;
    };

    const walk = (ifd: number, isGps: boolean) => {
        if (!ifd || seen.has(ifd) || ifd + 2 > bytes.length) return;
        seen.add(ifd);
        const entries = u16(ifd);
        for (let i = 0; i < entries; i++) {
            const entry = ifd + 2 + i * 12;
            if (entry + 12 > bytes.length) return;
            const tag = u16(entry);
            if (isGps) {
                const value = readValue(entry);
                if (value !== undefined) gps[tag] = value;
                continue;
            }
            if (tag === 0x8769 || tag === 0xA005) walk(u32(entry + 8), false);
            else if (tag === 0x8825) walk(u32(entry + 8), true);
            else if (tag === 0x0112) orientation = u16(entry + 8);
            else if (TIFF_TAGS[tag]) {
                const value = readValue(entry);
                if (typeof value === "string" && value) findings.push({ kind: TIFF_TAGS[tag][0], label: t(TIFF_TAGS[tag][1], TIFF_TAGS[tag][2]), value });
            }
        }
        walk(u32(ifd + 2 + entries * 12), isGps);
    };

    walk(u32(4), false);

    const toDegrees = (value: number[] | string | undefined, ref: number[] | string | undefined) => {
        if (!Array.isArray(value) || value.length < 3) return undefined;
        const deg = value[0] + value[1] / 60 + value[2] / 3600;
        return ref === "S" || ref === "W" ? -deg : deg;
    };
    const lat = toDegrees(gps[2], gps[1]);
    const lon = toDegrees(gps[4], gps[3]);
    if (lat !== undefined && lon !== undefined && (lat || lon)) {
        findings.unshift({ kind: "location", label: t("GPS location", "GPS konumu"), value: `${lat.toFixed(5)}, ${lon.toFixed(5)}` });
    } else if (Object.keys(gps).length) {
        findings.unshift({ kind: "location", label: t("GPS data", "GPS verisi"), value: t("Contains location tags", "Konum etiketleri var") });
    }

    return { findings, orientation };
}

function orientationExif(orientation: number) {
    const tiff = new Uint8Array([0x49, 0x49, 0x2A, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
    const payload = concat([new TextEncoder().encode("Exif\0\0"), tiff]);
    const length = payload.length + 2;
    return concat([new Uint8Array([0xFF, 0xE1, length >> 8, length & 0xFF]), payload]);
}

const KEEP_JPEG_APP = new Set([0xE0, 0xE2, 0xEE]);

function cleanJpeg(bytes: Uint8Array): CleanResult {
    const findings: Finding[] = [];
    const parts: Uint8Array[] = [bytes.subarray(0, 2)];
    let orientation: number | undefined;
    let removed = false;
    let offset = 2;

    while (offset + 4 <= bytes.length && bytes[offset] === 0xFF) {
        const marker = bytes[offset + 1];
        if (marker === 0xDA || marker === 0xD9) break;
        const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        const segment = bytes.subarray(offset, offset + 2 + length);
        const body = segment.subarray(4);
        offset += 2 + length;

        const isApp = marker >= 0xE0 && marker <= 0xEF;
        if (marker === 0xE1 && ascii(body, 0, 6) === "Exif\0\0") {
            const tiff = parseTiff(body.subarray(6));
            findings.push(...tiff.findings);
            orientation = tiff.orientation;
            removed = true;
        } else if (marker === 0xE1 && ascii(body, 0, 28).startsWith("http://ns.adobe.com/xap/1.0/")) {
            findings.push({ kind: "other", label: t("XMP data", "XMP verisi"), value: t("Edit history and embedded metadata", "Düzenleme geçmişi ve ek bilgiler") });
            removed = true;
        } else if (marker === 0xED) {
            findings.push({ kind: "author", label: t("IPTC data", "IPTC verisi"), value: t("May include author, title, and keywords", "Yazar, başlık ve anahtar kelimeler olabilir") });
            removed = true;
        } else if (marker === 0xFE) {
            const comment = text(body);
            if (comment) findings.push({ kind: "comment", label: t("Comment", "Yorum"), value: comment.slice(0, 80) });
            removed = true;
        } else if (isApp && !KEEP_JPEG_APP.has(marker)) {
            removed = true;
        } else {
            parts.push(segment);
        }
    }

    if (!removed) return { findings, cleaned: false };
    if (orientation && orientation !== 1) parts.splice(parts[1]?.[1] === 0xE0 ? 2 : 1, 0, orientationExif(orientation));
    parts.push(bytes.subarray(offset));
    return { findings, cleaned: true, blob: new Blob([concat(parts)], { type: "image/jpeg" }) };
}

const PNG_DROP = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function cleanPng(bytes: Uint8Array): CleanResult {
    const findings: Finding[] = [];
    const parts: Uint8Array[] = [bytes.subarray(0, 8)];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let removed = false;
    let offset = 8;

    while (offset + 12 <= bytes.length) {
        const length = view.getUint32(offset);
        const type = ascii(bytes, offset + 4, 4);
        const chunk = bytes.subarray(offset, offset + 12 + length);
        const data = chunk.subarray(8, 8 + length);
        offset += 12 + length;

        if (!PNG_DROP.has(type)) {
            parts.push(chunk);
            continue;
        }
        removed = true;
        if (type === "eXIf") findings.push(...parseTiff(data).findings);
        else if (type === "tIME") findings.push({ kind: "date", label: t("Modified time", "Değiştirilme zamanı"), value: `${(data[0] << 8) | data[1]}-${data[2]}-${data[3]}` });
        else {
            const zero = data.indexOf(0);
            const key = ascii(data, 0, zero);
            if (key === "XML:com.adobe.xmp") findings.push({ kind: "other", label: t("XMP data", "XMP verisi"), value: t("Edit history and embedded metadata", "Düzenleme geçmişi ve ek bilgiler") });
            else if (type === "tEXt") findings.push({ kind: key === "Software" ? "software" : key === "Author" ? "author" : "comment", label: key, value: text(data.subarray(zero + 1)).slice(0, 80) });
            else findings.push({ kind: "comment", label: key, value: t("Compressed text", "Sıkıştırılmış metin") });
        }
    }

    if (!removed) return { findings, cleaned: false };
    return { findings, cleaned: true, blob: new Blob([concat(parts)], { type: "image/png" }) };
}

function cleanWebp(bytes: Uint8Array): CleanResult {
    const findings: Finding[] = [];
    const parts: Uint8Array[] = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let removed = false;
    let offset = 12;

    while (offset + 8 <= bytes.length) {
        const type = ascii(bytes, offset, 4);
        const length = view.getUint32(offset + 4, true);
        const chunk = bytes.subarray(offset, offset + 8 + length + (length & 1));
        offset += chunk.length;

        if (type === "EXIF") {
            const data = chunk.subarray(8, 8 + length);
            findings.push(...parseTiff(ascii(data, 0, 6) === "Exif\0\0" ? data.subarray(6) : data).findings);
            removed = true;
        } else if (type === "XMP ") {
            findings.push({ kind: "other", label: t("XMP data", "XMP verisi"), value: t("Edit history and embedded metadata", "Düzenleme geçmişi ve ek bilgiler") });
            removed = true;
        } else {
            parts.push(type === "VP8X" ? chunk.slice() : chunk);
        }
    }

    if (!removed) return { findings, cleaned: false };
    const vp8x = parts.find(p => ascii(p, 0, 4) === "VP8X");
    if (vp8x) vp8x[8] &= ~0x0C;
    const body = concat(parts);
    const header = new Uint8Array(12);
    header.set(bytes.subarray(0, 12));
    new DataView(header.buffer).setUint32(4, body.length + 4, true);
    return { findings, cleaned: true, blob: new Blob([header, body], { type: "image/webp" }) };
}

const MOV_CONTAINERS = new Set(["moov", "trak", "udta", "ilst", "mdia"]);
const MOV_TEXT: Record<string, [FindingKind, string, string]> = {
    "©xyz": ["location", "Location", "Konum"],
    "©mak": ["device", "Device make", "Cihaz üreticisi"],
    "©mod": ["device", "Device model", "Cihaz modeli"],
    "©swr": ["software", "Software", "Yazılım"],
    "©day": ["date", "Date recorded", "Çekim tarihi"],
    "©ART": ["author", "Artist / author", "Sanatçı / yazar"],
    "©cmt": ["comment", "Comment", "Yorum"]
};
const MOV_KEYS: Record<string, [FindingKind, string, string]> = {
    "com.apple.quicktime.location.ISO6709": ["location", "Location", "Konum"],
    "com.apple.quicktime.make": ["device", "Device make", "Cihaz üreticisi"],
    "com.apple.quicktime.model": ["device", "Device model", "Cihaz modeli"],
    "com.apple.quicktime.software": ["software", "Software", "Yazılım"],
    "com.apple.quicktime.creationdate": ["date", "Date recorded", "Çekim tarihi"],
    "com.android.manufacturer": ["device", "Device make", "Cihaz üreticisi"],
    "com.android.model": ["device", "Device model", "Cihaz modeli"],
    "com.android.version": ["software", "Android version", "Android sürümü"]
};

function scanMovie(moov: Uint8Array, findings: Finding[]) {
    const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
    const latin = (from: number) => String.fromCharCode(...moov.subarray(from, from + 4));
    let changed = false;

    const blank = (from: number, to: number) => {
        if (!moov.subarray(from, to).some(b => b)) return;
        moov.fill(0, from, to);
        changed = true;
    };

    const readData = (start: number, end: number, info: [FindingKind, string, string]) => {
        for (let d = start; d + 16 <= end;) {
            const size = view.getUint32(d);
            if (size < 16 || d + size > end || latin(d + 4) !== "data") return;
            const value = text(moov.subarray(d + 16, d + size));
            if (value) {
                findings.push({ kind: info[0], label: t(info[1], info[2]), value });
                blank(d + 16, d + size);
            }
            d += size;
        }
    };

    const walk = (start: number, end: number, parent: string, keys: string[]) => {
        for (let offset = start; offset + 8 <= end;) {
            const size = view.getUint32(offset);
            if (size < 8 || offset + size > end) return;
            const type = latin(offset + 4);
            const body = offset + 8;
            const boxEnd = offset + size;

            if (parent === "ilst") {
                const key = keys.length ? keys[view.getUint32(offset + 4) - 1] : undefined;
                const info = key ? MOV_KEYS[key] : MOV_TEXT[type];
                if (info) readData(body, boxEnd, info);
            } else if (type === "keys") {
                const count = view.getUint32(body + 4);
                for (let k = body + 8, i = 0; i < count && k + 8 <= boxEnd; i++) {
                    const keySize = view.getUint32(k);
                    if (keySize < 8) break;
                    keys.push(text(moov.subarray(k + 8, k + keySize)));
                    k += keySize;
                }
            } else if (type === "mvhd" || type === "tkhd" || type === "mdhd") {
                blank(body + 4, body + 4 + (moov[body] === 1 ? 16 : 8));
            } else if (type === "loci") {
                findings.push({ kind: "location", label: t("Location", "Konum"), value: t("3GPP location tag", "3GPP konum etiketi") });
                blank(body + 4, boxEnd);
            } else if (parent === "udta" && MOV_TEXT[type]) {
                const valueStart = body + 4;
                const value = text(moov.subarray(valueStart, Math.min(valueStart + view.getUint16(body), boxEnd)));
                if (value) {
                    findings.push({ kind: MOV_TEXT[type][0], label: t(MOV_TEXT[type][1], MOV_TEXT[type][2]), value });
                    blank(valueStart, boxEnd);
                }
            } else if (type === "meta") {
                walk(latin(body + 8) === "hdlr" ? body + 4 : body, boxEnd, "meta", []);
            } else if (MOV_CONTAINERS.has(type)) {
                walk(body, boxEnd, type, keys);
            }
            offset = boxEnd;
        }
    };

    walk(8, moov.length, "moov", []);
    return changed;
}

async function cleanMovie(file: Blob): Promise<CleanResult> {
    const findings: Finding[] = [];
    let offset = 0;

    while (offset + 8 <= file.size) {
        const header = new DataView(await file.slice(offset, offset + 16).arrayBuffer());
        let size = header.getUint32(0);
        const type = String.fromCharCode(header.getUint8(4), header.getUint8(5), header.getUint8(6), header.getUint8(7));
        if (size === 1) size = Number(header.getBigUint64(8));
        else if (size === 0) size = file.size - offset;
        if (size < 8) break;

        if (type === "moov") {
            const moov = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());
            const changed = scanMovie(moov, findings);
            if (!changed) return { findings, cleaned: false };
            const dates = findings.some(f => f.kind === "date");
            if (!dates) findings.push({ kind: "date", label: t("Creation time", "Oluşturma zamanı"), value: t("Timestamps inside video container", "Video kapsayıcısındaki zaman damgaları") });
            return { findings, cleaned: true, blob: new Blob([file.slice(0, offset), moov, file.slice(offset + size)], { type: file.type }) };
        }
        offset += size;
    }
    return { findings, cleaned: false };
}

export function detectKind(head: Uint8Array) {
    if (head[0] === 0xFF && head[1] === 0xD8) return "jpeg";
    if (ascii(head, 0, 8) === "\x89PNG\r\n\x1A\n") return "png";
    if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return "webp";
    const box = ascii(head, 4, 4);
    if (box === "ftyp") {
        const brand = ascii(head, 8, 4);
        if (/^(heic|heix|mif1|msf1|avif)$/.test(brand)) return "heif";
        return "movie";
    }
    if (box === "moov" || box === "wide" || box === "mdat" || box === "free") return "movie";
    return null;
}

export async function cleanFile(file: Blob): Promise<CleanResult> {
    const kind = detectKind(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (kind === "movie") return cleanMovie(file);
    if (kind === "heif") {
        return {
            findings: [],
            cleaned: false,
            note: t(
                "HEIC/AVIF files may contain location metadata, but this format cannot be stripped automatically. Convert to JPEG before sending for better privacy.",
                "HEIC/AVIF dosyalarında konum bilgisi olabilir ama bu biçim temizlenemiyor. Göndermeden önce JPEG'e çevirmen daha güvenli."
            )
        };
    }
    if (!kind) return { findings: [], cleaned: false };

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (kind === "jpeg") return cleanJpeg(bytes);
    if (kind === "png") return cleanPng(bytes);
    return cleanWebp(bytes);
}
