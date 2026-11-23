import { dayKey } from "@userplugins/eDaily/store";
import { parseChannelPath } from "@userplugins/eInbox/actions";
import { recordMessageId, type WorkspaceRecord, workspaceRecords } from "@userplugins/eInbox/records";
import { CATEGORIES, type Category, categoryOf } from "@userplugins/eInbox/store";
import type { useWorkspace } from "@userplugins/eInbox/workspace";
import { moment } from "@webpack/common";

export interface SummaryRequest {
    userId: string;
    start: string;
    end: string;
}

type Link = { type: "task" | "decision"; messageId: string; };
type Workspace = ReturnType<typeof useWorkspace>;
type Track = Workspace["tracking"][number];

export type FollowUpStatus = "awaiting" | "overdue" | "answered" | "closed";
export type DmPeriod = "day" | "week" | "month";

export function parseUserId(text: string) {
    return /^(?:(?:id:\s*)?(\d{15,20})|<@!?(\d{15,20})>)$/i.exec(text.trim())?.slice(1).find(Boolean);
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function median(values: number[]) {
    if (!values.length) return undefined;
    const sorted = values.toSorted((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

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

function trackStatus(item: Track, time: number): FollowUpStatus {
    if (item.closed !== undefined && item.closed <= time) return item.reply ? "answered" : "closed";
    return item.due <= time ? "overdue" : "awaiting";
}

function reportAssociation(record: WorkspaceRecord, userId: string, dmChannel?: string) {
    const { report } = record;
    if (report.userId === userId) return "Raporun kişisi";
    if (report.members?.some(member => member.id === userId)) return "Katılımcı olarak geçiyor";
    if (dmChannel && (report.channelId === dmChannel || parseChannelPath(report.jump)?.channelId === dmChannel)) return "Bu kullanıcıyla DM";
}

export function buildUserSummary(data: Workspace, request: SummaryRequest, dmChannel: string | undefined, links: Link[], now = Date.now()) {
    const { userId, start, end } = request;
    const inDate = (date: string) => (!start || date >= start) && (!end || date <= end);
    const inPeriod = (time: number) => Boolean(time && inDate(dayKey(time)));
    const cutoff = end ? Math.min(now, moment(end, "YYYY-MM-DD", true).endOf("day").valueOf()) : now;
    const inDm = (jump: string | undefined, channelId?: string) =>
        Boolean(dmChannel && (channelId === dmChannel || parseChannelPath(jump)?.channelId === dmChannel));
    const linked = new Set(links.map(link => `${link.type}/${link.messageId}`));
    const tasksById = new Map(data.tasks.map(task => [task.messageId, task]));
    const filesById = new Map(data.files.map(file => [file.id, file]));
    const versionByFile = new Map(data.fileVersions.map(version => [version.fileId, version]));
    const reportGroups = new Map<Category, number>();
    const reports: { record: WorkspaceRecord; association: string; }[] = [];
    const tasks: { record: WorkspaceRecord; state: "done" | "open" | "overdue"; pinned: boolean; }[] = [];
    const decisions: { record: WorkspaceRecord; pinned: boolean; }[] = [];
    const files: { record: WorkspaceRecord; file: Workspace["files"][number]; version?: Workspace["fileVersions"][number]; }[] = [];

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
            files.push({ record, file, version: versionByFile.get(file.id) });
        } else {
            const pinned = linked.has(`${kind}/${recordMessageId(record) ?? report.id}`);
            if (!pinned && !inDm(report.jump)) continue;
            if (kind === "task") {
                const task = tasksById.get(report.id);
                if (!task || (time && !inPeriod(time))) continue;
                const state = task.done ? "done" : task.due && task.due < dayKey(now) ? "overdue" : "open";
                tasks.push({ record, state, pinned });
            } else if (inPeriod(time)) decisions.push({ record, pinned });
        }
    }

    const tracking = data.tracking.filter(item => inDm(item.jump, item.channelId) && item.created <= cutoff &&
        (!start || item.closed === undefined || dayKey(item.closed) >= start))
        .map(item => ({ item, state: trackStatus(item, cutoff) }))
        .sort((a, b) => a.item.due - b.item.due);
    const answered = tracking.filter(entry => entry.state === "answered" && entry.item.closed !== undefined && inPeriod(entry.item.closed));
    const responseTimes = answered.flatMap(({ item }) => item.closed !== undefined && item.closed >= item.created ? [item.closed - item.created] : []);
    const reminders = data.reminders.filter(item => (item.authorId === userId || inDm(item.jump)) && inPeriod(item.due))
        .sort((a, b) => a.due - b.due);
    const dmDays = Object.entries(data.dayStats).flatMap(([day, stats]) => {
        const count = stats.people?.[`u:${userId}`] ?? 0;
        return count > 0 && inDate(day) ? [{ day, count }] : [];
    }).sort((a, b) => a.day.localeCompare(b.day));
    const dmTotal = sum(dmDays.map(day => day.count));
    const dmPeak = dmDays.reduce<(typeof dmDays)[number] | undefined>((peak, day) => !peak || day.count >= peak.count ? day : peak, undefined);
    const recent = [
        ...reports.map(entry => entry.record),
        ...decisions.map(entry => entry.record),
        ...files.map(entry => entry.record)
    ].sort((a, b) => b.time - a.time);
    const recordedDays = new Set([
        ...dmDays.map(entry => entry.day),
        ...recent.map(record => dayKey(record.time)),
        ...tracking.flatMap(({ item }) => [item.created, item.closed].filter(time => time !== undefined && inPeriod(time)).map(time => dayKey(time)))
    ]);
    const activityDays = [...recordedDays].sort();

    return {
        activityDays,
        recent,
        dm: { days: dmDays, total: dmTotal, peak: dmPeak, previous: previousDmPeriod(data.dayStats, request) },
        reports,
        reportGroups: [...reportGroups].map(([category, count]) => ({ category, name: CATEGORIES[category].name, count })).sort((a, b) => b.count - a.count),
        tasks,
        decisions,
        files,
        fileBytes: sum(files.map(entry => entry.file.size)),
        tracking,
        awaiting: tracking.filter(entry => entry.state === "awaiting" || entry.state === "overdue").length,
        overdue: tracking.filter(entry => entry.state === "overdue").length,
        answered: answered.length,
        averageResponse: responseTimes.length ? sum(responseTimes) / responseTimes.length : undefined,
        medianResponse: median(responseTimes),
        responseCount: responseTimes.length,
        reminders
    };
}

export type UserSummary = ReturnType<typeof buildUserSummary>;
