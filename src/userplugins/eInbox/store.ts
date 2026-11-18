import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { NavigationRouter, zustandCreate } from "@webpack/common";

import { openInbox } from "./InboxModal";

export interface Report {
    id: string;
    time: number;
    text: string;
    userId?: string;
    avatarUrl?: string;
    jump?: string;
}

export type NewReport = Omit<Report, "id" | "time">;

interface InboxState {
    reports: Report[];
    lastSeen: number;
}

interface InboxHook {
    <T>(selector: (state: InboxState) => T): T;
    getState(): InboxState;
    setState(partial: Partial<InboxState>): void;
}

const REPORTS_KEY = "EInbox_reports";
const LAST_SEEN_KEY = "EInbox_lastSeen";

export const settings = definePluginSettings({
    notify: {
        type: OptionType.BOOLEAN,
        description: "Yeni rapor gelince masaüstü bildirimi göster.",
        default: true
    }
});

export const useInbox: InboxHook = proxyLazy(() => zustandCreate(() => ({ reports: [], lastSeen: 0 })));

function saveReports(reports: Report[]) {
    useInbox.setState({ reports });
    return DataStore.set(REPORTS_KEY, reports);
}

export async function loadInbox() {
    const [reports, lastSeen] = await DataStore.getMany([REPORTS_KEY, LAST_SEEN_KEY]);
    useInbox.setState({ reports: reports ?? [], lastSeen: lastSeen ?? 0 });
}

export async function addReport(report: NewReport) {
    const time = Date.now();
    const id = `${time}-${Math.random().toString(36).slice(2, 8)}`;
    await saveReports([...useInbox.getState().reports, { ...report, id, time }]);

    if (settings.store.notify) {
        showNotification({
            title: "Ewog",
            body: report.text.replaceAll("**", ""),
            icon: report.avatarUrl,
            onClick: report.jump ? () => jumpTo(report.jump) : openInbox
        });
    }
}

export function jumpTo(path: string | undefined) {
    if (path) NavigationRouter.transitionTo(path);
}

export function deleteReport(id: string) {
    return saveReports(useInbox.getState().reports.filter(r => r.id !== id));
}

export function clearReports() {
    return saveReports([]);
}

export function markSeen() {
    const lastSeen = Date.now();
    useInbox.setState({ lastSeen });
    return DataStore.set(LAST_SEEN_KEY, lastSeen);
}
