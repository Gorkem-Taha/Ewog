import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

import {
    type AutoDuckConfig,
    autoDuckController,
    type RtcConnectionStatePayload,
    type SpeakingEventPayload,
    type VoiceChannelSelectPayload,
    type VoiceStateUpdatesPayload
} from "./autoDuck";
import { MusicPlayerCard } from "./PlayerCard";

const settings = definePluginSettings({
    showWhenPaused: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Keep the music player card visible while playback is paused."
    },
    preferSpotifyConnect: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Prefer Discord's Spotify Connect API (playlists, volume, shuffle, and repeat) when Spotify is running."
    },
    showVolume: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show the volume control button in the player card."
    },
    showPlaylists: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show the playlist switcher button in the player card."
    },
    showLyrics: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show the synced lyrics (karaoke) button in the player card."
    },
    autoDuckEnabled: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Auto-duck music volume while someone is speaking in your connected voice channel, then restore it after silence.",
        onChange(enabled: boolean) {
            if (!enabled) {
                autoDuckController.resetAndRestore();
            }
        }
    },
    autoDuckLevel: {
        type: OptionType.SLIDER,
        markers: [10, 20, 30, 40, 50, 60, 70],
        default: 30,
        stickToMarkers: false,
        description: "Target music volume (%) while someone is speaking in voice chat. Never raises volume above the current level."
    },
    autoDuckTrigger: {
        type: OptionType.SELECT,
        description: "Choose whose voice speech triggers automatic music ducking.",
        options: [
            { label: "When others speak (Recommended)", value: "others", default: true },
            { label: "When anyone speaks (including me)", value: "anyone" },
            { label: "Only when I speak", value: "self" }
        ],
        onChange() {
            autoDuckController.handleTriggerChange();
        }
    },
    autoDuckReleaseMs: {
        type: OptionType.SLIDER,
        markers: [500, 1000, 1500, 2500, 4000],
        default: 1500,
        stickToMarkers: true,
        description: "Milliseconds of silence after speaking stops before restoring the original music volume."
    }
});

function getAutoDuckConfig(): AutoDuckConfig {
    const trigger = settings.store.autoDuckTrigger;
    return {
        enabled: Boolean(settings.store.autoDuckEnabled),
        level: typeof settings.store.autoDuckLevel === "number" ? settings.store.autoDuckLevel : 30,
        trigger: trigger === "anyone" || trigger === "self" ? trigger : "others",
        releaseMs: typeof settings.store.autoDuckReleaseMs === "number" ? settings.store.autoDuckReleaseMs : 1500,
        preferSpotifyConnect: Boolean(settings.store.preferSpotifyConnect)
    };
}

export default definePlugin({
    name: "MusicControls",
    description: "Adds a universal music and playlist controller above the bottom-left user panel with Linux MPRIS2, Windows media controls, and Spotify Connect support.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Activity", "Utility"],
    enabledByDefault: true,
    settings,

    flux: {
        SPEAKING(payload: SpeakingEventPayload) {
            autoDuckController.handleSpeaking(payload);
        },

        VOICE_CHANNEL_SELECT(payload: VoiceChannelSelectPayload) {
            autoDuckController.handleVoiceChannelSelect(payload);
        },

        RTC_CONNECTION_STATE(payload: RtcConnectionStatePayload) {
            autoDuckController.handleRtcConnectionState(payload);
        },

        VOICE_STATE_UPDATES(payload: VoiceStateUpdatesPayload) {
            autoDuckController.handleVoiceStateUpdates(payload);
        }
    },

    start() {
        autoDuckController.start(getAutoDuckConfig);
    },

    stop() {
        autoDuckController.stop();
    },

    patches: [
        {
            find: "#{intl::USER_PROFILE_ACCOUNT_POPOUT_BUTTON_A11Y_LABEL}",
            replacement: {
                match: /(?<=\i\.jsxs?\)\()(\i),{(?=[^}]*?userTag:\i,occluded:)/,
                replace: "$self.PanelWrapper,{EwogOriginal:$1,"
            }
        },
        {
            find: ".PLAYER_DEVICES",
            replacement: [
                {
                    match: /get:(\i)\.bind\(null,(\i\.\i)\.get\)/,
                    replace: "post:$1.bind(null,$2.post),vcSpotifyMarker:1,$&"
                },
                {
                    match: /202===\i\.status/,
                    replace: "false"
                }
            ]
        },
        {
            find: 'repeat:"off"!==',
            replacement: [
                {
                    match: /repeat:"off"!==(\i),/,
                    replace: "shuffle:arguments[2]?.shuffle_state??false,actual_repeat:$1,$&"
                },
                {
                    match: /(?<=artists.filter\(\i=>).{0,10}\i\.id\)&&/,
                    replace: ""
                }
            ]
        }
    ],

    PanelWrapper({ EwogOriginal, ...props }: { EwogOriginal: React.ComponentType<Record<string, unknown>>; [key: string]: unknown; }) {
        const {
            showWhenPaused,
            preferSpotifyConnect,
            showVolume,
            showPlaylists,
            showLyrics
        } = settings.use(["showWhenPaused", "preferSpotifyConnect", "showVolume", "showPlaylists", "showLyrics"]);

        return (
            <>
                <ErrorBoundary noop>
                    <MusicPlayerCard
                        showWhenPaused={showWhenPaused}
                        preferSpotifyConnect={preferSpotifyConnect}
                        showVolume={showVolume}
                        showPlaylists={showPlaylists}
                        showLyrics={showLyrics}
                    />
                </ErrorBoundary>
                <EwogOriginal {...props} />
            </>
        );
    }
});
