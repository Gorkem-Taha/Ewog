import { PlainSettings, Settings, useSettings } from "@api/Settings";

import { PLUGIN_TR_LOCALE, type PluginLocaleEntry } from "./ewogLocaleTr";

export type EwogLanguage = "en" | "tr";

// Stable module-level reference so `useSettings` does not tear down & resubscribe on every render.
const LANG_KEYS: Parameters<typeof useSettings>[0] = ["language"];

export function getEwogLanguage(): EwogLanguage {
    const lang = PlainSettings.language;
    return lang === "tr" ? "tr" : "en";
}

export function setEwogLanguage(lang: EwogLanguage): void {
    Settings.language = lang;
}

export function useEwogLanguage(): EwogLanguage {
    const settings = useSettings(LANG_KEYS);
    return settings.language === "tr" ? "tr" : "en";
}

export function t(en: string, tr: string, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    return active === "tr" ? tr : en;
}

export function getPluginLocale(pluginName: string): PluginLocaleEntry | undefined {
    return PLUGIN_TR_LOCALE[pluginName];
}

export function getLocalizedPluginTitle(pluginName: string, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (active === "tr") {
        const entry = PLUGIN_TR_LOCALE[pluginName];
        if (entry?.name) return entry.name;
    }
    return pluginName;
}

export function getLocalizedPluginDescription(pluginName: string, fallbackEn: string, lang?: EwogLanguage): string {
    const active = lang ?? getEwogLanguage();
    if (active === "tr") {
        const entry = PLUGIN_TR_LOCALE[pluginName];
        if (entry?.description) return entry.description;
    }
    return fallbackEn;
}

export function getLocalizedSettingLabel(
    pluginName: string | undefined,
    settingKey: string,
    fallback: string | undefined,
    lang?: EwogLanguage
): string | undefined {
    const active = lang ?? getEwogLanguage();
    if (active === "tr" && pluginName) {
        const setting = PLUGIN_TR_LOCALE[pluginName]?.settings?.[settingKey];
        if (setting?.name) return setting.name;
    }
    return fallback;
}

export function getLocalizedSettingDescription(
    pluginName: string | undefined,
    settingKey: string,
    fallbackEn: string,
    lang?: EwogLanguage
): string {
    const active = lang ?? getEwogLanguage();
    if (active === "tr" && pluginName) {
        const setting = PLUGIN_TR_LOCALE[pluginName]?.settings?.[settingKey];
        if (setting?.description) return setting.description;
    }
    return fallbackEn;
}

export function getLocalizedSelectLabel(
    pluginName: string | undefined,
    settingKey: string,
    value: unknown,
    fallbackEn: string,
    lang?: EwogLanguage
): string {
    const active = lang ?? getEwogLanguage();
    if (active === "tr" && pluginName) {
        const optionMap = PLUGIN_TR_LOCALE[pluginName]?.settings?.[settingKey]?.options;
        const key = String(value);
        if (optionMap && Object.hasOwn(optionMap, key)) {
            return optionMap[key];
        }
    }
    return fallbackEn;
}
