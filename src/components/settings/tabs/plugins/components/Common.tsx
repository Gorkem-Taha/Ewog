import { type EwogLanguage, getLocalizedSettingDescription, getLocalizedSettingLabel, t, useEwogLanguage } from "@api/EwogI18n";
import { Text } from "@components/Text";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import { wordsFromCamel, wordsToTitle } from "@utils/text";
import { DefinedSettings, PluginSettingDefCommon } from "@utils/types";
import { useEffect, useState } from "@webpack/common";
import { PropsWithChildren } from "react";

export const cl = classNameFactory("vc-plugins-setting-");

interface SettingBaseProps<T> {
    setting: T;
    onChange(newValue: any): void;
    pluginSettings: {
        [setting: string]: any;
        enabled: boolean;
    };
    id: string;
    definedSettings: DefinedSettings;
    closePluginSettings(): void;
}

export type SettingProps<T extends PluginSettingDefCommon> = SettingBaseProps<T>;
export type ComponentSettingProps<T extends Omit<PluginSettingDefCommon, "description" | "placeholder">> = SettingBaseProps<T>;

// Local state that resets whenever the stored value changes, e.g. when a setting is changed from outside the settings modal
export function useSettingState<T>(value: T) {
    const [state, setState] = useState(value);
    useEffect(() => setState(value), [value]);

    return [state, setState] as const;
}

export function resolveError(isValidResult: boolean | string, lang?: EwogLanguage) {
    if (typeof isValidResult === "string") return isValidResult;

    return isValidResult ? null : t("Invalid input provided", "Geçersiz değer girildi", lang);
}

interface SettingsSectionProps extends PropsWithChildren {
    name?: string;
    id: string;
    pluginName?: string;
    description: string;
    error?: string | null;
    inlineSetting?: boolean;
    tag?: "label" | "div";
}

export function SettingsSection({ tag: Tag = "div", name, id, pluginName, description, error, inlineSetting, children }: SettingsSectionProps) {
    const lang = useEwogLanguage();
    const localizedLabel = getLocalizedSettingLabel(pluginName, id, name, lang);
    const localizedDesc = getLocalizedSettingDescription(pluginName, id, description, lang);

    return (
        <Tag className={cl("section")}>
            <div className={classes(cl("content"), inlineSetting && cl("inline"))}>
                <div className={cl("label")}>
                    <Text className={cl("title")} size="md" weight="medium">{localizedLabel ?? wordsToTitle(wordsFromCamel(id))}</Text>
                    {localizedDesc && <Text className={cl("description")} size="sm">{localizedDesc}</Text>}
                </div>
                {children}
            </div>
            {error && <Text className={cl("error")} size="sm">{error}</Text>}
        </Tag>
    );
}
