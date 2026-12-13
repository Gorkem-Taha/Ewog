import { t } from "@api/EwogI18n";
import { dayKey } from "@userplugins/dailySummary/store";
import { parseChannelPath } from "@userplugins/reportsHub/actions";
import { type WorkspaceRecord, workspaceRecords } from "@userplugins/reportsHub/records";
import { CATEGORIES, type Category, categoryOf } from "@userplugins/reportsHub/store";
import type { useWorkspace } from "@userplugins/reportsHub/workspace";
import { moment } from "@webpack/common";

export interface SummaryRequest {
    userId: string;
    start: string;
    end: string;
}

type Workspace = ReturnType<typeof useWorkspace>;

export type DmPeriod = "day" | "week" | "month";

export function parseUserId(text: string) {
    return /^(?:(?:id:\s*)?(\d{15,20})|<@!?(\d{15,20})>)$/i.exec(text.trim())?.slice(1).find(Boolean);
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function previousDmPeriod(days: Workspace["dayStats"], { userId, start, end }: SummaryRequest) {
    if (!start || !end) return;
    const first = moment(start, "YYYY-MM-DD", true);
    const last = moment(end, "YYYY-MM-DD", true);
    const length = last.diff(first, "days") + 1;
    if (!first.isValid() || !last.isValid() || length < 1) return;
    const from = first.clone().subtract(length, "days").format("YYYY-MM-DD");
    const to = first.clone().subtract(1, "day").format("YYYY-MM-DD");
    const previous = Object.entries(days).filter(([day]) => day >= from && day <= to);
    if (!previous.length) return;
    return { from, to, total: sum(previous.map(([, day]) => day.people?.[`u:${userId}`] ?? 0)) };
}

export function groupDmDays(days: { day: string; count: number; }[], period: DmPeriod) {
    const groups = new Map<string, { key: string; count: number; days: typeof days; }>();
    for (const item of days) {
        const key = period === "day" ? item.day : period === "month" ? item.day.slice(0, 7) :
            moment(item.day, "YYYY-MM-DD").startOf("isoWeek").format("YYYY-MM-DD");
        const group = groups.get(key) ?? { key, count: 0, days: [] };
        group.count += item.count;
        group.days.push(item);
        groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
}

function reportAssociation(record: WorkspaceRecord, userId: string, dmChannel?: string) {
    const { report } = record;
    if (report.userId === userId) return t("Report subject", "Raporun kişisi");
    if (report.members?.some(member => member.id === userId)) return t("Mentioned as participant", "Katılımcı olarak geçiyor");
    if (dmChannel && (report.channelId === dmChannel || parseChannelPath(report.jump)?.channelId === dmChannel)) return t("DM with this user", "Bu kullanıcıyla DM");
}

export function buildUserSummary(data: Workspace, request: SummaryRequest, dmChannel: string | undefined) {
    const { userId, start, end } = request;
    const inDate = (date: string) => (!start || date >= start) && (!end || date <= end);
    const inPeriod = (time: number) => Boolean(time && inDate(dayKey(time)));
    const inDm = (jump: string | undefined, channelId?: string) =>
        Boolean(dmChannel && (channelId === dmChannel || parseChannelPath(jump)?.channelId === dmChannel));
    const filesById = new Map(data.files.map(file => [file.id, file]));
    const reportGroups = new Map<Category, number>();
    const reports: { record: WorkspaceRecord; association: string; }[] = [];
    const files: { record: WorkspaceRecord; file: Workspace["files"][number]; }[] = [];

    for (const record of workspaceRecords(data).sort((a, b) => b.time - a.time)) {
        const { report, kind, time } = record;
        if (kind === "report") {
            if (report.category === "userSummary" || !inPeriod(time)) continue;
            const association = reportAssociation(record, userId, dmChannel);
            if (!association) continue;
            reports.push({ record, association });
            const category = categoryOf(report);
            reportGroups.set(category, (reportGroups.get(category) ?? 0) + 1);
        } else if (kind === "file") {
            const file = filesById.get(report.id);
            if (!file || !inPeriod(time) || (file.recipientId !== userId && !inDm(report.jump, file.channelId))) continue;
            files.push({ record, file });
        }
    }

    const dmDays = Object.entries(data.dayStats).flatMap(([day, stats]) => {
        const count = stats.people?.[`u:${userId}`] ?? 0;
        return count > 0 && inDate(day) ? [{ day, count }] : [];
    }).sort((a, b) => a.day.localeCompare(b.day));
    const dmTotal = sum(dmDays.map(day => day.count));
    const dmPeak = dmDays.reduce<(typeof dmDays)[number] | undefined>((peak, day) => !peak || day.count >= peak.count ? day : peak, undefined);
    const recent = [
        ...reports.map(entry => entry.record),
        ...files.map(entry => entry.record)
    ].sort((a, b) => b.time - a.time);
    const recordedDays = new Set([
        ...dmDays.map(entry => entry.day),
        ...recent.map(record => dayKey(record.time))
    ]);
    const activityDays = [...recordedDays].sort();

    return {
        activityDays,
        recent,
        dm: { days: dmDays, total: dmTotal, peak: dmPeak, previous: previousDmPeriod(data.dayStats, request) },
        reports,
        reportGroups: [...reportGroups].map(([category, count]) => ({ category, name: CATEGORIES[category].name, count })).sort((a, b) => b.count - a.count),
        files,
        fileBytes: sum(files.map(entry => entry.file.size))
    };
}

export type UserSummary = ReturnType<typeof buildUserSummary>;
