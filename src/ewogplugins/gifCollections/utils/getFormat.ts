import { Format } from "../types";
import { getUrlExtension } from "./getUrlExtension";

const videoExtensions = ["mp4", "ogg", "webm", "avi", "wmv", "flv", "mov", "mkv", "m4v"];

export function getFormat(url: string) {
    const extension = getUrlExtension(url);
    return extension != null && videoExtensions.includes(extension) ? Format.VIDEO : Format.IMAGE;
}
