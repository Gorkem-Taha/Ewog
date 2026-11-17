import { Button } from "@components/Button";
import { Heading } from "@components/Heading";
import { cl, Native, settings } from "@ewogplugins/messageLoggerEnhanced/index";
import { DEFAULT_IMAGE_CACHE_DIR } from "@ewogplugins/messageLoggerEnhanced/utils/constants";
import { copyWithToast } from "@utils/discord";
import { classes } from "@utils/misc";
import { findCssClassesLazy } from "@webpack";
import { showToast } from "@webpack/common";

const inputClasses = findCssClassesLazy("input", "inputWrapper", "editable") as Record<string, string>;

function createDirSelector(settingKey: "logsDir" | "imageCacheDir", successMessage: string) {
    return function DirSelector({ option }) {
        if (IS_WEB) return null;

        return (
            <section>
                <Heading tag="h5">{option.description}</Heading>
                <SelectFolderInput
                    settingsKey={settingKey}
                    successMessage={successMessage}
                />
            </section>
        );
    };
}

export const ImageCacheDir = createDirSelector("imageCacheDir", "Successfully updated Image Cache Dir");
export const LogsDir = createDirSelector("logsDir", "Successfully updated Logs Dir");

interface Props {
    settingsKey: "imageCacheDir" | "logsDir",
    successMessage: string,
}

export function SelectFolderInput({ settingsKey, successMessage }: Props) {
    const path = settings.store[settingsKey];

    function getDirName(path: string) {
        const parts = path.split("\\").length > 1 ? path.split("\\") : path.split("/");

        return parts.slice(parts.length - 2, parts.length).join("\\");
    }

    async function onFolderSelect() {
        try {
            const res = await Native.chooseDir(settingsKey);
            settings.store[settingsKey] = res;

            return showToast({ text: successMessage, variant: "success" });
        } catch (err) {
            showToast({ text: "Failed to update directory", variant: "critical" });
        }
    }

    return (
        <div className={classes(cl("folder-upload-container"), inputClasses.input)}>
            <div onClick={() => copyWithToast(path)} className={cl("folder-upload-input")}>
                {path == null || path === DEFAULT_IMAGE_CACHE_DIR ? "Choose Folder" : getDirName(path)}
            </div>
            <Button
                className={cl("folder-upload-button")}
                size="small"
                onClick={onFolderSelect}
            >
                Browse
            </Button>
        </div >
    );

}
