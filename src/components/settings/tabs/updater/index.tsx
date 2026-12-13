import { t, useEwogLanguage } from "@api/EwogI18n";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { Divider } from "@components/Divider";
import { Flex } from "@components/Flex";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Link } from "@components/Link";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { Margins } from "@utils/margins";
import { useAwaiter } from "@utils/react";
import { getRepo, isNewer, UpdateLogger } from "@utils/updater";
import { React } from "@webpack/common";

import gitHash from "~git-hash";

import { HashLink, Newer, Updatable } from "./Components";

interface CommonProps {
    repo: string;
    repoPending: boolean;
}

function EwogDesktopSection() {
    if (!IS_EWOG_DESKTOP) return null;

    const lang = useEwogLanguage();
    const [isEwogDesktopOutdated] = useAwaiter<boolean>(EwogDesktopNative.app.isOutdated, { fallbackValue: false });

    return (
        <Flex className={Margins.bottom20} flexDirection="column" gap="1em">
            <Card variant="brand">
                <Heading tag="h3" className={Margins.bottom8}>{t("EwogDesktop & Ewog", "EwogDesktop ve Ewog", lang)}</Heading>
                <Paragraph>{t("EwogDesktop and Ewog are two separate things. This updater is for Ewog.", "EwogDesktop ve Ewog iki ayrı uygulamadır. Bu güncelleyici Ewog içindir.", lang)}</Paragraph>
                <Paragraph className={Margins.top8}>
                    {lang === "tr" ? (
                        <>EwogDesktop güncellemeleri için ayrı bildirimler alırsınız. Ayrıca <Link href="https://equibop.org/install">en son sürümü</Link> yükleyerek elle güncelleyebilirsiniz.</>
                    ) : (
                        <>You receive separate popups for EwogDesktop updates. You can also manually update by installing the <Link href="https://equibop.org/install">latest version</Link>.</>
                    )}
                </Paragraph>
            </Card>

            {isEwogDesktopOutdated && (
                <Card variant="warning">
                    <Heading tag="h3" className={Margins.bottom8}>{t("EwogDesktop Outdated", "EwogDesktop Güncel Değil", lang)}</Heading>
                    <Flex flexDirection="column" gap="0.5em">
                        <Paragraph>{t("Your version of EwogDesktop is outdated!", "EwogDesktop sürümünüz güncel değil!", lang)}</Paragraph>
                        <Button variant="link" onClick={() => EwogDesktopNative.app.openUpdater()}>{t("Open EwogDesktop Updater", "EwogDesktop Güncelleyiciyi Aç", lang)}</Button>
                    </Flex>
                </Card>
            )}
        </Flex>
    );
}

function Updater() {
    const lang = useEwogLanguage();
    const settings = useSettings(["autoUpdate", "autoUpdateNotification"]);

    const [repo, err, repoPending] = useAwaiter(getRepo, { fallbackValue: "Loading..." });

    React.useEffect(() => {
        if (err)
            UpdateLogger.error("Failed to retrieve repo", err);
    }, [err]);

    const commonProps: CommonProps = {
        repo,
        repoPending
    };

    return (
        <SettingsTab>
            <EwogDesktopSection />
            <Heading className={Margins.top16}>{t("Update Preferences", "Güncelleme Tercihleri", lang)}</Heading>
            <Paragraph className={Margins.bottom20}>
                {t(
                    "Control how Ewog keeps itself up to date. You can choose to update automatically in the background or be notified when new updates are available.",
                    "Ewog'un kendini nasıl güncel tutacağını yönetin. Arka planda otomatik güncellenmesini veya yeni güncellemeler mevcut olduğunda bildirim almayı seçebilirsiniz.",
                    lang
                )}
            </Paragraph>

            <div className="vc-settings-switches">
                <FormSwitch
                    title={t("Automatically update", "Otomatik güncelle", lang)}
                    description={t(
                        "When enabled, Ewog will automatically download and install updates in the background without asking for confirmation. You'll need to restart Discord to apply the changes.",
                        "Etkinleştirildiğinde Ewog onay istemeden güncellemeleri arka planda otomatik olarak indirir ve kurar. Değişiklikleri uygulamak için Discord'u yeniden başlatmanız gerekir.",
                        lang
                    )}
                    value={settings.autoUpdate}
                    onChange={(v: boolean) => settings.autoUpdate = v}
                    hideBorder
                />
                <FormSwitch
                    title={t("Get notified when an automatic update completes", "Otomatik güncelleme tamamlandığında bildir", lang)}
                    description={t(
                        "Receive a notification when Ewog finishes downloading an update in the background, so you know when to restart Discord.",
                        "Ewog arka planda bir güncellemeyi indirmeyi bitirdiğinde bildirim alın, böylece Discord'u ne zaman yeniden başlatacağınızı bilin.",
                        lang
                    )}
                    value={settings.autoUpdateNotification}
                    onChange={(v: boolean) => settings.autoUpdateNotification = v}
                    disabled={!settings.autoUpdate}
                    hideBorder
                />
            </div>

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>{t("Repository", "Depo", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>
                {t("This is the GitHub repository where Ewog fetches updates from.", "Ewog'un güncellemeleri aldığı GitHub deposudur.", lang)}
            </Paragraph>
            <Paragraph color="text-subtle">
                {repoPending
                    ? t("Loading...", "Yükleniyor...", lang)
                    : err
                        ? t("Failed to retrieve - check console", "Alınamadı - konsolu kontrol edin", lang)
                        : (
                            <Link href={repo}>
                                {repo.split("/").slice(-2).join("/")}
                            </Link>
                        )
                }
                {" "}(<HashLink hash={gitHash} repo={repo} disabled={repoPending} />)
            </Paragraph>

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>{t("Updates", "Güncellemeler", lang)}</Heading>
            {isNewer ? <Newer {...commonProps} /> : <Updatable {...commonProps} />}
        </SettingsTab>
    );
}

export default IS_UPDATER_DISABLED
    ? null
    : wrapTab(Updater, "Updater");
