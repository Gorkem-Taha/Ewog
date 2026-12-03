import type { Icon } from "@ewog/discord-types";
import { Devs } from "@utils/constants";
import definePlugin from "@utils/types";

export type IconsDef = Record<string, Icon>;
export let iconsModule: IconsDef;

export default definePlugin({
    name: "ConcatenatedModules",
    description: "Extract modules that have been concatenated by the bundler",
    authors: [Devs.thororen],
    patches: [
        {
            find: ".web.tsx`",
            replacement: {
                match: /function \i\(\i\)\{let \i,\{badgeIcon:(?=.{0,400}\?\?=(\i\(\d+\));let \i=`\.\/\$\{\i\}\.web\.tsx`)/,
                replace: "$self.loadIcons($1);$&"
            }
        }
    ],
    async loadIcons(load: ((path: string) => Promise<IconsDef>) & { keys(): string[]; }) {
        const icons = await Promise.all(load.keys().map(load));
        this.setIconsModule(Object.assign({}, ...icons));
    },
    setIconsModule(value: IconsDef) {
        iconsModule = value;

        // incase you dont want to use iconviewer you can do
        // Ewog.Plugins.plugins.ConcatenatedModules.iconsModule instead for icons and viewing paths
        this.iconsModule = value;
    },
});
