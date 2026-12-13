import { t, useEwogLanguage } from "@api/EwogI18n";
import { downloadSettingsBackup, uploadSettingsBackup } from "@api/SettingsSync/offline";
import { Button } from "@components/Button";
import { Divider } from "@components/Divider";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Notice } from "@components/Notice";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { Margins } from "@utils/margins";

function BackupAndRestoreTab() {
    const lang = useEwogLanguage();

    return (
        <SettingsTab>
            <Heading className={Margins.top16}>{t("Backup & Restore", "Yedekle ve Geri Yükle", lang)}</Heading>
            <Paragraph className={Margins.bottom20}>
                {t(
                    "Import and export your Ewog settings as a JSON file. This allows you to easily transfer your settings to another device, or recover them after reinstalling Ewog or Discord.",
                    "Ewog ayarlarınızı JSON dosyası olarak içe ve dışa aktarın. Bu sayede ayarlarınızı kolayca başka bir cihaza aktarabilir ya da Ewog veya Discord'u yeniden kurduktan sonra geri yükleyebilirsiniz.",
                    lang
                )}
            </Paragraph>

            <Notice.Warning className={Margins.bottom20}>
                {t(
                    "Importing a settings file will overwrite your current settings. Make sure to export a backup first if you want to keep your current configuration.",
                    "Bir ayar dosyasını içe aktarmak mevcut ayarlarınızın üzerine yazar. Mevcut yapılandırmanızı korumak istiyorsanız önce bir yedek dışa aktardığınızdan emin olun.",
                    lang
                )}
            </Notice.Warning>

            <Heading>{t("What's included in a backup", "Yedekte neler yer alır", lang)}</Heading>
            <Paragraph className={Margins.bottom20}>
                • {t("Custom QuickCSS", "Özel QuickCSS", lang)}<br />
                • {t("Theme Links", "Tema Bağlantıları", lang)}<br />
                • {t("Plugin Settings", "Eklenti Ayarları", lang)}<br />
                • {t("DataStore Data", "DataStore Verileri", lang)}
            </Paragraph>

            <Divider className={Margins.bottom20} />

            <Heading>{t("Import Settings", "Ayarları İçe Aktar", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Select a previously exported settings file to restore your configuration. This will replace all your current settings with the ones from the backup.",
                    "Yapılandırmanızı geri yüklemek için daha önce dışa aktarılmış bir ayar dosyası seçin. Bu işlem mevcut tüm ayarlarınızı yedekteki ayarlarla değiştirir.",
                    lang
                )}
            </Paragraph>

            <Flex gap="8px" className={Margins.bottom20} style={{ flexWrap: "wrap" }}>
                <Button
                    onClick={() => uploadSettingsBackup("all")}
                    size="small"
                    variant="secondary"
                >
                    {t("Import All Settings", "Tüm Ayarları İçe Aktar", lang)}
                </Button>
                <Button
                    onClick={() => uploadSettingsBackup("plugins")}
                    size="small"
                >
                    {t("Import Plugins", "Eklentileri İçe Aktar", lang)}
                </Button>
                <Button
                    onClick={() => uploadSettingsBackup("css")}
                    size="small"
                >
                    {t("Import QuickCSS", "QuickCSS İçe Aktar", lang)}
                </Button>
                <Button
                    onClick={() => uploadSettingsBackup("datastore")}
                    size="small"
                >
                    {t("Import DataStore", "DataStore İçe Aktar", lang)}
                </Button>
            </Flex>

            <Divider className={Margins.bottom20} />

            <Heading>{t("Export Settings", "Ayarları Dışa Aktar", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Download your current settings as a backup file. You can export everything at once, or choose to export only specific parts of your configuration.",
                    "Mevcut ayarlarınızı yedek dosyası olarak indirin. Her şeyi tek seferde dışa aktarabilir veya yapılandırmanızın yalnızca belirli bölümlerini seçebilirsiniz.",
                    lang
                )}
            </Paragraph>

            <Flex gap="8px" style={{ flexWrap: "wrap" }}>
                <Button
                    onClick={() => downloadSettingsBackup("all")}
                    size="small"
                    variant="secondary"
                >
                    {t("Export All Settings", "Tüm Ayarları Dışa Aktar", lang)}
                </Button>
                <Button
                    onClick={() => downloadSettingsBackup("plugins")}
                    size="small"
                >
                    {t("Export Plugins", "Eklentileri Dışa Aktar", lang)}
                </Button>
                <Button
                    onClick={() => downloadSettingsBackup("css")}
                    size="small"
                >
                    {t("Export QuickCSS", "QuickCSS Dışa Aktar", lang)}
                </Button>
                <Button
                    onClick={() => downloadSettingsBackup("datastore")}
                    size="small"
                >
                    {t("Export DataStore", "DataStore Dışa Aktar", lang)}
                </Button>
            </Flex>
        </SettingsTab>
    );
}

export default wrapTab(BackupAndRestoreTab, "Backup & Restore");
