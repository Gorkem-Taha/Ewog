import { t, useEwogLanguage } from "@api/EwogI18n";
import { isSettingDisabled } from "@api/PluginManager";
import { OptionType, PluginSettingBigIntDef, PluginSettingNumberDef } from "@utils/types";
import { React, TextInput, useState } from "@webpack/common";

import { resolveError, SettingProps, SettingsSection, useSettingState } from "./Common";

const MAX_SAFE_NUMBER = BigInt(Number.MAX_SAFE_INTEGER);

export function NumberSetting({ setting, pluginSettings, definedSettings, id, onChange }: SettingProps<PluginSettingNumberDef | PluginSettingBigIntDef>) {
    const lang = useEwogLanguage();

    function serialize(value: any) {
        if (setting.type === OptionType.BIGINT) return BigInt(value);
        return Number(value);
    }

    const [state, setState] = useSettingState<any>(`${pluginSettings[id] ?? setting.default ?? 0}`);
    const [error, setError] = useState<string | null>(null);

    function getRangeError(value: number | bigint) {
        const { min, max } = setting;
        if ((min == null || value >= min) && (max == null || value <= max)) return null;

        if (min != null && max != null) return t(`Value must be between ${min} and ${max}`, `Değer ${min} ile ${max} arasında olmalıdır`, lang);
        return min != null
            ? t(`Value must be at least ${min}`, `Değer en az ${min} olmalıdır`, lang)
            : t(`Value must be at most ${max}`, `Değer en fazla ${max} olmalıdır`, lang);
    }

    function handleChange(newValue: any) {
        const isValid = getRangeError(serialize(newValue)) ?? setting.isValid?.call(definedSettings, newValue) ?? true;

        setError(resolveError(isValid, lang));

        if (isValid === true) {
            onChange(serialize(newValue));
        }

        if (setting.type === OptionType.NUMBER && BigInt(newValue) >= MAX_SAFE_NUMBER) {
            setState(`${Number.MAX_SAFE_INTEGER}`);
        } else {
            setState(newValue);
        }
    }

    return (
        <SettingsSection name={setting.displayName} id={id} pluginName={definedSettings.pluginName} description={setting.description} error={error}>
            <TextInput
                type="number"
                pattern="-?[0-9]+"
                placeholder={setting.placeholder ?? t("Enter a number", "Bir sayı gir", lang)}
                value={state}
                onChange={handleChange}
                disabled={isSettingDisabled(definedSettings, setting)}
                {...setting.componentProps}
            />
        </SettingsSection>
    );
}
