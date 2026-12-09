import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/eLock/state";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import {
    Alerts,
    Clickable,
    React,
    RTCConnectionStore,
    showToast,
    useEffect,
    useMemo,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";

import {
    clearAllThreads,
    clearChannelThread,
    EVENT_META,
    formatDateTimeFull,
    formatDayHeader,
    formatEventAsText,
    formatRelativeShort,
    loadVoiceLogs,
    matchesEventFilter,
    useVoiceLog,
    type VoiceChannelThread,
    type VoiceFilterKind,
    type VoiceLogEvent
} from "./store";

const cl = classNameFactory("vc-esesgunlugu-");

export const FILTER_CHIPS: readonly { id: VoiceFilterKind; label: string; }[] = [
    { id: "all", label: "Tümü" },
    { id: "presence", label: "Giriş/Çıkış" },
    { id: "media", label: "Kamera/Yayın" },
    { id: "audio", label: "Ses" },
    { id: "troll", label: "⚠ Troll" }
];

function getInitials(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) return "?";
    return trimmed.slice(0, 2).toUpperCase();
}

export interface VoiceLogEventRowProps {
    event: VoiceLogEvent;
    compact?: boolean;
}

export function VoiceLogEventRow({ event, compact = false }: VoiceLogEventRowProps) {
    const meta = EVENT_META[event.kind];
    const timestamp = formatDateTimeFull(event.time);

    return (
        <article className={cl("row", compact && "row-compact", event.troll && "row-troll")}>
            <Clickable
                className={cl("avatar-btn")}
                onClick={() => void openUserProfile(event.userId)}
                aria-label={`${event.displayName} profilini aç`}
            >
                {event.avatarUrl
                    ? <img className={cl("avatar")} src={event.avatarUrl} alt="" loading="lazy" />
                    : <span className={cl("avatar-fallback")}>{getInitials(event.displayName)}</span>}
            </Clickable>

            <div className={cl("row-body")}>
                <div className={cl("row-top")}>
                    <div className={cl("identity")}>
                        <Clickable
                            className={cl("display-name")}
                            onClick={() => void openUserProfile(event.userId)}
                        >
                            {event.displayName}
                        </Clickable>
                        <span className={cl("username")}>@{event.username}</span>
                        <Clickable
                            className={cl("id-chip")}
                            onClick={() => void copyWithToast(event.userId, "Kullanıcı ID'si kopyalandı.")}
                            aria-label={`ID kopyala: ${event.userId}`}
                        >
                            ID: {event.userId}
                        </Clickable>
                    </div>
                    <time className={cl("time")} dateTime={new Date(event.time).toISOString()}>
                        {timestamp}
                    </time>
                </div>

                <div className={cl("row-meta")}>
                    <span className={cl("event-pill", `tone-${meta.tone}`)}>
                        <span className={cl("event-icon")} aria-hidden="true">{meta.icon}</span>
                        <span>{meta.label}</span>
                    </span>

                    {event.detail ? (
                        <span className={cl("detail-pill")}>{event.detail}</span>
                    ) : null}

                    {event.troll ? (
                        <span className={cl("troll-badge")}>
                            {compact ? "⚠ Troll" : "⚠ Hızlı Giriş/Çıkış (Troll)"}
                        </span>
                    ) : null}
                </div>
            </div>
        </article>
    );
}

function VoiceLogViewInner() {
    const threadsMap = useVoiceLog(s => s.threads);
    const loaded = useVoiceLog(s => s.loaded);
    const concealKey = useConcealKey();

    const activeVoiceChannelId = useStateFromStores(
        [RTCConnectionStore],
        () => (RTCConnectionStore.isConnected() ? (RTCConnectionStore.getChannelId() ?? "") : "")
    );

    const [selectedChannelId, setSelectedChannelId] = useState<string>("");
    const [channelQuery, setChannelQuery] = useState("");
    const [eventQuery, setEventQuery] = useState("");
    const [filter, setFilter] = useState<VoiceFilterKind>("all");
    const feedRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!loaded) void loadVoiceLogs();
    }, [loaded]);

    // Filter out ELock-hidden guilds/channels/users and sort by most recent activity
    const visibleThreads = useMemo<VoiceChannelThread[]>(() => {
        void concealKey;
        const list: VoiceChannelThread[] = [];

        for (const thread of Object.values(threadsMap)) {
            if (isHiddenChannel(thread.channelId) || isHiddenGuild(thread.guildId)) continue;
            const visibleEvents = thread.events.filter(ev => !isHiddenUser(ev.userId));
            if (visibleEvents.length === 0) continue;

            const trollCount = visibleEvents.length === thread.events.length
                ? thread.trollCount
                : visibleEvents.reduce((sum, ev) => sum + (ev.troll ? 1 : 0), 0);

            list.push({
                ...thread,
                trollCount,
                events: visibleEvents
            });
        }

        list.sort((a, b) => b.lastTime - a.lastTime);
        return list;
    }, [threadsMap, concealKey]);

    const filteredThreads = useMemo(() => {
        const q = channelQuery.trim().toLowerCase();
        if (!q) return visibleThreads;
        return visibleThreads.filter(thread =>
            thread.channelName.toLowerCase().includes(q) ||
            thread.guildName.toLowerCase().includes(q) ||
            thread.channelId.includes(q)
        );
    }, [visibleThreads, channelQuery]);

    // Keep selectedChannelId valid; prefer connected voice channel or most recent thread
    useEffect(() => {
        if (selectedChannelId && visibleThreads.some(t => t.channelId === selectedChannelId)) return;
        if (activeVoiceChannelId && visibleThreads.some(t => t.channelId === activeVoiceChannelId)) {
            setSelectedChannelId(activeVoiceChannelId);
            return;
        }
        setSelectedChannelId(visibleThreads[0]?.channelId ?? "");
    }, [selectedChannelId, visibleThreads, activeVoiceChannelId]);

    const selectedThread = useMemo(
        () => visibleThreads.find(t => t.channelId === selectedChannelId) ?? null,
        [visibleThreads, selectedChannelId]
    );

    const visibleEvents = useMemo(() => {
        if (!selectedThread) return [];
        return selectedThread.events.filter(ev => matchesEventFilter(ev, filter, eventQuery));
    }, [selectedThread, filter, eventQuery]);

    const totalStats = useMemo(() => {
        let events = 0;
        let trolls = 0;
        for (const thread of visibleThreads) {
            events += thread.events.length;
            trolls += thread.trollCount;
        }
        return { channels: visibleThreads.length, events, trolls };
    }, [visibleThreads]);

    // Scroll to bottom when switching selected channel
    useEffect(() => {
        const el = feedRef.current;
        if (!el) return;
        requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
        });
    }, [selectedChannelId]);

    function handleCopyThread() {
        if (!selectedThread || visibleEvents.length === 0) {
            showToast({ text: "Kopyalanacak kayıt yok." });
            return;
        }
        const header = `=== ${selectedThread.guildName} · #${selectedThread.channelName} (${visibleEvents.length} kayıt) ===`;
        const lines = visibleEvents.map(formatEventAsText);
        void copyWithToast(`${header}\n${lines.join("\n")}`, `${visibleEvents.length} ses kaydı kopyalandı.`);
    }

    function handleDeleteChannel() {
        if (!selectedThread) return;
        const targetId = selectedThread.channelId;
        const targetName = selectedThread.channelName;
        Alerts.show({
            title: "Kanal ses günlüğü silinsin mi?",
            body: `"${targetName}" kanalına ait ${selectedThread.events.length} kayıt kalıcı olarak silinecek.`,
            confirmText: "Sil",
            cancelText: "Vazgeç",
            onConfirm: () => {
                clearChannelThread(targetId);
                showToast({ text: `"${targetName}" ses günlüğü silindi.`, variant: "success" });
            }
        });
    }

    function handleClearAll() {
        if (visibleThreads.length === 0) return;
        Alerts.show({
            title: "Tüm ses günlükleri temizlensin mi?",
            body: `${totalStats.channels} ses kanalındaki toplam ${totalStats.events} kayıt kalıcı olarak silinecek.`,
            confirmText: "Tümünü Temizle",
            cancelText: "Vazgeç",
            onConfirm: () => {
                clearAllThreads();
                showToast({ text: "Tüm ses günlükleri temizlendi.", variant: "success" });
            }
        });
    }

    const subtitleText = totalStats.channels === 0
        ? "Henüz kayıt yok"
        : totalStats.trolls > 0
            ? `${totalStats.channels} ses kanalı · ${totalStats.events} hareket · ⚠ ${totalStats.trolls} troll`
            : `${totalStats.channels} ses kanalı · ${totalStats.events} hareket`;

    return (
        <div className={cl("view")}>
            <PaneHeader title="Ses günlüğü" icon="🎙️" color="#22c55e" subtitle={subtitleText}>
                <Button
                    size="small"
                    variant="dangerSecondary"
                    disabled={visibleThreads.length === 0}
                    onClick={handleClearAll}
                >
                    Tüm Günlükleri Temizle
                </Button>
            </PaneHeader>

            <div className={cl("layout")}>
                <aside className={cl("sidebar")}>
                    <div className={cl("sidebar-search-wrap")}>
                        <input
                            type="search"
                            className={cl("search-input")}
                            value={channelQuery}
                            onChange={e => setChannelQuery(e.target.value)}
                            placeholder="Ses kanalı veya sunucu ara..."
                            aria-label="Ses kanalı veya sunucu ara"
                        />
                    </div>

                    <div className={cl("channel-list")}>
                        {filteredThreads.length === 0 ? (
                            <div className={cl("sidebar-empty")}>
                                {visibleThreads.length === 0
                                    ? "Sesli kanallarda hareket algılandığında kanallar burada listelenir."
                                    : "Aramanıza uyan ses kanalı bulunamadı."}
                            </div>
                        ) : (
                            filteredThreads.map(thread => {
                                const isSelected = thread.channelId === selectedChannelId;
                                const isLive = thread.channelId === activeVoiceChannelId;

                                return (
                                    <button
                                        key={thread.channelId}
                                        type="button"
                                        className={cl("channel-item", isSelected && "channel-selected")}
                                        onClick={() => setSelectedChannelId(thread.channelId)}
                                    >
                                        <div className={cl("channel-item-top")}>
                                            <span className={cl("channel-name")}>
                                                <span className={cl("channel-speaker")} aria-hidden="true">🔊</span>
                                                <span className={cl("channel-title-text")}>{thread.channelName}</span>
                                                {isLive ? <span className={cl("live-dot")} title="Şu an bu kanaldasın" /> : null}
                                            </span>
                                            <span className={cl("channel-time")}>{formatRelativeShort(thread.lastTime)}</span>
                                        </div>

                                        <div className={cl("channel-item-bottom")}>
                                            <span className={cl("channel-guild")}>{thread.guildName}</span>
                                            <span className={cl("channel-badges")}>
                                                {thread.trollCount > 0 ? (
                                                    <span className={cl("count-pill", "count-pill-troll")}>
                                                        ⚠ {thread.trollCount}
                                                    </span>
                                                ) : null}
                                                <span className={cl("count-pill")}>{thread.events.length}</span>
                                            </span>
                                        </div>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </aside>

                <section className={cl("chat")}>
                    {!selectedThread ? (
                        <div className={cl("empty-state")}>
                            <div className={cl("empty-icon")} aria-hidden="true">🎙️</div>
                            <strong>Ses günlüğü hazır</strong>
                            <p>
                                Bir sesli kanala katıldığında giriş/çıkışlar, kanal değiştirmeler, kamera, yayın,
                                mikrofon ve sağırlaştırma hareketleri tarih/saat ve kullanıcı ID&apos;siyle her kanal için
                                ayrı sohbet halinde burada birikir.
                            </p>
                        </div>
                    ) : (
                        <>
                            <header className={cl("chat-header")}>
                                <div className={cl("chat-header-info")}>
                                    <div className={cl("chat-header-title")}>
                                        <span className={cl("chat-guild")}>#{selectedThread.guildName}</span>
                                        <span className={cl("chat-sep")} aria-hidden="true">·</span>
                                        <span className={cl("chat-channel")}>🔊 {selectedThread.channelName}</span>
                                        {selectedThread.channelId === activeVoiceChannelId ? (
                                            <span className={cl("live-pill")}>Canlı</span>
                                        ) : null}
                                    </div>
                                    <div className={cl("chat-header-sub")}>
                                        {visibleEvents.length === selectedThread.events.length
                                            ? `${selectedThread.events.length} hareket`
                                            : `${visibleEvents.length} / ${selectedThread.events.length} hareket gösteriliyor`}
                                        {selectedThread.trollCount > 0 ? ` · ⚠ ${selectedThread.trollCount} hızlı giriş/çıkış` : ""}
                                    </div>
                                </div>

                                <div className={cl("chat-header-actions")}>
                                    <Button size="small" variant="secondary" onClick={handleCopyThread}>
                                        Metni Kopyala
                                    </Button>
                                    <Button size="small" variant="dangerSecondary" onClick={handleDeleteChannel}>
                                        Kanalı Sil
                                    </Button>
                                </div>
                            </header>

                            <div className={cl("toolbar")}>
                                <input
                                    type="search"
                                    className={cl("search-input")}
                                    value={eventQuery}
                                    onChange={e => setEventQuery(e.target.value)}
                                    placeholder="İsim, @kullanıcı adı veya kullanıcı ID ara..."
                                    aria-label="Kayıtlarda ara"
                                />

                                <div className={cl("chips")} role="tablist" aria-label="Hareket filtresi">
                                    {FILTER_CHIPS.map(chip => {
                                        const active = filter === chip.id;
                                        const isTrollChip = chip.id === "troll";
                                        return (
                                            <button
                                                key={chip.id}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                className={cl(
                                                    "chip",
                                                    active && "chip-active",
                                                    isTrollChip && "chip-troll"
                                                )}
                                                onClick={() => setFilter(chip.id)}
                                            >
                                                {chip.label}
                                                {isTrollChip && selectedThread.trollCount > 0 ? ` (${selectedThread.trollCount})` : ""}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div ref={feedRef} className={cl("feed")}>
                                {visibleEvents.length === 0 ? (
                                    <div className={cl("feed-empty")}>
                                        Bu filtreye uyan ses kaydı bulunamadı.
                                    </div>
                                ) : (
                                    visibleEvents.map((ev, index) => {
                                        const dayLabel = formatDayHeader(ev.time);
                                        const prevDayLabel = index > 0 ? formatDayHeader(visibleEvents[index - 1].time) : "";
                                        const showDay = index === 0 || dayLabel !== prevDayLabel;

                                        return (
                                            <React.Fragment key={ev.id}>
                                                {showDay ? (
                                                    <div className={cl("day-divider")}>
                                                        <span>{dayLabel}</span>
                                                    </div>
                                                ) : null}
                                                <VoiceLogEventRow event={ev} />
                                            </React.Fragment>
                                        );
                                    })
                                )}
                            </div>
                        </>
                    )}
                </section>
            </div>
        </div>
    );
}

export const VoiceLogView = ErrorBoundary.wrap(VoiceLogViewInner);
