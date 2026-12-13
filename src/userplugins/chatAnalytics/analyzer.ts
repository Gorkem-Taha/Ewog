import { type EwogLanguage, t } from "@api/EwogI18n";

export interface RawAnalyticsAuthor {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
}

export interface RawAnalyticsAttachment {
    id: string;
    filename?: string;
}

export interface RawAnalyticsReaction {
    count: number;
    emoji: {
        id?: string | null;
        name?: string | null;
        animated?: boolean;
    };
}

export interface RawAnalyticsMessage {
    id: string;
    content: string;
    timestamp: string;
    author: RawAnalyticsAuthor;
    attachments?: RawAnalyticsAttachment[];
    reactions?: RawAnalyticsReaction[];
}

export interface ParticipantStats {
    userId: string;
    username: string;
    displayName: string;
    avatar: string | null;
    bot: boolean;
    messageCount: number;
    sharePercent: number;
    totalChars: number;
    avgMessageLength: number;
    attachmentsSent: number;
    linksSent: number;
    medianReplyMs: number | null;
    avgReplyMs: number | null;
    replySampleCount: number;
    color: string;
}

export interface TopEmojiItem {
    key: string;
    isCustom: boolean;
    id: string | null;
    animated: boolean;
    name: string;
    count: number;
}

export interface TopWordItem {
    word: string;
    count: number;
}

export interface ChatAnalyticsResult {
    totalMessages: number;
    uniqueParticipants: number;
    firstTimestampMs: number | null;
    lastTimestampMs: number | null;
    spanDays: number;
    activeDays: number;
    avgMessagesPerDay: number;
    longestStreakDays: number;
    totalAttachments: number;
    totalLinks: number;
    overallMedianReplyMs: number | null;
    overallAvgReplyMs: number | null;
    totalReplyPairs: number;
    participants: ParticipantStats[];
    hourlyCounts: number[];
    weekdayCounts: number[];
    peakHour: number;
    peakWeekday: number;
    topEmojis: TopEmojiItem[];
    topWords: TopWordItem[];
}

const REPLY_WINDOW_MS = 60 * 60 * 1000;

const PARTICIPANT_PALETTE = [
    "#38bdf8",
    "#34d399",
    "#f472b6",
    "#fbbf24",
    "#a78bfa",
    "#fb7185",
    "#2dd4bf",
    "#818cf8",
    "#f97316",
    "#22d3ee"
] as const;

const URL_REGEX = /https?:\/\/[^\s<>]+/gi;
const CUSTOM_EMOJI_REGEX = /<(a?):([a-zA-Z0-9_]+):(\d+)>/g;
const UNICODE_EMOJI_REGEX = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
const DISCORD_SYNTAX_REGEX = /<a?:\w+:\d+>|<@!?\d+>|<#\d+>|<@&\d+>|<t:\d+(?::[a-zA-Z])?>/g;
const WORD_TOKEN_REGEX = /[\p{L}\p{N}]+/gu;
const PURE_DIGITS_REGEX = /^\d+$/;

const STOPWORDS = new Set<string>([
    // English stopwords
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was",
    "were", "have", "has", "had", "not", "but", "what", "all", "can", "when",
    "there", "their", "they", "them", "from", "will", "would", "could", "should",
    "just", "like", "about", "out", "into", "then", "than", "also", "some",
    "more", "very", "here", "where", "who", "why", "how", "its", "it's", "dont",
    "don't", "cant", "can't", "im", "i'm", "ive", "youre", "hes", "shes", "thats",
    "did", "does", "doing", "done", "get", "got", "getting", "one", "two", "now",
    "too", "only", "been", "being", "our", "ours", "her", "his", "him", "she",
    "yes", "yeah", "yep", "nah", "nope", "okay", "ok", "well", "really", "still",
    "even", "much", "make", "made", "know", "think", "see", "want", "good", "right",
    "going", "back", "over", "after", "before", "because", "while", "those", "these",
    "which", "each", "any", "off", "down", "way", "lol", "lmao", "haha", "hehe",
    "http", "https", "www", "com", "net", "org", "gif", "png", "jpg", "jpeg", "webp",
    // Turkish stopwords
    "ve", "veya", "bir", "bu", "şu", "su", "da", "de", "ki", "mi", "mı", "mu", "mü",
    "için", "icin", "ile", "ama", "fakat", "lakin", "ancak", "çok", "cok", "daha",
    "en", "gibi", "kadar", "ne", "ya", "yani", "hem", "ise", "diye", "var", "yok",
    "ben", "sen", "biz", "siz", "onlar", "beni", "seni", "bize", "size", "ona",
    "onu", "bunu", "şunu", "bana", "sana", "benim", "senin", "bizim", "sizin",
    "onun", "olan", "olarak", "oldu", "olur", "olsun", "olmuş", "olmus", "ettim",
    "etti", "eder", "ediyor", "değil", "degil", "evet", "hayır", "hayir", "tamam",
    "peki", "zaten", "sadece", "bile", "hala", "hâlâ", "hep", "hiç", "hic", "her",
    "şey", "sey", "böyle", "boyle", "şöyle", "soyle", "nasıl", "nasil", "neden",
    "niye", "kim", "nerede", "nereye", "burada", "orada", "şimdi", "simdi", "sonra",
    "önce", "once", "göre", "gore", "tüm", "tum", "bütün", "butun", "bazı", "bazi",
    "aynı", "ayni", "diğer", "diger", "bence", "sence", "galiba", "sanırım", "sanirim",
    "aynen", "kanka", "aga", "lan", "abi", "abla", "hocam", "knk", "bi", "bişey",
    "bisey", "biraz", "zaman", "gün", "gun", "artık", "artik", "mesela", "çünkü", "cunku"
]);

function computeMedian(values: number[]): number | null {
    if (values.length === 0) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function computeAverage(values: number[]): number | null {
    if (values.length === 0) return null;
    let sum = 0;
    for (const v of values) sum += v;
    return Math.round(sum / values.length);
}

function toLocalDayIndex(ms: number): number {
    const d = new Date(ms);
    const utcMidnight = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.floor(utcMidnight / 86_400_000);
}

function toMondayFirstWeekday(jsDay: number): number {
    // JS getDay(): 0 = Sun, 1 = Mon ... 6 = Sat -> Mon = 0 .. Sun = 6
    return (jsDay + 6) % 7;
}

export function formatReplyDuration(ms: number | null, lang: EwogLanguage): string {
    if (ms === null || !Number.isFinite(ms)) return "—";
    const totalSec = Math.max(0, Math.round(ms / 1000));
    if (totalSec < 60) {
        return lang === "tr" ? `${totalSec} sn` : `${totalSec}s`;
    }
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins < 60) {
        return secs > 0
            ? (lang === "tr" ? `${mins} dk ${secs} sn` : `${mins}m ${secs}s`)
            : (lang === "tr" ? `${mins} dk` : `${mins}m`);
    }
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    return lang === "tr" ? `${hours} sa ${remMins} dk` : `${hours}h ${remMins}m`;
}

export function analyzeMessages(rawMessages: RawAnalyticsMessage[]): ChatAnalyticsResult {
    if (rawMessages.length === 0) {
        return {
            totalMessages: 0,
            uniqueParticipants: 0,
            firstTimestampMs: null,
            lastTimestampMs: null,
            spanDays: 0,
            activeDays: 0,
            avgMessagesPerDay: 0,
            longestStreakDays: 0,
            totalAttachments: 0,
            totalLinks: 0,
            overallMedianReplyMs: null,
            overallAvgReplyMs: null,
            totalReplyPairs: 0,
            participants: [],
            hourlyCounts: new Array<number>(24).fill(0),
            weekdayCounts: new Array<number>(7).fill(0),
            peakHour: 0,
            peakWeekday: 0,
            topEmojis: [],
            topWords: []
        };
    }

    const parsed = rawMessages
        .map(msg => {
            const ts = Date.parse(msg.timestamp);
            return {
                msg,
                tsMs: Number.isFinite(ts) ? ts : 0
            };
        })
        .sort((a, b) => a.tsMs - b.tsMs || a.msg.id.localeCompare(b.msg.id));

    interface ParticipantAcc {
        userId: string;
        username: string;
        displayName: string;
        avatar: string | null;
        bot: boolean;
        messageCount: number;
        totalChars: number;
        attachmentsSent: number;
        linksSent: number;
        replyTimesMs: number[];
    }

    const participantMap = new Map<string, ParticipantAcc>();
    const hourlyCounts = new Array<number>(24).fill(0);
    const weekdayCounts = new Array<number>(7).fill(0);
    const activeDayIndices = new Set<number>();
    const overallReplyTimesMs: number[] = [];
    const emojiMap = new Map<string, TopEmojiItem>();
    const wordMap = new Map<string, number>();

    let totalAttachments = 0;
    let totalLinks = 0;
    let prevAuthorId: string | null = null;
    let prevTsMs = 0;

    for (const item of parsed) {
        const { msg, tsMs } = item;
        const { author } = msg;
        const content = msg.content || "";

        let acc = participantMap.get(author.id);
        if (!acc) {
            acc = {
                userId: author.id,
                username: author.username,
                displayName: author.global_name || author.username,
                avatar: author.avatar ?? null,
                bot: Boolean(author.bot),
                messageCount: 0,
                totalChars: 0,
                attachmentsSent: 0,
                linksSent: 0,
                replyTimesMs: []
            };
            participantMap.set(author.id, acc);
        }

        acc.messageCount++;
        acc.totalChars += content.length;

        const attCount = msg.attachments?.length ?? 0;
        if (attCount > 0) {
            acc.attachmentsSent += attCount;
            totalAttachments += attCount;
        }

        const urlMatches = content.match(URL_REGEX);
        const linkCount = urlMatches ? urlMatches.length : 0;
        if (linkCount > 0) {
            acc.linksSent += linkCount;
            totalLinks += linkCount;
        }

        if (tsMs > 0) {
            const d = new Date(tsMs);
            hourlyCounts[d.getHours()]++;
            weekdayCounts[toMondayFirstWeekday(d.getDay())]++;
            activeDayIndices.add(toLocalDayIndex(tsMs));

            if (prevAuthorId !== null && prevAuthorId !== author.id && prevTsMs > 0) {
                const delta = tsMs - prevTsMs;
                if (delta >= 0 && delta <= REPLY_WINDOW_MS) {
                    acc.replyTimesMs.push(delta);
                    overallReplyTimesMs.push(delta);
                }
            }
            prevAuthorId = author.id;
            prevTsMs = tsMs;
        }

        // Extract custom emojis from message content
        CUSTOM_EMOJI_REGEX.lastIndex = 0;
        let customMatch: RegExpExecArray | null;
        while ((customMatch = CUSTOM_EMOJI_REGEX.exec(content)) !== null) {
            const animated = customMatch[1] === "a";
            const name = customMatch[2];
            const id = customMatch[3];
            const key = `custom:${id}`;
            const existing = emojiMap.get(key);
            if (existing) {
                existing.count++;
            } else {
                emojiMap.set(key, {
                    key,
                    isCustom: true,
                    id,
                    animated,
                    name,
                    count: 1
                });
            }
        }

        // Extract Unicode emojis from content (after stripping Discord tokens & URLs)
        const withoutDiscordTokens = content.replace(URL_REGEX, " ").replace(DISCORD_SYNTAX_REGEX, " ");
        UNICODE_EMOJI_REGEX.lastIndex = 0;
        let unicodeMatch: RegExpExecArray | null;
        while ((unicodeMatch = UNICODE_EMOJI_REGEX.exec(withoutDiscordTokens)) !== null) {
            const glyph = unicodeMatch[0];
            const key = `unicode:${glyph}`;
            const existing = emojiMap.get(key);
            if (existing) {
                existing.count++;
            } else {
                emojiMap.set(key, {
                    key,
                    isCustom: false,
                    id: null,
                    animated: false,
                    name: glyph,
                    count: 1
                });
            }
        }

        // Also count reactions on the message
        if (msg.reactions) {
            for (const reaction of msg.reactions) {
                const count = Math.max(1, reaction.count || 1);
                if (reaction.emoji.id) {
                    const key = `custom:${reaction.emoji.id}`;
                    const existing = emojiMap.get(key);
                    if (existing) {
                        existing.count += count;
                    } else {
                        emojiMap.set(key, {
                            key,
                            isCustom: true,
                            id: reaction.emoji.id,
                            animated: Boolean(reaction.emoji.animated),
                            name: reaction.emoji.name || "emoji",
                            count
                        });
                    }
                } else if (reaction.emoji.name) {
                    const key = `unicode:${reaction.emoji.name}`;
                    const existing = emojiMap.get(key);
                    if (existing) {
                        existing.count += count;
                    } else {
                        emojiMap.set(key, {
                            key,
                            isCustom: false,
                            id: null,
                            animated: false,
                            name: reaction.emoji.name,
                            count
                        });
                    }
                }
            }
        }

        // Extract words (Unicode-aware, EN+TR stopword filtered)
        const lowered = withoutDiscordTokens.toLocaleLowerCase("tr-TR");
        WORD_TOKEN_REGEX.lastIndex = 0;
        let wordMatch: RegExpExecArray | null;
        while ((wordMatch = WORD_TOKEN_REGEX.exec(lowered)) !== null) {
            const token = wordMatch[0];
            if (token.length < 2 || token.length > 32) continue;
            if (PURE_DIGITS_REGEX.test(token)) continue;
            if (STOPWORDS.has(token)) continue;
            wordMap.set(token, (wordMap.get(token) ?? 0) + 1);
        }
    }

    const totalMessages = parsed.length;
    const validTimestamps = parsed.map(p => p.tsMs).filter(ts => ts > 0);
    const firstTimestampMs = validTimestamps.length > 0 ? validTimestamps[0] : null;
    const lastTimestampMs = validTimestamps.length > 0 ? validTimestamps[validTimestamps.length - 1] : null;

    const spanDays = firstTimestampMs !== null && lastTimestampMs !== null
        ? Math.max(1, Math.ceil((lastTimestampMs - firstTimestampMs) / 86_400_000))
        : 1;
    const avgMessagesPerDay = Number((totalMessages / spanDays).toFixed(1));

    // Longest consecutive active day streak
    const sortedDays = Array.from(activeDayIndices).sort((a, b) => a - b);
    let longestStreakDays = 0;
    let currentStreak = 0;
    let prevDay: number | null = null;
    for (const day of sortedDays) {
        if (prevDay !== null && day === prevDay + 1) {
            currentStreak++;
        } else {
            currentStreak = 1;
        }
        if (currentStreak > longestStreakDays) longestStreakDays = currentStreak;
        prevDay = day;
    }

    const participants: ParticipantStats[] = Array.from(participantMap.values())
        .sort((a, b) => b.messageCount - a.messageCount || a.displayName.localeCompare(b.displayName))
        .map((acc, idx) => ({
            userId: acc.userId,
            username: acc.username,
            displayName: acc.displayName,
            avatar: acc.avatar,
            bot: acc.bot,
            messageCount: acc.messageCount,
            sharePercent: Number(((acc.messageCount / totalMessages) * 100).toFixed(1)),
            totalChars: acc.totalChars,
            avgMessageLength: Math.round(acc.totalChars / Math.max(1, acc.messageCount)),
            attachmentsSent: acc.attachmentsSent,
            linksSent: acc.linksSent,
            medianReplyMs: computeMedian(acc.replyTimesMs),
            avgReplyMs: computeAverage(acc.replyTimesMs),
            replySampleCount: acc.replyTimesMs.length,
            color: PARTICIPANT_PALETTE[idx % PARTICIPANT_PALETTE.length]
        }));

    let peakHour = 0;
    for (let h = 1; h < 24; h++) {
        if (hourlyCounts[h] > hourlyCounts[peakHour]) peakHour = h;
    }

    let peakWeekday = 0;
    for (let d = 1; d < 7; d++) {
        if (weekdayCounts[d] > weekdayCounts[peakWeekday]) peakWeekday = d;
    }

    const topEmojis = Array.from(emojiMap.values())
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, 24);

    const topWords: TopWordItem[] = Array.from(wordMap.entries())
        .map(([word, count]) => ({ word, count }))
        .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
        .slice(0, 30);

    return {
        totalMessages,
        uniqueParticipants: participants.length,
        firstTimestampMs,
        lastTimestampMs,
        spanDays,
        activeDays: activeDayIndices.size,
        avgMessagesPerDay,
        longestStreakDays,
        totalAttachments,
        totalLinks,
        overallMedianReplyMs: computeMedian(overallReplyTimesMs),
        overallAvgReplyMs: computeAverage(overallReplyTimesMs),
        totalReplyPairs: overallReplyTimesMs.length,
        participants,
        hourlyCounts,
        weekdayCounts,
        peakHour,
        peakWeekday,
        topEmojis,
        topWords
    };
}

export function getWeekdayLabels(lang: EwogLanguage): readonly string[] {
    return lang === "tr"
        ? ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
        : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
}

export function buildAnalyticsSummary(
    result: ChatAnalyticsResult,
    channelTitle: string,
    lang: EwogLanguage
): string {
    const weekdays = getWeekdayLabels(lang);
    const peakHourStr = `${String(result.peakHour).padStart(2, "0")}:00`;
    const peakDayStr = weekdays[result.peakWeekday] ?? "";
    const topParticipants = result.participants
        .slice(0, 5)
        .map((p, i) => `${i + 1}. ${p.displayName} — ${p.messageCount.toLocaleString()} (${p.sharePercent}%)`)
        .join("\n");
    const topWords = result.topWords
        .slice(0, 8)
        .map(w => `${w.word} (${w.count})`)
        .join(", ");
    const topEmojis = result.topEmojis
        .slice(0, 8)
        .map(e => `${e.isCustom ? `:${e.name}:` : e.name} (${e.count})`)
        .join("  ");

    const lines = [
        t(`Chat Analytics: ${channelTitle}`, `Sohbet Analitiği: ${channelTitle}`, lang),
        "----------------------------------------",
        t(
            `Scanned: ${result.totalMessages.toLocaleString()} messages · ${result.uniqueParticipants} participants · ${result.spanDays}d span`,
            `Taranan: ${result.totalMessages.toLocaleString()} mesaj · ${result.uniqueParticipants} katılımcı · ${result.spanDays} gün aralık`,
            lang
        ),
        t(
            `Pace: ${result.avgMessagesPerDay} msg/day · Active days: ${result.activeDays} · Longest streak: ${result.longestStreakDays}d`,
            `Tempo: ${result.avgMessagesPerDay} mesaj/gün · Aktif gün: ${result.activeDays} · En uzun seri: ${result.longestStreakDays} gün`,
            lang
        ),
        t(
            `Reply time: Median ${formatReplyDuration(result.overallMedianReplyMs, lang)} · Avg ${formatReplyDuration(result.overallAvgReplyMs, lang)}`,
            `Yanıt süresi: Medyan ${formatReplyDuration(result.overallMedianReplyMs, lang)} · Ort. ${formatReplyDuration(result.overallAvgReplyMs, lang)}`,
            lang
        ),
        t(
            `Peak activity: ${peakHourStr} · Busiest day: ${peakDayStr}`,
            `En yoğun saat: ${peakHourStr} · En yoğun gün: ${peakDayStr}`,
            lang
        )
    ];

    if (topParticipants) {
        lines.push("", t("Top Participants:", "En Aktif Katılımcılar:", lang), topParticipants);
    }
    if (topEmojis) {
        lines.push("", `${t("Top Emojis:", "En Çok Kullanılan Emojiler:", lang)} ${topEmojis}`);
    }
    if (topWords) {
        lines.push(`${t("Top Words:", "En Çok Kullanılan Kelimeler:", lang)} ${topWords}`);
    }

    return lines.join("\n");
}
