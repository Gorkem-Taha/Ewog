import "./style.css";

import * as DataStore from "@api/DataStore";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, moment, UserStore, VoiceStateStore } from "@webpack/common";

import { addTo, dayKey, formatVoice, fullDay, loadDays, markActive, updateToday, useDaily } from "./store";

const settings = definePluginSettings({
    summary: {
        type: OptionType.BOOLEAN,
        description: "Her günün ilk açılışında dünün özetini EInbox'a gönder.",
        default: true
    },
    games: {
        type: OptionType.BOOLEAN,
        description: "Oynadığın oyunların süresini say.",
        default: true
    }
});

const LAST_SUMMARY_KEY = "EDaily_lastSummary";
const IGNORED_SOCKETS = ["CustomRPC"];

let voice: { channelId: string; since: number; } | undefined;
const games = new Map<string, { name: string; since: number; }>();
let ticker: ReturnType<typeof setInterval> | undefined;

function flush() {
    const now = Date.now();
    if (!voice && !games.size) return;

    const hour = moment(now).hour();
    return updateToday(day => {
        if (voice) {
            const elapsed = now - voice.since;
            day.voice += elapsed;
            day.voiceHours[hour] += elapsed;
            addTo(day.channels, voice.channelId, elapsed);
            markActive(day, now);
            voice.since = now;
        }
        for (const game of games.values()) {
            addTo(day.games, game.name, now - game.since);
            game.since = now;
        }
    });
}

async function setVoice(channelId: string | null | undefined) {
    if (voice?.channelId === channelId) return;
    await flush();
    voice = channelId ? { channelId, since: Date.now() } : undefined;
}

async function sendSummary() {
    const yesterday = dayKey(Date.now() - 86_400_000);
    if (!settings.store.summary || isPluginEnabled("EMorning") || await DataStore.get<string>(LAST_SUMMARY_KEY) === yesterday) return;
    await DataStore.set(LAST_SUMMARY_KEY, yesterday);

    const raw = useDaily.getState().days[yesterday];
    if (!raw) return;
    const day = fullDay(raw);
    const played = Object.values(day.games).reduce((a, b) => a + b, 0);
    if (!day.voice && !day.messages && !played) return;

    const lines = [`🔊 ${formatVoice(day.voice)} seste`, `💬 ${day.messages} mesaj`];
    if (played) lines.push(`🎮 ${formatVoice(played)} oyunda`);
    await addReport({ title: "Dünün özeti", tone: "info", text: `**${moment(yesterday).format("D MMMM dddd")}**`, lines, category: "other" });
}

interface RawMessage {
    channel_id: string;
    guild_id?: string;
    author: { id: string; };
}

interface LocalActivity {
    type?: number;
    name?: string;
}

export default definePlugin({
    name: "EDaily",
    description: "Ses, mesaj ve oyun sürelerini sayar. EInbox'ta günlük, haftalık ve aylık ayrıntılı istatistikler gösterir.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: { userId: string; channelId?: string | null; }[]; }) {
            const me = UserStore.getCurrentUser().id;
            const mine = voiceStates.findLast(s => s.userId === me);
            if (mine) return setVoice(mine.channelId);
        },

        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (optimistic || message.author.id !== UserStore.getCurrentUser().id) return;
            const channel = ChannelStore.getChannel(message.channel_id);
            const target = message.guild_id
                ? `g:${message.guild_id}`
                : channel?.type === ChannelType.DM ? `u:${channel.getRecipientId()}` : `c:${message.channel_id}`;
            const now = Date.now();

            return updateToday(day => {
                day.messages++;
                day.hours[moment(now).hour()]++;
                addTo(day.people, target, 1);
                markActive(day, now);
            });
        },

        async LOCAL_ACTIVITY_UPDATE({ activity, socketId }: { activity: LocalActivity | null; socketId: string; }) {
            if (IGNORED_SOCKETS.includes(socketId)) return;
            const name = settings.store.games && activity && (activity.type ?? 0) === 0 ? activity.name : undefined;
            if (games.get(socketId)?.name === name) return;

            await flush();
            if (name) games.set(socketId, { name, since: Date.now() });
            else games.delete(socketId);
        }
    },

    async start() {
        await loadDays();
        const me = UserStore.getCurrentUser();
        if (me) await setVoice(VoiceStateStore.getVoiceStateForUser(me.id)?.channelId);
        ticker = setInterval(flush, 60_000);
        await sendSummary();
    },

    async stop() {
        clearInterval(ticker);
        ticker = undefined;
        await flush();
        voice = undefined;
        games.clear();
    }
});
