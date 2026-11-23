import "./style.css";

import * as DataStore from "@api/DataStore";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, moment, UserStore, VoiceStateStore } from "@webpack/common";

import { addTo, type Day, dayKey, formatVoice, fullDay, loadDays, markActive, updateDays, updateToday, useDaily } from "./store";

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

const logger = new Logger("EDaily");
let activity = Promise.resolve();

function queueActivity(work: (time: number) => Promise<void>) {
    const time = Date.now();
    activity = activity.then(() => work(time)).catch(error => logger.warn("Etkinlik kaydedilemedi.", error));
    return activity;
}

interface Bucket {
    from: number;
    to: number;
    hour: number;
    channelId?: string;
    game?: string;
}

function addSegments(byDay: Map<string, Bucket[]>, since: number, end: number, target: { channelId: string; } | { game: string; }) {
    for (let from = since; from < end;) {
        const local = moment(from);
        const to = Math.min(end, local.clone().startOf("hour").add(1, "hour").valueOf());
        const key = dayKey(from);
        const buckets = byDay.get(key) ?? [];
        buckets.push({ from, to, hour: local.hour(), ...target });
        byDay.set(key, buckets);
        from = to;
    }
}

async function flush(now: number) {
    const byDay = new Map<string, Bucket[]>();
    if (voice) addSegments(byDay, voice.since, now, { channelId: voice.channelId });
    for (const game of games.values()) addSegments(byDay, game.since, now, { game: game.name });
    if (!byDay.size) return;

    const updates = new Map<string, (day: Day) => void>();
    for (const [key, buckets] of byDay) {
        updates.set(key, day => {
            for (const bucket of buckets) {
                const elapsed = bucket.to - bucket.from;
                if (bucket.channelId) {
                    day.voice += elapsed;
                    day.voiceHours[bucket.hour] += elapsed;
                    addTo(day.channels, bucket.channelId, elapsed);
                    markActive(day, bucket.from);
                    markActive(day, bucket.to - 1);
                }
                if (bucket.game) addTo(day.games, bucket.game, elapsed);
            }
        });
    }
    await updateDays(updates);
    if (voice) voice.since = now;
    for (const game of games.values()) game.since = now;
}

function setVoice(channelId: string | null | undefined) {
    return queueActivity(async time => {
        if (voice?.channelId === channelId) return;
        await flush(time);
        voice = channelId ? { channelId, since: time } : undefined;
    });
}

async function sendSummary() {
    const yesterday = dayKey(moment().subtract(1, "day").valueOf());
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
            const me = UserStore.getCurrentUser()?.id;
            const mine = voiceStates.findLast(s => s.userId === me);
            if (mine) return setVoice(mine.channelId);
        },

        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (optimistic || message.author.id !== UserStore.getCurrentUser()?.id) return;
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
            }, now);
        },

        async LOCAL_ACTIVITY_UPDATE({ activity, socketId }: { activity: LocalActivity | null; socketId: string; }) {
            if (IGNORED_SOCKETS.includes(socketId)) return;
            const name = settings.store.games && activity && (activity.type ?? 0) === 0 ? activity.name : undefined;
            return queueActivity(async time => {
                if (games.get(socketId)?.name === name) return;
                await flush(time);
                if (name) games.set(socketId, { name, since: time });
                else games.delete(socketId);
            });
        }
    },

    async start() {
        await loadDays();
        const me = UserStore.getCurrentUser();
        if (me) await setVoice(VoiceStateStore.getVoiceStateForUser(me.id)?.channelId);
        ticker = setInterval(() => queueActivity(flush), 60_000);
        await sendSummary();
    },

    async stop() {
        clearInterval(ticker);
        ticker = undefined;
        await queueActivity(async time => {
            try {
                await flush(time);
            } finally {
                voice = undefined;
                games.clear();
            }
        });
    }
});
