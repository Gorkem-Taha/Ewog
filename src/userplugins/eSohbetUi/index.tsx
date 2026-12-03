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
        description: "Mesaj yazma çubuğunu yüzen buzlu cam görünümüne geçir.",
        default: true,
        onChange: syncAttributes
    },
    modernReplies: {
        type: OptionType.BOOLEAN,
        description: "Yanıt önizlemelerine vurgu çizgili modern kart görünümü uygula.",
        default: true,
        onChange: syncAttributes
    },
    glassCodeblocks: {
        type: OptionType.BOOLEAN,
        description: "Kod bloklarını yuvarlatılmış buzlu cam çerçeve ile güzelleştir.",
        default: true,
        onChange: syncAttributes
    }
});

export default definePlugin({
    name: "ESohbetUi",
    description: "Sohbet alanına yüzen buzlu cam mesaj çubuğu, modern yanıt önizlemeleri, akıcı mesaj vurgusu ve şık kod blokları kazandırır.",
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
