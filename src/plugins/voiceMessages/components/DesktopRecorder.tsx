import { Button } from "@components/Button";
import { useFluxSubscription } from "@utils/react";
import { PluginNative } from "@utils/types";
import { MediaEngineStore, showToast, useRef, useState } from "@webpack/common";

import { settings, type VoiceRecorder } from "..";

const Native = VencordNative.pluginHelpers.VoiceMessages as PluginNative<typeof import("../native")>;

export const VoiceRecorderDesktop: VoiceRecorder = ({ setAudioBlob, onRecordingChange }) => {
    const [recording, setRecording] = useState(false);
    const closed = useRef(false);

    useFluxSubscription("VENCORD_STOP_RECORDING", () => {
        closed.current = true;
        stopRecording();
    });

    function changeRecording(recording: boolean) {
        setRecording(recording);
        onRecordingChange(recording);
    }

    function stopRecording() {
        if (!recording) return;

        const discordVoice = DiscordNative.nativeModules.requireModule("discord_voice");

        discordVoice.stopLocalAudioRecording(async (filePath: string) => {
            if (filePath) {
                const buf = await Native.readRecording(filePath);
                if (buf)
                    setAudioBlob(new Blob([new Uint8Array(buf)], { type: "audio/ogg; codecs=opus" }));
                else
                    showToast({ text: "Failed to finish recording", variant: "critical" });
            }
            changeRecording(false);
        });
    }

    function toggleRecording() {
        const discordVoice = DiscordNative.nativeModules.requireModule("discord_voice");
        const nowRecording = !recording;

        if (nowRecording) {
            discordVoice.startLocalAudioRecording(
                {
                    echoCancellation: settings.store.echoCancellation,
                    noiseCancellation: settings.store.noiseSuppression,
                    deviceId: MediaEngineStore.getInputDeviceId(),
                },
                (success: boolean) => {
                    // native recording can finish starting after the modal has closed
                    if (closed.current) {
                        if (success) discordVoice.stopLocalAudioRecording(filePath => filePath && Native.readRecording(filePath));
                        return;
                    }

                    if (success)
                        changeRecording(true);
                    else
                        showToast({ text: "Failed to start recording", variant: "critical" });
                }
            );
        } else {
            stopRecording();
        }
    }

    return (
        <Button onClick={toggleRecording}>
            {recording ? "Stop" : "Start"} recording
        </Button>
    );
};
