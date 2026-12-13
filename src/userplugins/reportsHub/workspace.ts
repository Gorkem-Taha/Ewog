import { isPluginEnabled } from "@api/PluginManager";
import { loadDays, useDaily } from "@userplugins/dailySummary/store";
import { loadArchive, useArchive } from "@userplugins/metadataGuard/store";
import { isHiddenTarget, useConcealKey } from "@userplugins/privacyLock/state";
import { Logger } from "@utils/Logger";
import { useEffect } from "@webpack/common";

import { loadInbox, useInbox } from "./store";

const logger = new Logger("ReportsHub");

export function useWorkspace() {
    const reports = useInbox(s => s.reports);
    const dayStats = useDaily(s => s.days);
    const files = useArchive(s => s.files);
    useConcealKey();

    useEffect(() => {
        const loads = [loadInbox()];
        if (!isPluginEnabled("DailySummary")) loads.push(loadDays());
        if (!isPluginEnabled("MetadataGuard")) loads.push(loadArchive().then(() => {}));
        void Promise.allSettled(loads).then(results => {
            for (const result of results) if (result.status === "rejected") logger.warn("Failed to load a workspace record.", result.reason);
        });
    }, []);

    return {
        reports: reports.filter(report => !isHiddenTarget(report)),
        dayStats,
        files: files.filter(file => !isHiddenTarget({ ...file, userId: file.recipientId }))
    };
}
