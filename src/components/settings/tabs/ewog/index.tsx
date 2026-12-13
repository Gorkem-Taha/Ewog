import "./EwogTab.css";

import { type EwogLanguage, getLocalizedSettingDescription, setEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { openNotificationLogModal } from "@api/Notifications/notificationLog";
import { useSettings } from "@api/Settings";
import { Divider } from "@components/Divider";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { FolderIcon, GithubIcon, LogIcon, PaintbrushIcon, PluginsIcon, RestartIcon } from "@components/Icons";
import { Notice } from "@components/Notice";
import { Paragraph } from "@components/Paragraph";
import { openPluginModal, SettingsTab, wrapTab } from "@components/settings";
import { QuickAction, QuickActionCard } from "@components/settings/QuickAction";
import { openUIElementsModal } from "@components/settings/tabs/plugins/UIElements";
import NoTrack from "@plugins/_core/noTrack";
import SettingsPlugin from "@plugins/_core/settings";
import { gitRemote } from "@shared/ewogUserAgent";
import { IS_WINDOWS } from "@utils/constants";
import { Margins } from "@utils/margins";
import { relaunch } from "@utils/native";
import { promptToRestart } from "@utils/promptToRestart";
import { React, Select } from "@webpack/common";

import { MacOSVibrancySettings } from "./MacVibrancySettings";
import { NotificationSection } from "./NotificationSettings";
import { openPlayground } from "./playground";
import { WindowsMaterialSettings } from "./WindowsMaterialSettings";

type KeysOfType<Object, Type> = {
    [K in keyof Object]: Object[K] extends Type ? K : never;
}[keyof Object];

function Switches() {
    const lang = useEwogLanguage();
    const settings = useSettings(["useQuickCss", "enableReactDevtools", "mainWindowFrameless", "frameless", "nativeTitleBar", "noRoundCorners", "transparent", "winCtrlQ", "disableMinSize"]);
    const { disableAnalytics } = NoTrack.settings.use(["disableAnalytics"]);

    const Switches = [
        {
            key: "useQuickCss",
            title: t("Enable Custom CSS", "Özel CSS'i Etkinleştir", lang),
            description: t("Apply your configured QuickCSS", "Yapılandırdığın QuickCSS stillerini uygula.", lang)
        },
        {
            value: disableAnalytics,
            updateSetting(newValue) {
                NoTrack.settings.store.disableAnalytics = newValue;
            },
            reactKey: "NoTrack::disableAnalytics",
            key: null!,
            title: t("Block Discord Analytics", "Discord Analitiklerini Engelle", lang),
            description: getLocalizedSettingDescription("NoTrack", "disableAnalytics", NoTrack.settings.def.disableAnalytics.description, lang),
            restartRequired: NoTrack.settings.def.disableAnalytics.restartNeeded,
        },
        (!IS_WEB && !IS_DISCORD_DESKTOP || !IS_WINDOWS) && {
            key: "mainWindowFrameless",
            title: t("Disable the Main Window Frame", "Ana Pencere Çerçevesini Kaldır", lang),
            description: t(
                "Remove the native window frame for a cleaner look. You can still move the window by dragging the title bar area.",
                "Daha sade bir görünüm için yerel pencere çerçevesini kaldır. Başlık çubuğu alanını sürükleyerek pencereyi taşımaya devam edebilirsin.",
                lang
            ),
            restartRequired: true,
        },
        !IS_WEB && (!IS_DISCORD_DESKTOP || !IS_WINDOWS
            ? {
                key: "frameless",
                title: t("Disable All Window Frames", "Tüm Pencere Çerçevelerini Kaldır", lang),
                description: t(
                    "Remove the native window frame for a cleaner look. You can still move the window by dragging the title bar area.",
                    "Daha sade bir görünüm için yerel pencere çerçevesini kaldır. Başlık çubuğu alanını sürükleyerek pencereyi taşımaya devam edebilirsin.",
                    lang
                ),
                restartRequired: true,
            }
            : {
                key: "nativeTitleBar",
                title: t(
                    "Use Windows' native title bar instead of Discord's custom one",
                    "Discord'un özel başlık çubuğu yerine yerel Windows başlık çubuğunu kullan",
                    lang
                ),
                description: t(
                    "Replace Discord's custom title bar with the standard Windows title bar. This may improve compatibility with some window management tools.",
                    "Discord'un özel başlık çubuğunu standart Windows başlık çubuğuyla değiştir. Bazı pencere yönetimi araçlarıyla uyumluluğu artırabilir.",
                    lang
                ),
                restartRequired: true,
            }
        ),
        IS_DISCORD_DESKTOP && {
            key: "noRoundCorners",
            title: t("Disable Rounded Window Corners", "Yuvarlatılmış Pencere Köşelerini Kapat", lang),
            description: t(
                "Makes the corners of the Discord window squared instead of rounded.",
                "Discord penceresinin köşelerini yuvarlatılmış yerine keskin (kare) yapar.",
                lang
            ),
            restartRequired: true
        },
        !IS_WEB && {
            key: "transparent",
            title: t("Enable Window Transparency", "Pencere Saydamlığını Etkinleştir", lang),
            description: t(
                "Make the Discord window transparent. A theme that supports transparency is required or this will do nothing.",
                "Discord penceresini saydam yap. Bunun çalışması için saydamlık destekleyen bir tema gerekir, aksi halde etkisi olmaz.",
                lang
            ),
            restartRequired: true,
            warning: IS_WINDOWS
                ? t(
                    "This will stop the window from being resizable and prevents you from snapping the window to screen edges.",
                    "Bu ayar pencerenin yeniden boyutlandırılmasını ve ekran kenarlarına yaslanmasını engeller.",
                    lang
                )
                : t(
                    "This will stop the window from being resizable.",
                    "Bu ayar pencerenin yeniden boyutlandırılmasını engeller.",
                    lang
                ),
        },
        IS_DISCORD_DESKTOP && {
            key: "disableMinSize",
            title: t("Disable Minimum Window Size", "Minimum Pencere Boyutunu Kaldır", lang),
            description: t(
                "Allows you to resize the window to any size, even smaller than Discord's minimum size",
                "Pencereyi Discord'un minimum boyutundan daha küçük boyutlara bile küçültmene izin verir.",
                lang
            ),
            restartRequired: true
        },
        !IS_WEB && IS_WINDOWS && {
            key: "winCtrlQ",
            title: t(
                "Register Ctrl+Q as shortcut to close Discord",
                "Discord'u kapatmak için Ctrl+Q kısayolunu ekle",
                lang
            ),
            description: t(
                "Add Ctrl+Q as a keyboard shortcut to close Discord. This provides an alternative to Alt+F4 for quickly closing the application.",
                "Discord'u hızlıca kapatmak için Alt+F4'e alternatif olarak Ctrl+Q klavye kısayolunu ekler.",
                lang
            ),
            restartRequired: true,
        },
        !IS_WEB && {
            key: "enableReactDevtools",
            title: t("Enable React Developer Tools", "React Geliştirici Araçlarını Etkinleştir", lang),
            description: t(
                "Mainly useful for plugin developers. Ignore this if you don't know what it is",
                "Temel olarak eklenti geliştiricileri içindir. Ne olduğunu bilmiyorsan kapalı bırakabilirsin.",
                lang
            ),
            restartRequired: true
        },
    ] satisfies Array<false | {
        key: KeysOfType<typeof settings, boolean>;
        reactKey?: string;
        title: string;
        description?: string;
        restartRequired?: boolean;
        warning?: string;
        updateSetting?(newValue: boolean): void;
        value?: boolean;
    }>;

    return Switches.map(setting => {
        if (!setting) {
            return null;
        }

        const { reactKey, key, value, title, description, restartRequired, warning, updateSetting = v => (settings[key] = v) } = setting;

        return (
            <FormSwitch
                key={reactKey ?? key}
                title={title}
                description={
                    warning ? (
                        <>
                            {description}
                            <Notice.Warning className={Margins.top8} style={{ width: "100%" }}>
                                {warning}
                            </Notice.Warning>
                        </>
                    ) : (
                        description
                    )
                }
                value={value ?? settings[key]}
                hideBorder
                onChange={v => {
                    updateSetting(v);

                    if (restartRequired) {
                        promptToRestart("relaunch");
                    }
                }}
            />
        );
    });
}

const LANGUAGE_OPTIONS: Array<{ label: string; value: EwogLanguage }> = [
    { label: "English (Default)", value: "en" },
    { label: "Türkçe", value: "tr" }
];

function LanguageSection() {
    const lang = useEwogLanguage();

    return (
        <div className={Margins.bottom20}>
            <Heading>{t("Language", "Dil", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>
                {t(
                    "Choose the display language for Ewog settings, plugins, and custom panels. Changes apply immediately.",
                    "Ewog ayarları, eklentiler ve özel paneller için görüntüleme dilini seç. Değişiklik anında uygulanır.",
                    lang
                )}
            </Paragraph>
            <Select
                options={LANGUAGE_OPTIONS}
                select={(value: EwogLanguage) => setEwogLanguage(value)}
                isSelected={(value: EwogLanguage) => value === lang}
                serialize={(value: EwogLanguage) => value}
                closeOnSelect={true}
            />
        </div>
    );
}

function EwogSettings() {
    const lang = useEwogLanguage();

    return (
        <SettingsTab>
            <LanguageSection />

            <Divider className={Margins.bottom20} />

            <Heading>{t("Quick Actions", "Hızlı İşlemler", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Common actions you might want to perform. These shortcuts give you quick access to frequently used features without navigating through menus.",
                    "Sık kullanılan özelliklere menülerde dolaşmadan tek tıkla ulaşmak için hızlı kısayollar.",
                    lang
                )}
            </Paragraph>

            <QuickActionCard>
                <QuickAction
                    Icon={PluginsIcon}
                    text={t("Top Bar & UI Buttons", "Üst Çubuk ve Arayüz Butonları", lang)}
                    action={openUIElementsModal}
                />
                <QuickAction
                    Icon={LogIcon}
                    text={t("Notification Log", "Bildirim Günlüğü", lang)}
                    action={openNotificationLogModal}
                />
                <QuickAction
                    Icon={PaintbrushIcon}
                    text={t("Edit QuickCSS", "QuickCSS Düzenle", lang)}
                    action={() => EwogNative.quickCss.openEditor()}
                />
                {!IS_WEB && (
                    <QuickAction
                        Icon={RestartIcon}
                        text={t("Relaunch Discord", "Discord'u Yeniden Başlat", lang)}
                        action={relaunch}
                    />
                )}
                {!IS_WEB && (
                    <QuickAction
                        Icon={FolderIcon}
                        text={t("Open Settings Folder", "Ayar Klasörünü Aç", lang)}
                        action={() => EwogNative.settings.openFolder()}
                    />
                )}
                <QuickAction
                    Icon={GithubIcon}
                    text={t("View Source Code", "Kaynak Kodunu Görüntüle", lang)}
                    action={() =>
                        EwogNative.native.openExternal(
                            "https://github.com/" + gitRemote,
                        )
                    }
                />
                {IS_DEV && <QuickAction
                    Icon={PaintbrushIcon}
                    text={t("Open Component Playground", "Bileşen Deneme Alanını Aç", lang)}
                    action={() => openPlayground()}
                />}
            </QuickActionCard>

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>{t("Client Settings", "İstemci Ayarları", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Configure how Ewog behaves and integrates with Discord. These settings affect the Discord client's appearance and behavior.",
                    "Ewog'un Discord ile nasıl bütünleşeceğini ve istemci görünümünü yapılandır.",
                    lang
                )}
            </Paragraph>
            <Notice.Info className={Margins.bottom20} style={{ width: "100%" }}>
                {t(
                    "You can customize where this settings section appears in Discord's settings menu by configuring the ",
                    "Bu ayarlar bölümünün Discord menüsünde nerede görüneceğini ",
                    lang
                )}
                <a
                    role="button"
                    onClick={() => openPluginModal(SettingsPlugin)}
                    style={{ cursor: "pointer", color: "var(--text-link)" }}
                >
                    {t("Settings Plugin", "Ayarlar Eklentisi", lang)}
                </a>
                {t(".", " üzerinden özelleştirebilirsin.", lang)}
            </Notice.Info>

            <Switches />

            <MacOSVibrancySettings />
            <WindowsMaterialSettings />

            <NotificationSection />
        </SettingsTab >
    );
}

export default wrapTab(EwogSettings, "Ewog Settings");
