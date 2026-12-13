import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { type Day, type Days, DAYS_KEY, importDays } from "@userplugins/dailySummary/store";
import { Logger } from "@utils/Logger";
import { isObject } from "@utils/misc";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, moment, showToast } from "@webpack/common";

import { exportReports, importReports, type Report, REPORTS_KEY, ROUTE } from "./store";

const logger = new Logger("ReportsHub");
const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalString = (value: unknown) => value === undefined || typeof value === "string";

function validReport(value: unknown): value is Report {
    if (!isRecord(value)) return false;
    return typeof value.id === "string" && Boolean(value.id) && isCount(value.time) &&
        Number.isFinite(new Date(value.time).getTime()) && typeof value.text === "string" &&
        (value.occurredAt === undefined || (isCount(value.occurredAt) && Number.isFinite(new Date(value.occurredAt).getTime()))) &&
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
        throw new Error(t("Invalid history records.", "Geçersiz geçmiş kayıtları."));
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
        saveFile(new File([JSON.stringify(payload)], `ewog-history-${moment().format("YYYY-MM-DD-HHmm")}.json`, { type: "application/json" }));
        showToast({
            text: t(
                `Backed up ${data[REPORTS_KEY].length} reports and ${Object.keys(data[DAYS_KEY]).length} daily records.`,
                `${data[REPORTS_KEY].length} rapor ve ${Object.keys(data[DAYS_KEY]).length} günlük kayıt yedeklendi.`
            ),
            variant: "success"
        });
    } catch (error) {
        logger.warn("Failed to export history.", error);
        showToast({ text: t("Failed to back up history.", "Geçmiş yedeklenemedi."), variant: "critical" });
    }
}

export async function importHistoryFile() {
    try {
        const file = await chooseFile(".json,application/json");
        if (!file) return;
        const value: unknown = JSON.parse(await file.text());
        if (!isRecord(value) || value.app !== "ewog-backup" || value.version !== 1 || !isRecord(value.data)) {
            throw new Error(t("Invalid Ewog backup.", "Geçersiz Ewog yedeği."));
        }
        const history = readHistory(value.data);
        if (!history.reports?.length && !Object.keys(history.days ?? {}).length) {
            showToast({ text: t("This backup contains no reports or daily records.", "Bu yedekte rapor veya günlük kaydı yok."), variant: "critical" });
            return;
        }
        Alerts.show({
            title: t("Import history?", "Geçmiş içeri aktarılsın mı?"),
            body: t(
                `${history.reports?.length ?? 0} reports and ${Object.keys(history.days ?? {}).length} daily records will be merged into your local history.`,
                `${history.reports?.length ?? 0} rapor ve ${Object.keys(history.days ?? {}).length} günlük kayıt yerel geçmişle birleştirilecek.`
            ),
            confirmText: t("Import", "İçeri aktar"),
            cancelText: t("Cancel", "Vazgeç"),
            onConfirm: async () => {
                try {
                    await restoreHistory(history);
                    showToast({ text: t("History records merged.", "Geçmiş kayıtları birleştirildi."), variant: "success" });
                } catch (error) {
                    logger.warn("Failed to import history.", error);
                    showToast({
                        text: t(
                            "Could not import all history records. You can try the same file again.",
                            "Geçmişin tamamı içeri aktarılamadı. Aynı dosyayı tekrar deneyebilirsin."
                        ),
                        variant: "critical"
                    });
                }
            }
        });
    } catch (error) {
        logger.warn("Failed to read history file.", error);
        showToast({ text: t("Please select a valid Ewog history backup.", "Geçerli bir Ewog geçmiş yedeği seç."), variant: "critical" });
    }
}
