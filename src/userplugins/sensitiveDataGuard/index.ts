import "./style.css";

import { bypass, bypassKey, undoApplies } from "@userplugins/undoSend/state";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { confirmSensitive, settings } from "./scan";

export default definePlugin({
    name: "SensitiveDataGuard",
    description: "Scan outgoing messages for sensitive data such as ID numbers, IBANs, card numbers, passwords, tokens, phone numbers, or email addresses and ask for confirmation before sending.",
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
