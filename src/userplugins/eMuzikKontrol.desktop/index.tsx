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
        description: "Müzik duraklatıldığında da oynatıcıyı göster."
    },
    preferSpotifyConnect: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Spotify açıkken Discord Spotify Connect API'sini (çalma listesi + ses/karıştır/tekrar) tercih et."
    },
    showVolume: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Ses seviyesi kontrolünü göster."
    },
    showPlaylists: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Çalma listesi seçici butonunu göster."
    },
    showLyrics: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Şarkı sözleri (senkron karaoke) butonunu göster."
    }
});

export default definePlugin({
    name: "EMuzikKontrol",
    description: "Sol alt profil panelinin üstünde Linux MPRIS2 ve Spotify Connect destekli evrensel müzik ve çalma listesi denetleyici.",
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

    PanelWrapper({ EwogOriginal, ...props }: { EwogOriginal: React.ComponentType<any>; [key: string]: any; }) {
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
