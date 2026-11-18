import "./style.css";

import { bypass, bypassKey, undoApplies } from "@userplugins/eUndo/state";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { confirmSensitive, settings } from "./scan";

export default definePlugin({
    name: "ESensitive",
    description: "Göndermeden önce mesajında TC kimlik no, IBAN, kart numarası, şifre, token, telefon ya da e-posta gibi hassas bilgiler var mı bakar, varsa onay ister.",
    tags: ["Privacy", "Chat"],
    authors: [EwogDevs.OWog],
    settings,

    async onBeforeMessageSend(channelId, message, options) {
        if (bypass.has(bypassKey(channelId, message.content)) || undoApplies(channelId, options)) return;
        if (!await confirmSensitive(message.content)) return { cancel: true };
    },

    async onBeforeMessageEdit(_, __, message) {
        if (settings.store.edits && !await confirmSensitive(message.content)) return { cancel: true };
    }
});
