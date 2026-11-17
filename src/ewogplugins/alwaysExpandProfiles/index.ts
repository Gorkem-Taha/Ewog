import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

export default definePlugin({
    name: "AlwaysExpandProfiles",
    description: "Always expands profile popouts to the full modal",
    tags: ["Appearance", "Utility"],
    authors: [Devs.thororen],
    patches: [
        {
            find: '"view-profile"',
            replacement: {
                match: /function (\i)\(\i?\)\{.{0,45}\(0,\i\.openUserProfileModal.{0,300}(?=return)/,
                replace: "$&return $1();"
            },
            all: true
        },
    ],
});
