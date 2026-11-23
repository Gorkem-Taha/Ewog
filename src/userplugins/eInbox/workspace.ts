import { isPluginEnabled } from "@api/PluginManager";
import { loadDays, useDaily } from "@userplugins/eDaily/store";
import { versions } from "@userplugins/eDosyaTakip";
import { tasks } from "@userplugins/eGorev";
import { decisions } from "@userplugins/eKarar";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { loadArchive, useArchive } from "@userplugins/eMetadata/store";
import { loadReminders, useReminders } from "@userplugins/eReminder";
import { followUps } from "@userplugins/eTakip";
import { Logger } from "@utils/Logger";
import { useEffect } from "@webpack/common";

import { loadInbox, useInbox } from "./store";

const logger = new Logger("EInbox");

export function useWorkspace() {
    const reports = useInbox(s => s.reports);
    const dayStats = useDaily(s => s.days);
    const taskItems = tasks.useList(s => s.items);
    const decisionItems = decisions.useList(s => s.items);
    const tracking = followUps.useList(s => s.items);
    const reminders = useReminders(s => s.list);
    const files = useArchive(s => s.files);
    const fileVersions = versions.useList(s => s.items);
    useConcealKey();

    useEffect(() => {
        const loads = [loadInbox(), tasks.load(), decisions.load(), followUps.load(), versions.load()];
        if (!isPluginEnabled("EDaily")) loads.push(loadDays());
        if (!isPluginEnabled("EReminder")) loads.push(loadReminders());
        if (!isPluginEnabled("EMetadata")) loads.push(loadArchive().then(() => {}));
        void Promise.allSettled(loads).then(results => {
            for (const result of results) if (result.status === "rejected") logger.warn("Bir görünüm kaydı yüklenemedi.", result.reason);
        });
    }, []);

    return {
        reports: reports.filter(report => !isHiddenTarget(report)),
        dayStats,
        tasks: taskItems.filter(task => !isHiddenTarget(task)),
        decisions: decisionItems.filter(decision => !isHiddenTarget(decision)),
        tracking: tracking.filter(item => !isHiddenTarget(item)),
        reminders: reminders.filter(reminder => !isHiddenTarget({ jump: reminder.jump, userId: reminder.authorId })),
        files: files.filter(file => !isHiddenTarget({ ...file, userId: file.recipientId })),
        fileVersions
    };
}
