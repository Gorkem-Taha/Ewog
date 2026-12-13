import "./styles.css";

import * as DataStore from "@api/DataStore";
import { type EwogLanguage, getEwogLanguage, getLocalizedPluginDescription, getLocalizedPluginTitle, getPluginLocale, t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled, pluginRequiresRestart, startDependenciesRecursive, startPlugin, stopPlugin } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { Divider } from "@components/Divider";
import ErrorBoundary from "@components/ErrorBoundary";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab } from "@components/settings";
import { debounce } from "@shared/debounce";
import { ChangeList } from "@utils/ChangeList";
import { classNameFactory } from "@utils/css";
import { isTruthy } from "@utils/guards";
import { Logger } from "@utils/Logger";
import { Margins } from "@utils/margins";
import { classes } from "@utils/misc";
import { PluginTarget } from "@utils/pluginTargets";
import { promptToRestart } from "@utils/promptToRestart";
import { useAwaiter, useCleanupEffect, useIntersection } from "@utils/react";
import { PluginTag, PluginTags } from "@utils/types";
import { Alerts, lodash, Parser, React, SearchableSelect, Select, showToast, TextInput, Tooltip, useCallback, useMemo, useRef, useState } from "@webpack/common";
import { JSX } from "react";

import Plugins, { ExcludedPlugins, PluginMeta } from "~plugins";

import { PluginCard } from "./PluginCard";
import { getLocalizedPluginTag, openWarningModal } from "./PluginModal";
import { StockPluginsCard, UserPluginsCard } from "./PluginStatCards";
import { CORE_UI_PLUGIN_NAMES } from "./protectedPlugins";
import { UIElementsButton } from "./UIElements";

export const cl = classNameFactory("vc-plugins-");
export const logger = new Logger("PluginSettings", "#a6d189");

function showErrorToast(message: string) {
    showToast({
        text: message,
        variant: "critical",
        position: "bottom"
    });
}

function ReloadRequiredCard({ required, enabledPlugins, openWarningModal, resetCheckAndDo }) {
    const lang = useEwogLanguage();

    return (
        <Card className={classes(cl("info-card"), required && "vc-warning-card")}>
            {required ? (
                <>
                    <Heading tag="h4">{t("Restart required!", "Yeniden başlatma gerekli!", lang)}</Heading>
                    <Paragraph className={cl("dep-text")}>
                        {t("Restart now to apply new plugins and their settings", "Yeni eklentileri ve ayarlarını uygulamak için şimdi yeniden başlat", lang)}
                    </Paragraph>
                    <Button variant="primary" className={cl("restart-button")} onClick={() => location.reload()}>
                        {t("Restart", "Yeniden Başlat", lang)}
                    </Button>
                </>
            ) : (
                <>
                    <Heading tag="h4">{t("Plugin Management", "Eklenti Yönetimi", lang)}</Heading>
                    <Paragraph>{t("Press the cog wheel or info icon to get more info on a plugin", "Bir eklenti hakkında daha fazla bilgi almak için dişli veya bilgi simgesine tıkla", lang)}</Paragraph>
                    <Paragraph>{t("Plugins with a cog wheel have settings you can modify!", "Dişli simgesi bulunan eklentilerin düzenlenebilir ayarları vardır!", lang)}</Paragraph>
                </>
            )}
            {enabledPlugins.length > 0 && !required && (
                <Button
                    variant="dangerPrimary"
                    size="small"
                    className={"vc-modal-align-reset"}
                    onClick={() => {
                        return openWarningModal(null, undefined, false, enabledPlugins.length, resetCheckAndDo);
                    }}
                >
                    {t("Disable All Plugins", "Tüm Eklentileri Kapat", lang)}
                </Button>
            )}
        </Card>
    );
}

const enum SearchStatus {
    ALL,
    FAVORITES,
    ENABLED,
    DISABLED,
    EWOG,
    STOCK,
    NEW,
    USER_PLUGINS,
    API_PLUGINS
}

export const ExcludedReasons: Record<PluginTarget, string> = {
    desktop: "Discord Desktop app or Vesktop/Ewog Desktop",
    discordDesktop: "Discord Desktop app",
    vesktop: "Vesktop/Ewog Desktop apps",
    ewogdesktop: "Vesktop/Ewog Desktop apps",
    web: "Vesktop/Ewog Desktop apps & Discord web",
    dev: "Developer version of Ewog",
    browser: "Web Browser version of Ewog"
};

const EXCLUDED_REASONS_TR: Record<PluginTarget, string> = {
    desktop: "Discord Masaüstü uygulaması veya Vesktop/Ewog Desktop",
    discordDesktop: "Discord Masaüstü uygulaması",
    vesktop: "Vesktop/Ewog Desktop uygulamaları",
    ewogdesktop: "Vesktop/Ewog Desktop uygulamaları",
    web: "Vesktop/Ewog Desktop uygulamaları ve Discord Web",
    dev: "Ewog geliştirici sürümü",
    browser: "Ewog tarayıcı sürümü"
};

function getExcludedReason(reason: PluginTarget, lang: EwogLanguage): string {
    return t(ExcludedReasons[reason], EXCLUDED_REASONS_TR[reason], lang);
}

function ExcludedPluginsList({ search }: { search: string; }) {
    const lang = useEwogLanguage();
    const matchingExcludedPlugins = search
        ? Object.entries(ExcludedPlugins)
            .filter(([name]) => name.toLowerCase().includes(search))
        : [];

    return (
        <Paragraph className={Margins.top16}>
            {matchingExcludedPlugins.length
                ? <>
                    <Paragraph>{t("Are you looking for:", "Şunu mu arıyorsun:", lang)}</Paragraph>
                    <ul>
                        {matchingExcludedPlugins.map(([name, reason]) => (
                            <li key={name}>
                                {lang === "tr"
                                    ? <><b>{name}</b>: Yalnızca {getExcludedReason(reason, lang)} üzerinde kullanılabilir</>
                                    : <><b>{name}</b>: Only available on the {getExcludedReason(reason, lang)}</>
                                }
                            </li>
                        ))}
                    </ul>
                </>
                : t("No plugins meet the search criteria.", "Arama kriterlerine uyan eklenti bulunamadı.", lang)
            }
        </Paragraph>
    );
}

export default function PluginSettings() {
    const lang = useEwogLanguage();
    const settings = useSettings();
    const changeRef = useRef<ChangeList<string>>(null);
    const changes = changeRef.current ??= new ChangeList<string>();

    useCleanupEffect(() => {
        return () => {
            if (!changes.hasChanges) return;

            const activeLang = getEwogLanguage();
            const allChanges = [...changes.getChanges()];
            const pluginNames = [...new Set(allChanges.map(s => s.split(":")[0]))];
            const maxDisplay = 15;
            const displayed = pluginNames.slice(0, maxDisplay);
            const remainingCount = pluginNames.length - displayed.length;

            promptToRestart("reload", {
                children: <>
                    <p>{t("The following plugins require a restart:", "Aşağıdaki eklentiler için yeniden başlatma gerekiyor:", activeLang)}</p>
                    <div>
                        {displayed.map((s, i) => (
                            <React.Fragment key={i}>
                                {i > 0 && ", "}
                                {Parser.parse("`" + getLocalizedPluginTitle(s, activeLang) + "`")}
                            </React.Fragment>
                        ))}
                        {remainingCount > 0 && <span>{t(` and ${remainingCount} more`, ` ve ${remainingCount} eklenti daha`, activeLang)}</span>}
                    </div>
                </>
            });
        };
    }, []);

    const depMap = useMemo(() => {
        const o = {} as Record<string, string[]>;
        for (const plugin in Plugins) {
            const deps = Plugins[plugin].dependencies;
            if (deps) {
                for (const dep of deps) {
                    o[dep] ??= [];
                    o[dep].push(plugin);
                }
            }
        }
        return o;
    }, []);

    const sortedPlugins = useMemo(() =>
        Object.values(Plugins).sort((a, b) => a.name.localeCompare(b.name)),
        []
    )
        .toSorted((a, b) => Number(settings.plugins[b.name]?.isFavorite ?? false) - Number(settings.plugins[a.name]?.isFavorite ?? false));

    const hasUserPlugins = useMemo(() => !IS_STANDALONE && Object.values(PluginMeta).some(m => m.userPlugin), []);

    const [searchValue, setSearchValue] = useState({ value: "", tags: [] as PluginTag[], status: SearchStatus.ALL });

    const search = searchValue.value.toLowerCase();
    const onSearch = (query: string) => setSearchValue(prev => ({ ...prev, value: query }));

    const pluginFilter = useCallback((plugin: typeof Plugins[keyof typeof Plugins], newPluginsSet: Set<string> | null) => {
        const { status, tags } = searchValue;

        switch (status) {
            case SearchStatus.FAVORITES:
                if (!settings.plugins[plugin.name]?.isFavorite) return false;
                break;
            case SearchStatus.DISABLED:
                if (isPluginEnabled(plugin.name)) return false;
                break;
            case SearchStatus.ENABLED:
                if (!isPluginEnabled(plugin.name)) return false;
                break;
            case SearchStatus.EWOG:
                if (!PluginMeta[plugin.name].folderName.startsWith("src/ewogplugins/")) return false;
                break;
            case SearchStatus.STOCK:
                if (!PluginMeta[plugin.name].folderName.startsWith("src/plugins/")) return false;
                break;
            case SearchStatus.NEW:
                if (!newPluginsSet?.has(plugin.name)) return false;
                break;
            case SearchStatus.USER_PLUGINS:
                if (!PluginMeta[plugin.name]?.userPlugin) return false;
                break;
            case SearchStatus.API_PLUGINS:
                if (!plugin.name.endsWith("API")) return false;
                break;
        }

        if (tags.length && tags.some(t => !plugin.tags?.includes(t))) return false;

        if (!search.length) return true;

        const trLocale = getPluginLocale(plugin.name);
        const trName = getLocalizedPluginTitle(plugin.name, "tr").toLowerCase();
        const trDesc = getLocalizedPluginDescription(plugin.name, "", "tr").toLowerCase();

        return (
            plugin.name.toLowerCase().includes(search.replace(/\s+/g, "")) ||
            plugin.name.match(/[A-Z]/g)?.join("").toLowerCase().includes(search) ||
            plugin.description.toLowerCase().includes(search) ||
            trName.includes(search) ||
            trDesc.includes(search) ||
            Boolean(trLocale?.name?.toLowerCase().replace(/\s+/g, "").includes(search.replace(/\s+/g, ""))) ||
            plugin.searchTerms?.some(t => t.toLowerCase().includes(search))
        );
    }, [searchValue, search]);

    const [newPluginsSet] = useAwaiter(() => DataStore.get("Ewog_existingPlugins").then((cachedPlugins: Record<string, number> | undefined) => {
        const now = Date.now() / 1000;
        const existingTimestamps: Record<string, number> = {};
        const sortedPluginNames = Object.values(sortedPlugins).map(plugin => plugin.name);

        const newPlugins: string[] = [];
        for (const { name: p } of sortedPlugins) {
            const time = existingTimestamps[p] = cachedPlugins?.[p] ?? now;
            if ((time + 60 * 60 * 24 * 2) > now) {
                newPlugins.push(p);
            }
        }
        DataStore.set("Ewog_existingPlugins", existingTimestamps);

        return lodash.isEqual(newPlugins, sortedPluginNames) ? null : new Set(newPlugins);
    }));

    const handleRestartNeeded = useCallback((name: string, key: string) => changes.handleChange(`${name}:${key}`), [changes]);

    const { plugins, requiredPlugins } = useMemo(() => {
        const plugins = [] as JSX.Element[];
        const requiredPlugins = [] as JSX.Element[];

        const showApi = searchValue.status === SearchStatus.API_PLUGINS;
        for (const p of sortedPlugins) {
            if (p.hidden || (!p.settings?.def && p.name.endsWith("API") && !showApi))
                continue;

            if (!pluginFilter(p, newPluginsSet)) continue;

            const isRequired = p.required || p.isDependency || depMap[p.name]?.some(d => settings.plugins[d].enabled);

            if (isRequired) {
                const tooltipText = p.required || !depMap[p.name]
                    ? t("This plugin is required for Ewog to function.", "Bu eklenti Ewog'un çalışması için gereklidir.", lang)
                    : <PluginDependencyList deps={depMap[p.name]?.filter(d => settings.plugins[d].enabled)} />;

                requiredPlugins.push(
                    <Tooltip text={tooltipText} key={p.name}>
                        {({ onMouseLeave, onMouseEnter }) => (
                            <PluginCard
                                onMouseLeave={onMouseLeave}
                                onMouseEnter={onMouseEnter}
                                onRestartNeeded={handleRestartNeeded}
                                disabled={true}
                                plugin={p}
                            />
                        )}
                    </Tooltip>
                );
            } else {
                plugins.push(
                    <PluginCard
                        onRestartNeeded={handleRestartNeeded}
                        disabled={false}
                        plugin={p}
                        isNew={newPluginsSet?.has(p.name)}
                        key={p.name}
                    />
                );
            }
        }
        return { plugins, requiredPlugins };
    }, [sortedPlugins, searchValue, newPluginsSet, depMap, settings.plugins, pluginFilter, handleRestartNeeded, lang]);

    function resetCheckAndDo() {
        const activeLang = getEwogLanguage();
        let restartNeeded = false;

        for (const plugin of enabledPlugins) {
            const pluginSettings = settings.plugins[plugin];

            if (Plugins[plugin].patches?.length) {
                pluginSettings.enabled = false;
                changes.handleChange(plugin);
                restartNeeded = true;
                continue;
            }

            const result = stopPlugin(Plugins[plugin]);

            if (!result) {
                logger.error(`Error while stopping plugin ${plugin}`);
                const localizedName = getLocalizedPluginTitle(plugin, activeLang);
                showErrorToast(t(`Error while stopping plugin ${localizedName}`, `${localizedName} eklentisi durdurulurken hata oluştu`, activeLang));
                continue;
            }

            pluginSettings.enabled = false;
        }

        if (restartNeeded) {
            Alerts.show({
                title: t("Restart Required", "Yeniden Başlatma Gerekli", activeLang),
                body: (
                    <>
                        <p style={{ textAlign: "center" }}>{t("Some plugins require a restart to fully disable.", "Bazı eklentilerin tamamen kapanması için yeniden başlatma gerekiyor.", activeLang)}</p>
                        <p style={{ textAlign: "center" }}>{t("Would you like to restart now?", "Şimdi yeniden başlatmak ister misin?", activeLang)}</p>
                    </>
                ),
                confirmText: t("Restart Now", "Şimdi Yeniden Başlat", activeLang),
                cancelText: t("Later", "Sonra", activeLang),
                onConfirm: () => location.reload()
            });
        }
    }

    const { totalStockPlugins, totalUserPlugins, enabledStockPlugins, enabledUserPlugins, enabledPlugins } = useMemo(() => {
        const isApiPlugin = (plugin: string) => plugin.endsWith("API") || Plugins[plugin].required;

        const totalPlugins = Object.keys(Plugins).filter(p => !isApiPlugin(p));
        const enabledPlugins = Object.keys(Plugins).filter(p => isPluginEnabled(p) && !isApiPlugin(p));

        const totalStockPlugins = totalPlugins.filter(p => !PluginMeta[p].userPlugin && !Plugins[p].hidden).length;
        const totalUserPlugins = totalPlugins.filter(p => PluginMeta[p].userPlugin).length;
        const enabledStockPlugins = enabledPlugins.filter(p => !PluginMeta[p].userPlugin).length;
        const enabledUserPlugins = enabledPlugins.filter(p => PluginMeta[p].userPlugin).length;
        return { totalStockPlugins, totalUserPlugins, enabledStockPlugins, enabledUserPlugins, enabledPlugins };
    }, [settings.plugins]);
    const pluginsToLoad = Math.min(36, plugins.length);
    const [visibleCount, setVisibleCount] = React.useState(pluginsToLoad);
    const loadMore = React.useCallback(() => {
        setVisibleCount(v => Math.min(v + pluginsToLoad, plugins.length));
    }, [plugins.length]);

    const dLoadMore = useMemo(() => debounce(loadMore, 100), [loadMore]);

    const [sentinelRef, isSentinelVisible] = useIntersection();
    React.useEffect(() => {
        if (isSentinelVisible && visibleCount < plugins.length) {
            dLoadMore();
        }
    }, [isSentinelVisible, visibleCount, plugins.length, dLoadMore]);

    const visiblePlugins = plugins.slice(0, visibleCount);
    const disabledCoreUi = CORE_UI_PLUGIN_NAMES.filter(
        name => Boolean(Plugins[name]) && !isPluginEnabled(name)
    );

    const restoreCoreUi = () => {
        let restored = 0;
        for (const name of disabledCoreUi) {
            const target = Plugins[name];
            if (!target) continue;
            const { restartNeeded, failures } = startDependenciesRecursive(target);
            if (failures.length > 0) continue;
            if (restartNeeded || pluginRequiresRestart(target)) {
                settings.plugins[name].enabled = true;
                changes.handleChange(`${name}:enabled`);
                restored++;
                continue;
            }
            if (startPlugin(target)) {
                settings.plugins[name].enabled = true;
                restored++;
            }
        }
        if (restored > 0) {
            const activeLang = getEwogLanguage();
            showToast({
                text: t(
                    `Restored ${restored} core Ewog UI plugin${restored === 1 ? "" : "s"}.`,
                    `${restored} temel Ewog arayüz eklentisi geri yüklendi.`,
                    activeLang
                ),
                variant: "success",
                position: "bottom"
            });
        }
    };

    const disabledCoreUiNames = disabledCoreUi.map(name => getLocalizedPluginTitle(name, lang)).join(", ");

    return (
        <SettingsTab>
            <ReloadRequiredCard required={changes.hasChanges} enabledPlugins={enabledPlugins} openWarningModal={openWarningModal} resetCheckAndDo={resetCheckAndDo} />

            {disabledCoreUi.length > 0 && (
                <Card className={classes(cl("info-card"), "vc-warning-card", Margins.top16)}>
                    <Heading tag="h4">{t("Core Ewog UI plugins are disabled", "Temel Ewog arayüz eklentileri kapalı", lang)}</Heading>
                    <Paragraph className={cl("dep-text")}>
                        {t(
                            `The Ewog UI may appear incomplete or broken because ${disabledCoreUiNames} ${disabledCoreUi.length === 1 ? "is" : "are"} disabled.`,
                            `${disabledCoreUiNames} kapalı olduğu için Ewog arayüzü eksik veya bozuk görünebilir.`,
                            lang
                        )}
                    </Paragraph>
                    <Button variant="primary" className={cl("restart-button")} onClick={restoreCoreUi}>
                        {t("Restore Core UI", "Temel Arayüzü Geri Yükle", lang)}
                    </Button>
                </Card>
            )}

            <div className={cl("stats-container")}>
                <StockPluginsCard
                    totalStockPlugins={totalStockPlugins}
                    enabledStockPlugins={enabledStockPlugins}
                />
                <UserPluginsCard
                    totalUserPlugins={totalUserPlugins}
                    enabledUserPlugins={enabledUserPlugins}
                />
            </div>

            <div className={cl("ui-elements")}>
                <UIElementsButton />
            </div>

            <Heading tag="h4" className={classes(Margins.top20, Margins.bottom8)}>
                {t("Filters", "Filtreler", lang)}
            </Heading>

            <ErrorBoundary noop>
                <TextInput
                    inputClassName={cl("filter-control")}
                    placeholder={t("Search for a plugin...", "Eklenti ara...", lang)}
                    value={searchValue.value}
                    onChange={onSearch}
                    autoFocus
                />
            </ErrorBoundary>

            <ErrorBoundary noop>
                <div className={classes(Margins.bottom20, Margins.top8, cl("filter-controls"))}>
                    <Select
                        options={[
                            { label: t("Show All", "Tümünü Göster", lang), value: SearchStatus.ALL, default: true },
                            { label: t("Show Favorites", "Favorileri Göster", lang), value: SearchStatus.FAVORITES },
                            { label: t("Show Enabled", "Etkin Olanları Göster", lang), value: SearchStatus.ENABLED },
                            { label: t("Show Disabled", "Devre Dışı Olanları Göster", lang), value: SearchStatus.DISABLED },
                            { label: t("Show Ewog", "Ewog Eklentilerini Göster", lang), value: SearchStatus.EWOG },
                            { label: t("Show Stock", "Yerleşik Eklentileri Göster", lang), value: SearchStatus.STOCK },
                            { label: t("Show New", "Yenileri Göster", lang), value: SearchStatus.NEW },
                            hasUserPlugins && { label: t("Show UserPlugins", "Kullanıcı Eklentilerini Göster", lang), value: SearchStatus.USER_PLUGINS },
                            { label: t("Show API Plugins", "API Eklentilerini Göster", lang), value: SearchStatus.API_PLUGINS },
                        ].filter(isTruthy)}
                        serialize={String}
                        select={status => setSearchValue(prev => ({ ...prev, status }))}
                        isSelected={v => v === searchValue.status}
                        closeOnSelect={true}
                        placeholder={t("Filter by Type", "Türe Göre Filtrele", lang)}
                    />
                    <SearchableSelect
                        options={PluginTags.map(tag => ({ label: getLocalizedPluginTag(tag, lang), value: tag }))}
                        value={searchValue.tags}
                        onChange={tags => setSearchValue(prev => ({ ...prev, tags }))}
                        closeOnSelect={false}
                        placeholder={t("Filter by Tags", "Etiketlere Göre Filtrele", lang)}
                        multi
                    />
                </div>
            </ErrorBoundary>

            <Heading tag="h4" className={Margins.top20}>{t("Plugins", "Eklentiler", lang)}</Heading>

            {plugins.length || requiredPlugins.length
                ? (
                    <>
                        <div className={cl("grid")}>
                            {visiblePlugins.length
                                ? visiblePlugins
                                : <Paragraph>{t("No plugins meet the search criteria.", "Arama kriterlerine uyan eklenti bulunamadı.", lang)}</Paragraph>
                            }
                        </div>
                        {visibleCount < plugins.length && (
                            <div ref={sentinelRef} style={{ height: 32 }} />
                        )}
                    </>
                )
                : <ExcludedPluginsList search={search} />
            }

            <Divider className={Margins.top20} />

            <Heading tag="h4" className={classes(Margins.top20, Margins.bottom8)}>
                {t("Required Plugins", "Gerekli Eklentiler", lang)}
            </Heading>

            <div className={cl("grid")}>
                {requiredPlugins.length
                    ? requiredPlugins
                    : <Paragraph>{t("No plugins meet the search criteria.", "Arama kriterlerine uyan eklenti bulunamadı.", lang)}</Paragraph>
                }
            </div>
        </SettingsTab >
    );
}

export function PluginDependencyList({ deps }: { deps: string[]; }) {
    const lang = useEwogLanguage();

    return (
        <>
            <Paragraph>{t("This plugin is required by:", "Bu eklenti şu eklentiler tarafından gereklidir:", lang)}</Paragraph>
            {deps.map((dep: string) => <Paragraph key={dep} className={cl("dep-text")}>{getLocalizedPluginTitle(dep, lang)}</Paragraph>)}
        </>
    );
}
