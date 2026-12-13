import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { consumePendingInboxTarget } from "@userplugins/reportsHub/viewMeta";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";
import {
    ChannelStore,
    Clickable,
    Constants,
    GuildChannelStore,
    GuildStore,
    IconUtils,
    PrivateChannelSortStore,
    React,
    RestAPI,
    SelectedChannelStore,
    TextInput,
    useEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";

import {
    analyzeMessages,
    buildAnalyticsSummary,
    type ChatAnalyticsResult,
    formatReplyDuration,
    getWeekdayLabels,
    type RawAnalyticsMessage
} from "./analyzer";

const cl = classNameFactory("vc-chanalytics-");
const logger = new Logger("ChatAnalytics");

const DEPTH_OPTIONS = [200, 500, 1000, 2000] as const;
type DepthOption = (typeof DEPTH_OPTIONS)[number];
type ChannelScope = "all" | "dms" | "servers";
type ScanPhase = "idle" | "fetching" | "done" | "cancelled" | "error";

const PAGE_PACING_MS = 350;
const MAX_RATE_LIMIT_RETRIES = 3;

interface PickerChannelItem {
    id: string;
    kind: "dm" | "gdm" | "server";
    title: string;
    subtitle: string;
    avatarUrl: string | null;
    isCurrent: boolean;
    searchBlob: string;
}

function isReadableChannel(channel: Channel | undefined): channel is Channel {
    if (!channel) return false;
    return channel.type === ChannelType.DM
        || channel.type === ChannelType.GROUP_DM
        || channel.type === ChannelType.GUILD_TEXT
        || channel.type === ChannelType.GUILD_ANNOUNCEMENT
        || channel.type === ChannelType.PUBLIC_THREAD
        || channel.type === ChannelType.PRIVATE_THREAD
        || channel.type === ChannelType.ANNOUNCEMENT_THREAD
        || channel.type === ChannelType.GUILD_VOICE;
}

function isConcealedChannel(channel: Channel | undefined): boolean {
    if (!channel) return false;
    if (isHiddenChannel(channel.id) || isHiddenGuild(channel.guild_id)) return true;
    if (channel.type === ChannelType.DM) {
        const recipientId = channel.getRecipientId();
        if (recipientId && isHiddenUser(recipientId)) return true;
    } else if (channel.type === ChannelType.GROUP_DM) {
        if ((channel.recipients ?? []).some(uid => isHiddenUser(uid))) return true;
    }
    return false;
}

function isConcealedChannelId(channelId: string): boolean {
    if (!channelId) return false;
    if (isHiddenChannel(channelId)) return true;
    return isConcealedChannel(ChannelStore.getBasicChannel(channelId));
}

function describeChannel(channel: Channel, isCurrent: boolean, lang: EwogLanguage): PickerChannelItem {
    if (channel.type === ChannelType.DM) {
        const recipientId = channel.getRecipientId();
        const user = recipientId ? (UserStore.getUser(recipientId) as User | undefined) : undefined;
        const displayName = user?.globalName || user?.username || channel.name || t("Direct Message", "Direkt Mesaj", lang);
        const username = user?.username ?? "";
        const avatarUrl = user
            ? IconUtils.getUserAvatarURL(user, true, 64)
            : (recipientId ? IconUtils.getDefaultAvatarURL(recipientId) : null);
        return {
            id: channel.id,
            kind: "dm",
            title: displayName,
            subtitle: username ? `@${username} · DM` : "DM",
            avatarUrl,
            isCurrent,
            searchBlob: `${displayName} ${username} dm`.toLowerCase()
        };
    }

    if (channel.type === ChannelType.GROUP_DM) {
        const recipients = (channel.recipients ?? [])
            .map(uid => {
                const u = UserStore.getUser(uid) as User | undefined;
                return u?.globalName || u?.username || "";
            })
            .filter(Boolean);
        const title = channel.name || recipients.slice(0, 3).join(", ") || t("Group DM", "Grup Sohbeti", lang);
        const iconUrl = channel.icon
            ? (IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 64 }) ?? null)
            : null;
        return {
            id: channel.id,
            kind: "gdm",
            title,
            subtitle: t(`${(channel.recipients?.length ?? 0) + 1} members · Group DM`, `${(channel.recipients?.length ?? 0) + 1} üye · Grup`, lang),
            avatarUrl: iconUrl,
            isCurrent,
            searchBlob: `${title} ${recipients.join(" ")} group dm grup`.toLowerCase()
        };
    }

    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id) : undefined;
    const guildName = guild?.name ?? t("Server", "Sunucu", lang);
    const guildIcon = guild?.icon
        ? (IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 64, canAnimate: false }) ?? null)
        : null;
    const prefix = channel.type === ChannelType.GUILD_VOICE ? "🔊 " : "#";
    const title = `${prefix}${channel.name || channel.id}`;
    return {
        id: channel.id,
        kind: "server",
        title,
        subtitle: guildName,
        avatarUrl: guildIcon,
        isCurrent,
        searchBlob: `${channel.name ?? ""} ${guildName}`.toLowerCase()
    };
}

function pickInitialChannelId(): string {
    const pending = consumePendingInboxTarget();
    if (pending) {
        const ch = ChannelStore.getBasicChannel(pending);
        if (isReadableChannel(ch) && !isConcealedChannel(ch)) return pending;
    }

    const current = SelectedChannelStore.getChannelId();
    if (current) {
        const ch = ChannelStore.getBasicChannel(current);
        if (isReadableChannel(ch) && !isConcealedChannel(ch)) return current;
    }

    const dmIds = PrivateChannelSortStore.getPrivateChannelIds();
    for (const id of dmIds) {
        const ch = ChannelStore.getBasicChannel(id);
        if (isReadableChannel(ch) && !isConcealedChannel(ch)) return id;
    }

    return "";
}

function resolveParticipantAvatar(userId: string): string {
    const user = UserStore.getUser(userId) as User | undefined;
    if (user) return IconUtils.getUserAvatarURL(user, true, 64);
    return IconUtils.getDefaultAvatarURL(userId);
}

function extractRestErrorInfo(err: unknown): { status: number | null; retryAfterMs: number | null; message: string; } {
    if (typeof err !== "object" || err === null) {
        return { status: null, retryAfterMs: null, message: String(err) };
    }
    const rec = err as Record<string, unknown>;
    const status = typeof rec.status === "number" ? rec.status : null;
    const body = typeof rec.body === "object" && rec.body !== null
        ? (rec.body as Record<string, unknown>)
        : null;
    let retryAfterMs: number | null = null;
    if (body && typeof body.retry_after === "number" && Number.isFinite(body.retry_after)) {
        retryAfterMs = Math.max(500, Math.ceil(body.retry_after * 1000) + 200);
    } else if (typeof rec.retry_after === "number" && Number.isFinite(rec.retry_after)) {
        retryAfterMs = Math.max(500, Math.ceil(rec.retry_after * 1000) + 200);
    }
    const message = (body && typeof body.message === "string" && body.message)
        ? body.message
        : (typeof rec.message === "string" && rec.message ? rec.message : "");
    return { status, retryAfterMs, message };
}

function formatDateSpan(firstMs: number | null, lastMs: number | null, lang: EwogLanguage): string {
    if (firstMs === null || lastMs === null) return "—";
    const locale = lang === "tr" ? "tr-TR" : "en-US";
    const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
    const startStr = new Date(firstMs).toLocaleDateString(locale, opts);
    const endStr = new Date(lastMs).toLocaleDateString(locale, opts);
    return startStr === endStr ? startStr : `${startStr} – ${endStr}`;
}

async function cancellableSleep(ms: number, cancelledRef: { current: boolean; }): Promise<void> {
    let remaining = ms;
    while (remaining > 0 && !cancelledRef.current) {
        const step = Math.min(remaining, 150);
        await sleep(step);
        remaining -= step;
    }
}

function ChatAnalyticsInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const [selectedChannelId, setSelectedChannelId] = useState<string>(() => pickInitialChannelId());
    const [channelScope, setChannelScope] = useState<ChannelScope>("all");
    const [channelQuery, setChannelQuery] = useState("");
    const [depth, setDepth] = useState<DepthOption>(500);

    const [phase, setPhase] = useState<ScanPhase>("idle");
    const [fetchedCount, setFetchedCount] = useState(0);
    const [targetCount, setTargetCount] = useState<number>(500);
    const [statusNote, setStatusNote] = useState("");
    const [errorText, setErrorText] = useState<string | null>(null);
    const [result, setResult] = useState<ChatAnalyticsResult | null>(null);
    const [analyzedTitle, setAnalyzedTitle] = useState("");
    const [analyzedChannelId, setAnalyzedChannelId] = useState("");

    const cancelledRef = useRef(false);

    useEffect(() => {
        return () => {
            cancelledRef.current = true;
        };
    }, []);

    useEffect(() => {
        void concealKey;
        const selectedHidden = Boolean(selectedChannelId) && isConcealedChannelId(selectedChannelId);
        const analyzedHidden = Boolean(analyzedChannelId) && isConcealedChannelId(analyzedChannelId);
        if (!selectedHidden && !analyzedHidden) return;

        cancelledRef.current = true;
        if (selectedHidden) setSelectedChannelId("");
        setResult(null);
        setAnalyzedTitle("");
        setAnalyzedChannelId("");
        setPhase("idle");
        setFetchedCount(0);
        setStatusNote("");
        setErrorText(null);
    }, [concealKey, selectedChannelId, analyzedChannelId]);

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; target?: unknown; }>;
            if (detail?.view === "chatAnalytics" && typeof detail.target === "string" && detail.target.length > 0) {
                if (isConcealedChannelId(detail.target)) {
                    cancelledRef.current = true;
                    setSelectedChannelId("");
                    setResult(null);
                    setAnalyzedTitle("");
                    setAnalyzedChannelId("");
                    setPhase("idle");
                    setFetchedCount(0);
                    setStatusNote("");
                    setErrorText(null);
                    return;
                }
                setSelectedChannelId(detail.target);
            }
        };
        window.addEventListener("ewog:einbox-select", onSelect);
        return () => window.removeEventListener("ewog:einbox-select", onSelect);
    }, []);

    const liveStores = useMemo(
        () => [
            ChannelStore,
            GuildStore,
            GuildChannelStore,
            UserStore,
            PrivateChannelSortStore,
            SelectedChannelStore
        ].filter(Boolean),
        []
    );

    const storeFingerprint = useStateFromStores(
        liveStores,
        () => {
            const currentId = SelectedChannelStore.getChannelId() ?? "";
            const dmVersion = ChannelStore.getPrivateChannelsVersion();
            const dmCount = PrivateChannelSortStore.getPrivateChannelIds().length;
            const guildCount = GuildStore.getGuildCount();
            const userVersion = UserStore.getUserStoreVersion();
            return `${currentId}|${dmVersion}|${dmCount}|${guildCount}|${userVersion}`;
        },
        []
    );

    const allChannels = useMemo<PickerChannelItem[]>(() => {
        void storeFingerprint;
        void concealKey;
        const items: PickerChannelItem[] = [];
        const seen = new Set<string>();
        const currentId = SelectedChannelStore.getChannelId() ?? "";

        if (currentId) {
            const ch = ChannelStore.getBasicChannel(currentId);
            if (isReadableChannel(ch) && !isConcealedChannel(ch)) {
                items.push(describeChannel(ch, true, lang));
                seen.add(ch.id);
            }
        }

        if (selectedChannelId && !seen.has(selectedChannelId)) {
            const ch = ChannelStore.getBasicChannel(selectedChannelId);
            if (isReadableChannel(ch) && !isConcealedChannel(ch)) {
                items.push(describeChannel(ch, ch.id === currentId, lang));
                seen.add(ch.id);
            }
        }

        const dmIds = PrivateChannelSortStore.getPrivateChannelIds();
        for (const dmId of dmIds) {
            if (seen.has(dmId)) continue;
            const ch = ChannelStore.getBasicChannel(dmId);
            if (!isReadableChannel(ch) || isConcealedChannel(ch)) continue;
            items.push(describeChannel(ch, dmId === currentId, lang));
            seen.add(dmId);
        }

        const guilds = GuildStore.getGuildsArray()
            .filter(g => !isHiddenGuild(g.id))
            .sort((a, b) => a.name.localeCompare(b.name));
        for (const guild of guilds) {
            const selectable = GuildChannelStore.getSelectableChannels(guild.id);
            for (const entry of selectable) {
                const { channel } = entry;
                if (!channel || seen.has(channel.id)) continue;
                if (!isReadableChannel(channel) || isConcealedChannel(channel)) continue;
                items.push(describeChannel(channel, channel.id === currentId, lang));
                seen.add(channel.id);
            }
        }

        return items;
    }, [storeFingerprint, selectedChannelId, lang, concealKey]);

    const filteredChannels = useMemo(() => {
        const needle = channelQuery.trim().toLowerCase();
        return allChannels
            .filter(item => {
                if (channelScope === "dms" && item.kind === "server") return false;
                if (channelScope === "servers" && item.kind !== "server") return false;
                if (needle && !item.searchBlob.includes(needle)) return false;
                return true;
            })
            .slice(0, 80);
    }, [allChannels, channelScope, channelQuery]);

    const selectedChannelItem = useMemo(
        () => allChannels.find(c => c.id === selectedChannelId) ?? null,
        [allChannels, selectedChannelId]
    );

    const isBusy = phase === "fetching";

    async function runScan() {
        if (!selectedChannelId || isBusy || isConcealedChannelId(selectedChannelId)) return;

        const scanChannelId = selectedChannelId;
        cancelledRef.current = false;
        setPhase("fetching");
        setFetchedCount(0);
        setTargetCount(depth);
        setErrorText(null);
        setStatusNote(t("Starting message fetch...", "Mesajlar çekilmeye başlanıyor...", lang));

        const activeLabel = selectedChannelItem
            ? `${selectedChannelItem.title} (${selectedChannelItem.subtitle})`
            : scanChannelId;

        const collected: RawAnalyticsMessage[] = [];
        let before: string | undefined;
        let page = 0;

        try {
            while (collected.length < depth && !cancelledRef.current) {
                const remaining = depth - collected.length;
                const pageSize = Math.min(100, remaining);
                let batch: RawAnalyticsMessage[] | null = null;
                let retries = 0;

                while (batch === null && !cancelledRef.current) {
                    try {
                        const res = await RestAPI.get({
                            url: Constants.Endpoints.MESSAGES(scanChannelId),
                            query: before ? { limit: pageSize, before } : { limit: pageSize }
                        });
                        batch = Array.isArray(res.body) ? (res.body as RawAnalyticsMessage[]) : [];
                    } catch (err) {
                        const info = extractRestErrorInfo(err);
                        if (info.status === 429 && retries < MAX_RATE_LIMIT_RETRIES) {
                            retries++;
                            const waitMs = info.retryAfterMs ?? 2000;
                            const waitSec = (waitMs / 1000).toFixed(1);
                            setStatusNote(
                                t(
                                    `Rate limited by Discord, waiting ${waitSec}s (retry ${retries}/${MAX_RATE_LIMIT_RETRIES})...`,
                                    `Discord hız sınırına takıldı, ${waitSec} sn bekleniyor (${retries}/${MAX_RATE_LIMIT_RETRIES})...`,
                                    lang
                                )
                            );
                            await cancellableSleep(waitMs, cancelledRef);
                            continue;
                        }
                        throw err;
                    }
                }

                if (cancelledRef.current || isConcealedChannelId(scanChannelId)) break;
                if (!batch || batch.length === 0) break;

                collected.push(...batch);
                page++;
                setFetchedCount(collected.length);
                setStatusNote(
                    t(
                        `Fetched ${collected.length.toLocaleString()} / ${depth.toLocaleString()} messages (page ${page})...`,
                        `${collected.length.toLocaleString()} / ${depth.toLocaleString()} mesaj alındı (sayfa ${page})...`,
                        lang
                    )
                );

                const oldest = batch[batch.length - 1];
                if (!oldest || batch.length < pageSize || collected.length >= depth) {
                    break;
                }
                before = oldest.id;

                await cancellableSleep(PAGE_PACING_MS, cancelledRef);
            }

            if (isConcealedChannelId(scanChannelId)) {
                return;
            }

            if (cancelledRef.current) {
                if (collected.length > 0) {
                    setResult(analyzeMessages(collected));
                    setAnalyzedTitle(activeLabel);
                    setAnalyzedChannelId(scanChannelId);
                }
                setPhase("cancelled");
                setStatusNote(
                    t(
                        `Scan cancelled after ${collected.length.toLocaleString()} messages.`,
                        `Tarama ${collected.length.toLocaleString()} mesaj sonrasında iptal edildi.`,
                        lang
                    )
                );
                return;
            }

            const computed = analyzeMessages(collected);
            setResult(computed);
            setAnalyzedTitle(activeLabel);
            setAnalyzedChannelId(scanChannelId);
            setPhase("done");
            setStatusNote(
                t(
                    `Analyzed ${computed.totalMessages.toLocaleString()} messages locally.`,
                    `${computed.totalMessages.toLocaleString()} mesaj yerel olarak analiz edildi.`,
                    lang
                )
            );
        } catch (err) {
            if (isConcealedChannelId(scanChannelId)) return;
            logger.error("Failed to fetch channel messages for analytics.", err);
            const info = extractRestErrorInfo(err);
            let friendly: string;
            if (info.status === 403) {
                friendly = t(
                    "Missing permission to read message history in this channel.",
                    "Bu kanalın mesaj geçmişini okuma izniniz yok.",
                    lang
                );
            } else if (info.status === 404) {
                friendly = t(
                    "Channel could not be found or is no longer accessible.",
                    "Kanal bulunamadı veya artık erişilemiyor.",
                    lang
                );
            } else if (info.status === 429) {
                friendly = t(
                    "Rate limit persisted after retries. Please wait a moment and try again.",
                    "Yeniden denemelere rağmen hız sınırı devam etti. Kısa süre bekleyip tekrar deneyin.",
                    lang
                );
            } else {
                friendly = info.message || t("Could not load messages for this channel.", "Bu kanalın mesajları yüklenemedi.", lang);
            }
            setErrorText(friendly);
            setPhase("error");
        }
    }

    const cancelScan = () => {
        cancelledRef.current = true;
    };

    const visibleResult = useMemo(() => {
        void concealKey;
        if (!result) return null;
        if (analyzedChannelId && isConcealedChannelId(analyzedChannelId)) return null;
        return result;
    }, [result, analyzedChannelId, concealKey]);

    const copySummary = () => {
        if (!visibleResult) return;
        const summary = buildAnalyticsSummary(visibleResult, analyzedTitle, lang);
        copyWithToast(
            summary,
            t("Chat analytics summary copied to clipboard.", "Sohbet analitiği özeti panoya kopyalandı.", lang)
        );
    };

    const progressPct = targetCount > 0 ? Math.min(100, Math.round((fetchedCount / targetCount) * 100)) : 0;
    const weekdays = getWeekdayLabels(lang);
    const maxHourCount = visibleResult ? Math.max(1, ...visibleResult.hourlyCounts) : 1;
    const maxWeekdayCount = visibleResult ? Math.max(1, ...visibleResult.weekdayCounts) : 1;

    const topSplitParticipants = useMemo(() => {
        if (!visibleResult) return [];
        const head = visibleResult.participants.slice(0, 6);
        const tailCount = visibleResult.participants.slice(6).reduce((acc, p) => acc + p.messageCount, 0);
        const segments = head.map(p => ({
            key: p.userId,
            label: p.displayName,
            percent: p.sharePercent,
            color: p.color
        }));
        if (tailCount > 0 && visibleResult.totalMessages > 0) {
            segments.push({
                key: "__others__",
                label: t("Others", "Diğerleri", lang),
                percent: Number(((tailCount / visibleResult.totalMessages) * 100).toFixed(1)),
                color: "#64748b"
            });
        }
        return segments;
    }, [visibleResult, lang]);

    const replyParticipants = useMemo(() => {
        if (!visibleResult) return [];
        return visibleResult.participants
            .filter(p => p.replySampleCount > 0 && p.medianReplyMs !== null)
            .slice()
            .sort((a, b) => (a.medianReplyMs ?? Number.MAX_SAFE_INTEGER) - (b.medianReplyMs ?? Number.MAX_SAFE_INTEGER))
            .slice(0, 10);
    }, [visibleResult]);

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="📈"
                color="#8b5cf6"
                title={t("Chat Analytics", "Sohbet Analitiği", lang)}
                subtitle={t(
                    "Local message history insights, participant shares, reply speeds, peak hours, top emojis and words",
                    "Yerel mesaj geçmişi istatistikleri, katılımcı payları, yanıt süreleri, yoğun saatler, emojiler ve kelimeler",
                    lang
                )}
            >
                {visibleResult ? (
                    <Button size="small" variant="secondary" onClick={copySummary}>
                        {t("Copy Summary", "Özeti Kopyala", lang)}
                    </Button>
                ) : null}
            </PaneHeader>

            <div className={cl("scroll")}>
                <div className={cl("card")}>
                    <div className={cl("picker-top")}>
                        <div className={cl("chip-group")}>
                            <Clickable
                                className={cl("chip", { selected: channelScope === "all" })}
                                onClick={() => setChannelScope("all")}
                            >
                                {t("All Chats", "Tüm Sohbetler", lang)}
                            </Clickable>
                            <Clickable
                                className={cl("chip", { selected: channelScope === "dms" })}
                                onClick={() => setChannelScope("dms")}
                            >
                                {t("Direct Messages", "Direkt Mesajlar", lang)}
                            </Clickable>
                            <Clickable
                                className={cl("chip", { selected: channelScope === "servers" })}
                                onClick={() => setChannelScope("servers")}
                            >
                                {t("Server Channels", "Sunucu Kanalları", lang)}
                            </Clickable>
                        </div>

                        <div className={cl("search-wrap")}>
                            <TextInput
                                value={channelQuery}
                                onChange={setChannelQuery}
                                placeholder={t(
                                    "Filter by DM user, channel, or server...",
                                    "DM kişisi, kanal veya sunucu ara...",
                                    lang
                                )}
                            />
                        </div>
                    </div>

                    {filteredChannels.length === 0 ? (
                        <div className={cl("empty")}>
                            {t("No matching channels or DMs found.", "Eşleşen kanal veya DM bulunamadı.", lang)}
                        </div>
                    ) : (
                        <div className={cl("channel-list")}>
                            {filteredChannels.map(item => (
                                <Clickable
                                    key={item.id}
                                    className={cl("channel-item", { "channel-active": item.id === selectedChannelId })}
                                    onClick={() => !isBusy && setSelectedChannelId(item.id)}
                                >
                                    {item.avatarUrl ? (
                                        <img
                                            className={cl("channel-avatar")}
                                            src={item.avatarUrl}
                                            alt={item.title}
                                        />
                                    ) : (
                                        <div className={cl("channel-badge")}>
                                            {item.kind === "server" ? "#" : "@"}
                                        </div>
                                    )}
                                    <div className={cl("channel-text")}>
                                        <span className={cl("channel-name")}>
                                            {item.title}{item.isCurrent ? " •" : ""}
                                        </span>
                                        <span className={cl("channel-sub")}>{item.subtitle}</span>
                                    </div>
                                </Clickable>
                            ))}
                        </div>
                    )}

                    <div className={cl("action-bar")}>
                        <div className={cl("action-left")}>
                            <span className={cl("depth-label")}>
                                {t("Scan Depth:", "Tarama Derinliği:", lang)}
                            </span>
                            <div className={cl("chip-group")}>
                                {DEPTH_OPTIONS.map(opt => (
                                    <Clickable
                                        key={opt}
                                        className={cl("chip", { selected: depth === opt })}
                                        onClick={() => !isBusy && setDepth(opt)}
                                    >
                                        {opt.toLocaleString()} {t("msgs", "mesaj", lang)}
                                    </Clickable>
                                ))}
                            </div>
                        </div>

                        <div className={cl("action-right")}>
                            {isBusy ? (
                                <Button size="small" variant="dangerPrimary" onClick={cancelScan}>
                                    {t("Cancel", "İptal Et", lang)}
                                </Button>
                            ) : (
                                <Button
                                    size="small"
                                    variant="primary"
                                    disabled={!selectedChannelId || isConcealedChannelId(selectedChannelId)}
                                    onClick={() => void runScan()}
                                >
                                    {t("Analyze Chat", "Sohbeti Analiz Et", lang)}
                                </Button>
                            )}
                        </div>
                    </div>

                    {isBusy || statusNote ? (
                        <div className={cl("progress-wrap")}>
                            <div className={cl("progress-top")}>
                                <span>{statusNote}</span>
                                {isBusy ? <span>{progressPct}%</span> : null}
                            </div>
                            {isBusy ? (
                                <div className={cl("progress-track")}>
                                    <div
                                        className={cl("progress-fill")}
                                        style={{ width: `${progressPct}%` }}
                                    />
                                </div>
                            ) : null}
                        </div>
                    ) : null}

                    {errorText ? <div className={cl("error")}>{errorText}</div> : null}
                </div>

                {visibleResult ? (
                    visibleResult.totalMessages === 0 ? (
                        <div className={cl("empty")}>
                            {t("No messages were found in this channel.", "Bu kanalda hiç mesaj bulunamadı.", lang)}
                        </div>
                    ) : (
                        <>
                            <div className={cl("stats-grid")}>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Scanned Messages", "Taranan Mesaj", lang)}</span>
                                    <span className={cl("stat-val", "val-purple")}>{visibleResult.totalMessages.toLocaleString()}</span>
                                    <span className={cl("stat-sub")}>{analyzedTitle}</span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Participants", "Katılımcı", lang)}</span>
                                    <span className={cl("stat-val", "val-cyan")}>{visibleResult.uniqueParticipants.toLocaleString()}</span>
                                    <span className={cl("stat-sub")}>
                                        {visibleResult.totalAttachments} {t("files", "dosya", lang)} · {visibleResult.totalLinks} {t("links", "link", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Time Span", "Zaman Aralığı", lang)}</span>
                                    <span className={cl("stat-val")}>
                                        {visibleResult.spanDays} {t(visibleResult.spanDays === 1 ? "day" : "days", "gün", lang)}
                                    </span>
                                    <span className={cl("stat-sub")}>
                                        {formatDateSpan(visibleResult.firstTimestampMs, visibleResult.lastTimestampMs, lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Avg Messages / Day", "Günlük Ortalama", lang)}</span>
                                    <span className={cl("stat-val", "val-green")}>{visibleResult.avgMessagesPerDay}</span>
                                    <span className={cl("stat-sub")}>
                                        {visibleResult.activeDays} {t("active days", "aktif gün", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Longest Streak", "En Uzun Seri", lang)}</span>
                                    <span className={cl("stat-val", "val-amber")}>
                                        {visibleResult.longestStreakDays} {t(visibleResult.longestStreakDays === 1 ? "day" : "days", "gün", lang)}
                                    </span>
                                    <span className={cl("stat-sub")}>
                                        {t("Consecutive active days", "Art arda aktif gün", lang)}
                                    </span>
                                </div>
                                <div className={cl("stat-card")}>
                                    <span className={cl("stat-label")}>{t("Median Reply Time", "Medyan Yanıt Süresi", lang)}</span>
                                    <span className={cl("stat-val")}>
                                        {formatReplyDuration(visibleResult.overallMedianReplyMs, lang)}
                                    </span>
                                    <span className={cl("stat-sub")}>
                                        {t("Avg:", "Ort:", lang)} {formatReplyDuration(visibleResult.overallAvgReplyMs, lang)}
                                    </span>
                                </div>
                            </div>

                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        👥 {t("Participant Share Breakdown", "Katılımcı Mesaj Payı Dağılımı", lang)}
                                    </span>
                                    <span className={cl("card-sub")}>
                                        {t(
                                            `Top ${Math.min(20, visibleResult.participants.length)} of ${visibleResult.participants.length} authors`,
                                            `${visibleResult.participants.length} katılımcıdan ilk ${Math.min(20, visibleResult.participants.length)} kişi`,
                                            lang
                                        )}
                                    </span>
                                </div>

                                <div className={cl("split-bar")}>
                                    {topSplitParticipants.map(seg => (
                                        <div
                                            key={seg.key}
                                            className={cl("split-seg")}
                                            style={{ width: `${seg.percent}%`, backgroundColor: seg.color }}
                                            title={`${seg.label}: ${seg.percent}%`}
                                        />
                                    ))}
                                </div>

                                <div className={cl("table-wrap")}>
                                    <table className={cl("table")}>
                                        <thead>
                                            <tr>
                                                <th>{t("Participant", "Katılımcı", lang)}</th>
                                                <th>{t("Share", "Pay", lang)}</th>
                                                <th>{t("Messages", "Mesaj", lang)}</th>
                                                <th>{t("Avg Length", "Ort. Uzunluk", lang)}</th>
                                                <th>{t("Attachments", "Ekler", lang)}</th>
                                                <th>{t("Links", "Linkler", lang)}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {visibleResult.participants.slice(0, 20).map(p => (
                                                <tr key={p.userId}>
                                                    <td>
                                                        <Clickable
                                                            className={cl("user-cell")}
                                                            onClick={() => openUserProfile(p.userId)}
                                                        >
                                                            <span
                                                                className={cl("user-dot")}
                                                                style={{ backgroundColor: p.color }}
                                                            />
                                                            <img
                                                                className={cl("user-avatar")}
                                                                src={resolveParticipantAvatar(p.userId)}
                                                                alt={p.displayName}
                                                            />
                                                            <span className={cl("user-name")}>{p.displayName}</span>
                                                        </Clickable>
                                                    </td>
                                                    <td>
                                                        <div className={cl("share-cell")}>
                                                            <div className={cl("mini-track")}>
                                                                <div
                                                                    className={cl("mini-fill")}
                                                                    style={{ width: `${p.sharePercent}%`, backgroundColor: p.color }}
                                                                />
                                                            </div>
                                                            <span>{p.sharePercent}%</span>
                                                        </div>
                                                    </td>
                                                    <td>{p.messageCount.toLocaleString()}</td>
                                                    <td>{p.avgMessageLength} {t("chars", "krk", lang)}</td>
                                                    <td>{p.attachmentsSent}</td>
                                                    <td>{p.linksSent}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        ⏱ {t("Response Time Analysis", "Yanıt Süresi Analizi", lang)}
                                    </span>
                                    <span className={cl("card-sub")}>
                                        {t(
                                            `${visibleResult.totalReplyPairs.toLocaleString()} replies within 60 min`,
                                            `60 dakika içindeki ${visibleResult.totalReplyPairs.toLocaleString()} yanıt çifti`,
                                            lang
                                        )}
                                    </span>
                                </div>
                                {replyParticipants.length === 0 ? (
                                    <div className={cl("empty")}>
                                        {t(
                                            "Not enough back-and-forth replies within 60 minutes to compute reply times.",
                                            "Yanıt süresini hesaplamak için 60 dakika içinde yeterli karşılıklı mesajlaşma bulunamadı.",
                                            lang
                                        )}
                                    </div>
                                ) : (
                                    <div className={cl("reply-list")}>
                                        {replyParticipants.map(p => (
                                            <div key={p.userId} className={cl("reply-row")}>
                                                <Clickable
                                                    className={cl("user-cell")}
                                                    onClick={() => openUserProfile(p.userId)}
                                                >
                                                    <span
                                                        className={cl("user-dot")}
                                                        style={{ backgroundColor: p.color }}
                                                    />
                                                    <img
                                                        className={cl("user-avatar")}
                                                        src={resolveParticipantAvatar(p.userId)}
                                                        alt={p.displayName}
                                                    />
                                                    <span className={cl("user-name")}>{p.displayName}</span>
                                                </Clickable>
                                                <div className={cl("reply-metrics")}>
                                                    <span>
                                                        {t("Median:", "Medyan:", lang)}{" "}
                                                        <span className={cl("reply-strong")}>
                                                            {formatReplyDuration(p.medianReplyMs, lang)}
                                                        </span>
                                                    </span>
                                                    <span>
                                                        {t("Average:", "Ortalama:", lang)}{" "}
                                                        <span className={cl("reply-strong")}>
                                                            {formatReplyDuration(p.avgReplyMs, lang)}
                                                        </span>
                                                    </span>
                                                    <span>
                                                        ({p.replySampleCount} {t("replies", "yanıt", lang)})
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className={cl("two-col")}>
                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            🕒 {t("24-Hour Activity Chart", "24 Saatlik Aktivite Grafiği", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {t("Peak:", "Zirve:", lang)} {String(visibleResult.peakHour).padStart(2, "0")}:00
                                        </span>
                                    </div>
                                    <div className={cl("hour-chart")}>
                                        {visibleResult.hourlyCounts.map((count, hour) => {
                                            const pct = Math.round((count / maxHourCount) * 100);
                                            const hourLabel = String(hour).padStart(2, "0");
                                            return (
                                                <div
                                                    key={hour}
                                                    className={cl("hour-col")}
                                                    title={`${hourLabel}:00 — ${count.toLocaleString()} ${t("messages", "mesaj", lang)}`}
                                                >
                                                    <div className={cl("hour-bar-wrap")}>
                                                        <div
                                                            className={cl("hour-bar", { peak: hour === visibleResult.peakHour && count > 0 })}
                                                            style={{ height: `${Math.max(count > 0 ? 6 : 2, pct)}%` }}
                                                        />
                                                    </div>
                                                    <span className={cl("hour-label")}>
                                                        {hour % 3 === 0 ? hourLabel : ""}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            📅 {t("Day-of-Week Distribution", "Haftanın Günlerine Göre Dağılım", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {t("Busiest:", "En yoğun:", lang)} {weekdays[visibleResult.peakWeekday]}
                                        </span>
                                    </div>
                                    <div className={cl("weekday-list")}>
                                        {visibleResult.weekdayCounts.map((count, idx) => {
                                            const pctOfMax = Math.round((count / maxWeekdayCount) * 100);
                                            const pctOfTotal = visibleResult.totalMessages > 0
                                                ? Math.round((count / visibleResult.totalMessages) * 100)
                                                : 0;
                                            return (
                                                <div key={weekdays[idx]} className={cl("weekday-row")}>
                                                    <span className={cl("weekday-name")}>{weekdays[idx]}</span>
                                                    <div className={cl("weekday-track")}>
                                                        <div
                                                            className={cl("weekday-fill")}
                                                            style={{ width: `${pctOfMax}%` }}
                                                        />
                                                    </div>
                                                    <span className={cl("weekday-val")}>
                                                        {count.toLocaleString()} ({pctOfTotal}%)
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div className={cl("two-col")}>
                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            😄 {t("Top Emojis", "En Çok Kullanılan Emojiler", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {visibleResult.topEmojis.length} {t("shown", "gösteriliyor", lang)}
                                        </span>
                                    </div>
                                    {visibleResult.topEmojis.length === 0 ? (
                                        <div className={cl("empty")}>
                                            {t("No emojis found in scanned messages.", "Taranan mesajlarda emoji bulunamadı.", lang)}
                                        </div>
                                    ) : (
                                        <div className={cl("emoji-grid")}>
                                            {visibleResult.topEmojis.map(emoji => (
                                                <div key={emoji.key} className={cl("emoji-pill")} title={emoji.name}>
                                                    {emoji.isCustom && emoji.id ? (
                                                        <img
                                                            className={cl("emoji-img")}
                                                            src={IconUtils.getEmojiURL({
                                                                id: emoji.id,
                                                                animated: emoji.animated,
                                                                size: 48
                                                            })}
                                                            alt={emoji.name}
                                                        />
                                                    ) : (
                                                        <span className={cl("emoji-glyph")}>{emoji.name}</span>
                                                    )}
                                                    <div className={cl("emoji-meta")}>
                                                        <span className={cl("emoji-count")}>×{emoji.count}</span>
                                                        <span className={cl("emoji-name")}>
                                                            {emoji.isCustom ? `:${emoji.name}:` : t("Emoji", "Emoji", lang)}
                                                        </span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className={cl("card")}>
                                    <div className={cl("card-head")}>
                                        <span className={cl("card-title")}>
                                            💬 {t("Top Words", "En Çok Kullanılan Kelimeler", lang)}
                                        </span>
                                        <span className={cl("card-sub")}>
                                            {t("EN & TR stopwords filtered", "EN ve TR dolgu kelimeleri hariç", lang)}
                                        </span>
                                    </div>
                                    {visibleResult.topWords.length === 0 ? (
                                        <div className={cl("empty")}>
                                            {t("No significant recurring words found.", "Tekrarlayan anlamlı kelime bulunamadı.", lang)}
                                        </div>
                                    ) : (
                                        <div className={cl("word-grid")}>
                                            {visibleResult.topWords.map(item => (
                                                <div key={item.word} className={cl("word-pill")}>
                                                    <span className={cl("word-text")}>{item.word}</span>
                                                    <span className={cl("word-count")}>{item.count}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </>
                    )
                ) : (
                    <div className={cl("empty")}>
                        {t(
                            "Select a DM, group chat, or server channel above and click Analyze Chat to compute local insights.",
                            "Yerel istatistikleri hesaplamak için yukarıdan bir DM, grup sohbeti veya sunucu kanalı seçip Sohbeti Analiz Et düğmesine tıkla.",
                            lang
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

export const ChatAnalyticsView = ErrorBoundary.wrap(ChatAnalyticsInner);
