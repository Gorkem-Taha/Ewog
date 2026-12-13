import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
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

export const ARCHIVE_KEY = "EMetadata_archive";

export const useArchive: ArchiveHook = proxyLazy(() => zustandCreate(() => ({ files: [] })));

let archiveQueue = Promise.resolve();

function queueArchive<T>(work: () => Promise<T>) {
    const operation = archiveQueue.then(work);
    archiveQueue = operation.then(() => {}, () => {});
    return operation;
}

export function loadArchive() {
    return queueArchive(async () => {
        const files = await DataStore.get<SentFile[]>(ARCHIVE_KEY) ?? [];
        useArchive.setState({ files });
        return files;
    });
}

export function updateArchive(update: (files: SentFile[]) => SentFile[]) {
    return queueArchive(async () => {
        let files: SentFile[] = [];
        await DataStore.update<SentFile[]>(ARCHIVE_KEY, previous => files = update(previous ?? []));
        useArchive.setState({ files });
    });
}

export function importArchive(incoming: SentFile[]) {
    return updateArchive(files => {
        const known = new Map(files.map(file => [file.id, file]));
        for (const file of incoming) {
            if (!known.has(file.id)) known.set(file.id, file);
        }
        return known.size === files.length ? files : [...known.values()].sort((a, b) => a.time - b.time);
    });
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

const KIND_NAMES: Record<Finding["kind"], [string, string]> = {
    location: ["location", "konum"],
    device: ["device info", "cihaz bilgisi"],
    date: ["date", "tarih"],
    software: ["software", "yazılım"],
    author: ["author info", "yazar bilgisi"],
    serial: ["serial number", "seri numarası"],
    comment: ["comment", "yorum"],
    other: ["extra data", "ek veri"]
};

export function summarize(findings: Finding[], lang?: EwogLanguage) {
    return [...new Set(findings.map(f => t(KIND_NAMES[f.kind][0], KIND_NAMES[f.kind][1], lang)))].join(", ");
}
