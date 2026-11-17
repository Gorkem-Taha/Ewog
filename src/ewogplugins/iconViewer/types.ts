import { Icon } from "@vencord/discord-types";

export type IconsDef = Record<string, Icon>;

export interface CssColorData {
    name: string;
    css: string;
    key: string;
}

export type IconSize = "xxs" | "xs" | "sm" | "md" | "lg";
