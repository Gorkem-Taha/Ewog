import "./style.css";

import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/reportsHub";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, moment, UserStore, VoiceStateStore } from "@webpack/common";

import { addTo, type Day, dayKey, formatVoice, fullDay, loadDays, markActive, updateDays, useDaily } from "./store";

const settings = definePluginSettings({
    summary: {
        type: OptionType.BOOLEAN,
        description: "Send yesterday's activity summary to ReportsHub on the first launch each day.",
        default: true
    },
    games: {
        type: OptionType.BOOLEAN,
        description: "Track time spent playing games.",
        default: true
    }
});

const LAST_SUMMARY_KEY = "EDaily_lastSummary";
const IGNORED_SOCKETS = ["CustomRPC"];

let voice: { channelId: string; since: number; } | undefined;
const games = new Map<string, { name: string; since: number; }>();
let ticker: ReturnType<typeof setInterval> | undefined;
let messageFlushTimer: ReturnType<typeof setTimeout> | undefined;
const pendingMessages = new Map<string, { count: number; hours: number[]; people: Record<string, number>; first: number; last: number; }>();

const logger = new Logger("DailySummary");
let activity = Promise.resolve();

function queueActivity(work: (time: number) => Promise<void>) {
    const time = Date.now();
    activity = activity.then(() => work(time)).catch(error => logger.warn("Failed to record daily activity.", error));
    return activity;
}

function applyPendingMessages(updates: Map<string, (day: Day) => void>) {
    clearTimeout(messageFlushTimer);
    messageFlushTimer = undefined;
    if (!pendingMessages.size) return;
    const batch = new Map(pendingMessages);
    pendingMessages.clear();
    for (const [key, item] of batch) {
        const existing = updates.get(key);
        updates.set(key, day => {
            existing?.(day);
            day.messages += item.count;
            for (let hour = 0; hour < 24; hour++) if (item.hours[hour]) day.hours[hour] += item.hours[hour];
            for (const [target, count] of Object.entries(item.people)) addTo(day.people, target, count);
            markActive(day, item.first);
            markActive(day, item.last);
        });
    }
}

function flushMessagesNow() {
    const updates = new Map<string, (day: Day) => void>();
    applyPendingMessages(updates);
    if (!updates.size) return;
    return queueActivity(() => updateDays(updates));
}

function scheduleMessageFlush() {
    messageFlushTimer ??= setTimeout(() => void flushMessagesNow(), 5000);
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
    applyPendingMessages(updates);
    if (!updates.size) return;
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
    if (!settings.store.summary || await DataStore.get<string>(LAST_SUMMARY_KEY) === yesterday) return;
    await DataStore.set(LAST_SUMMARY_KEY, yesterday);

    const raw = useDaily.getState().days[yesterday];
    if (!raw) return;
    const day = fullDay(raw);
    const played = Object.values(day.games).reduce((a, b) => a + b, 0);
    if (!day.voice && !day.messages && !played) return;

    const lines = [
        t(`🔊 ${formatVoice(day.voice)} in voice`, `🔊 ${formatVoice(day.voice)} seste`),
        t(`💬 ${day.messages} messages`, `💬 ${day.messages} mesaj`)
    ];
    if (played) lines.push(t(`🎮 ${formatVoice(played)} in games`, `🎮 ${formatVoice(played)} oyunda`));
    await addReport({
        title: t("Yesterday's summary", "Dünün özeti"),
        tone: "info",
        text: `**${moment(yesterday).format("D MMMM dddd")}**`,
        lines,
        category: "other"
    });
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
    name: "DailySummary",
    description: "Tracks voice, message, and gaming time and displays detailed daily, weekly, and monthly statistics in ReportsHub.",
    tags: ["Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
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
            const key = dayKey(now);
            const hour = new Date(now).getHours();

            const entry = pendingMessages.get(key) ?? { count: 0, hours: Array<number>(24).fill(0), people: {}, first: now, last: now };
            entry.count++;
            entry.hours[hour]++;
            addTo(entry.people, target, 1);
            entry.last = now;
            pendingMessages.set(key, entry);

            const { days } = useDaily.getState();
            const day = fullDay(days[key]);
            day.messages++;
            day.hours[hour]++;
            addTo(day.people, target, 1);
            markActive(day, now);
            useDaily.setState({ days: { ...days, [key]: day } });
            scheduleMessageFlush();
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
        window.addEventListener("pagehide", flushMessagesNow);
        await sendSummary();
    },

    async stop() {
        clearInterval(ticker);
        ticker = undefined;
        window.removeEventListener("pagehide", flushMessagesNow);
        await flushMessagesNow();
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
