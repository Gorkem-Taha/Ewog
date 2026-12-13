import "./styles.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { Text } from "@components/Text";
import { Tooltip } from "@webpack/common";

export function StockPluginsCard({ totalStockPlugins, enabledStockPlugins }) {
    const lang = useEwogLanguage();

    return (
        <div className="vc-plugin-stats vc-stockplugins-stats-card">
            <div className="vc-plugin-stats-card-container">
                <div className="vc-plugin-stats-card-section">
                    <Text size="md" weight="semibold">{t("Enabled Plugins", "Etkin Eklentiler", lang)}</Text>
                    <Text size="xl" weight="bold">{enabledStockPlugins}</Text>
                </div>
                <div className="vc-plugin-stats-card-divider"></div>
                <div className="vc-plugin-stats-card-section">
                    <Text size="md" weight="semibold">{t("Total Plugins", "Toplam Eklenti", lang)}</Text>
                    <Text size="xl" weight="bold">{totalStockPlugins}</Text>
                </div>
            </div>
        </div>
    );
}

export function UserPluginsCard({ totalUserPlugins, enabledUserPlugins }) {
    const lang = useEwogLanguage();

    if (totalUserPlugins === 0)
        return (
            <div className="vc-plugin-stats vc-stockplugins-stats-card">
                <div className="vc-plugin-stats-card-container ">
                    <div className="vc-plugin-stats-card-section">
                        <Text size="md" weight="semibold">{t("Total Userplugins", "Toplam Kullanıcı Eklentisi", lang)}</Text>
                        <Tooltip
                            text={
                                <img
                                    src="/assets/ab6835d2922224154ddf.svg"
                                    style={{ width: "40px", height: "40px" }}
                                />
                            }
                        >
                            {tooltipProps => (
                                <span style={{ display: "inline", position: "relative" }}>
                                    <Text size="xl" weight="bold" {...tooltipProps}>
                                        {totalUserPlugins}
                                    </Text>
                                </span>
                            )}
                        </Tooltip>
                    </div>
                </div>
            </div>
        );
    else
        return (
            <div className="vc-plugin-stats vc-stockplugins-stats-card">
                <div className="vc-plugin-stats-card-container">
                    <div className="vc-plugin-stats-card-section">
                        <Text size="md" weight="semibold">{t("Enabled Userplugins", "Etkin Kullanıcı Eklentisi", lang)}</Text>
                        <Text size="xl" weight="bold">{enabledUserPlugins}</Text>
                    </div>
                    <div className="vc-plugin-stats-card-divider"></div>
                    <div className="vc-plugin-stats-card-section">
                        <Text size="md" weight="semibold">{t("Total Userplugins", "Toplam Kullanıcı Eklentisi", lang)}</Text>
                        <Text size="xl" weight="bold">{totalUserPlugins}</Text>
                    </div>
                </div>
            </div>
        );
}
