import "@userplugins/eInbox/details.css";

import * as DataStore from "@api/DataStore";
import { type FaultPhase, getPluginFaults } from "@api/PluginHealth";
import { isPluginEnabled, plugins } from "@api/PluginManager";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { PENDING_KEY, type PendingNotice, settings as notificationSettings } from "@userplugins/eBildirimKurallari/rules";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { isProtectedTarget, useConcealKey } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { moment, useEffect, useState } from "@webpack/common";

import { PluginMeta } from "~plugins";

const PHASES: Record<FaultPhase, string> = {
    start: "Başlatma",
    stop: "Durdurma",
    event: "Olay işleme",
    command: "Komut kaydı",
    patch: "Discord arayüz yaması",
    runtime: "Çalışma"
};

type BackupStatus = Awaited<ReturnType<typeof import("@userplugins/eOtomatikYedek.desktop/native").status>>;

function StatusView() {
    const [refresh, setRefresh] = useState(0);
    const [backup, setBackup] = useState<BackupStatus>();
    const [backupError, setBackupError] = useState(false);
    const [notices, setNotices] = useState<PendingNotice[]>();
    const [noticeError, setNoticeError] = useState(false);
    const [loading, setLoading] = useState(true);
    const [updated, setUpdated] = useState(0);
    const [showAll, setShowAll] = useState(false);
    useConcealKey();

    useEffect(() => {
        let current = true;
        async function read() {
            const helper = !IS_WEB ? EwogNative.pluginHelpers.EOtomatikYedek : undefined;
            const [backupRead, noticeRead] = await Promise.allSettled([
                helper?.status() ?? Promise.resolve(undefined),
                DataStore.get<PendingNotice[]>(PENDING_KEY)
            ]);
            if (!current) return;
            setBackupError(backupRead.status === "rejected");
            setBackup(backupRead.status === "fulfilled" ? backupRead.value : undefined);
            setNoticeError(noticeRead.status === "rejected");
            setNotices(noticeRead.status === "fulfilled" ? noticeRead.value ?? [] : undefined);
            setUpdated(Date.now());
            setLoading(false);
        }
        const update = () => void read();
        update();
        const timer = setInterval(update, 15_000);
        return () => { current = false; clearInterval(timer); };
    }, [refresh]);

    const automaticBackup = !IS_WEB && isPluginEnabled("EOtomatikYedek");
    const digest = isPluginEnabled("EBildirimKurallari");
    const privatePlugins = Object.values(plugins).filter(plugin => PluginMeta[plugin.name]?.userPlugin);
    const active = privatePlugins.filter(plugin => isPluginEnabled(plugin.name));
    const enabledButStopped = active.filter(plugin => !plugin.started);
    const faults = getPluginFaults().filter(fault => Object.hasOwn(plugins, fault.plugin) && (showAll || PluginMeta[fault.plugin]?.userPlugin));
    const pending = notices?.filter(notice => !isProtectedTarget(notice)).length;
    const backupLabel = backup?.lastBackup ? moment(backup.lastBackup).locale("tr").format("D MMM YYYY HH:mm") : "Henüz yok";
    const schedule = digest ? `Özet saati ${String(notificationSettings.store.hour).padStart(2, "0")}:00` : "Bildirim kuralları kapalı";
    const backupDetail = loading ? "Durum okunuyor" : IS_WEB ? "Masaüstüne özel" : backupError ? "Yedek durumu alınamadı" :
        !automaticBackup ? "Otomatik yedekleme kapalı" : !backup?.directory ? "Klasör seçilmesi gerekiyor" :
            !backup.unlocked ? "Yedek parolası gerekiyor" : "Otomatik yedekleme hazır";

    return (
        <WorkPane title="Ewog durum ekranı" icon="◉" color="#487d76" count={1} empty=""
            controls={<>
                <Button size="small" variant="secondary" disabled={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>Yenile</Button>
                {updated ? <small>Son kontrol {moment(updated).format("HH:mm:ss")}</small> : null}
            </>}>
            <div className="vc-einbox-details-grid">
                <div className="vc-einbox-details-card"><small>Son şifreli yedek</small><strong>{backupLabel}</strong><small>{backupDetail}</small></div>
                <div className="vc-einbox-details-card"><small>Özeti bekleyen bildirim</small><strong>{noticeError ? "Alınamadı" : pending ?? "…"}</strong><small>{schedule}</small></div>
                <div className="vc-einbox-details-card"><small>Özel eklentiler</small><strong>{active.length}/{privatePlugins.length} açık</strong><small>{enabledButStopped.length} açık eklenti başlamadı</small></div>
            </div>
            <section className="vc-einbox-detail-section">
                <div className="vc-einbox-detail-bar">
                    <h3>Bu oturumdaki eklenti hataları</h3>
                    <Button size="small" variant="secondary" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Özel eklentiler" : "Tüm eklentiler"}</Button>
                </div>
                {faults.length ? faults.map(fault => (
                    <WorkRow key={`${fault.plugin}/${fault.phase}`} title={fault.plugin}
                        meta={`${PHASES[fault.phase]} · ${fault.count} olay · Son ${moment(fault.last).format("HH:mm:ss")}`} />
                )) : <p>Bu kapsamda hata kaydedilmedi.</p>}
            </section>
            {enabledButStopped.length ? <section className="vc-einbox-detail-section">
                <h3>Başlamayan eklentiler</h3>
                {enabledButStopped.map(plugin => <WorkRow key={plugin.name} title={plugin.name} />)}
            </section> : null}
        </WorkPane>
    );
}

export const StatusPane = ErrorBoundary.wrap(StatusView);

export default definePlugin({
    name: "EDurum",
    description: "Son şifreli yedeği, bekleyen bildirimleri ve oturumdaki eklenti hatalarını EInbox'ta gösterir.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    dependencies: ["EInbox"]
});
