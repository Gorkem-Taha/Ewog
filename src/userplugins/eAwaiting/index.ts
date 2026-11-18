import "./style.css";

import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { SnowflakeUtils } from "@webpack/common";

import { flushAwaiting, isTracked, loadAwaiting, record, settings } from "./store";

interface RawMessage {
    id: string;
    channel_id: string;
    content: string;
    author: { id: string; };
    attachments?: unknown[];
}

function track(message: RawMessage) {
    if (!isTracked(message.channel_id)) return;
    record(message.channel_id, {
        authorId: message.author.id,
        messageId: message.id,
        time: SnowflakeUtils.extractTimestamp(message.id),
        snippet: message.content ? snippet(message.content) : message.attachments?.length ? "(ek dosya)" : "(mesaj)"
    });
}

export default definePlugin({
    name: "EAwaiting",
    description: "Son mesajı karşı tarafın attığı ve senin bir süredir cevaplamadığın DM'leri EInbox'taki Cevap bekleyenler bölümünde listeler.",
    tags: ["Chat", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (!optimistic) track(message);
        },
        LOAD_MESSAGES_SUCCESS({ messages }: { messages: RawMessage[]; }) {
            if (messages[0]) track(messages[0]);
        }
    },

    start: loadAwaiting,
    stop: flushAwaiting
});
