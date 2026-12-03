import "./ipcMain";

import { app, net, protocol } from "electron";
import { join } from "path";
import { pathToFileURL } from "url";

import { getBackgroundMediaPath } from "./backgroundMedia";
import { initCsp } from "./csp";
import { RendererSettings } from "./settings";
import { IS_VANILLA, THEMES_DIR } from "./utils/constants";
import { ensureSafePath } from "./utils/ensureSafePath";
import { installExt } from "./utils/extensions";

if (!IS_VANILLA && !IS_EXTENSION) {
    app.whenReady().then(() => {
        protocol.handle("ewog", req => {
            const { url: unsafeUrl } = req;
            let url = decodeURI(unsafeUrl).slice("ewog://".length).replace(/\?[^#]*$/, "");

            if (url.endsWith("/")) url = url.slice(0, -1);

            if (url === "/background") {
                const mediaPath = getBackgroundMediaPath();
                if (!mediaPath) {
                    return new Response(null, { status: 404 });
                }
                const range = req.headers.get("range");
                return net.fetch(
                    pathToFileURL(mediaPath).toString(),
                    range ? { headers: { range } } : undefined
                );
            }

            if (url.startsWith("/themes/")) {
                const theme = url.slice("/themes/".length);

                const safeUrl = ensureSafePath(THEMES_DIR, theme);
                if (!safeUrl) {
                    return new Response(null, {
                        status: 404
                    });
                }

                return net.fetch(pathToFileURL(safeUrl).toString());
            }

            // Source Maps! Maybe there's a better way but since the renderer is executed
            // from a string I don't think any other form of sourcemaps would work

            switch (url) {
                case "renderer.js.map":
                case "preload.js.map":
                case "patcher.js.map":
                case "main.js.map":
                    return net.fetch(pathToFileURL(join(__dirname, url)).toString());
                default:
                    return new Response(null, {
                        status: 404
                    });
            }
        });

        try {
            if (RendererSettings.store.enableReactDevtools)
                installExt("fmkadmapgofadopljbjfkapdkoienihi")
                    .then(() => console.info("[Ewog] Installed React Developer Tools"))
                    .catch(err => console.error("[Ewog] Failed to install React Developer Tools", err));
        } catch { }

        initCsp();
    });
}

if (IS_DISCORD_DESKTOP) {
    require("./patcher");
}
