import { getEwogLanguage, getLocalizedPluginDescription, getLocalizedPluginTitle, t, useEwogLanguage } from "@api/EwogI18n";
import { showNotice } from "@api/Notices";
import { hasAnyVisibleSettings, isPluginEnabled, pluginRequiresRestart, startDependenciesRecursive, startPlugin, stopPlugin } from "@api/PluginManager";
import { Settings } from "@api/Settings";
import { CogWheel, InfoIcon } from "@components/Icons";
import { AddonCard } from "@components/settings/AddonCard";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { Plugin } from "@utils/types";
import { React, showToast } from "@webpack/common";

import { openPluginModal } from "./PluginModal";
import { confirmDisablePlugin } from "./protectedPlugins";

const logger = new Logger("PluginCard");
const cl = classNameFactory("vc-plugins-");
interface PluginCardProps extends React.HTMLProps<HTMLDivElement> {
    plugin: Plugin;
    disabled?: boolean;
    onRestartNeeded(name: string, key: string): void;
    isNew?: boolean;
    onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
    onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
}

export function PluginCard({ plugin, disabled, onRestartNeeded, onMouseEnter, onMouseLeave, isNew }: PluginCardProps) {
    const lang = useEwogLanguage();
    const settings = Settings.plugins[plugin.name];

    const isEnabled = () => isPluginEnabled(plugin.name);

    function applyToggle(wasEnabled: boolean) {
        // If we're enabling a plugin, make sure all deps are enabled recursively.
        if (!wasEnabled) {
            const { restartNeeded, failures } = startDependenciesRecursive(plugin);

            if (failures.length) {
                logger.error(`Failed to start dependencies for ${plugin.name}: ${failures.join(", ")}`);
                const activeLang = getEwogLanguage();
                showNotice(
                    t("Failed to start dependencies: ", "Bağımlılıklar başlatılamadı: ", activeLang) + failures.join(", "),
                    t("Close", "Kapat", activeLang),
                    () => null
                );
                return;
            }

            if (restartNeeded) {
                // If any dependencies have patches, don't start the plugin yet.
                settings.enabled = true;
                onRestartNeeded(plugin.name, "enabled");
                return;
            }
        }

        // if the plugin requires a restart, don't use stopPlugin/startPlugin. Wait for restart to apply changes.
        if (pluginRequiresRestart(plugin)) {
            settings.enabled = !wasEnabled;
            onRestartNeeded(plugin.name, "enabled");
            return;
        }

        // If the plugin is enabled, but hasn't been started, then we can just toggle it off.
        if (wasEnabled && !plugin.started) {
            settings.enabled = !wasEnabled;
            return;
        }

        const result = wasEnabled ? stopPlugin(plugin) : startPlugin(plugin);

        if (!result) {
            settings.enabled = false;

            const activeLang = getEwogLanguage();
            const localizedName = getLocalizedPluginTitle(plugin.name, activeLang);
            const msg = wasEnabled
                ? t(`Error while stopping plugin ${localizedName}`, `${localizedName} eklentisi durdurulurken hata oluştu`, activeLang)
                : t(`Error while starting plugin ${localizedName}`, `${localizedName} eklentisi başlatılırken hata oluştu`, activeLang);
            showToast({ text: msg, variant: "critical", position: "bottom" });

            return;
        }

        settings.enabled = !wasEnabled;
    }

    function toggleEnabled() {
        const wasEnabled = isEnabled();
        if (wasEnabled) {
            confirmDisablePlugin(plugin.name, () => applyToggle(true));
            return;
        }
        applyToggle(false);
    }

    return (
        <AddonCard
            name={getLocalizedPluginTitle(plugin.name, lang)}
            description={getLocalizedPluginDescription(plugin.name, plugin.description, lang)}
            isNew={isNew}
            enabled={isEnabled()}
            setEnabled={toggleEnabled}
            disabled={disabled}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            infoButton={
                <button
                    role="switch"
                    onClick={() => openPluginModal(plugin, onRestartNeeded)}
                    className={cl("info-button")}
                >
                    {hasAnyVisibleSettings(plugin)
                        ? <CogWheel className={cl("info-icon")} />
                        : <InfoIcon className={cl("info-icon")} />
                    }
                </button>
            } />
    );
}
