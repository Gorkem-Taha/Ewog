import "./style.css";

import { t } from "@api/EwogI18n";
import type { VoiceState } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import {
    ChannelStore,
    GuildMemberStore,
    GuildStore,
    RTCConnectionStore,
    SelectedChannelStore,
    SpeakingStore,
    UserStore,
    VoiceStateStore
} from "@webpack/common";

import {
    beginVoiceSession,
    endVoiceSession,
    flushVoiceSessionStats,
    getActiveVoiceChannelId,
    type InitialParticipantInput,
    isTrackedParticipant,
    loadVoiceSessionStats,
    markParticipantLeft,
    type ParticipantIdentity,
    type ParticipantVoiceFlags,
    resetVoiceSessionStatsRuntime,
    type SessionMetaInput,
    setParticipantSpeaking,
    upsertParticipantVoiceState
} from "./store";
import { VoiceSessionStatsView } from "./VoiceSessionStatsView";

export { VoiceSessionStatsView };

function resolveChannelMeta(channelId: string, fallbackGuildId?: string): SessionMetaInput {
    const channel = ChannelStore?.getChannel?.(channelId);
    const guildId = channel?.guild_id || fallbackGuildId || undefined;
    const guild = guildId ? GuildStore?.getGuild?.(guildId) : undefined;

    let channelName = channel?.name?.trim() || "";
    if (!channelName && channel?.recipients?.length) {
        const names = channel.recipients
            .map(id => {
                const u = UserStore?.getUser?.(id);
                return u?.globalName || u?.username;
            })
            .filter((name): name is string => Boolean(name));
        if (names.length > 0) channelName = names.join(", ");
    }
    if (!channelName) {
        channelName = guildId ? t("Voice Channel", "Sesli Kanal") : t("Private Call", "Özel Arama");
    }

    const guildName = guild?.name
        || (channel?.recipients && channel.recipients.length > 1
            ? t("Group Call", "Grup Araması")
            : t("Direct Call", "Doğrudan Arama"));

    return { channelId, channelName, guildId, guildName };
}

function resolveParticipantIdentity(userId: string, guildId?: string): ParticipantIdentity {
    const user = UserStore?.getUser?.(userId);
    const nick = guildId ? GuildMemberStore?.getNick?.(guildId, userId) : undefined;
    const displayName = nick || user?.globalName || user?.username || `User ${userId.slice(-4)}`;
    const username = user?.username || userId;
    const avatarUrl = user?.getAvatarURL?.(guildId, 64, false);
    return { userId, displayName, username, avatarUrl };
}

function toVoiceFlags(state: VoiceState, isSpeaking?: boolean): ParticipantVoiceFlags {
    return {
        isMuted: Boolean(state.selfMute || state.mute),
        isDeafened: Boolean(state.selfDeaf || state.deaf),
        isStreaming: Boolean(state.selfStream || state.stream),
        isCameraOn: Boolean(state.selfVideo),
        isSpeaking
    };
}

function startSessionForChannel(channelId: string, fallbackGuildId?: string) {
    const meta = resolveChannelMeta(channelId, fallbackGuildId);
    const states = VoiceStateStore?.getVoiceStatesForChannel?.(channelId);
    const initial: InitialParticipantInput[] = [];
    const seen = new Set<string>();

    if (states) {
        for (const state of Object.values(states)) {
            if (!state?.userId) continue;
            seen.add(state.userId);
            const speaking = Boolean(SpeakingStore?.isSpeaking?.(state.userId));
            initial.push({
                identity: resolveParticipantIdentity(state.userId, meta.guildId),
                flags: toVoiceFlags(state, speaking)
            });
        }
    }

    const myId = UserStore?.getCurrentUser?.()?.id;
    if (myId && !seen.has(myId)) {
        const myState = VoiceStateStore?.getVoiceStateForChannel?.(channelId, myId);
        const speaking = Boolean(SpeakingStore?.isSpeaking?.(myId));
        initial.push({
            identity: resolveParticipantIdentity(myId, meta.guildId),
            flags: myState
                ? toVoiceFlags(myState, speaking)
                : { isMuted: false, isDeafened: false, isStreaming: false, isCameraOn: false, isSpeaking: speaking }
        });
    }

    beginVoiceSession(meta, initial, Date.now());
}

function syncFromCurrentVoiceConnection() {
    const channelId = SelectedChannelStore?.getVoiceChannelId?.() ?? RTCConnectionStore?.getChannelId?.() ?? null;
    const activeId = getActiveVoiceChannelId();
    if (!channelId) {
        if (activeId) endVoiceSession(Date.now());
        return;
    }
    if (channelId !== activeId) {
        startSessionForChannel(channelId, RTCConnectionStore?.getGuildId?.() ?? undefined);
    }
}

export default definePlugin({
    name: "VoiceSessionStats",
    description: "Tracks live voice call speaking durations, turn counts, muted and streaming time, and silent ghost participants with saved call history in ReportsHub.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Utility"],
    enabledByDefault: true,
    dependencies: ["ReportsHub"],

    flux: {
        CONNECTION_OPEN() {
            syncFromCurrentVoiceConnection();
        },

        RTC_CONNECTION_STATE(payload: { state?: string; channelId?: string | null; guildId?: string | null; }) {
            const state = payload?.state;
            const channelId = payload?.channelId ?? SelectedChannelStore?.getVoiceChannelId?.() ?? null;
            if (state === "RTC_CONNECTED" && channelId) {
                startSessionForChannel(channelId, payload?.guildId ?? undefined);
                return;
            }
            if (state === "DISCONNECTED") {
                const stillSelected = SelectedChannelStore?.getVoiceChannelId?.() ?? null;
                if (!stillSelected) {
                    endVoiceSession(Date.now());
                }
            }
        },

        VOICE_CHANNEL_SELECT(payload: { channelId?: string | null; guildId?: string | null; }) {
            const nextChannelId = payload?.channelId ?? null;
            const activeId = getActiveVoiceChannelId();
            if (!nextChannelId) {
                if (activeId) endVoiceSession(Date.now());
                return;
            }
            if (nextChannelId !== activeId) {
                startSessionForChannel(nextChannelId, payload?.guildId ?? undefined);
            }
        },

        VOICE_STATE_UPDATES(payload: { voiceStates?: VoiceState[]; }) {
            const voiceStates = payload?.voiceStates;
            if (!Array.isArray(voiceStates) || voiceStates.length === 0) return;

            const now = Date.now();
            const myId = UserStore?.getCurrentUser?.()?.id;

            if (myId) {
                for (const state of voiceStates) {
                    if (state?.userId !== myId) continue;
                    const myNextChannel = state.channelId ?? null;
                    const activeId = getActiveVoiceChannelId();
                    if (!myNextChannel) {
                        if (activeId) endVoiceSession(now);
                        return;
                    }
                    if (myNextChannel !== activeId) {
                        startSessionForChannel(myNextChannel, state.guildId);
                    }
                }
            }

            const activeChannelId = getActiveVoiceChannelId();
            if (!activeChannelId) return;

            const activeChannel = ChannelStore?.getChannel?.(activeChannelId);
            const guildId = activeChannel?.guild_id || undefined;

            for (const state of voiceStates) {
                const userId = state?.userId;
                if (!userId) continue;

                const nextChannelId = state.channelId ?? null;
                if (nextChannelId === activeChannelId) {
                    const identity = resolveParticipantIdentity(userId, guildId ?? state.guildId);
                    upsertParticipantVoiceState(identity, toVoiceFlags(state), now);
                } else if (state.oldChannelId === activeChannelId || isTrackedParticipant(userId)) {
                    markParticipantLeft(userId, now);
                }
            }
        },

        SPEAKING(payload: { userId?: string; speakingFlags?: number; }) {
            const activeChannelId = getActiveVoiceChannelId();
            if (!activeChannelId) return;

            const userId = payload?.userId;
            if (!userId) return;

            const inChannel = isTrackedParticipant(userId)
                || Boolean(VoiceStateStore?.getVoiceStateForChannel?.(activeChannelId, userId));
            if (!inChannel) return;

            const speaking = typeof payload.speakingFlags === "number" && payload.speakingFlags > 0;
            const channel = ChannelStore?.getChannel?.(activeChannelId);
            const identity = resolveParticipantIdentity(userId, channel?.guild_id || undefined);
            setParticipantSpeaking(identity, speaking, Date.now());
        }
    },

    start() {
        void loadVoiceSessionStats();
        syncFromCurrentVoiceConnection();
    },

    stop() {
        endVoiceSession(Date.now());
        void flushVoiceSessionStats();
        resetVoiceSessionStatsRuntime();
    }
});
