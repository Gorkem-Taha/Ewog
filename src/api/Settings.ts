import { SettingsStore as SettingsStoreClass } from "@shared/SettingsStore";
import { Logger } from "@utils/Logger";
import { mergeDefaults } from "@utils/mergeDefaults";
import { DefinedSettings, OptionType, SettingsChecks, SettingsDefinition } from "@utils/types";
import { useEffect, useReducer } from "@webpack/common";

import plugins from "~plugins";

const logger = new Logger("Settings");

export type ThemeActivationMode = "always" | "light" | "dark";

export interface SettingsPluginUiElement {
    enabled: boolean;
    // TODO
    /** not implemented for now */
    order?: number;
}
export type SettingsPluginUiElements = {
    /** id will be whatever id the element was registered with. Usually, but not always, the plugin name */
    [id: string]: SettingsPluginUiElement;
};

export interface Settings {
    language: "en" | "tr";
    autoUpdate: boolean;
    autoUpdateNotification: boolean;
    useQuickCss: boolean;
    eagerPatches: boolean;
    enabledThemes: string[];
    enabledThemeLinks: string[];
    enableOnlineThemes: boolean;
    pinnedThemes: string[];
    themeNames: Record<string, string>;
    themeActivationModes: Partial<Record<string, ThemeActivationMode>>;
    enableReactDevtools: boolean;
    themeLinks: string[];
    mainWindowFrameless: boolean;
    frameless: boolean;
    noRoundCorners: boolean;
    transparent: boolean;
    winCtrlQ: boolean;
    macosVibrancyStyle:
    | "content"
    | "fullscreen-ui"
    | "header"
    | "hud"
    | "menu"
    | "popover"
    | "selection"
    | "sidebar"
    | "titlebar"
    | "tooltip"
    | "under-page"
    | "window"
    | undefined;
    windowsMaterial: "none" | "mica" | "tabbed" | "acrylic";
    disableMinSize: boolean;
    nativeTitleBar: boolean;
    plugins: {
        [plugin: string]: {
            enabled: boolean;
            isFavorite?: boolean;
            [setting: string]: any;
        };
    };

    uiElements: {
        messagePopoverButtons: SettingsPluginUiElements;
        chatBarButtons: SettingsPluginUiElements;
        headerBarButtons: SettingsPluginUiElements;
        channelToolbarButtons: SettingsPluginUiElements;
        headerBarOrder: string[];
        channelToolbarOrder: string[];
    },

    notifications: {
        timeout: number;
        position: "top-right" | "bottom-right";
        useNative: "always" | "never" | "not-focused";
        missed: boolean;
        logLimit: number;
    };
}

const DefaultSettings: Settings = {
    language: "en",
    autoUpdate: true,
    autoUpdateNotification: true,
    useQuickCss: true,
    themeLinks: [],
    eagerPatches: false, // Eagerly patching no longer works due to module factories with the same id being able to have different sources now.
    enabledThemes: [],
    enabledThemeLinks: [],
    enableOnlineThemes: true,
    pinnedThemes: [],
    themeNames: {},
    themeActivationModes: {},
    enableReactDevtools: false,
    mainWindowFrameless: false,
    frameless: false,
    noRoundCorners: false,
    transparent: false,
    winCtrlQ: false,
    macosVibrancyStyle: undefined,
    windowsMaterial: "none",
    disableMinSize: false,
    nativeTitleBar: false,
    plugins: {},

    uiElements: {
        chatBarButtons: {},
        messagePopoverButtons: {},
        headerBarButtons: {},
        channelToolbarButtons: {},
        headerBarOrder: [],
        channelToolbarOrder: []
    },

    notifications: {
        timeout: 5000,
        position: "bottom-right",
        useNative: "not-focused",
        missed: true,
        logLimit: 50
    },
};

const settings = !IS_REPORTER ? EwogNative.settings.get() : {} as Settings;
mergeDefaults(settings, DefaultSettings);

export const EWOG_PLUGIN_RENAMES: ReadonlyArray<readonly [string, string]> = [
    ["ChatArchive", "EArchive"],
    ["CustomBackground", "EArkaPlan"],
    ["SettingsBackup", "EBackup"],
    ["NotificationRules", "EBildirimKurallari"],
    ["UnifiedSearch", "EBirlesikArama"],
    ["DailySummary", "EDaily"],
    ["DirectMessageUI", "EDmUi"],
    ["ServerDock", "EDock"],
    ["EndToEndEncryption", "EEncrypt"],
    ["ActivityIcons", "EEtkinlikIkonu"],
    ["ActivityToggle", "EEtkinlikPaylas"],
    ["FocusMode", "EFocus"],
    ["EnhancedRoleStyles", "EGelistirilmisRol"],
    ["HiddenChannels", "EGizliKanallar"],
    ["SendConfirmation", "EGonderim"],
    ["AutoUpdater", "EGuncelleme"],
    ["ReportsHub", "EInbox"],
    ["PermissionPreview", "EIzinOnizleme"],
    ["ChannelListUI", "EKanalUi"],
    ["UserNotes", "EKisiNotlari"],
    ["TimestampBuilder", "EKonuZamanDamgasi"],
    ["UsernameDisplay", "EKullaniciAdi"],
    ["UserSummary", "EKullaniciOzeti"],
    ["LiteMode", "ELiteMod"],
    ["PrivacyLock", "ELock"],
    ["MediaAlbum", "EMedyaAlbumu"],
    ["MediaSaver", "EMedyaKaydet"],
    ["MentionTracker", "EMention"],
    ["MessageLogger", "EMesajKayit"],
    ["MetadataGuard", "EMetadata"],
    ["MusicControls", "EMuzikKontrol"],
    ["AutoBackup", "EOtomatikYedek"],
    ["PerformanceMonitor", "EPerformans"],
    ["ClientBoost", "EPhoenixAraclari"],
    ["PlatformIndicators", "EPlatformIkon"],
    ["ProfileHistory", "EProfileHistory"],
    ["ModerationRadar", "ERadar"],
    ["RoleChanges", "ERolDegisimleri"],
    ["MessageTemplates", "ESablon"],
    ["SensitiveDataGuard", "ESensitive"],
    ["VoiceIndicators", "ESesGosterge"],
    ["VoiceActivityLog", "ESesGunlugu"],
    ["ScreenRecorder", "ESesKayit"],
    ["VoiceVolumeMemory", "ESesKisiHafizasi"],
    ["VoiceFriendsTracker", "ESesTakip"],
    ["LinkShield", "EShield"],
    ["ReplyThreads", "ESohbetDallari"],
    ["ChatInputUI", "ESohbetUi"],
    ["CommandSpotlight", "ESpotlight"],
    ["ServerBots", "ESunucuBotlari"],
    ["ServerChannelMap", "ESunucuHaritasi"],
    ["ThemePalette", "ETemaPaleti"],
    ["TurkishTextFixer", "ETurkish"],
    ["UndoSend", "EUndo"],
    ["HeaderBarUI", "EUstBar"],
    ["MemberListUI", "EUyeUi"],
    ["VoiceTimer", "EVoiceTime"],
    ["WatchlistAlerts", "EWatchlist"],
    ["StreamPrivacy", "EYayinGorunumu"],
    ["StreamViewers", "EYayinIzleyiciler"]
];

let settingsMigrated = false;
for (const [newName, oldName] of EWOG_PLUGIN_RENAMES) {
    if (settings.plugins && oldName in settings.plugins && !(newName in settings.plugins)) {
        settings.plugins[newName] = settings.plugins[oldName];
        delete settings.plugins[oldName];
        settingsMigrated = true;
    }
}

// LocalAI was removed in v1.17.4; drop its leftover settings, which may include a plaintext API key.
if (settings.plugins && "LocalAI" in settings.plugins) {
    delete settings.plugins.LocalAI;
    settingsMigrated = true;
}
if (settingsMigrated && !IS_REPORTER) {
    EwogNative.settings.set(settings);
}

export const SettingsStore = new SettingsStoreClass(settings, {
    readOnly: true,
    getDefaultValue({
        target,
        key,
        path
    }) {
        const v = target[key];
        if (!plugins) return v; // plugins not initialised yet. this means this path was reached by being called on the top level

        if (path === "plugins" && key in plugins)
            return target[key] = {
                enabled: IS_REPORTER || plugins[key].required || plugins[key].enabledByDefault || false
            };

        // Since the property is not set, check if this is a plugin's setting and if so, try to resolve
        // the default value.
        if (path.startsWith("plugins.")) {
            const plugin = path.slice("plugins.".length);
            if (plugin in plugins) {
                const setting = plugins[plugin].settings?.def[key];
                if (!setting) return v;

                if ("default" in setting)
                    // normal setting with a default value
                    return (target[key] = setting.default);

                if (setting.type === OptionType.SELECT) {
                    const def = setting.options.find(o => o.default);
                    if (def)
                        target[key] = def.value;
                    return def?.value;
                }
            }
        }
        return v;
    }
});

if (!IS_REPORTER) {
    SettingsStore.addGlobalChangeListener((_, path) => {
        EwogNative.settings.set(SettingsStore.plain, path);
    });
}

/**
 * Same as {@link Settings} but unproxied. You should treat this as readonly,
 * as modifying properties on this will not save to disk or call settings
 * listeners.
 * WARNING: default values specified in plugin.settings will not be ensured here. In other words,
 * settings for which you specified a default value may be uninitialised. If you need proper
 * handling for default values, use {@link Settings}
 */
export const PlainSettings = settings;
/**
 * A smart settings object. Altering props automagically saves
 * the updated settings to disk.
 * This recursively proxies objects. If you need the object non proxied, use {@link PlainSettings}
 */
export const Settings = SettingsStore.store;

/**
 * Settings hook for React components. Returns a smart settings
 * object that automagically triggers a rerender if any properties
 * are altered
 * @param paths An optional list of paths to whitelist for rerenders
 * @returns Settings
 */
// TODO: Representing paths as essentially "string[].join('.')" wont allow dots in paths, change to "paths?: string[][]" later
export function useSettings(paths?: UseSettings<Settings>[]) {
    const [, forceUpdate] = useReducer(() => ({}), {});

    useEffect(() => {
        if (paths) {
            paths.forEach(p => {
                if (p.endsWith(".*")) {
                    SettingsStore.addPrefixChangeListener(p.slice(0, -2), forceUpdate);
                } else {
                    SettingsStore.addChangeListener(p, forceUpdate);
                }
            });

            return () => paths.forEach(p => {
                if (p.endsWith(".*")) {
                    SettingsStore.removePrefixChangeListener(p.slice(0, -2), forceUpdate);
                } else {
                    SettingsStore.removeChangeListener(p, forceUpdate);
                }
            });
        } else {
            SettingsStore.addGlobalChangeListener(forceUpdate);
            return () => SettingsStore.removeGlobalChangeListener(forceUpdate);
        }
    }, [paths]);

    return SettingsStore.store;
}

export function migratePluginSettings(name: string, ...oldNames: string[]) {
    const { plugins } = SettingsStore.plain;
    if (name in plugins) return;

    for (const oldName of oldNames) {
        if (oldName in plugins) {
            logger.info(`Migrating settings from old name ${oldName} to ${name}`);
            plugins[name] = plugins[oldName];
            delete plugins[oldName];
            SettingsStore.markAsChanged();
            break;
        }
    }
}

export function migratePluginSetting(pluginName: string, newSetting: string, oldSetting: string) {
    const settings = SettingsStore.plain.plugins[pluginName];
    if (!settings) return;

    if (!Object.hasOwn(settings, oldSetting) || Object.hasOwn(settings, newSetting)) return;

    logger.info(`Migrating plugin setting from ${oldSetting} to ${newSetting} on ${pluginName}`);
    settings[newSetting] = settings[oldSetting];
    delete settings[oldSetting];
    SettingsStore.markAsChanged();
}

export function migratePluginToSettings(deleteOldSettings: boolean, newName: string, oldName: string, ...settingNames: string[]) {
    const { plugins } = SettingsStore.plain;
    const newPlugin = plugins[newName];
    const oldPlugin = plugins[oldName];

    if (newPlugin && oldPlugin?.enabled) {
        for (const settingName of settingNames) {
            logger.info(`Migrating plugin to setting from old name ${oldName} to ${newName} as ${settingName}`);
            newPlugin[settingName] = true;
        }

        newPlugin.enabled = true;
        if (deleteOldSettings) delete plugins[oldName];
        SettingsStore.markAsChanged();
    }
}

export function migrateSettingToPlugin(newName: string, oldName: string, settingName: string) {
    const { plugins } = SettingsStore.plain;
    const newPlugin = plugins[newName];
    const oldPlugin = plugins[oldName];

    if (newPlugin && oldPlugin?.enabled && oldPlugin?.[settingName]) {
        logger.info(`Migrating setting ${settingName} from ${oldName} to seperate plugin ${newName}`);
        delete oldPlugin[settingName];
        newPlugin.enabled = true;
        SettingsStore.markAsChanged();
    }
}

export function migrateSettingsFromPlugin(newPlugin: string, oldPlugin: string, ...settings: string[]) {
    const { plugins } = SettingsStore.plain;
    const oldSettings = plugins[oldPlugin];
    const newSettings = plugins[newPlugin];
    if (!oldSettings || !newSettings) return;

    for (const setting of settings) {
        if (!Object.hasOwn(oldSettings, setting)) continue;
        if (Object.hasOwn(newSettings, setting)) continue;

        logger.info(`Migrating plugin setting "${setting}" from ${oldPlugin} to ${newPlugin}`);

        newSettings[setting] = oldSettings[setting];
        delete oldSettings[setting];
    }

    SettingsStore.markAsChanged();
}

export function migrateOldSettingToNewPlugin(newPlugin: string, newSetting: string, oldPlugin: string, oldSetting: string) {
    const { plugins } = SettingsStore.plain;
    const oldSettings = plugins[oldPlugin];
    const newSettings = plugins[newPlugin];
    if (!oldSettings || !newSettings) return;

    if (!Object.hasOwn(oldSettings, oldSetting) || Object.hasOwn(newSettings, newSetting)) return;

    logger.info(`Migrating plugin setting "${oldSetting}" from ${oldPlugin} to "${newSetting}" on ${newPlugin}`);

    newSettings[newSetting] = oldSettings[oldSetting];
    delete oldSettings[oldSetting];
    SettingsStore.markAsChanged();
}

export function definePluginSettings<
    Def extends SettingsDefinition,
    Checks extends SettingsChecks<Def>,
    PrivateSettings extends object = {}
>(def: Def, checks?: Checks) {
    if (checks) {
        for (const [name, check] of Object.entries(checks)) {
            Object.assign(def[name], check);
        }
    }

    const definedSettings: DefinedSettings<Def, PrivateSettings> = {
        get store() {
            if (!definedSettings.pluginName) throw new Error("Cannot access settings before plugin is initialized");
            return Settings.plugins[definedSettings.pluginName] as any;
        },
        get plain() {
            if (!definedSettings.pluginName) throw new Error("Cannot access settings before plugin is initialized");
            return PlainSettings.plugins[definedSettings.pluginName] as any;
        },
        use: settings => useSettings((
            settings
                ? settings.map(name => `plugins.${definedSettings.pluginName}.${name}`)
                : [`plugins.${definedSettings.pluginName}.*`]
        ) as UseSettings<Settings>[]).plugins[definedSettings.pluginName] as any,
        def,
        pluginName: "",

        withPrivateSettings<T extends object>() {
            return this as DefinedSettings<Def, T>;
        }
    };

    return definedSettings;
}

type UseSettings<T extends object> = ResolveUseSettings<T>[keyof T];

type ResolveUseSettings<T extends object> = {
    [Key in keyof T]:
    Key extends string
    ? T[Key] extends Record<string, unknown>
    // @ts-expect-error "Type instantiation is excessively deep and possibly infinite"
    ? `${Key}.*` | (ResolveUseSettings<T[Key]> extends Record<string, string> ? `${Key}.${ResolveUseSettings<T[Key]>[keyof T[Key]]}` : never)
    : Key
    : never;
};
