import { t, useEwogLanguage } from "@api/EwogI18n";
import { isSettingDisabled } from "@api/PluginManager";
import { PluginSettingStringDef } from "@utils/types";
import { React, TextArea, TextInput, useState } from "@webpack/common";

import { resolveError, SettingProps, SettingsSection, useSettingState } from "./Common";

export function TextSetting({ setting, pluginSettings, definedSettings, id, onChange }: SettingProps<PluginSettingStringDef>) {
    const lang = useEwogLanguage();
    const [state, setState] = useSettingState(pluginSettings[id] ?? setting.default ?? null);
    const [error, setError] = useState<string | null>(null);

    function handleChange(newValue: string) {
        const isValid = setting.isValid?.call(definedSettings, newValue) ?? true;

        setState(newValue);
        setError(resolveError(isValid, lang));

        if (isValid === true) {
            onChange(newValue);
        }
    }

    return (
        <SettingsSection name={setting.displayName} id={id} pluginName={definedSettings.pluginName} description={setting.description} error={error}>
            {setting.multiline
                ? <TextArea
                    placeholder={setting.placeholder ?? t("Enter a value", "Bir değer gir", lang)}
                    value={state}
                    onChange={handleChange}
                    disabled={isSettingDisabled(definedSettings, setting)}
                    {...setting.componentProps} />
                : <TextInput
                    type="text"
                    placeholder={setting.placeholder ?? t("Enter a value", "Bir değer gir", lang)}
                    value={state}
                    onChange={handleChange}
                    maxLength={null}
                    disabled={isSettingDisabled(definedSettings, setting)}
                    {...setting.componentProps}
                />
            }
        </SettingsSection>
    );
}
