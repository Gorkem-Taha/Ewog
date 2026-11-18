import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { useFixedTimer } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { UserStore, useStateFromStores, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-evoicetime-");

const settings = definePluginSettings({
    showSelf: {
        type: OptionType.BOOLEAN,
        description: "Kendi ses süreni de göster.",
        default: true
    }
});

function formatDuration(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "1 dk'dan az";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours === 0) return `${minutes} dk`;
    return rest ? `${hours} sa ${rest} dk` : `${hours} sa`;
}

const VoiceTime = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const connectedAt = useStateFromStores([VoiceStateStore], () => VoiceStateStore.getVoiceStateForUser(userId)?.connectedAt);
    useFixedTimer({ interval: 30_000 });

    if (connectedAt == null) return null;
    if (!settings.store.showSelf && userId === UserStore.getCurrentUser().id) return null;

    return <span className={cl("time")}>{formatDuration(Date.now() - connectedAt * 1000)}</span>;
}, { noop: true });

export default definePlugin({
    name: "EVoiceTime",
    description: "Sesli kanaldaki herkesin ismi altında ne kadar süredir seste olduğunu gösterir.",
    tags: ["Voice"],
    authors: [EwogDevs.OWog],
    settings,

    patches: [
        {
            find: "VOICE_PANEL}}",
            replacement: {
                match: /getName\((\i)\),\i\?.{0,100}?#{intl::GUEST_NAME_SUFFIX}\)\]\}\):""/,
                replace: "$&,$self.renderTime($1.id)"
            }
        }
    ],

    renderTime(userId: string) {
        return <VoiceTime userId={userId} />;
    }
});
