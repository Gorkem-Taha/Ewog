import "./style.css";

import ErrorBoundary from "@components/ErrorBoundary";
import { Devs, EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

import { setManaBaseRadioGroup } from "./components/LanguageSelectionModal";
import { VoiceMessageButton } from "./components/VoiceMessageButton";
import { migrateLegacyModel, settings } from "./settings";
import { deleteLegacyCache } from "./utils/cache";
import { terminateWorker } from "./utils/worker";

const VoiceMessageButtonWrapped = ErrorBoundary.wrap(VoiceMessageButton, { noop: true });

export default definePlugin({
    name: "VoiceMessageTranscriber",
    authors: [Devs.TheSun, EwogDevs.tt],
    description: "On-device transcriptions for voice messages powered by Whisper",
    tags: ["Chat", "Media", "Utility", "Voice"],
    patches: [
        {
            find: ".VOICE_MESSAGE)),",
            replacement: {
                match: /"source",{src:(\i).{0,700}duration:\i}\),/,
                replace: "$&$self.button($1),"
            }
        },
        {
            find: '"data-mana-component":"BaseRadioGroup"',
            replacement: {
                match: /(?=function (\i)\(\i\)\{.{0,400}"data-mana-component":"BaseRadioGroup")/,
                replace: "$self.ManaBaseRadioGroup=$1;"
            }
        },
    ],
    set ManaBaseRadioGroup(value: Parameters<typeof setManaBaseRadioGroup>[0]) {
        setManaBaseRadioGroup(value);
    },
    settings,

    start() {
        migrateLegacyModel();
        deleteLegacyCache();
    },

    stop() {
        terminateWorker();
    },

    button(src: string) {
        return <VoiceMessageButtonWrapped src={src} />;
    },
});
