import { formatSize } from "@userplugins/eMetadata/store";

import { parseJump } from "./actions";
import { CATEGORIES, categoryOf, type Report, reportTime } from "./store";
import type { useWorkspace } from "./workspace";

export const WORKSPACE_LABELS = {
    report: "Raporlar",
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
    const reports = data.reports.map(report => ({
        kind: "report" as const, report, label: CATEGORIES[categoryOf(report)].name, time: reportTime(report), key: `report/${report.id}`
    }));
    const files = data.files.map(file => {
        const label = "Gönderilen dosya";
        const report = {
            id: file.id, time: file.time, userId: file.recipientId, channelId: file.channelId, guildId: file.guildId, messageId: file.messageId,
            jump: `/channels/${file.guildId ?? "@me"}/${file.channelId}/${file.messageId}`,
            title: file.name, text: file.place, lines: [label, formatSize(file.size)]
        };
        return { kind: "file" as const, report, label, time: file.time, key: `file/${file.id}` };
    });
    return [...reports, ...files];
}

export function recordMessageId(record: WorkspaceRecord) {
    return record.report.messageId ?? parseJump(record.report.jump)?.messageId;
}
