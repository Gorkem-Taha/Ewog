import { notePluginFault } from "@api/PluginHealth";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { confirmRestoreBackup, createBackup } from "@userplugins/eBackup";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { chooseFile } from "@utils/web";
import { moment, showToast, TextInput, useEffect, useState } from "@webpack/common";

const logger = new Logger("EOtomatikYedek");
const Native = EwogNative.pluginHelpers.EOtomatikYedek as PluginNative<typeof import("./native")>;
type BackupStatus = Awaited<ReturnType<typeof Native.status>>;

const settings = definePluginSettings({
    hours: {
        type: OptionType.SELECT,
        description: "Otomatik yedekleme aralığı.",
        options: [
            { label: "6 saat", value: 6 },
            { label: "12 saat", value: 12 },
            { label: "24 saat", value: 24, default: true },
            { label: "7 gün", value: 168 }
        ]
    }
});

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;

function runBackup(manual = false) {
    return running ??= (async () => {
        const status = await Native.status();
        if (!status.directory || !status.unlocked) {
            if (manual) showToast({ text: "Yedek klasörü ve parola gerekiyor.", variant: "critical" });
            return;
        }
        if (!manual && status.lastBackup && Date.now() - status.lastBackup < settings.store.hours * 3_600_000) return;
        const data = await createBackup();
        const result = await Native.writeBackup(JSON.stringify(data));
        if (!result.ok) throw new Error(result.error);
        if (manual) showToast({ text: "Şifreli yedek kaydedildi.", variant: "success" });
    })().catch(error => {
        notePluginFault("EOtomatikYedek", "runtime");
        logger.warn("Otomatik yedek alınamadı.", error);
        if (manual) showToast({ text: error instanceof Error ? error.message : "Yedek alınamadı.", variant: "critical" });
    }).finally(() => { running = undefined; });
}

function BackupSettings() {
    const [status, setStatus] = useState<BackupStatus>();
    const [secret, setSecret] = useState("");
    const [restoreSecret, setRestoreSecret] = useState("");
    const [remember, setRemember] = useState(false);
    const [busy, setBusy] = useState(false);

    async function refresh() {
        const value = await Native.status();
        setStatus(value);
    }

    useEffect(() => {
        void refresh().catch(error => logger.warn("Yedek durumu alınamadı.", error));
        const update = setInterval(() => void refresh().catch(error => logger.warn("Yedek durumu alınamadı.", error)), 60_000);
        return () => clearInterval(update);
    }, []);

    async function action(work: () => Promise<void>) {
        if (busy) return;
        setBusy(true);
        try {
            await work();
            await refresh();
        } catch (error) {
            logger.warn("Yedek işlemi tamamlanamadı.", error);
            showToast({ text: error instanceof Error ? error.message : "Yedek işlemi tamamlanamadı.", variant: "critical" });
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="vc-einbox-work-row">
            <strong>Şifreli otomatik yedek</strong>
            <small>{status?.directory ?? "Yedek klasörü seçilmedi"}</small>
            <small>Son başarılı yedek {status?.lastBackup ? moment(status.lastBackup).format("D MMM YYYY HH:mm") : "henüz yok"}</small>
            <Button size="small" variant="secondary" disabled={busy} onClick={() => action(async () => { await Native.chooseDirectory(); })}>Klasör seç</Button>
            <label htmlFor="vc-eotomatikyedek-parola">Yedek parolası</label>
            <TextInput id="vc-eotomatikyedek-parola" type="password" value={secret} onChange={setSecret} maxLength={256} placeholder="En az 8 karakter" />
            {status?.rememberAvailable ? <label>
                <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /> İşletim sisteminin güvenli deposunda parolayı hatırla
            </label> : <small>Güvenli parola deposu kullanılamıyor. Parola bu oturum boyunca geçerli.</small>}
            <div className="vc-einbox-work-actions">
                <Button size="small" disabled={busy || secret.length < 8} onClick={() => action(async () => {
                    if (!await Native.unlock(secret, remember)) throw new Error("Yedek parolası ayarlanamadı.");
                    setSecret("");
                    await runBackup();
                })}>{status?.unlocked ? "Parolayı değiştir" : "Yedeklemeyi aç"}</Button>
                {status?.unlocked || status?.remembered ? <Button size="small" variant="secondary" disabled={busy} onClick={() => action(async () => {
                    if (!await Native.forgetPassword()) throw new Error("Parola kaldırılamadı.");
                })}>Yedeklemeyi kilitle</Button> : null}
                <Button size="small" variant="secondary" disabled={busy || !status?.directory || !status.unlocked} onClick={() => action(() => runBackup(true))}>Şimdi yedekle</Button>
            </div>
            <strong>Şifreli yedekten geri yükle</strong>
            <label htmlFor="vc-eotomatikyedek-geri-parola">Seçilecek dosyanın parolası</label>
            <TextInput id="vc-eotomatikyedek-geri-parola" type="password" value={restoreSecret} onChange={setRestoreSecret} maxLength={256} />
            <Button size="small" variant="secondary" disabled={busy || restoreSecret.length < 8} onClick={() => action(async () => {
                const file = await chooseFile(".ewogbak");
                if (!file) return;
                if (file.size > 128 * 1024 * 1024 + 128) throw new Error("Yedek dosyası çok büyük.");
                const decoded = await Native.openBackup(new Uint8Array(await file.arrayBuffer()), restoreSecret);
                if (!decoded.ok || !decoded.json) throw new Error(decoded.error ?? "Yedek açılamadı.");
                setRestoreSecret("");
                confirmRestoreBackup(JSON.parse(decoded.json));
            })}>Yedek dosyasını seç</Button>
        </div>
    );
}

export default definePlugin({
    name: "EOtomatikYedek",
    description: "Ewog yedeklerini yerel bir klasöre parola korumalı ve zamanlanmış kopyalar olarak yazar.",
    authors: [EwogDevs.OWog],
    tags: ["Privacy", "Utility"],
    settings,
    settingsAboutComponent: BackupSettings,
    start() {
        timer = setInterval(() => runBackup(), 60_000);
        void runBackup();
    },
    stop() {
        clearInterval(timer);
    }
});
