import { PluginSettingComponentDef } from "@utils/types";

import { ComponentSettingProps } from "./Common";

export function ComponentSetting({ setting, onChange, closePluginSettings }: ComponentSettingProps<PluginSettingComponentDef>) {
    return setting.component({ setValue: onChange, option: setting, closePluginSettings });
}
