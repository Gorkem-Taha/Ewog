import { isPluginEnabled } from "@api/PluginManager";
import { loadDays, useDaily } from "@userplugins/eDaily/store";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { loadArchive, useArchive } from "@userplugins/eMetadata/store";
import { Logger } from "@utils/Logger";
import { useEffect } from "@webpack/common";

import { loadInbox, useInbox } from "./store";

const logger = new Logger("EInbox");

export function useWorkspace() {
    const reports = useInbox(s => s.reports);
    const dayStats = useDaily(s => s.days);
    const files = useArchive(s => s.files);
    useConcealKey();

    useEffect(() => {
        const loads = [loadInbox()];
        if (!isPluginEnabled("EDaily")) loads.push(loadDays());
        if (!isPluginEnabled("EMetadata")) loads.push(loadArchive().then(() => {}));
        void Promise.allSettled(loads).then(results => {
            for (const result of results) if (result.status === "rejected") logger.warn("Bir görünüm kaydı yüklenemedi.", result.reason);
        });
    }, []);

    return {
        reports: reports.filter(report => !isHiddenTarget(report)),
        dayStats,
        files: files.filter(file => !isHiddenTarget({ ...file, userId: file.recipientId }))
    };
}
