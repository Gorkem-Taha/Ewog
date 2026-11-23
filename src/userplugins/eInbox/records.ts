import { formatSize } from "@userplugins/eMetadata/store";
import { moment } from "@webpack/common";

import { parseJump } from "./actions";
import { CATEGORIES, categoryOf, type Report, reportTime } from "./store";
import type { useWorkspace } from "./workspace";

export const WORKSPACE_LABELS = {
    report: "Raporlar",
    decision: "Kararlar",
    task: "Görevler",
    file: "Dosyalar"
} as const;

export type WorkspaceKind = keyof typeof WORKSPACE_LABELS;

export interface WorkspaceRecord {
    kind: WorkspaceKind;
    report: Report;
    label: string;
    time: number;
    key: string;
}

export function workspaceRecords(data: ReturnType<typeof useWorkspace>): WorkspaceRecord[] {
    const versions = new Map(data.fileVersions.map(item => [item.fileId, item]));
    const reports = data.reports.map(report => ({
        kind: "report" as const, report, label: CATEGORIES[categoryOf(report)].name, time: reportTime(report), key: `report/${report.id}`
    }));
    const decisions = data.decisions.map(decision => {
        const report = { id: decision.messageId, time: decision.date, jump: decision.jump, title: decision.note, text: decision.place, lines: decision.project ? [decision.project] : [] };
        return { kind: "decision" as const, report, label: decision.project || "Karar", time: decision.date, key: `decision/${decision.messageId}` };
    });
    const tasks = data.tasks.map(task => {
        const time = task.due ? moment(task.due, "YYYY-MM-DD", true).valueOf() || 0 : 0;
        const label = task.done ? "Tamamlandı" : "Açık görev";
        const report = { id: task.messageId, time, jump: task.jump, title: task.title, text: label, lines: [time ? "Son tarih" : "Son tarih yok"] };
        return { kind: "task" as const, report, label, time, key: `task/${task.messageId}` };
    });
    const files = data.files.map(file => {
        const version = versions.get(file.id);
        const label = version ? `${version.group} · Sürüm ${version.version}` : "Gönderilen dosya";
        const report = {
            id: file.id, time: file.time, userId: file.recipientId, channelId: file.channelId, guildId: file.guildId, messageId: file.messageId,
            jump: `/channels/${file.guildId ?? "@me"}/${file.channelId}/${file.messageId}`,
            title: file.name, text: file.place, lines: [label, formatSize(file.size)]
        };
        return { kind: "file" as const, report, label, time: file.time, key: `file/${file.id}` };
    });
    return [...reports, ...decisions, ...tasks, ...files];
}

export function recordMessageId(record: WorkspaceRecord) {
    return record.report.messageId ?? parseJump(record.report.jump)?.messageId;
}
