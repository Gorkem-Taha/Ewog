import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";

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
    }
});

export default definePlugin({
    name: "MusicControls",
    description: "Adds a universal music and playlist controller above the bottom-left user panel with Linux MPRIS2, Windows media controls, and Spotify Connect support.",
    authors: [EwogDevs.OWog],
    tags: ["Media", "Activity", "Utility"],
    enabledByDefault: true,
    settings,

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
