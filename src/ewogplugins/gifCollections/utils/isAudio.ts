import { getUrlExtension } from "./getUrlExtension";

const audioExtensions = ["mp3", "wav", "ogg", "aac", "m4a", "wma", "flac"];

export function isAudio(url: string) {
    const extension = getUrlExtension(url);
    return extension && audioExtensions.includes(extension);
}
