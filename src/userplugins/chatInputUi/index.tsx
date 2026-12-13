import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

const ATTR_ROOT = "data-esohbet-ui";
const ATTR_COMPOSER = "data-esohbet-composer";
const ATTR_REPLIES = "data-esohbet-replies";
const ATTR_CODEBLOCKS = "data-esohbet-codeblocks";

function syncAttributes() {
    const root = document.documentElement;
    const { floatingComposer, modernReplies, glassCodeblocks } = settings.store;

    root.setAttribute(ATTR_ROOT, "true");
    if (floatingComposer) root.setAttribute(ATTR_COMPOSER, "true");
    else root.removeAttribute(ATTR_COMPOSER);

    if (modernReplies) root.setAttribute(ATTR_REPLIES, "true");
    else root.removeAttribute(ATTR_REPLIES);

    if (glassCodeblocks) root.setAttribute(ATTR_CODEBLOCKS, "true");
    else root.removeAttribute(ATTR_CODEBLOCKS);
}

function clearAttributes() {
    const root = document.documentElement;
    root.removeAttribute(ATTR_ROOT);
    root.removeAttribute(ATTR_COMPOSER);
    root.removeAttribute(ATTR_REPLIES);
    root.removeAttribute(ATTR_CODEBLOCKS);
}

const settings = definePluginSettings({
    floatingComposer: {
        type: OptionType.BOOLEAN,
        description: "Style the message composer as a floating frosted glass bar.",
        default: true,
        onChange: syncAttributes
    },
    modernReplies: {
        type: OptionType.BOOLEAN,
        description: "Apply accented modern card styling to reply previews.",
        default: true,
        onChange: syncAttributes
    },
    glassCodeblocks: {
        type: OptionType.BOOLEAN,
        description: "Enhance code blocks with rounded frosted glass frames.",
        default: true,
        onChange: syncAttributes
    }
});

export default definePlugin({
    name: "ChatInputUI",
    description: "Upgrades the chat area with a floating frosted glass composer, modern reply previews, smooth message highlights, and styled code blocks.",
    tags: ["Appearance", "Chat"],
    authors: [EwogDevs.OWog],
    enabledByDefault: true,
    settings,

    start() {
        syncAttributes();
    },

    stop() {
        clearAttributes();
    }
});
