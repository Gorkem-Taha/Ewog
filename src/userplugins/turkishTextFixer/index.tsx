import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { t, useEwogLanguage } from "@api/EwogI18n";
import type { MessageObject } from "@api/MessageEvents";
import { definePluginSettings } from "@api/Settings";
import { isProtocolText } from "@userplugins/endToEndEncryption/crypto";
import { bypass, bypassKey } from "@userplugins/undoSend/state";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";

import { deasciify } from "./deasciify";

const cl = classNameFactory("vc-eturkish-");

const settings = definePluginSettings({
    active: {
        type: OptionType.BOOLEAN,
        description: "Automatically restore Turkish diacritics in outgoing messages. Can also be toggled with the Ç button in the chat bar.",
        default: true
    },
    edits: {
        type: OptionType.BOOLEAN,
        description: "Also apply diacritic restoration when editing messages.",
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
    const lang = useEwogLanguage();
    const { active } = settings.use(ACTIVE_KEY);
    if (!isMainChat) return null;

    return (
        <ChatBarButton
            tooltip={active ? t("Turkish text fixer enabled", "Türkçe karakter düzeltme açık", lang) : t("Turkish text fixer disabled", "Türkçe karakter düzeltme kapalı", lang)}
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
    name: "TurkishTextFixer",
    description: "Restores missing Turkish diacritics in outgoing messages before sending while preserving code blocks, links, mentions, and emojis.",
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
