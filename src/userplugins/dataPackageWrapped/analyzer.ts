import * as DataStore from "@api/DataStore";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";

import type { IndexedPackage, PackageEntryRef } from "./zipReader";

const logger = new Logger("DataPackageWrapped");
export const WRAPPED_STORAGE_KEY = "Ewog_DataPackageWrapped_v1";

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;
const CUSTOM_EMOJI_REGEX = /<(a?):([a-zA-Z0-9_]{2,32}):(\d{15,22})>/g;
const UNICODE_EMOJI_REGEX = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
const MENTION_REGEX = /<@[!&]?\d+>| <#\d+>/g;
const CHANNEL_MENTION_REGEX = /<#\d+>/g;
const WORD_REGEX = /[\p{L}][\p{L}\p{N}'’_-]{1,31}/gu;

const STOPWORDS = new Set([
    // English stopwords
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was", "were",
    "have", "has", "had", "not", "but", "from", "they", "them", "their", "what", "when",
    "where", "which", "who", "will", "would", "could", "should", "can", "cant", "don't",
    "dont", "did", "didn't", "didnt", "does", "doesn't", "doesnt", "its", "it's", "just",
    "like", "about", "there", "here", "then", "than", "into", "out", "all", "one", "two",
    "some", "more", "very", "also", "been", "being", "get", "got", "going", "know", "think",
    "want", "see", "now", "well", "too", "only", "really", "yeah", "yes", "nah", "nope",
    "okay", "ok", "omg", "lol", "lmao", "idk", "imo", "tbh", "btw", "brb", "afk", "bro",
    "man", "dude", "she", "her", "him", "his", "our", "ours", "you're", "youre", "i'm",
    "im", "i've", "ive", "we're", "were", "that's", "thats", "can't", "won't", "wont",
    "how", "why", "any", "much", "many", "even", "still", "way", "back", "good", "time",
    "make", "made", "take", "took", "come", "came", "need", "let", "let's", "lets", "still",
    "right", "because", "though", "actually", "maybe", "sure", "thing", "things", "something",
    "someone", "nothing", "anything", "everything", "going", "gonna", "wanna", "gotta",
    "http", "https", "www", "com", "net", "org", "cdn", "discordapp", "discord", "tenor",
    // Turkish stopwords
    "bir", "ve", "bu", "da", "de", "ne", "ama", "ile", "için", "icin", "gibi", "çok", "cok",
    "daha", "var", "yok", "ben", "sen", "biz", "siz", "onlar", "şey", "sey", "yani", "değil",
    "degil", "evet", "hayır", "hayir", "mi", "mı", "mu", "mü", "şu", "su", "ki", "diye",
    "kadar", "sonra", "önce", "once", "bile", "hem", "ya", "yada", "veya", "fakat", "ancak",
    "çünkü", "cunku", "nasıl", "nasil", "neden", "niye", "kim", "nerede", "nereye", "zaman",
    "şimdi", "simdi", "burada", "orada", "bana", "sana", "ona", "bize", "size", "beni",
    "seni", "onu", "benim", "senin", "onun", "bizim", "sizin", "böyle", "boyle", "şöyle",
    "soyle", "öyle", "oyle", "her", "hiç", "hic", "hep", "tüm", "tum", "bütün", "butun",
    "bazı", "bazi", "diğer", "diger", "aynı", "ayni", "artık", "artik", "zaten", "galiba",
    "sanırım", "sanirim", "bence", "sence", "tamam", "tmm", "aynen", "peki", "tabi", "tabii",
    "olur", "oldu", "olmuş", "olmus", "olan", "olarak", "olsun", "oluyor", "olmaz", "ettim",
    "etti", "eder", "ediyor", "yap", "yaptım", "yaptim", "yapma", "gel", "geldi", "gitti",
    "dedi", "dedim", "diyor", "diyorum", "lazım", "lazim", "gerek", "falan", "filan", "işte",
    "iste", "hani", "acaba", "keşke", "keske", "belki", "bi", "bı", "lan", "yaa", "off",
    "abi", "kanka", "knk", "aga", "hacı", "haci", "valla", "vallahi", "harbi", "baya", "bayağı"
]);

export interface ParseProgress {
    phase: "indexing" | "metadata" | "messages" | "finalizing";
    current: number;
    total: number;
    currentFile: string;
}

export interface ChannelRankItem {
    id: string;
    name: string;
    guildName: string | null;
    isDm: boolean;
    count: number;
    share: number;
}

export interface MonthlyPoint {
    month: string;
    count: number;
}

export interface WordRankItem {
    word: string;
    count: number;
}

export interface EmojiRankItem {
    key: string;
    label: string;
    isCustom: boolean;
    customId: string | null;
    animated: boolean;
    count: number;
}

export interface CurrencyTotal {
    currency: string;
    amount: number;
}

export interface AccountSummary {
    userId: string | null;
    username: string | null;
    globalName: string | null;
    serverCount: number;
    connectionCount: number;
    relationshipCount: number;
    paymentCount: number;
    paymentsByCurrency: CurrencyTotal[];
    activityFilesCount: number;
}

export interface WrappedReport {
    version: 1;
    generatedAt: number;
    sourceLabel: string;
    totalFilesScanned: number;
    totalMessages: number;
    totalChannels: number;
    totalDmChannels: number;
    totalServerChannels: number;
    totalWords: number;
    totalCharacters: number;
    averageMessageLength: number;
    totalAttachments: number;
    totalLinks: number;
    firstMessageAt: number | null;
    lastMessageAt: number | null;
    activeDaysCount: number;
    longestStreakDays: number;
    busiestDay: { date: string; count: number; } | null;
    topChannels: ChannelRankItem[];
    topDmPartners: ChannelRankItem[];
    hourlyCounts: number[];
    weekdayCounts: number[];
    monthlyTimeline: MonthlyPoint[];
    topWords: WordRankItem[];
    topEmojis: EmojiRankItem[];
    accountSummary: AccountSummary | null;
}

interface ChannelInfo {
    id: string;
    name: string;
    guildName: string | null;
    isDm: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeJsonParse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function extractChannelIdFromPath(normalizedPath: string): string | null {
    const parts = normalizedPath.split("/");
    if (parts.length < 3 || parts[0].toLowerCase() !== "messages") return null;
    const folder = parts[1];
    const stripped = folder.startsWith("c") || folder.startsWith("C") ? folder.slice(1) : folder;
    return stripped || folder;
}

function parseTimestampMs(raw: string): number | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const normalized = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
    const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`;
    const parsed = Date.parse(withZone);
    if (Number.isFinite(parsed)) return parsed;
    const fallback = Date.parse(trimmed);
    return Number.isFinite(fallback) ? fallback : null;
}

function forEachCsvRow(text: string, onRow: (fields: string[]) => void): void {
    const len = text.length;
    let i = len > 0 && text.charCodeAt(0) === 0xfeff ? 1 : 0;
    let row: string[] = [];
    let field = "";
    let inQuotes = false;

    while (i < len) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === "\"") {
                if (i + 1 < len && text[i + 1] === "\"") {
                    field += "\"";
                    i += 2;
                    continue;
                }
                inQuotes = false;
                i++;
                continue;
            }
            field += ch;
            i++;
            continue;
        }

        if (ch === "\"" && field.length === 0) {
            inQuotes = true;
            i++;
            continue;
        }
        if (ch === ",") {
            row.push(field);
            field = "";
            i++;
            continue;
        }
        if (ch === "\r") {
            if (i + 1 < len && text[i + 1] === "\n") i++;
            row.push(field);
            field = "";
            if (row.length > 1 || row[0].length > 0) onRow(row);
            row = [];
            i++;
            continue;
        }
        if (ch === "\n") {
            row.push(field);
            field = "";
            if (row.length > 1 || row[0].length > 0) onRow(row);
            row = [];
            i++;
            continue;
        }

        field += ch;
        i++;
    }

    if (field.length > 0 || row.length > 0) {
        row.push(field);
        if (row.length > 1 || row[0].length > 0) onRow(row);
    }
}

function cleanDmLabel(raw: string): string {
    return raw
        .replace(/^Direct Message with\s+/i, "")
        .replace(/^DM with\s+/i, "")
        .trim();
}

function computeLongestStreak(dayKeys: Iterable<string>): number {
    const timestamps: number[] = [];
    for (const key of dayKeys) {
        const ms = Date.parse(`${key}T00:00:00Z`);
        if (Number.isFinite(ms)) timestamps.push(ms);
    }
    if (timestamps.length === 0) return 0;
    timestamps.sort((a, b) => a - b);

    let best = 1;
    let current = 1;
    for (let i = 1; i < timestamps.length; i++) {
        const diffDays = Math.round((timestamps[i] - timestamps[i - 1]) / 86_400_000);
        if (diffDays === 1) {
            current++;
            if (current > best) best = current;
        } else if (diffDays > 1) {
            current = 1;
        }
    }
    return best;
}

function pruneMapIfHuge<K>(map: Map<K, number>, limit: number, keep: number): void {
    if (map.size <= limit) return;
    const entries = Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, keep);
    map.clear();
    for (const [k, v] of entries) map.set(k, v);
}

export async function analyzeIndexedPackage(
    pkg: IndexedPackage,
    onProgress?: (progress: ParseProgress) => void,
    isCancelled?: () => boolean
): Promise<WrappedReport> {
    const metadataEntries: PackageEntryRef[] = [];
    const messageEntries: PackageEntryRef[] = [];
    let activityFilesCount = 0;

    for (const entry of pkg.entries) {
        if (entry.kind === "messagesCsv" || entry.kind === "messagesJson") {
            messageEntries.push(entry);
        } else if (entry.kind === "activity") {
            activityFilesCount++;
        } else {
            metadataEntries.push(entry);
        }
    }

    const indexLabels = new Map<string, string>();
    const channelInfos = new Map<string, ChannelInfo>();
    let serverCount = 0;
    let accountSummary: AccountSummary | null = null;

    for (let i = 0; i < metadataEntries.length; i++) {
        if (isCancelled?.()) throw new Error("Cancelled");
        const entry = metadataEntries[i];
        onProgress?.({
            phase: "metadata",
            current: i + 1,
            total: metadataEntries.length,
            currentFile: entry.normalizedPath
        });

        try {
            const text = await entry.readText();
            const parsed = safeJsonParse(text);

            if (entry.kind === "messagesIndex" && isRecord(parsed)) {
                for (const [rawId, rawLabel] of Object.entries(parsed)) {
                    if (typeof rawLabel === "string" && rawLabel.trim().length > 0) {
                        const cleanId = rawId.startsWith("c") ? rawId.slice(1) : rawId;
                        indexLabels.set(cleanId, rawLabel.trim());
                        indexLabels.set(rawId, rawLabel.trim());
                    }
                }
            } else if (entry.kind === "serversIndex" && isRecord(parsed)) {
                serverCount = Object.keys(parsed).length;
            } else if (entry.kind === "account" && isRecord(parsed)) {
                const payments = Array.isArray(parsed.payments) ? parsed.payments : [];
                const connections = Array.isArray(parsed.connections) ? parsed.connections : [];
                const relationships = Array.isArray(parsed.relationships) ? parsed.relationships : [];
                const currencyMap = new Map<string, number>();
                let validPayments = 0;

                for (const pay of payments) {
                    if (!isRecord(pay)) continue;
                    const amountRaw = typeof pay.amount === "number" ? pay.amount : 0;
                    const refundedRaw = typeof pay.amount_refunded === "number" ? pay.amount_refunded : 0;
                    const status = typeof pay.status === "number" ? pay.status : 1;
                    if (status !== 1 && status !== 3) continue;
                    const netCents = Math.max(0, amountRaw - refundedRaw);
                    if (netCents <= 0) continue;
                    const currency = typeof pay.currency === "string" && pay.currency.length > 0
                        ? pay.currency.toUpperCase()
                        : "USD";
                    currencyMap.set(currency, (currencyMap.get(currency) ?? 0) + netCents / 100);
                    validPayments++;
                }

                const paymentsByCurrency = Array.from(currencyMap.entries())
                    .map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
                    .sort((a, b) => b.amount - a.amount);

                accountSummary = {
                    userId: typeof parsed.id === "string" ? parsed.id : null,
                    username: typeof parsed.username === "string" ? parsed.username : null,
                    globalName: typeof parsed.global_name === "string" ? parsed.global_name : null,
                    serverCount: 0,
                    connectionCount: connections.length,
                    relationshipCount: relationships.length,
                    paymentCount: validPayments,
                    paymentsByCurrency,
                    activityFilesCount
                };
            } else if (entry.kind === "channelMeta" && isRecord(parsed)) {
                const pathId = extractChannelIdFromPath(entry.normalizedPath);
                const id = typeof parsed.id === "string" && parsed.id.length > 0 ? parsed.id : (pathId ?? entry.normalizedPath);
                const rawType = parsed.type;
                const isDm = rawType === 1 || rawType === 3 || rawType === "DM" || rawType === "GROUP_DM";
                const guildObj = isRecord(parsed.guild) ? parsed.guild : null;
                const guildName = guildObj && typeof guildObj.name === "string" ? guildObj.name : null;
                const explicitName = typeof parsed.name === "string" && parsed.name.trim().length > 0 ? parsed.name.trim() : null;
                const indexName = indexLabels.get(id) ?? (pathId ? indexLabels.get(pathId) : undefined) ?? null;

                let name = explicitName ?? indexName ?? `Channel ${id}`;
                if (isDm && indexName && !explicitName) {
                    name = cleanDmLabel(indexName) || indexName;
                } else if (!isDm && explicitName && !explicitName.startsWith("#")) {
                    name = `#${explicitName}`;
                }

                channelInfos.set(id, { id, name, guildName, isDm });
                if (pathId && pathId !== id) {
                    channelInfos.set(pathId, { id, name, guildName, isDm });
                }
            }
        } catch (err) {
            logger.warn("Skipped unreadable metadata file", entry.normalizedPath, err);
        }

        if (i % 40 === 39) await sleep(0);
    }

    // Re-resolve channel names with indexLabels in case channel.json appeared before messages/index.json
    for (const info of channelInfos.values()) {
        const idxLabel = indexLabels.get(info.id);
        if (!idxLabel) continue;
        if (info.isDm && info.name.startsWith("Channel ")) {
            info.name = cleanDmLabel(idxLabel) || idxLabel;
        } else if (!info.isDm && info.name.startsWith("Channel ")) {
            info.name = idxLabel;
        }
    }

    if (accountSummary) {
        accountSummary.serverCount = serverCount;
    } else if (serverCount > 0 || activityFilesCount > 0) {
        accountSummary = {
            userId: null,
            username: null,
            globalName: null,
            serverCount,
            connectionCount: 0,
            relationshipCount: 0,
            paymentCount: 0,
            paymentsByCurrency: [],
            activityFilesCount
        };
    }

    let totalMessages = 0;
    let totalWords = 0;
    let totalCharacters = 0;
    let totalAttachments = 0;
    let totalLinks = 0;
    let firstMessageAt: number | null = null;
    let lastMessageAt: number | null = null;

    const hourlyCounts = new Array<number>(24).fill(0);
    const weekdayCounts = new Array<number>(7).fill(0);
    const monthlyCounts = new Map<string, number>();
    const dailyCounts = new Map<string, number>();
    const channelMessageCounts = new Map<string, number>();
    const wordCounts = new Map<string, number>();
    const emojiCounts = new Map<string, { label: string; isCustom: boolean; customId: string | null; animated: boolean; count: number; }>();

    const processMessage = (channelId: string, timestampRaw: string, contentRaw: string, attachmentsRaw: string) => {
        totalMessages++;
        channelMessageCounts.set(channelId, (channelMessageCounts.get(channelId) ?? 0) + 1);

        const ts = parseTimestampMs(timestampRaw);
        if (ts !== null) {
            if (firstMessageAt === null || ts < firstMessageAt) firstMessageAt = ts;
            if (lastMessageAt === null || ts > lastMessageAt) lastMessageAt = ts;

            const dt = new Date(ts);
            hourlyCounts[dt.getHours()]++;
            const monIndex = (dt.getDay() + 6) % 7;
            weekdayCounts[monIndex]++;

            const y = dt.getFullYear();
            const m = String(dt.getMonth() + 1).padStart(2, "0");
            const d = String(dt.getDate()).padStart(2, "0");
            const monthKey = `${y}-${m}`;
            const dayKey = `${monthKey}-${d}`;
            monthlyCounts.set(monthKey, (monthlyCounts.get(monthKey) ?? 0) + 1);
            dailyCounts.set(dayKey, (dailyCounts.get(dayKey) ?? 0) + 1);
        }

        if (attachmentsRaw) {
            const parts = attachmentsRaw.split(/\s+/).filter(p => p.startsWith("http://") || p.startsWith("https://"));
            totalAttachments += parts.length > 0 ? parts.length : 1;
        }

        if (!contentRaw) return;
        totalCharacters += contentRaw.length;

        const links = contentRaw.match(URL_REGEX);
        if (links) totalLinks += links.length;

        let match: RegExpExecArray | null;
        CUSTOM_EMOJI_REGEX.lastIndex = 0;
        while ((match = CUSTOM_EMOJI_REGEX.exec(contentRaw)) !== null) {
            const animated = match[1] === "a";
            const emojiName = match[2];
            const emojiId = match[3];
            const key = `custom:${emojiId}`;
            const prev = emojiCounts.get(key);
            if (prev) {
                prev.count++;
            } else {
                emojiCounts.set(key, {
                    label: `:${emojiName}:`,
                    isCustom: true,
                    customId: emojiId,
                    animated,
                    count: 1
                });
            }
        }

        const stripped = contentRaw
            .replace(URL_REGEX, " ")
            .replace(CUSTOM_EMOJI_REGEX, " ")
            .replace(MENTION_REGEX, " ")
            .replace(CHANNEL_MENTION_REGEX, " ");

        UNICODE_EMOJI_REGEX.lastIndex = 0;
        while ((match = UNICODE_EMOJI_REGEX.exec(stripped)) !== null) {
            const glyph = match[0];
            const key = `uni:${glyph}`;
            const prev = emojiCounts.get(key);
            if (prev) {
                prev.count++;
            } else {
                emojiCounts.set(key, {
                    label: glyph,
                    isCustom: false,
                    customId: null,
                    animated: false,
                    count: 1
                });
            }
        }

        WORD_REGEX.lastIndex = 0;
        while ((match = WORD_REGEX.exec(stripped)) !== null) {
            const word = match[0].toLocaleLowerCase("tr");
            totalWords++;
            if (word.length < 3) continue;
            if (STOPWORDS.has(word)) continue;
            wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
        }
    };

    for (let i = 0; i < messageEntries.length; i++) {
        if (isCancelled?.()) throw new Error("Cancelled");
        const entry = messageEntries[i];
        onProgress?.({
            phase: "messages",
            current: i + 1,
            total: messageEntries.length,
            currentFile: entry.normalizedPath
        });

        const channelId = extractChannelIdFromPath(entry.normalizedPath) ?? `unknown_${i}`;
        try {
            const text = await entry.readText();
            if (entry.kind === "messagesCsv") {
                let headerParsed = false;
                let tsCol = 1;
                let contentCol = 2;
                let attachCol = 3;

                forEachCsvRow(text, fields => {
                    if (!headerParsed) {
                        headerParsed = true;
                        const lower = fields.map(f => f.trim().toLowerCase());
                        const foundTs = lower.indexOf("timestamp");
                        const foundContent = lower.indexOf("contents");
                        const foundAttach = lower.indexOf("attachments");
                        if (foundTs >= 0 || foundContent >= 0) {
                            if (foundTs >= 0) tsCol = foundTs;
                            if (foundContent >= 0) contentCol = foundContent;
                            if (foundAttach >= 0) attachCol = foundAttach;
                            return;
                        }
                    }
                    processMessage(
                        channelId,
                        fields[tsCol] ?? "",
                        fields[contentCol] ?? "",
                        fields[attachCol] ?? ""
                    );
                });
            } else if (entry.kind === "messagesJson") {
                const parsed = safeJsonParse(text);
                if (Array.isArray(parsed)) {
                    for (const item of parsed) {
                        if (!isRecord(item)) continue;
                        const ts = typeof item.Timestamp === "string"
                            ? item.Timestamp
                            : typeof item.timestamp === "string"
                                ? item.timestamp
                                : "";
                        const content = typeof item.Contents === "string"
                            ? item.Contents
                            : typeof item.contents === "string"
                                ? item.contents
                                : typeof item.content === "string"
                                    ? item.content
                                    : "";
                        const attachments = typeof item.Attachments === "string"
                            ? item.Attachments
                            : typeof item.attachments === "string"
                                ? item.attachments
                                : "";
                        processMessage(channelId, ts, content, attachments);
                    }
                }
            }
        } catch (err) {
            logger.warn("Skipped unreadable messages file", entry.normalizedPath, err);
        }

        if (i % 25 === 24) {
            pruneMapIfHuge(wordCounts, 40_000, 10_000);
            await sleep(0);
        }
    }

    onProgress?.({
        phase: "finalizing",
        current: messageEntries.length,
        total: messageEntries.length,
        currentFile: ""
    });

    const allRankedChannels: ChannelRankItem[] = [];
    const dmRankedChannels: ChannelRankItem[] = [];
    let totalDmChannels = 0;
    let totalServerChannels = 0;

    for (const [chId, count] of channelMessageCounts) {
        if (count <= 0) continue;
        const known = channelInfos.get(chId);
        const indexFallback = indexLabels.get(chId);
        const inferredDm = known
            ? known.isDm
            : Boolean(indexFallback && /^Direct Message with\s+/i.test(indexFallback));
        const name = known
            ? known.name
            : indexFallback
                ? (inferredDm ? cleanDmLabel(indexFallback) : indexFallback)
                : `Channel ${chId}`;
        const guildName = known?.guildName ?? null;
        const share = totalMessages > 0 ? count / totalMessages : 0;

        if (inferredDm) totalDmChannels++;
        else totalServerChannels++;

        const item: ChannelRankItem = {
            id: chId,
            name,
            guildName,
            isDm: inferredDm,
            count,
            share
        };
        allRankedChannels.push(item);
        if (inferredDm) dmRankedChannels.push(item);
    }

    allRankedChannels.sort((a, b) => b.count - a.count);
    dmRankedChannels.sort((a, b) => b.count - a.count);

    const monthlyTimeline: MonthlyPoint[] = Array.from(monthlyCounts.entries())
        .map(([month, count]) => ({ month, count }))
        .sort((a, b) => a.month.localeCompare(b.month));

    let busiestDay: { date: string; count: number; } | null = null;
    for (const [date, count] of dailyCounts) {
        if (!busiestDay || count > busiestDay.count) {
            busiestDay = { date, count };
        }
    }

    const topWords: WordRankItem[] = Array.from(wordCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([word, count]) => ({ word, count }));

    const topEmojis: EmojiRankItem[] = Array.from(emojiCounts.entries())
        .map(([key, item]) => ({
            key,
            label: item.label,
            isCustom: item.isCustom,
            customId: item.customId,
            animated: item.animated,
            count: item.count
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20);

    return {
        version: 1,
        generatedAt: Date.now(),
        sourceLabel: pkg.sourceName,
        totalFilesScanned: pkg.totalFilesScanned,
        totalMessages,
        totalChannels: channelMessageCounts.size,
        totalDmChannels,
        totalServerChannels,
        totalWords,
        totalCharacters,
        averageMessageLength: totalMessages > 0 ? Math.round(totalCharacters / totalMessages) : 0,
        totalAttachments,
        totalLinks,
        firstMessageAt,
        lastMessageAt,
        activeDaysCount: dailyCounts.size,
        longestStreakDays: computeLongestStreak(dailyCounts.keys()),
        busiestDay,
        topChannels: allRankedChannels.slice(0, 15),
        topDmPartners: dmRankedChannels.slice(0, 15),
        hourlyCounts,
        weekdayCounts,
        monthlyTimeline,
        topWords,
        topEmojis,
        accountSummary
    };
}

export async function loadSavedWrappedReport(): Promise<WrappedReport | null> {
    try {
        const stored = await DataStore.get<WrappedReport>(WRAPPED_STORAGE_KEY);
        if (stored && stored.version === 1 && typeof stored.totalMessages === "number") {
            return stored;
        }
    } catch (err) {
        logger.warn("Failed to load saved Wrapped report", err);
    }
    return null;
}

export async function saveWrappedReport(report: WrappedReport): Promise<void> {
    await DataStore.set(WRAPPED_STORAGE_KEY, report);
}

export async function clearSavedWrappedReport(): Promise<void> {
    await DataStore.del(WRAPPED_STORAGE_KEY);
}
