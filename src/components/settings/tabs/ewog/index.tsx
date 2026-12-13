import "./EwogTab.css";

import { type EwogLanguage, setEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { openNotificationLogModal } from "@api/Notifications/notificationLog";
import { useSettings } from "@api/Settings";
import { Divider } from "@components/Divider";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { FolderIcon, GithubIcon, LogIcon, PaintbrushIcon, RestartIcon } from "@components/Icons";
import { Notice } from "@components/Notice";
import { Paragraph } from "@components/Paragraph";
import { openPluginModal, SettingsTab, wrapTab } from "@components/settings";
import { QuickAction, QuickActionCard } from "@components/settings/QuickAction";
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
    const settings = useSettings(["useQuickCss", "enableReactDevtools", "mainWindowFrameless", "frameless", "nativeTitleBar", "noRoundCorners", "transparent", "winCtrlQ", "disableMinSize"]);
    const { disableAnalytics } = NoTrack.settings.use(["disableAnalytics"]);

    const Switches = [
        {
            key: "useQuickCss",
            title: "Enable Custom CSS",
            description: "Apply your configured QuickCSS"
        },
        {
            value: disableAnalytics,
            updateSetting(newValue) {
                NoTrack.settings.store.disableAnalytics = newValue;
            },
            reactKey: "NoTrack::disableAnalytics",
            key: null!,
            title: "Block Discord Analytics",
            description: NoTrack.settings.def.disableAnalytics.description,
            restartRequired: NoTrack.settings.def.disableAnalytics.restartNeeded,
        },
        (!IS_WEB && !IS_DISCORD_DESKTOP || !IS_WINDOWS) && {
            key: "mainWindowFrameless",
            title: "Disable the Main Window Frame",
            description: "Remove the native window frame for a cleaner look. You can still move the window by dragging the title bar area.",
            restartRequired: true,
        },
        !IS_WEB && (!IS_DISCORD_DESKTOP || !IS_WINDOWS
            ? {
                key: "frameless",
                title: "Disable All Window Frames",
                description: "Remove the native window frame for a cleaner look. You can still move the window by dragging the title bar area.",
                restartRequired: true,
            }
            : {
                key: "nativeTitleBar",
                title: "Use Windows' native title bar instead of Discord's custom one",
                description: "Replace Discord's custom title bar with the standard Windows title bar. This may improve compatibility with some window management tools.",
                restartRequired: true,
            }
        ),
        IS_DISCORD_DESKTOP && {
            key: "noRoundCorners",
            title: "Disable Rounded Window Corners",
            description: "Makes the corners of the Discord window squared instead of rounded.",
            restartRequired: true
        },
        !IS_WEB && {
            key: "transparent",
            title: "Enable Window Transparency",
            description: "Make the Discord window transparent. A theme that supports transparency is required or this will do nothing.",
            restartRequired: true,
            warning: IS_WINDOWS
                ? "This will stop the window from being resizable and prevents you from snapping the window to screen edges."
                : "This will stop the window from being resizable.",
        },
        IS_DISCORD_DESKTOP && {
            key: "disableMinSize",
            title: "Disable Minimum Window Size",
            description: "Allows you to resize the window to any size, even smaller than Discord's minimum size",
            restartRequired: true
        },
        !IS_WEB && IS_WINDOWS && {
            key: "winCtrlQ",
            title: "Register Ctrl+Q as shortcut to close Discord",
            description: "Add Ctrl+Q as a keyboard shortcut to close Discord. This provides an alternative to Alt+F4 for quickly closing the application.",
            restartRequired: true,
        },
        !IS_WEB && {
            key: "enableReactDevtools",
            title: "Enable React Developer Tools",
            description: "Mainly useful for plugin developers. Ignore this if you don't know what it is",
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
                    text="Open Component Playground"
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
