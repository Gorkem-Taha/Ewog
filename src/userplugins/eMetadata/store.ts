import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { zustandCreate } from "@webpack/common";

import type { Finding } from "./metadata";

export type FileKind = "image" | "video" | "audio" | "file";

export interface SentFile {
    id: string;
    messageId: string;
    channelId: string;
    guildId?: string;
    recipientId?: string;
    place: string;
    time: number;
    name: string;
    kind: FileKind;
    size: number;
    url: string;
    width?: number;
    height?: number;
    thumb?: string;
    removed?: Finding[];
    note?: string;
}

interface ArchiveState {
    files: SentFile[];
}

interface ArchiveHook {
    <T>(selector: (state: ArchiveState) => T): T;
    getState(): ArchiveState;
    setState(partial: ArchiveState): void;
}

const ARCHIVE_KEY = "EMetadata_archive";
const MAX_FILES = 5000;

export const useArchive: ArchiveHook = proxyLazy(() => zustandCreate(() => ({ files: [] })));

export async function loadArchive() {
    useArchive.setState({ files: await DataStore.get<SentFile[]>(ARCHIVE_KEY) ?? [] });
}

export function saveArchive(files: SentFile[]) {
    const kept = files.slice(-MAX_FILES);
    useArchive.setState({ files: kept });
    return DataStore.set(ARCHIVE_KEY, kept);
}

export function kindOf(contentType: string | undefined, name: string): FileKind {
    const type = contentType ?? "";
    if (type.startsWith("image/") || /\.(jpe?g|png|gif|webp|avif|heic|bmp)$/i.test(name)) return "image";
    if (type.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/i.test(name)) return "video";
    if (type.startsWith("audio/") || /\.(mp3|ogg|wav|flac|m4a|opus)$/i.test(name)) return "audio";
    return "file";
}

export function formatSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const KIND_NAMES: Record<Finding["kind"], string> = {
    location: "konum",
    device: "cihaz bilgisi",
    date: "tarih",
    software: "yazılım",
    author: "yazar bilgisi",
    serial: "seri numarası",
    comment: "yorum",
    other: "ek veri"
};

export function summarize(findings: Finding[]) {
    return [...new Set(findings.map(f => KIND_NAMES[f.kind]))].join(", ");
}
