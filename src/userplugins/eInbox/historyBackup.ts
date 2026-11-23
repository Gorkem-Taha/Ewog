import * as DataStore from "@api/DataStore";
import { type Day, type Days, DAYS_KEY, importDays } from "@userplugins/eDaily/store";
import { Logger } from "@utils/Logger";
import { isObject } from "@utils/misc";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, moment, showToast } from "@webpack/common";

import { exportReports, importReports, type Report, REPORTS_KEY, ROUTE } from "./store";

const logger = new Logger("EInbox");
const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalString = (value: unknown) => value === undefined || typeof value === "string";

function validReport(value: unknown): value is Report {
    if (!isRecord(value)) return false;
    const { deletedDm } = value;
    return typeof value.id === "string" && Boolean(value.id) && isCount(value.time) &&
        Number.isFinite(new Date(value.time).getTime()) && typeof value.text === "string" &&
        (value.occurredAt === undefined || (isCount(value.occurredAt) && Number.isFinite(new Date(value.occurredAt).getTime()))) &&
        (deletedDm === undefined || (isRecord(deletedDm) && typeof deletedDm.text === "string" &&
            isCount(deletedDm.sentAt) && Number.isFinite(new Date(deletedDm.sentAt).getTime()) &&
            isCount(deletedDm.attachments) && Number.isInteger(deletedDm.attachments))) &&
        [value.title, value.category, value.tone, value.userId, value.guildId, value.channelId, value.messageId, value.avatarUrl].every(optionalString) &&
        (value.jump === undefined || value.jump === ROUTE || (typeof value.jump === "string" && /^\/channels\/(@me|\d+)\/\d+(?:\/\d+)?$/.test(value.jump))) &&
        (value.roleIds === undefined || (Array.isArray(value.roleIds) && value.roleIds.every(id => typeof id === "string"))) &&
        (value.starred === undefined || typeof value.starred === "boolean") &&
        (value.lines === undefined || (Array.isArray(value.lines) && value.lines.every(line => typeof line === "string"))) &&
        (value.members === undefined || (Array.isArray(value.members) && value.members.every(member =>
            isRecord(member) && typeof member.id === "string" && typeof member.name === "string" &&
            optionalString(member.detail) && optionalString(member.avatarUrl))));
}

function validDay(value: unknown): value is Partial<Day> {
    if (!isRecord(value)) return false;
    return [value.voice, value.messages, value.first, value.last].every(entry => entry === undefined || isCount(entry)) &&
        [value.people, value.channels, value.games].every(entry => entry === undefined || (isRecord(entry) && Object.values(entry).every(isCount))) &&
        [value.hours, value.voiceHours].every(entry => entry === undefined || (Array.isArray(entry) && entry.length === 24 && entry.every(isCount)));
}

export interface History {
    reports?: Report[];
    days?: Days;
}

export function readHistory(data: Record<string, unknown>): History {
    const reports = data[REPORTS_KEY];
    const days = data[DAYS_KEY];
    if ((reports !== undefined && (!Array.isArray(reports) || !reports.every(validReport))) ||
        (days !== undefined && (!isRecord(days) || !Object.entries(days).every(([key, day]) => moment(key, "YYYY-MM-DD", true).isValid() && validDay(day))))) {
        throw new Error("Geçersiz geçmiş kayıtları.");
    }
    return { reports, days } as History;
}

export async function exportHistoryData() {
    const [reports, days] = await Promise.all([exportReports(), DataStore.get<Days>(DAYS_KEY)]);
    return { [REPORTS_KEY]: reports, [DAYS_KEY]: days ?? {} };
}

export async function restoreHistory({ reports, days }: History) {
    if (reports?.length) await importReports(reports);
    if (days && Object.keys(days).length) await importDays(days);
}

export async function exportHistoryFile() {
    try {
        const data = await exportHistoryData();
        const payload = { app: "ewog-backup", version: 1, createdAt: Date.now(), settings: {}, data };
        saveFile(new File([JSON.stringify(payload)], `ewog-gecmis-${moment().format("YYYY-MM-DD-HHmm")}.json`, { type: "application/json" }));
        showToast({ text: `${data[REPORTS_KEY].length} rapor ve ${Object.keys(data[DAYS_KEY]).length} günlük kayıt yedeklendi.`, variant: "success" });
    } catch (error) {
        logger.warn("Geçmiş yedeklenemedi.", error);
        showToast({ text: "Geçmiş yedeklenemedi.", variant: "critical" });
    }
}

export async function importHistoryFile() {
    try {
        const file = await chooseFile(".json,application/json");
        if (!file) return;
        const value: unknown = JSON.parse(await file.text());
        if (!isRecord(value) || value.app !== "ewog-backup" || value.version !== 1 || !isRecord(value.data)) {
            throw new Error("Geçersiz Ewog yedeği.");
        }
        const history = readHistory(value.data);
        if (!history.reports?.length && !Object.keys(history.days ?? {}).length) {
            showToast({ text: "Bu yedekte rapor veya günlük kaydı yok.", variant: "critical" });
            return;
        }
        Alerts.show({
            title: "Geçmiş içeri aktarılsın mı?",
            body: `${history.reports?.length ?? 0} rapor ve ${Object.keys(history.days ?? {}).length} günlük kayıt yerel geçmişle birleştirilecek.`,
            confirmText: "İçeri aktar",
            cancelText: "Vazgeç",
            onConfirm: async () => {
                try {
                    await restoreHistory(history);
                    showToast({ text: "Geçmiş kayıtları birleştirildi.", variant: "success" });
                } catch (error) {
                    logger.warn("Geçmiş içeri aktarılamadı.", error);
                    showToast({ text: "Geçmişin tamamı içeri aktarılamadı. Aynı dosyayı tekrar deneyebilirsin.", variant: "critical" });
                }
            }
        });
    } catch (error) {
        logger.warn("Geçmiş dosyası okunamadı.", error);
        showToast({ text: "Geçerli bir Ewog geçmiş yedeği seç.", variant: "critical" });
    }
}
