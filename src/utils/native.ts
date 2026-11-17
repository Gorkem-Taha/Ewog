export function relaunch() {
    if (IS_DISCORD_DESKTOP)
        window.DiscordNative.app.relaunch();
    else if (IS_VESKTOP || IS_EWOG_DESKTOP)
        window.EwogDesktopNative.app.relaunch();
    else
        location.reload();
}

export function showItemInFolder(path: string) {
    if (IS_DISCORD_DESKTOP)
        window.DiscordNative.fileManager.showItemInFolder(path);
    else
        window.EwogDesktopNative.fileManager.showItemInFolder(path);
}
