import { RendererSettings } from "@main/settings";
import { app, session } from "electron";

app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ["https://www.youtube.com/embed/*"] }, ({ requestHeaders, resourceType }, callback) => {
        if (resourceType === "subFrame" && RendererSettings.store.plugins?.FixYoutubeEmbeds?.enabled)
            requestHeaders.Referer = "https://media.discordapp.com/";

        callback({ requestHeaders });
    });
});
