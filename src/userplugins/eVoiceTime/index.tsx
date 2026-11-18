import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { VoiceState } from "@ewog/discord-types";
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

interface Session {
    channelId: string;
    since: number;
    exact: boolean;
}

const sessions = new Map<string, Session>();

function track(userId: string, channelId: string | null | undefined, exact: boolean) {
    if (!channelId) {
        sessions.delete(userId);
        return;
    }
    if (sessions.get(userId)?.channelId === channelId) return;
    sessions.set(userId, { channelId, since: Date.now(), exact });
}

function trackEveryone() {
    for (const users of Object.values(VoiceStateStore.getAllVoiceStates())) {
        for (const state of Object.values(users)) {
            track(state.userId, state.channelId, false);
        }
    }
}

function formatDuration(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "1 dk'dan az";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours === 0) return `${minutes} dk`;
    return rest ? `${hours} sa ${rest} dk` : `${hours} sa`;
}

const VoiceTime = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const channelId = useStateFromStores([VoiceStateStore], () => VoiceStateStore.getVoiceStateForUser(userId)?.channelId);
    track(userId, channelId, false);
    const session = sessions.get(userId);
    const elapsed = useFixedTimer({ interval: 30_000, initialTime: session?.since ?? Date.now() });

    if (!session) return null;
    if (!settings.store.showSelf && userId === UserStore.getCurrentUser().id) return null;

    return (
        <span className={cl("time")}>
            {session.exact ? "" : "≥ "}{formatDuration(elapsed)}
        </span>
    );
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

    flux: {
        CONNECTION_OPEN: trackEveryone,
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: VoiceState[]; }) {
            for (const state of voiceStates) {
                track(state.userId, state.channelId, "oldChannelId" in state);
            }
        }
    },

    start: trackEveryone,

    stop() {
        sessions.clear();
    },

    renderTime(userId: string) {
        return <VoiceTime userId={userId} />;
    }
});
