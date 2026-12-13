import { getLocalizedSelectLabel, t, useEwogLanguage } from "@api/EwogI18n";
import { isSettingDisabled } from "@api/PluginManager";
import { PluginSettingSelectDef } from "@utils/types";
import { React, Select, useState } from "@webpack/common";

import { resolveError, SettingProps, SettingsSection, useSettingState } from "./Common";

export function SelectSetting({ setting, pluginSettings, definedSettings, onChange, id }: SettingProps<PluginSettingSelectDef>) {
    const lang = useEwogLanguage();
    const def = pluginSettings[id] ?? setting.options?.find(o => o.default)?.value;

    const [state, setState] = useSettingState<any>(def ?? null);
    const [error, setError] = useState<string | null>(null);

    function handleChange(newValue: any) {
        const isValid = setting.isValid?.call(definedSettings, newValue) ?? true;

        setState(newValue);
        setError(resolveError(isValid, lang));

        if (isValid === true) {
            onChange(newValue);
        }
    }

    const localizedOptions = setting.options.map(opt => ({
        ...opt,
        label: getLocalizedSelectLabel(definedSettings.pluginName, id, opt.value, opt.label, lang)
    }));

    return (
        <SettingsSection name={setting.displayName} id={id} pluginName={definedSettings.pluginName} description={setting.description} error={error}>
            <Select
                placeholder={setting.placeholder ?? t("Select an option", "Bir seçenek seç", lang)}
                options={localizedOptions}
                maxVisibleItems={5}
                closeOnSelect={true}
                select={handleChange}
                isSelected={v => v === state}
                serialize={v => String(v)}
                isDisabled={isSettingDisabled(definedSettings, setting)}
                {...setting.componentProps}
            />
        </SettingsSection>
    );
}
