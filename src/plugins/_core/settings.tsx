import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { BackupRestoreIcon, LogIcon, MainSettingsIcon, PaintbrushIcon, PatchHelperIcon, PluginsIcon, UpdaterIcon } from "@components/Icons";
import {
    BackupAndRestoreTab,
    ChangelogTab,
    EwogTab,
    PatchHelperTab,
    PluginsTab,
    ThemesTab,
    UpdaterTab,
} from "@components/settings";
import { gitHashShort } from "@shared/ewogUserAgent";
import { Devs } from "@utils/constants";
import { isTruthy } from "@utils/guards";
import definePlugin, { IconProps, OptionType } from "@utils/types";
import { waitFor } from "@webpack";
import { React } from "@webpack/common";
import type { ComponentType, PropsWithChildren, ReactNode } from "react";

const enum LayoutType {
    ROOT = 0,
    SECTION = 1,
    SIDEBAR_ITEM = 2,
    PANEL = 3,
    SPLIT = 4,
    CATEGORY = 5,
    ACCORDION = 6,
    LIST = 7,
    RELATED = 8,
    FIELD_SET = 9,
    TAB_ITEM = 10,
    STATIC = 11,
    BUTTON = 12,
    TOGGLE = 13,
    SLIDER = 14,
    SELECT = 15,
    RADIO = 16,
    NAVIGATOR = 17,
    CUSTOM = 18
}

let LayoutTypes = {
    SECTION: 1,
    SIDEBAR_ITEM: 2,
    PANEL: 3,
    CATEGORY: 5,
    CUSTOM: 19,
};
waitFor(["SECTION", "SIDEBAR_ITEM", "PANEL", "CUSTOM"], v => LayoutTypes = v);

type SettingsLocation =
    | "top"
    | "aboveNitro"
    | "belowNitro"
    | "aboveActivity"
    | "belowActivity"
    | "bottom";

interface SettingsLayoutNode {
    type: LayoutType;
    key?: string;
    legacySearchKey?: string;
    getLegacySearchKey?(): string;
    useLabel?(): string;
    useTitle?(): string;
    buildLayout?(): SettingsLayoutNode[];
    icon?(): ReactNode;
    render?(): ReactNode;
    StronglyDiscouragedCustomComponent?(): ReactNode;
}

interface EntryOptions {
    key: string;
    title: string;
    trTitle?: string;
    panelTitle?: string;
    trPanelTitle?: string;
    Component: ComponentType<{}>;
    Icon: ComponentType<IconProps>;
}

const CUSTOM_ENTRY_TR_FALLBACK: Record<string, string> = {
    ewog_desktop_settings: "Ewog Masaüstü",
    "Ewog Settings": "Ewog Masaüstü",
};

interface SettingsLayoutBuilder {
    key?: string;
    buildLayout(): SettingsLayoutNode[];
}

const settings = definePluginSettings({
    settingsLocation: {
        type: OptionType.SELECT,
        description: "Where to put the Ewog settings section",
        options: [
            { label: "At the very top", value: "top" },
            { label: "Above Billing section", value: "aboveNitro", default: true },
            { label: "Below Billing section", value: "belowNitro" },
            { label: "Above Games & Apps Settings", value: "aboveActivity" },
            { label: "Below Games & Apps Settings", value: "belowActivity" },
            { label: "At the very bottom", value: "bottom" },
        ] as { label: string; value: SettingsLocation; default?: boolean; }[]
    },
    includeEwogInfoWhenCopying: {
        type: OptionType.BOOLEAN,
        description: "Also copy Ewog info (Ewog, Electron, Chromium) when clicking the version info in the bottom left area of the Settings page",
        default: true
    }
});

export default definePlugin({
    name: "Settings",
    description: "Adds Settings UI and debug info",
    authors: [Devs.Ven, Devs.Megu],
    tags: ["Utility"],
    required: true,

    settings,

    patches: [
        {
            find: "#{intl::COPY_VERSION}",
            replacement: [
                {
                    match: /\.RELEASE_CHANNEL/,
                    replace: "$&.replace(/^./, c => c.toUpperCase())"
                },
                {
                    match: /"footnote\/normal".{0,300}?(?=null!=(\i)&&(.{0,20}\i\.\i.{0,200}?,children:).{0,15}?("span"),{className:(\i\.\i),children:\["Build Override: ",\1\.id,\i\]\}\)\}\))/,
                    replace: (m, _buildOverride, makeRow, component, className) => {
                        return `${m},$self.makeInfoElements(${component},${className}).map(e=>${makeRow}e})),`;
                    }
                },
                {
                    match: /copyValue:\i\.join\(" "\)/g,
                    replace: "$& + $self.getInfoString()"
                }
            ]
        },
        {
            find: ".buildLayout().map",
            replacement: {
                match: /(\i)\.buildLayout\(\)(?=\.map)/,
                replace: "$self.buildLayout($1)"
            }
        }
    ],

    buildEntry(options: EntryOptions): SettingsLayoutNode {
        const { key, title, trTitle, panelTitle = title, trPanelTitle, Component, Icon } = options;
        const resolvedTrTitle = trTitle ?? CUSTOM_ENTRY_TR_FALLBACK[key] ?? CUSTOM_ENTRY_TR_FALLBACK[title] ?? title;
        const resolvedTrPanelTitle = trPanelTitle ?? (panelTitle === title ? resolvedTrTitle : (CUSTOM_ENTRY_TR_FALLBACK[panelTitle] ?? panelTitle));

        const panel: SettingsLayoutNode = {
            key: key + "_panel",
            type: LayoutTypes.PANEL,
            useTitle: () => t(panelTitle, resolvedTrPanelTitle, useEwogLanguage()),
            buildLayout: () => [{
                type: LayoutTypes.CATEGORY,
                key: key + "_category",
                buildLayout: () => [{
                    type: LayoutTypes.CUSTOM,
                    key: key + "_custom",
                    Component: Component,
                    useSearchTerms: () => {
                        const lang = useEwogLanguage();
                        const terms = lang === "tr"
                            ? [resolvedTrTitle, resolvedTrPanelTitle, title, panelTitle]
                            : [title, panelTitle, resolvedTrTitle, resolvedTrPanelTitle];
                        return [...new Set(terms)];
                    }
                }]
            }]
        };

        return ({
            key,
            type: LayoutTypes.SIDEBAR_ITEM,
            useTitle: () => t(title, resolvedTrTitle, useEwogLanguage()),
            icon: () => <Icon width={20} height={20} />,
            buildLayout: () => [panel]
        });
    },

    buildLayout(originalLayoutBuilder: SettingsLayoutBuilder) {
        const layout = originalLayoutBuilder.buildLayout();
        if (originalLayoutBuilder.key !== "$Root") return layout;
        if (!Array.isArray(layout)) return layout;
        if (layout.some(s => s?.key === "ewog_section")) return layout;

        const { buildEntry } = this;

        const ewogEntries: SettingsLayoutNode[] = [
            buildEntry({
                key: "ewog_main",
                title: "Ewog",
                trTitle: "Ewog",
                panelTitle: "Ewog Settings",
                trPanelTitle: "Ewog Ayarları",
                Component: EwogTab,
                Icon: MainSettingsIcon
            }),
            buildEntry({
                key: "ewog_plugins",
                title: "Plugins",
                trTitle: "Eklentiler",
                Component: PluginsTab,
                Icon: PluginsIcon
            }),
            buildEntry({
                key: "ewog_themes",
                title: "Themes",
                trTitle: "Temalar",
                Component: ThemesTab,
                Icon: PaintbrushIcon
            }),
            !IS_UPDATER_DISABLED && UpdaterTab && buildEntry({
                key: "ewog_updater",
                title: "Updater",
                trTitle: "Güncelleyici",
                panelTitle: "Ewog Updater",
                trPanelTitle: "Ewog Güncelleyici",
                Component: UpdaterTab,
                Icon: UpdaterIcon
            }),
            buildEntry({
                key: "ewog_changelog",
                title: "Changelog",
                trTitle: "Değişiklik Günlüğü",
                Component: ChangelogTab,
                Icon: LogIcon,
            }),
            buildEntry({
                key: "ewog_backup_restore",
                title: "Backup & Restore",
                trTitle: "Yedekle ve Geri Yükle",
                Component: BackupAndRestoreTab,
                Icon: BackupRestoreIcon
            }),
            !IS_STANDALONE && PatchHelperTab && buildEntry({
                key: "ewog_patch_helper",
                title: "Patch Helper",
                trTitle: "Yama Yardımcısı",
                Component: PatchHelperTab,
                Icon: PatchHelperIcon
            }),
            ...this.customEntries.map(buildEntry)
        ].filter(isTruthy);

        const ewogSection: SettingsLayoutNode = {
            key: "ewog_section",
            type: LayoutTypes.SECTION,
            useTitle: () => t("Ewog Settings", "Ewog Ayarları", useEwogLanguage()),
            buildLayout: () => ewogEntries
        };

        const { settingsLocation } = settings.store;

        const places: Record<SettingsLocation, string> = {
            top: "user_section",
            aboveNitro: "billing_section",
            belowNitro: "billing_section",
            aboveActivity: "games_and_apps_section",
            belowActivity: "games_and_apps_section",
            bottom: "utility_section"
        };

        const key = places[settingsLocation] ?? places.top;
        let idx = layout.findIndex(s => typeof s?.key === "string" && s.key === key);

        if (idx === -1) {
            idx = 2;
        } else if (settingsLocation.startsWith("below")) {
            idx += 1;
        }

        layout.splice(idx, 0, ewogSection);

        return layout;
    },

    customSections: [] as ((SectionTypes: Record<string, string>) => { section: string; element: ComponentType; label: string; id?: string; })[],
    customEntries: [] as EntryOptions[],

    get electronVersion() {
        return EwogNative.native.getVersions().electron ?? window.legcord?.electron ?? null;
    },

    get chromiumVersion() {
        try {
            return (
                EwogNative.native.getVersions().chrome ??
                // @ts-expect-error userAgentData types
                navigator.userAgentData?.brands?.find(
                    (b: { brand: string; }) => b.brand === "Chromium" || b.brand === "Google Chrome",
                )?.version ??
                null
            );
        } catch {
            return null;
        }
    },

    getVersionInfo(support = true) {
        let version = "";

        if (IS_DEV) version = "Dev Build";
        if (IS_WEB) version = "Web";
        if (IS_VESKTOP) version = `Vesktop v${EwogDesktopNative.app.getVersion()}`;
        if (IS_EWOG_DESKTOP) version = `EwogDesktop v${EwogDesktopNative.app.getVersion()}`;
        if (IS_STANDALONE) version = "Standalone";

        return support && version ? ` (${version})` : version;
    },

    getInfoRows() {
        const { electronVersion, chromiumVersion, getVersionInfo } = this;

        const rows = [`Ewog ${gitHashShort}${getVersionInfo()}`];

        if (electronVersion) rows.push(`Electron ${electronVersion}`);
        if (chromiumVersion) rows.push(`Chromium ${chromiumVersion}`);

        return rows;
    },

    getInfoString() {
        if (!settings.store.includeEwogInfoWhenCopying) return "";
        return "\n" + this.getInfoRows().join("\n");
    },

    makeInfoElements(Component: ComponentType<PropsWithChildren<{ className?: string; }>>, className: string) {
        return this.getInfoRows().map((text, i) =>
            <Component key={i} className={className}>{text}</Component>
        );
    }
});
