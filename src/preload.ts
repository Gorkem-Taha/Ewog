import { debounce } from "@shared/debounce";
import { IpcEvents } from "@shared/IpcEvents";
import { contextBridge, webFrame } from "electron/renderer";

import EwogNative, { invoke, sendSync } from "./EwogNative";

// Monaco popout
if (location.href === DESKTOP_MONACO_EDITOR_URL) {
    contextBridge.exposeInMainWorld("setCss", debounce(EwogNative.quickCss.set));
    contextBridge.exposeInMainWorld("getCurrentCss", EwogNative.quickCss.get);
    contextBridge.exposeInMainWorld("getTheme", EwogNative.quickCss.getEditorTheme);
}
// Discord
else {
    contextBridge.exposeInMainWorld("EwogNative", EwogNative);
    invoke(IpcEvents.INIT_FILE_WATCHERS);

    if (IS_DISCORD_DESKTOP) {
        webFrame.executeJavaScript(sendSync<string>(IpcEvents.PRELOAD_GET_RENDERER_JS));
        // Not supported in sandboxed preload scripts but Discord doesn't support it either so who cares
        require(process.env.DISCORD_PRELOAD!);
    }
}
