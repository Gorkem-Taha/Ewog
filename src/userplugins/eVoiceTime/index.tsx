import "./style.css";

import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { Channel, FluxStore, VoiceState } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { useFixedTimer } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { findStoreLazy } from "@webpack";
import { ChannelStore, UserStore, useStateFromStores, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-evoicetime-");

const VoiceChannelStartTimeStore: FluxStore & { getStartTime(channel: Channel | undefined): number | undefined; } = findStoreLazy("VoiceChannelStartTimeStore");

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

function describe(session: Session, now: number, channelStart: number | undefined, alone: boolean) {
    const seen = now - session.since;
    if (session.exact) return formatDuration(seen);
    if (channelStart == null) return `≥ ${formatDuration(seen)}`;

    const upper = now - channelStart;
    if (alone) return `~${formatDuration(upper)}`;
    if (upper - seen < 60_000) return formatDuration(upper);
    if (seen < 60_000) return `≤ ${formatDuration(upper)}`;
    return `${formatDuration(seen)} – ${formatDuration(upper)}`;
}

const VoiceTime = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const channelId = useStateFromStores([VoiceStateStore], () => VoiceStateStore.getVoiceStateForUser(userId)?.channelId);
    const channelStart = useStateFromStores(
        [VoiceChannelStartTimeStore, ChannelStore],
        () => channelId ? VoiceChannelStartTimeStore.getStartTime(ChannelStore.getChannel(channelId)) : undefined,
        [channelId]
    );
    const alone = useStateFromStores(
        [VoiceStateStore],
        () => channelId ? Object.keys(VoiceStateStore.getVoiceStatesForChannel(channelId)).length === 1 : false,
        [channelId]
    );
    useFixedTimer({ interval: 30_000 });

    track(userId, channelId, false);
    const session = sessions.get(userId);

    if (!session) return null;
    if (!settings.store.showSelf && userId === UserStore.getCurrentUser().id) return null;

    return <span className={cl("time")}>{describe(session, Date.now(), channelStart, alone)}</span>;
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
