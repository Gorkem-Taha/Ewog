import { t, useEwogLanguage } from "@api/EwogI18n";
import { FolderIcon, PaintbrushIcon, PlusIcon, RestartIcon } from "@components/Icons";
import { QuickAction, QuickActionCard } from "@components/settings";
import { findLazy } from "@webpack";
import { React } from "@webpack/common";
import type { ComponentType, Ref, SyntheticEvent } from "react";

type FileInputType = ComponentType<{
    ref: Ref<HTMLInputElement>;
    onChange: (e: SyntheticEvent<HTMLInputElement>) => void;
    multiple?: boolean;
    filters?: { name?: string; extensions: string[]; }[];
}>;

const FileInput: FileInputType = findLazy(m => m.prototype?.activateUploadDialogue && m.prototype.setRef);

export interface QuickActionsSectionProps {
    fileInputRef: any;
    onFileUpload: (e: SyntheticEvent<HTMLInputElement>) => void;
    refreshLocalThemes: () => void;
}

export function QuickActionsSection({ fileInputRef, onFileUpload, refreshLocalThemes }: QuickActionsSectionProps) {
    const lang = useEwogLanguage();

    return (
        <QuickActionCard>
            {IS_WEB ? (
                <QuickAction
                    text={
                        <span style={{ position: "relative" }}>
                            {t("Upload Theme", "Tema Yükle", lang)}
                            <FileInput
                                ref={fileInputRef}
                                onChange={onFileUpload}
                                multiple={true}
                                filters={[{ extensions: ["css"] }]}
                            />
                        </span>
                    }
                    Icon={PlusIcon}
                />
            ) : (
                <QuickAction
                    text={t("Open Themes Folder", "Tema Klasörünü Aç", lang)}
                    action={() => EwogNative.themes.openFolder()}
                    Icon={FolderIcon}
                />
            )}
            <QuickAction
                text={t("Load missing Themes", "Eksik Temaları Yükle", lang)}
                action={refreshLocalThemes}
                Icon={RestartIcon}
            />
            <QuickAction
                text={t("Edit QuickCSS", "QuickCSS Düzenle", lang)}
                action={() => EwogNative.quickCss.openEditor()}
                Icon={PaintbrushIcon}
            />
        </QuickActionCard>
    );
}
