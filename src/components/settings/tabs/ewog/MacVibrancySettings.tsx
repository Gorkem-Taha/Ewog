import { t, useEwogLanguage } from "@api/EwogI18n";
import { useSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import { IS_MAC } from "@utils/constants";
import { Margins } from "@utils/margins";
import { identity } from "@utils/misc";
import { Select } from "@webpack/common";

export function MacOSVibrancySettings() {
    const lang = useEwogLanguage();
    const settings = useSettings(["macosVibrancyStyle"]);

    if (!IS_MAC || IS_WEB) return null;

    return (
        <ErrorBoundary noop>
            <Heading className={Margins.bottom8}>
                {t("MacOS Window vibrancy style (requires restart)", "macOS Pencere saydamlık stili (yeniden başlatma gerekir)", lang)}
            </Heading>
            <Select
                className={Margins.bottom20}
                placeholder={t("Window vibrancy style", "Pencere saydamlık stili", lang)}
                options={[
                    // Sorted from most opaque to most transparent
                    {
                        label: t("No vibrancy", "Saydamlık yok", lang), value: undefined
                    },
                    {
                        label: t("Under Page (window tinting)", "Sayfa Altı (pencere tonlaması)", lang),
                        value: "under-page"
                    },
                    {
                        label: t("Content", "İçerik", lang),
                        value: "content"
                    },
                    {
                        label: t("Window", "Pencere", lang),
                        value: "window"
                    },
                    {
                        label: t("Selection", "Seçim", lang),
                        value: "selection"
                    },
                    {
                        label: t("Titlebar", "Başlık Çubuğu", lang),
                        value: "titlebar"
                    },
                    {
                        label: t("Header", "Üst Bilgi", lang),
                        value: "header"
                    },
                    {
                        label: t("Sidebar", "Kenar Çubuğu", lang),
                        value: "sidebar"
                    },
                    {
                        label: t("Tooltip", "İpucu Balonu", lang),
                        value: "tooltip"
                    },
                    {
                        label: t("Menu", "Menü", lang),
                        value: "menu"
                    },
                    {
                        label: t("Popover", "Açılır Pencere", lang),
                        value: "popover"
                    },
                    {
                        label: t("Fullscreen UI (transparent but slightly muted)", "Tam Ekran Arayüzü (saydam ama hafif soluk)", lang),
                        value: "fullscreen-ui"
                    },
                    {
                        label: t("HUD (Most transparent)", "HUD (En saydam)", lang),
                        value: "hud"
                    },
                ]}
                select={v => settings.macosVibrancyStyle = v}
                isSelected={v => settings.macosVibrancyStyle === v}
                serialize={identity}
            />
        </ErrorBoundary>
    );
}
