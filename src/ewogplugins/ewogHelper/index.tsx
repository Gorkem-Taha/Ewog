import { Settings } from "@api/Settings";
import { Devs, EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";

export default definePlugin({
    name: "EwogHelper",
    description: "Fixes crashes caused by Discord.",
    tags: ["Utility"],
    authors: [
        Devs.thororen,
        EwogDevs.nyx,
        EwogDevs.Naibuu,
    ],
    required: true,
    patches: [
        // Fixes Unknown Resolution/FPS Crashing
        {
            find: "Unknown resolution:",
            replacement: [
                {
                    match: /throw Error\(`Unknown resolution: \$\{(\i)\}`\)/,
                    replace: "return $1;"
                },
                {
                    match: /throw Error\(`Unknown frame rate: \$\{(\i)\}`\)/,
                    replace: "return $1;"
                }
            ]
        },
        {
            find: ".USE_OSX_NATIVE_TRAFFIC_LIGHTS",
            replacement: {
                match: /case \i\.\i\.WINDOWS:/,
                replace: 'case "WEB":'
            },
            predicate: () => Settings.nativeTitleBar,
        },
        {
            find: '"refresh-title-bar-small"',
            replacement: [
                {
                    match: /\i===\i\.\i\.WINDOWS/g,
                    replace: "false"
                },
                {
                    match: /\i===\i\.\i\.WEB/g,
                    replace: "true"
                }
            ],
            predicate: () => Settings.nativeTitleBar,
        },
        // gif-picker context menu doesnt get full context so give it
        {
            find: "renderEmptyFavorite",
            replacement: {
                match: /(?<=handleContextMenu.{0,350})(?=link:(\i)\.url)/,
                replace: "...$1,"
            }
        },
        {
            find: 'id:"quiet-mode"',
            replacement: {
                match: /(\i)\?(\(0,\i\.jsxs\)\(\i\.Fragment,\{children:\[.{0,150}?id:"quiet-mode".{0,200}?badge:)/,
                replace: "true?$2!$1?void 0:"
            }
        }
    ]
});
