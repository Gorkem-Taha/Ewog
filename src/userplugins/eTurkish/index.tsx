import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import type { MessageObject } from "@api/MessageEvents";
import { definePluginSettings } from "@api/Settings";
import { isProtocolText } from "@userplugins/eEncrypt/crypto";
import { bypass, bypassKey } from "@userplugins/eUndo/state";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";

import { deasciify } from "./deasciify";

const cl = classNameFactory("vc-eturkish-");

const settings = definePluginSettings({
    active: {
        type: OptionType.BOOLEAN,
        description: "Gönderilen mesajlardaki Türkçe karakterleri düzelt. Sohbet kutusundaki Ç düğmesiyle de açılıp kapanır.",
        default: true
    },
    edits: {
        type: OptionType.BOOLEAN,
        description: "Düzenlenen mesajlara da uygula.",
        default: true
    }
});

const PROTECTED = /```[\s\S]*?```|`[^`]*`|https?:\/\/\S+|<[@#:a-z][^>]*>|:\w+:|@\w+/gi;

function fix(content: string) {
    let result = "";
    let last = 0;
    for (const match of content.matchAll(PROTECTED)) {
        result += deasciify(content.slice(last, match.index)) + match[0];
        last = match.index + match[0].length;
    }
    return result + deasciify(content.slice(last));
}

function apply(message: MessageObject) {
    if (settings.store.active && !isProtocolText(message.content)) message.content = fix(message.content);
}

const ACTIVE_KEY: ["active"] = ["active"];

const TurkishButton: ChatBarButtonFactory = ({ isMainChat }) => {
    const { active } = settings.use(ACTIVE_KEY);
    if (!isMainChat) return null;

    return (
        <ChatBarButton
            tooltip={active ? "Türkçe karakter düzeltme açık" : "Türkçe karakter düzeltme kapalı"}
            onClick={() => settings.store.active = !active}
        >
            <span className={cl("icon", { off: !active })}>Ç</span>
        </ChatBarButton>
    );
};

function TurkishIcon() {
    return <span className={cl("icon")}>Ç</span>;
}

export default definePlugin({
    name: "ETurkish",
    description: "Türkçe karaktersiz yazdığın mesajları gönderilmeden önce düzeltir (cok → çok, gelistirecegimiz → geliştireceğimiz). Kod, link, etiket ve emojilere dokunmaz.",
    tags: ["Chat", "Utility"],
    authors: [EwogDevs.OWog],
    settings,

    chatBarButton: {
        icon: TurkishIcon,
        render: TurkishButton
    },

    onBeforeMessageSend(channelId, message) {
        if (!bypass.has(bypassKey(channelId, message.content))) apply(message);
    },

    onBeforeMessageEdit(_, __, message) {
        if (settings.store.edits) apply(message);
    }
});
