import { t } from "@api/EwogI18n";
import { templates } from "@userplugins/messageTemplates";
import { importArchive, loadArchive } from "@userplugins/metadataGuard/store";
import { noteKey, personNotes } from "@userplugins/userNotes";
import { isObject } from "@utils/misc";

const record = (value: unknown): value is Record<string, unknown> => isObject(value);
const string = (value: unknown) => typeof value === "string";
const snowflake = (value: unknown) => typeof value === "string" && /^\d{1,20}$/.test(value);
const optionalString = (value: unknown) => value == null || string(value);
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalNumber = (value: unknown) => value == null || number(value);
const url = (value: unknown) => typeof value === "string" && /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//i.test(value);

function collection<T>(
    key: string,
    read: () => Promise<T[]>,
    write: (items: T[]) => Promise<void>,
    valid: (item: Record<string, unknown>) => boolean
) {
    return {
        key,
        async snapshot() {
            return [key, await read()] as const;
        },
        prepare(value: unknown) {
            if (value === undefined) return undefined;
            if (!Array.isArray(value) || !value.every(item => record(item) && valid(item))) {
                throw new Error(t(`Invalid backup records for ${key}.`, `${key} yedek kayıtları geçersiz.`));
            }
            return () => write(value as T[]);
        }
    };
}

const collections = () => [
    collection("EKisiNotlari", personNotes.exportItems, items => personNotes.importItems(items, noteKey),
        entry => snowflake(entry.ownerId) && snowflake(entry.userId) && string(entry.note) &&
            (entry.links === undefined || (Array.isArray(entry.links) && entry.links.every(link => record(link) && string(link.type) && snowflake(link.messageId))))),
    collection("ESablon", templates.exportItems, items => templates.importItems(items, r => r.id),
        r => string(r.id) && string(r.title) && string(r.body)),
    collection("EMetadata", loadArchive, importArchive,
        r => string(r.id) && string(r.messageId) && string(r.channelId) && optionalString(r.guildId) &&
            optionalString(r.recipientId) && string(r.place) && number(r.time) && string(r.name) && number(r.size) && url(r.url) &&
            (r.kind === "image" || r.kind === "video" || r.kind === "audio" || r.kind === "file") &&
            optionalNumber(r.width) && optionalNumber(r.height) && optionalString(r.note) && optionalString(r.thumb) &&
            (r.removed === undefined || (Array.isArray(r.removed) && r.removed.every(entry =>
                record(entry) && string(entry.kind) && string(entry.label) && string(entry.value)))))
];

export async function exportWorkflows() {
    return Object.fromEntries(await Promise.all(collections().map(source => source.snapshot())));
}

export function prepareWorkflows(raw: unknown) {
    if (raw === undefined) return async () => {};
    if (!record(raw)) throw new Error(t("Invalid plugin workflow records.", "Eklenti kayıtları geçersiz."));
    const imports = collections().map(source => source.prepare(raw[source.key]));
    return async () => {
        for (const apply of imports) if (apply) await apply();
    };
}
