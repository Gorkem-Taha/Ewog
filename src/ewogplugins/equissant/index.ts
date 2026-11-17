import { AudioPlayerInterface, createAudioPlayer } from "@api/AudioPlayer";
import { definePluginSettings } from "@api/Settings";
import { Devs, EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

let clickCount = 0;
let croissant: AudioPlayerInterface | null = null;

function play() {
    const triggerAmount = settings.store.amount;
    clickCount++;

    if (clickCount % triggerAmount === 0) {
        croissant?.play();
        clickCount = 0;
    }
}

const settings = definePluginSettings({
    amount: {
        type: OptionType.NUMBER,
        description: "amount of clicks to trigger crossant",
        default: 10,
    }
});

export default definePlugin({
    name: "Equissant",
    description: "Crossant every specified amount of clicks :trolley:",
    tags: ["Fun"],
    authors: [EwogDevs.SomeAspy, Devs.thororen],
    dependencies: ["AudioPlayerAPI"],
    settings,
    start() {
        croissant = createAudioPlayer("https://github.com/Equicord/Equibored/raw/main/sounds/equissant/croissant.mp3", { persistent: true });
        document.addEventListener("click", play);
    },
    stop() {
        croissant?.delete();
        document.removeEventListener("click", play);
    }
});
