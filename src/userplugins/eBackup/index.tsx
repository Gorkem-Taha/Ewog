import "./style.css";

import * as DataStore from "@api/DataStore";
import { PlainSettings, Settings } from "@api/Settings";
import { Button } from "@components/Button";
import { DAYS_KEY } from "@userplugins/eDaily/store";
import { exportHistoryData, readHistory, restoreHistory } from "@userplugins/eInbox/historyBackup";
import { REPORTS_KEY } from "@userplugins/eInbox/store";
import { ARCHIVE_KEY } from "@userplugins/eMetadata/store";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { isObject } from "@utils/misc";
import definePlugin from "@utils/types";
import { chooseFile, saveFile } from "@utils/web";
import { Alerts, moment, showToast } from "@webpack/common";

import { exportWorkflows, prepareWorkflows } from "./workflows";

const logger = new Logger("EBackup");

const PLUGINS = [
    "EInbox", "EMention", "ERadar", "EVoiceTime", "EFocus", "EProfileHistory", "EDaily",
    "EWatchlist", "ETurkish", "EBackup", "ESablon", "EMetadata", "EGonderim",
    "EBirlesikArama", "EBildirimKurallari", "EKisiNotlari", "EIzinOnizleme", "EOtomatikYedek", "EKullaniciOzeti",
    "EDock", "EDmUi", "EKullaniciAdi", "EEtkinlikIkonu", "EYayinIzleyiciler", "EEtkinlikPaylas",
    "ESesGosterge", "EUstBar", "ESohbetUi", "EKanalUi", "EUyeUi", "ESpotlight", "ETemaPaleti", "EMuzikKontrol",
    "ESesKisiHafizasi", "EArkaPlan", "ESesTakip", "EKonuZamanDamgasi", "ESesKayit", "ERolDegisimleri",
    "EPlatformIkon", "EMesajKayit", "EGelistirilmisRol", "ESunucuBotlari", "ESesGunlugu", "ELiteMod", "EPerformans", "EGuncelleme", "EGizliKanallar", "EMedyaKaydet", "EPhoenixAraclari"
];
const isHistoryKey = (key: IDBValidKey) => key === REPORTS_KEY || key === DAYS_KEY || key === ARCHIVE_KEY;
const ownsKey = (key: IDBValidKey) => typeof key === "string" && PLUGINS.some(name => key.startsWith(`${name}_`));

interface Backup {
    app: "ewog-backup";
    version: 1;
    createdAt: number;
    settings: Record<string, unknown>;
    data: Record<string, unknown>;
    workflows?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value);

function isBackup(value: unknown): value is Backup {
    return isRecord(value) && value.app === "ewog-backup" && value.version === 1 && isRecord(value.settings) && isRecord(value.data);
}

export async function createBackup() {
    const keys = (await DataStore.keys()).filter(key => ownsKey(key) && !isHistoryKey(key));
    const values = await DataStore.getMany(keys);
    const [history, workflows] = await Promise.all([exportHistoryData(), exportWorkflows()]);
    return {
        app: "ewog-backup",
        version: 1,
        createdAt: Date.now(),
        settings: Object.fromEntries(PLUGINS.filter(name => PlainSettings.plugins[name]).map(name => [name, PlainSettings.plugins[name]])),
        data: { ...Object.fromEntries(keys.map((key, i) => [String(key), values[i]])), ...history },
        workflows
    } satisfies Backup;
}

async function exportBackup() {
    const backup = await createBackup();
    const { data: history } = backup;
    saveFile(new File([JSON.stringify(backup)], `ewog-yedek-${moment().format("YYYY-MM-DD-HHmm")}.json`, { type: "application/json" }));
    showToast({ text: `${history[REPORTS_KEY].length} rapor, ${Object.keys(history[DAYS_KEY]).length} günlük kayıt ve eklenti verileri yedeklendi.`, variant: "success" });
}

async function restore(backup: Backup) {
    const history = readHistory(backup.data);
    const restoreWorkflows = prepareWorkflows(backup.workflows);
    const entries = Object.entries(backup.data).filter(([key]) => ownsKey(key) && !isHistoryKey(key));
    await restoreHistory(history);
    await restoreWorkflows();
    await DataStore.setMany(entries);
    for (const [name, value] of Object.entries(backup.settings)) {
        if (PLUGINS.includes(name) && isRecord(value)) Settings.plugins[name] = { ...Settings.plugins[name], ...value };
    }
    location.reload();
}

async function importBackup() {
    const file = await chooseFile("application/json");
    if (!file) return;

    let backup: unknown;
    try {
        backup = JSON.parse(await file.text());
    } catch (e) {
        logger.warn("Yedek dosyası okunamadı.", e);
    }
    confirmRestoreBackup(backup);
}

export function confirmRestoreBackup(backup: unknown) {
    if (!isBackup(backup)) {
        showToast({ text: "Bu dosya bir Ewog yedeği değil.", variant: "critical" });
        return;
    }

    const valid = backup;
    Alerts.show({
        title: "Yedek geri yüklensin mi?",
        body: `${moment(valid.createdAt).format("D MMMM YYYY HH:mm")} tarihli yedek yüklenecek. Raporlar, günlük istatistikler ve iş akışı kayıtları mevcut verilerle birleştirilir. Yedekteki diğer veriler ve ayarlar geri yüklenir, ardından Ewog yenilenir.`,
        confirmText: "Geri yükle",
        cancelText: "Vazgeç",
        onConfirm: () => restore(valid).catch(error => {
            logger.warn("Yedek geri yüklenemedi.", error);
            showToast({ text: "Yedek geri yüklenemedi.", variant: "critical" });
        })
    });
}

function BackupPanel() {
    return (
        <div className="vc-ebackup-buttons">
            <Button onClick={() => exportBackup().catch(error => {
                logger.warn("Yedek alınamadı.", error);
                showToast({ text: "Yedek alınamadı.", variant: "critical" });
            })}>Yedek al</Button>
            <Button variant="secondary" onClick={importBackup}>Yedekten geri yükle</Button>
        </div>
    );
}

export default definePlugin({
    name: "EBackup",
    description: "Ewog eklentilerinin raporlarını, istatistiklerini ve ayarlarını tek bir dosyaya yedekler ve geri yükler.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    settingsAboutComponent: BackupPanel
});
