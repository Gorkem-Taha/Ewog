import { spaces } from "@userplugins/eCalismaAlanlari/state";
import { versions } from "@userplugins/eDosyaTakip";
import { tasks } from "@userplugins/eGorev";
import { decisions } from "@userplugins/eKarar";
import { noteKey, personNotes } from "@userplugins/eKisiNotlari";
import { importArchive, loadArchive } from "@userplugins/eMetadata/store";
import { templates } from "@userplugins/eSablon";
import { followUps } from "@userplugins/eTakip";
import { isObject } from "@utils/misc";

const record = (value: unknown): value is Record<string, unknown> => isObject(value);
const string = (value: unknown) => typeof value === "string";
const snowflake = (value: unknown) => typeof value === "string" && /^\d{1,20}$/.test(value);
const optionalString = (value: unknown) => value == null || string(value);
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalNumber = (value: unknown) => value == null || number(value);
const path = (value: unknown) => typeof value === "string" && /^\/channels\/(@me|\d+)\/\d+\/\d+$/.test(value);
const url = (value: unknown) => typeof value === "string" && /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//i.test(value);
const workspacePin = (pin: unknown) => record(pin) && (pin.guildId === "@me" ? snowflake(pin.channelId) :
    snowflake(pin.guildId) && (pin.channelId === undefined || snowflake(pin.channelId)));
const workspaceTab = (tab: unknown) => record(tab) && typeof tab.compact === "boolean" &&
    ((workspacePin(tab) && snowflake(tab.channelId)) || (tab.guildId === "@me" && typeof tab.channelId === "string" &&
    /^__(friends|quests|message-requests|activity|shop|library|discovery|nitro|icymi)__$/.test(tab.channelId)));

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
                throw new Error(`${key} yedek kayıtları geçersiz.`);
            }
            return () => write(value as T[]);
        }
    };
}

const collections = () => [
    collection("ECalismaAlanlari", spaces.exportItems, items => spaces.importItems(items.map(item => ({ ...item, active: false })), item => `${item.ownerId}/${item.id}`),
        space => snowflake(space.ownerId) && typeof space.id === "string" && /^[\da-f-]{36}$/i.test(space.id) &&
            typeof space.name === "string" && space.name.trim().length > 0 && space.name.length <= 64 &&
            typeof space.active === "boolean" && Array.isArray(space.pins) && space.pins.every(workspacePin) &&
            record(space.layout) && typeof space.layout.selected === "number" && Number.isInteger(space.layout.selected) &&
            Array.isArray(space.layout.tabs) && space.layout.selected >= -1 && space.layout.selected < space.layout.tabs.length && space.layout.tabs.every(workspaceTab)),
    collection("ETakip", followUps.exportItems, items => followUps.importItems(items, r => r.messageId),
        r => snowflake(r.messageId) && snowflake(r.channelId) && path(r.jump) && string(r.place) &&
            number(r.created) && number(r.due) && (r.closed === undefined || number(r.closed)) &&
            (r.reply === undefined || path(r.reply)) && (r.notified === undefined || typeof r.notified === "boolean")),
    collection("EGorev", tasks.exportItems, items => tasks.importItems(items, r => r.messageId),
        r => string(r.messageId) && path(r.jump) && string(r.title) &&
            typeof r.due === "string" && (!r.due || /^\d{4}-\d{2}-\d{2}$/.test(r.due)) && typeof r.done === "boolean"),
    collection("EKarar", decisions.exportItems, items => decisions.importItems(items, r => r.messageId),
        r => string(r.messageId) && path(r.jump) && string(r.place) && string(r.project) && string(r.note) && number(r.date)),
    collection("EKisiNotlari", personNotes.exportItems, items => personNotes.importItems(items, noteKey),
        entry => snowflake(entry.ownerId) && snowflake(entry.userId) && string(entry.note) && Array.isArray(entry.links) &&
            entry.links.every(link => record(link) && (link.type === "task" || link.type === "decision") && snowflake(link.messageId))),
    collection("ESablon", templates.exportItems, items => templates.importItems(items, r => r.id),
        r => string(r.id) && string(r.title) && string(r.body)),
    collection("EMetadata", loadArchive, importArchive,
        r => string(r.id) && string(r.messageId) && string(r.channelId) && optionalString(r.guildId) &&
            optionalString(r.recipientId) && string(r.place) && number(r.time) && string(r.name) && number(r.size) && url(r.url) &&
            (r.kind === "image" || r.kind === "video" || r.kind === "audio" || r.kind === "file") &&
            optionalNumber(r.width) && optionalNumber(r.height) && optionalString(r.note) && optionalString(r.thumb) &&
            (r.removed === undefined || (Array.isArray(r.removed) && r.removed.every(entry =>
                record(entry) && string(entry.kind) && string(entry.label) && string(entry.value))))),
    collection("EDosyaTakip", versions.exportItems, items => versions.importItems(items, r => r.fileId),
        r => string(r.fileId) && string(r.group) && typeof r.version === "number" && Number.isSafeInteger(r.version) && r.version > 0)
];

export async function exportWorkflows() {
    return Object.fromEntries(await Promise.all(collections().map(source => source.snapshot())));
}

export function prepareWorkflows(raw: unknown) {
    if (raw === undefined) return async () => {};
    if (!record(raw)) throw new Error("Eklenti kayıtları geçersiz.");
    const imports = collections().map(source => source.prepare(raw[source.key]));
    return async () => {
        for (const apply of imports) if (apply) await apply();
    };
}
