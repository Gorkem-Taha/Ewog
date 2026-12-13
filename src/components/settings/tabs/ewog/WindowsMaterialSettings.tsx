import { t, useEwogLanguage } from "@api/EwogI18n";
import { useSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import { Margins } from "@components/margins";
import { Paragraph } from "@components/Paragraph";
import { IS_WINDOWS } from "@utils/constants";
import { Select } from "@webpack/common";

export function WindowsMaterialSettings() {
    const lang = useEwogLanguage();
    const settings = useSettings(["windowsMaterial"]);

    if (!IS_WINDOWS || IS_WEB || !EwogNative.native.supportsWindowsMaterial()) return null;

    return (
        <ErrorBoundary noop>
            <Heading className={Margins.bottom8}>{t("Background Material", "Arka Plan Materyali", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>
                {t(
                    "Windows transparent background effects. You need a theme that supports transparency or this will do nothing. A restart is required after changing this setting.",
                    "Windows saydam arka plan efektleri. Saydamlık destekleyen bir tema gerekir, aksi halde etkisi olmaz. Bu ayarı değiştirdikten sonra yeniden başlatma gerekir.",
                    lang
                )}
            </Paragraph>

            <Select
                placeholder={t("None", "Yok", lang)}
                options={[
                    {
                        label: t("None", "Yok", lang),
                        value: "none",
                        default: true
                    },
                    {
                        label: t(
                            "Mica (incorporates system theme + desktop wallpaper to paint the background)",
                            "Mica (arka planı boyamak için sistem temasını ve masaüstü duvar kağıdını kullanır)",
                            lang
                        ),
                        value: "mica"
                    },
                    {
                        label: t(
                            "Tabbed (variant of Mica with stronger background tinting)",
                            "Tabbed (daha güçlü arka plan tonlamasına sahip Mica çeşidi)",
                            lang
                        ),
                        value: "tabbed"
                    },
                    {
                        label: t(
                            "Acrylic (blurs the window behind Ewog for a translucent background)",
                            "Acrylic (yarı saydam arka plan için Ewog arkasındaki pencereyi bulanıklaştırır)",
                            lang
                        ),
                        value: "acrylic"
                    }
                ]}
                closeOnSelect={true}
                select={v => (settings.windowsMaterial = v)}
                isSelected={v => v === settings.windowsMaterial}
                serialize={s => s}
            />
        </ErrorBoundary>
    );
}
