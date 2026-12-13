import { t, useEwogLanguage } from "@api/EwogI18n";
import { openNotificationLogModal } from "@api/Notifications/notificationLog";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { ErrorCard } from "@components/ErrorCard";
import { Flex } from "@components/Flex";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import type { RenderModalProps } from "@ewog/discord-types";
import { Margins } from "@utils/margins";
import { identity } from "@utils/misc";
import { Modal, openModal, Select, Slider } from "@webpack/common";

export function NotificationSection() {
    const lang = useEwogLanguage();

    return (
        <section className={Margins.top16}>
            <Heading className={Margins.bottom8}>{t("Notifications", "Bildirimler", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>
                {t(
                    "Settings for Notifications sent by Ewog. This does NOT include Discord notifications (messages, etc)",
                    "Ewog tarafından gönderilen bildirimlerin ayarları. Buna Discord bildirimleri (mesajlar vb.) dahil değildir.",
                    lang
                )}
            </Paragraph>
            <Flex>
                <Button onClick={openNotificationSettingsModal}>
                    {t("Notification Settings", "Bildirim Ayarları", lang)}
                </Button>
                <Button onClick={openNotificationLogModal}>
                    {t("View Notification Log", "Bildirim Günlüğünü Görüntüle", lang)}
                </Button>
            </Flex>
        </section>
    );
}

function NotificationSettingsModal(props: RenderModalProps) {
    const lang = useEwogLanguage();

    return (
        <Modal
            {...props}
            size="lg"
            title={t("Notification Settings", "Bildirim Ayarları", lang)}
        >
            <NotificationSettings />
        </Modal>
    );
}

export function openNotificationSettingsModal() {
    openModal(props => <NotificationSettingsModal {...props} />);
}

function NotificationSettings() {
    const lang = useEwogLanguage();
    const settings = useSettings(["notifications.*"]).notifications;
    const secondSuffix = t("s", "sn", lang);

    return (
        <>
            <Heading className={Margins.bottom8}>{t("Notification Style", "Bildirim Stili", lang)}</Heading>
            {settings.useNative !== "never" && Notification?.permission === "denied" && (
                <ErrorCard style={{ padding: "1em" }} className={Margins.bottom8}>
                    <Heading className={Margins.bottom8}>
                        {t("Desktop Notification Permission denied", "Masaüstü Bildirim İzni Reddedildi", lang)}
                    </Heading>
                    <Paragraph>
                        {t(
                            "You have denied Notification Permissions. Thus, Desktop notifications will not work!",
                            "Bildirim izinlerini reddettin. Bu nedenle masaüstü bildirimleri çalışmayacaktır!",
                            lang
                        )}
                    </Paragraph>
                </ErrorCard>
            )}
            <Paragraph className={Margins.bottom8}>
                {t(
                    "Some plugins may show you notifications. These come in two styles:",
                    "Bazı eklentiler sana bildirim gösterebilir. Bu bildirimler iki stilde gelir:",
                    lang
                )}
                <ul>
                    <li>
                        <strong>{t("Ewog Notifications", "Ewog Bildirimleri", lang)}</strong>
                        {t(": These are in-app notifications", ": Uygulama içi bildirimlerdir", lang)}
                    </li>
                    <li>
                        <strong>{t("Desktop Notifications", "Masaüstü Bildirimleri", lang)}</strong>
                        {t(": Native Desktop notifications (like when you get a ping)", ": Yerel masaüstü bildirimleridir (etiketlendiğinde gelenler gibi)", lang)}
                    </li>
                </ul>
            </Paragraph>
            <Select
                placeholder={t("Notification Style", "Bildirim Stili", lang)}
                options={[
                    {
                        label: t(
                            "Only use Desktop notifications when Discord is not focused",
                            "Masaüstü bildirimlerini yalnızca Discord odakta değilken kullan",
                            lang
                        ),
                        value: "not-focused",
                        default: true
                    },
                    {
                        label: t("Always use Desktop notifications", "Her zaman masaüstü bildirimlerini kullan", lang),
                        value: "always"
                    },
                    {
                        label: t("Always use Ewog notifications", "Her zaman Ewog bildirimlerini kullan", lang),
                        value: "never"
                    },
                ] satisfies Array<{ label: string; value: typeof settings["useNative"]; default?: boolean; }>}
                closeOnSelect={true}
                select={v => settings.useNative = v}
                isSelected={v => v === settings.useNative}
                serialize={identity}
            />

            <Heading className={Margins.top16 + " " + Margins.bottom8}>{t("Notification Position", "Bildirim Konumu", lang)}</Heading>
            <Select
                isDisabled={settings.useNative === "always"}
                placeholder={t("Notification Position", "Bildirim Konumu", lang)}
                options={[
                    { label: t("Bottom Right", "Sağ Alt", lang), value: "bottom-right", default: true },
                    { label: t("Top Right", "Sağ Üst", lang), value: "top-right" },
                ] satisfies Array<{ label: string; value: typeof settings["position"]; default?: boolean; }>}
                select={v => settings.position = v}
                isSelected={v => v === settings.position}
                serialize={identity}
            />

            <Heading className={Margins.top16 + " " + Margins.bottom8}>{t("Missed Notification Count", "Kaçırılan Bildirim Sayısı", lang)}</Heading>
            <FormSwitch
                title={t(
                    "When refocusing discord a notification will popup with how you missed",
                    "Discord'a geri döndüğünde kaçırdığın bildirim sayısını gösteren bir bildirim açılır",
                    lang
                )}
                value={settings.missed}
                onChange={(v: boolean) => settings.missed = v}
            />

            <Heading className={Margins.top16 + " " + Margins.bottom8}>{t("Notification Timeout", "Bildirim Süresi", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t("Set to 0s to never automatically time out", "Otomatik kapanmaması için 0sn olarak ayarla", lang)}
            </Paragraph>
            <Slider
                disabled={settings.useNative === "always"}
                markers={[0, 1000, 2500, 5000, 10_000, 20_000]}
                minValue={0}
                maxValue={20_000}
                initialValue={settings.timeout}
                onValueChange={v => settings.timeout = v}
                onValueRender={v => (v / 1000).toFixed(2) + secondSuffix}
                onMarkerRender={v => (v / 1000) + secondSuffix}
                stickToMarkers={false}
            />

            <Heading className={Margins.top16 + " " + Margins.bottom8}>{t("Notification Log Limit", "Bildirim Günlüğü Limiti", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "The amount of notifications to save in the log until old ones are removed. Set to ",
                    "Eskiler silinmeden önce günlükte saklanacak bildirim sayısı. Bildirim günlüğünü kapatmak için ",
                    lang
                )}
                <code>0</code>
                {t(
                    " to disable Notification log and ",
                    ", eski bildirimlerin hiç silinmemesi için ",
                    lang
                )}
                <code>∞</code>
                {t(
                    " to never automatically remove old Notifications",
                    " olarak ayarla.",
                    lang
                )}
            </Paragraph>
            <Slider
                markers={[0, 25, 50, 75, 100, 200]}
                minValue={0}
                maxValue={200}
                stickToMarkers={true}
                initialValue={settings.logLimit}
                onValueChange={v => settings.logLimit = v}
                onValueRender={v => v === 200 ? "∞" : v}
                onMarkerRender={v => v === 200 ? "∞" : v}
            />
        </>
    );
}
