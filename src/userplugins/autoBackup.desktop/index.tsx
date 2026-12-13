import { t, useEwogLanguage } from "@api/EwogI18n";
import { notePluginFault } from "@api/PluginHealth";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { confirmRestoreBackup, createBackup } from "@userplugins/settingsBackup";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { chooseFile } from "@utils/web";
import { moment, showToast, TextInput, useEffect, useState } from "@webpack/common";

const logger = new Logger("AutoBackup");
const Native = EwogNative.pluginHelpers.AutoBackup as PluginNative<typeof import("./native")>;
type BackupStatus = Awaited<ReturnType<typeof Native.status>>;

const settings = definePluginSettings({
    hours: {
        type: OptionType.SELECT,
        description: "Automatic backup interval.",
        options: [
            { label: "Every 6 hours", value: 6 },
            { label: "Every 12 hours", value: 12 },
            { label: "Every 24 hours", value: 24, default: true },
            { label: "Every 7 days", value: 168 }
        ]
    }
});

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;

function runBackup(manual = false) {
    return running ??= (async () => {
        const status = await Native.status();
        if (!status.directory || !status.unlocked) {
            if (manual) showToast({ text: t("A backup folder and password are required.", "Yedek klasörü ve parola gerekiyor."), variant: "critical" });
            return;
        }
        if (!manual && status.lastBackup && Date.now() - status.lastBackup < settings.store.hours * 3_600_000) return;
        const data = await createBackup();
        const result = await Native.writeBackup(JSON.stringify(data));
        if (!result.ok) throw new Error(result.error);
        if (manual) showToast({ text: t("Encrypted backup saved.", "Şifreli yedek kaydedildi."), variant: "success" });
    })().catch(error => {
        notePluginFault("AutoBackup", "runtime");
        logger.warn("Automatic backup failed.", error);
        if (manual) showToast({ text: error instanceof Error ? error.message : t("Backup failed.", "Yedek alınamadı."), variant: "critical" });
    }).finally(() => { running = undefined; });
}

function BackupSettings() {
    const lang = useEwogLanguage();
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
        void refresh().catch(error => logger.warn("Failed to read backup status.", error));
        const update = setInterval(() => void refresh().catch(error => logger.warn("Failed to read backup status.", error)), 60_000);
        return () => clearInterval(update);
    }, []);

    async function action(work: () => Promise<void>) {
        if (busy) return;
        setBusy(true);
        try {
            await work();
            await refresh();
        } catch (error) {
            logger.warn("Backup action failed.", error);
            showToast({
                text: error instanceof Error ? error.message : t("Backup operation failed.", "Yedek işlemi tamamlanamadı.", lang),
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="vc-einbox-work-row">
            <strong>{t("Encrypted automatic backup", "Şifreli otomatik yedek", lang)}</strong>
            <small>{status?.directory ?? t("No backup folder selected", "Yedek klasörü seçilmedi", lang)}</small>
            <small>
                {t("Last successful backup:", "Son başarılı yedek:", lang)}{" "}
                {status?.lastBackup ? moment(status.lastBackup).format("D MMM YYYY HH:mm") : t("none yet", "henüz yok", lang)}
            </small>
            <Button size="small" variant="secondary" disabled={busy} onClick={() => action(async () => { await Native.chooseDirectory(); })}>
                {t("Choose folder", "Klasör seç", lang)}
            </Button>
            <label htmlFor="vc-eotomatikyedek-parola">{t("Backup password", "Yedek parolası", lang)}</label>
            <TextInput
                id="vc-eotomatikyedek-parola"
                type="password"
                value={secret}
                onChange={setSecret}
                maxLength={256}
                placeholder={t("At least 8 characters", "En az 8 karakter", lang)}
            />
            {status?.rememberAvailable ? <label>
                <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />{" "}
                {t("Remember password in the OS secure keychain", "İşletim sisteminin güvenli deposunda parolayı hatırla", lang)}
            </label> : <small>{t("Secure password storage is unavailable. The password applies only to this session.", "Güvenli parola deposu kullanılamıyor. Parola bu oturum boyunca geçerli.", lang)}</small>}
            <div className="vc-einbox-work-actions">
                <Button size="small" disabled={busy || secret.length < 8} onClick={() => action(async () => {
                    if (!await Native.unlock(secret, remember)) throw new Error(t("Could not set backup password.", "Yedek parolası ayarlanamadı.", lang));
                    setSecret("");
                    await runBackup();
                })}>{status?.unlocked ? t("Change password", "Parolayı değiştir", lang) : t("Enable backups", "Yedeklemeyi aç", lang)}</Button>
                {status?.unlocked || status?.remembered ? <Button size="small" variant="secondary" disabled={busy} onClick={() => action(async () => {
                    if (!await Native.forgetPassword()) throw new Error(t("Could not remove password.", "Parola kaldırılamadı.", lang));
                })}>{t("Lock backups", "Yedeklemeyi kilitle", lang)}</Button> : null}
                <Button size="small" variant="secondary" disabled={busy || !status?.directory || !status.unlocked} onClick={() => action(() => runBackup(true))}>
                    {t("Back up now", "Şimdi yedekle", lang)}
                </Button>
            </div>
            <strong>{t("Restore from encrypted backup", "Şifreli yedekten geri yükle", lang)}</strong>
            <label htmlFor="vc-eotomatikyedek-geri-parola">{t("Password for the selected file", "Seçilecek dosyanın parolası", lang)}</label>
            <TextInput id="vc-eotomatikyedek-geri-parola" type="password" value={restoreSecret} onChange={setRestoreSecret} maxLength={256} />
            <Button size="small" variant="secondary" disabled={busy || restoreSecret.length < 8} onClick={() => action(async () => {
                const file = await chooseFile(".ewogbak");
                if (!file) return;
                if (file.size > 128 * 1024 * 1024 + 128) throw new Error(t("Backup file is too large.", "Yedek dosyası çok büyük.", lang));
                const decoded = await Native.openBackup(new Uint8Array(await file.arrayBuffer()), restoreSecret);
                if (!decoded.ok || !decoded.json) throw new Error(decoded.error ?? t("Could not open backup.", "Yedek açılamadı.", lang));
                setRestoreSecret("");
                confirmRestoreBackup(JSON.parse(decoded.json));
            })}>{t("Select backup file", "Yedek dosyasını seç", lang)}</Button>
        </div>
    );
}

export default definePlugin({
    name: "AutoBackup",
    description: "Writes scheduled, password-encrypted backups of your Ewog settings and local data to a local folder.",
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
