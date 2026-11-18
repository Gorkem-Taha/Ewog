import "./style.css";

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, UserStore, VoiceStateStore } from "@webpack/common";

import { dayKey, formatVoice, loadDays, updateToday, useDaily } from "./store";

const settings = definePluginSettings({
    summary: {
        type: OptionType.BOOLEAN,
        description: "Her günün ilk açılışında dünün özetini EInbox'a gönder.",
        default: true
    }
});

const LAST_SUMMARY_KEY = "EDaily_lastSummary";

let voiceStart: number | undefined;
let voiceTimer: ReturnType<typeof setInterval> | undefined;

function flushVoice() {
    if (voiceStart === undefined) return;
    const now = Date.now();
    const elapsed = now - voiceStart;
    voiceStart = now;
    return updateToday(day => { day.voice += elapsed; });
}

function joinVoice() {
    if (voiceStart !== undefined) return;
    voiceStart = Date.now();
    voiceTimer = setInterval(flushVoice, 60_000);
}

function leaveVoice() {
    flushVoice();
    voiceStart = undefined;
    clearInterval(voiceTimer);
    voiceTimer = undefined;
}

async function sendSummary() {
    const yesterday = dayKey(Date.now() - 86_400_000);
    if (!settings.store.summary || await DataStore.get<string>(LAST_SUMMARY_KEY) === yesterday) return;
    await DataStore.set(LAST_SUMMARY_KEY, yesterday);

    const day = useDaily.getState().days[yesterday];
    if (!day || (!day.voice && !day.messages)) return;
    await addReport({ text: `Dünün özeti: **${formatVoice(day.voice)}** seste kaldın ve **${day.messages}** mesaj gönderdin.`, category: "other" });
}

interface RawMessage {
    channel_id: string;
    guild_id?: string;
    author: { id: string; };
}

export default definePlugin({
    name: "EDaily",
    description: "Ses sürelerini ve gönderdiğin mesajları sayar, EInbox'ta bugünün özetini ve son 7 günü gösterir.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: { userId: string; channelId?: string | null; }[]; }) {
            const me = UserStore.getCurrentUser().id;
            for (const { userId, channelId } of voiceStates) {
                if (userId !== me) continue;
                if (channelId) joinVoice();
                else leaveVoice();
            }
        },

        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (optimistic || message.author.id !== UserStore.getCurrentUser().id) return;
            const channel = ChannelStore.getChannel(message.channel_id);
            const target = message.guild_id
                ? `g:${message.guild_id}`
                : channel?.type === ChannelType.DM ? `u:${channel.getRecipientId()}` : `c:${message.channel_id}`;

            return updateToday(day => {
                day.messages++;
                day.people[target] = (day.people[target] ?? 0) + 1;
            });
        }
    },

    async start() {
        await loadDays();
        const me = UserStore.getCurrentUser();
        if (me && VoiceStateStore.getVoiceStateForUser(me.id)?.channelId) joinVoice();
        await sendSummary();
    },

    stop() {
        leaveVoice();
    }
});
