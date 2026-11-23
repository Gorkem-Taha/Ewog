import { dayKey } from "@userplugins/eDaily/store";
import { parseChannelPath } from "@userplugins/eInbox/actions";
import { recordMessageId, workspaceRecords } from "@userplugins/eInbox/records";
import type { useWorkspace } from "@userplugins/eInbox/workspace";

export interface SummaryRequest {
    userId: string;
    start: string;
    end: string;
}

type Link = { type: "task" | "decision"; messageId: string; };

export function parseUserId(text: string) {
    return /^(?:(?:id:\s*)?(\d{15,20})|<@!?(\d{15,20})>)$/i.exec(text.trim())?.slice(1).find(Boolean);
}

export function buildUserSummary(data: ReturnType<typeof useWorkspace>, request: SummaryRequest, dmChannel: string | undefined, links: Link[]) {
    const { userId, start, end } = request;
    const inDate = (date: string) => (!start || date >= start) && (!end || date <= end);
    const inPeriod = (time: number) => time ? inDate(dayKey(time)) : !start && !end;
    const inDm = (jump: string | undefined, channelId?: string) =>
        Boolean(dmChannel && (channelId === dmChannel || parseChannelPath(jump)?.channelId === dmChannel));
    const linked = new Set(links.map(link => `${link.type}/${link.messageId}`));

    const records = workspaceRecords(data).filter(record => {
        const { report, kind } = record;
        if (!inPeriod(record.time) || report.category === "userSummary") return false;
        return report.userId === userId || report.members?.some(member => member.id === userId) ||
            inDm(report.jump, report.channelId) ||
            ((kind === "task" || kind === "decision") && linked.has(`${kind}/${recordMessageId(record) ?? report.id}`));
    }).sort((a, b) => b.time - a.time);

    const tracking = data.tracking.filter(item => inDm(item.jump, item.channelId) && inPeriod(item.created));
    const reminders = data.reminders.filter(item => (item.authorId === userId || inDm(item.jump)) && inPeriod(item.due));
    const dmMessages = Object.entries(data.dayStats)
        .filter(([day]) => inDate(day))
        .reduce((count, [, day]) => count + (day.people?.[`u:${userId}`] ?? 0), 0);
    return {
        records,
        tracking,
        reminders,
        dmMessages,
        reports: records.filter(record => record.kind === "report").length,
        files: records.filter(record => record.kind === "file").length,
        tasks: records.filter(record => record.kind === "task").length,
        decisions: records.filter(record => record.kind === "decision").length,
        awaiting: tracking.filter(item => !item.closed).length
    };
}
