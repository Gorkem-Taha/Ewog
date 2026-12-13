import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenChannel, isHiddenGuild, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import { Alerts, Clickable, React, showToast, useEffect, useMemo, useState } from "@webpack/common";

import {
    buildSessionReportText,
    clearSavedSessions,
    deleteSavedSession,
    formatDurationExact,
    formatSessionDateTime,
    formatSessionShortDate,
    isGhostParticipant,
    type LiveParticipant,
    type LiveSessionSnapshot,
    loadVoiceSessionStats,
    type ParticipantSummary,
    useVoiceSessionStats,
    type VoiceSessionRecord
} from "./store";

const cl = classNameFactory("vc-vsstats-");
const LIVE_SELECTION_ID = "__live__";

function VoiceStatsIcon() {
    return (
        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="22" />
        </svg>
    );
}

function getInitials(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) return "?";
    return trimmed.slice(0, 2).toUpperCase();
}

function isLiveParticipant(p: ParticipantSummary | LiveParticipant): p is LiveParticipant {
    return "isPresent" in p;
}

interface ParticipantRowProps {
    participant: ParticipantSummary | LiveParticipant;
    rank: number;
    totalSpeakingMs: number;
    isLiveSession: boolean;
    lang: EwogLanguage;
}

function ParticipantRow({ participant, rank, totalSpeakingMs, isLiveSession, lang }: ParticipantRowProps) {
    const sharePct = totalSpeakingMs > 0
        ? Math.round((participant.speakingMs / totalSpeakingMs) * 100)
        : 0;
    const barWidth = totalSpeakingMs > 0
        ? Math.max(participant.speakingMs > 0 ? 2 : 0, Math.min(100, (participant.speakingMs / totalSpeakingMs) * 100))
        : 0;
    const ghost = isGhostParticipant(participant);
    const live = isLiveSession && isLiveParticipant(participant);
    const speakingNow = live && participant.isSpeaking;

    const rankTier = rank === 1 ? "gold" : rank === 2 ? "silver" : rank === 3 ? "bronze" : "normal";

    return (
        <article className={cl("participant", speakingNow && "participant-speaking", ghost && "participant-ghost")}>
            <div className={cl("participant-top")}>
                <div className={cl("participant-left")}>
                    <span className={cl("rank", `rank-${rankTier}`)}>#{rank}</span>

                    <Clickable
                        className={cl("avatar-wrap", speakingNow && "avatar-speaking")}
                        onClick={() => void openUserProfile(participant.userId)}
                        aria-label={t(`Open ${participant.displayName}'s profile`, `${participant.displayName} profilini aç`, lang)}
                    >
                        {participant.avatarUrl ? (
                            <img className={cl("avatar")} src={participant.avatarUrl} alt="" loading="lazy" />
                        ) : (
                            <span className={cl("avatar-fallback")}>{getInitials(participant.displayName)}</span>
                        )}
                    </Clickable>

                    <div className={cl("identity")}>
                        <div className={cl("name-row")}>
                            <Clickable
                                className={cl("display-name")}
                                onClick={() => void openUserProfile(participant.userId)}
                            >
                                {participant.displayName}
                            </Clickable>
                            <span className={cl("username")}>@{participant.username}</span>

                            {speakingNow ? (
                                <span className={cl("status-badge", "status-speaking")}>
                                    {t("Speaking", "Konuşuyor", lang)}
                                </span>
                            ) : null}

                            {live && participant.isPresent && !speakingNow ? (
                                <span className={cl("status-badge", "status-present")}>
                                    {t("In Call", "Seste", lang)}
                                </span>
                            ) : null}

                            {live && !participant.isPresent ? (
                                <span className={cl("status-badge", "status-left")}>
                                    {t("Left", "Ayrıldı", lang)}
                                </span>
                            ) : null}

                            {live && participant.isMuted ? (
                                <span className={cl("status-badge", "status-muted")}>
                                    {t("Muted", "Mikrofon Kapalı", lang)}
                                </span>
                            ) : null}

                            {live && participant.isDeafened ? (
                                <span className={cl("status-badge", "status-muted")}>
                                    {t("Deafened", "Sağır", lang)}
                                </span>
                            ) : null}

                            {live && participant.isStreaming ? (
                                <span className={cl("status-badge", "status-stream")}>
                                    {t("Live Stream", "Yayında", lang)}
                                </span>
                            ) : null}

                            {live && participant.isCameraOn ? (
                                <span className={cl("status-badge", "status-cam")}>
                                    {t("Camera", "Kamera", lang)}
                                </span>
                            ) : null}

                            {ghost ? (
                                <span className={cl("status-badge", "status-ghost")}>
                                    👻 {t("Silent / Ghost", "Sessiz / Hayalet", lang)}
                                </span>
                            ) : null}
                        </div>

                        <div className={cl("bar-row")}>
                            <div className={cl("bar-track")} aria-hidden="true">
                                <div
                                    className={cl("bar-fill", speakingNow && "bar-fill-active")}
                                    style={{ width: `${barWidth.toFixed(1)}%` }}
                                />
                            </div>
                            <span className={cl("share-pct")}>{sharePct}%</span>
                        </div>
                    </div>
                </div>

                <div className={cl("talk-total")}>
                    <span className={cl("talk-time")}>{formatDurationExact(participant.speakingMs, lang)}</span>
                    <span className={cl("talk-sub")}>
                        {t(`${participant.turnCount} turns`, `${participant.turnCount} tur`, lang)}
                    </span>
                </div>
            </div>

            <div className={cl("metrics-row")}>
                <span className={cl("metric-chip")}>
                    {t("Present", "Bulunma", lang)}: <strong>{formatDurationExact(participant.presentMs, lang)}</strong>
                </span>
                <span className={cl("metric-chip")}>
                    {t("Muted", "Susturulu", lang)}: <strong>{formatDurationExact(participant.mutedMs, lang)}</strong>
                </span>
                {participant.deafenedMs > 0 ? (
                    <span className={cl("metric-chip")}>
                        {t("Deafened", "Sağır", lang)}: <strong>{formatDurationExact(participant.deafenedMs, lang)}</strong>
                    </span>
                ) : null}
                {participant.streamingMs > 0 ? (
                    <span className={cl("metric-chip", "metric-chip-stream")}>
                        {t("Streaming", "Yayın", lang)}: <strong>{formatDurationExact(participant.streamingMs, lang)}</strong>
                    </span>
                ) : null}
                {participant.joins > 1 ? (
                    <span className={cl("metric-chip")}>
                        {t("Joins", "Katılım", lang)}: <strong>{participant.joins}×</strong>
                    </span>
                ) : null}
            </div>
        </article>
    );
}

interface LiveBannerProps {
    session: LiveSessionSnapshot;
    isViewingLive: boolean;
    onSelectLive: () => void;
    lang: EwogLanguage;
}

function LiveCallBanner({ session, isViewingLive, onSelectLive, lang }: LiveBannerProps) {
    const activeSpeakers = session.participants.filter(p => p.isSpeaking);
    const presentCount = session.participants.filter(p => p.isPresent).length;

    return (
        <div className={cl("live-banner")}>
            <div className={cl("live-banner-main")}>
                <div className={cl("live-banner-title-row")}>
                    <span className={cl("live-dot")} aria-hidden="true" />
                    <span className={cl("live-tag")}>{t("LIVE CALL", "CANLI ARAMA", lang)}</span>
                    <span className={cl("live-channel")}>#{session.channelName}</span>
                    <span className={cl("live-guild")}>· {session.guildName}</span>
                </div>

                <div className={cl("live-speakers-row")}>
                    <span className={cl("live-speakers-label")}>
                        {t("Speaking now:", "Şu an konuşan:", lang)}
                    </span>
                    {activeSpeakers.length > 0 ? (
                        <div className={cl("speaker-pills")}>
                            {activeSpeakers.slice(0, 5).map(sp => (
                                <span key={sp.userId} className={cl("speaker-pill")}>
                                    {sp.displayName}
                                </span>
                            ))}
                            {activeSpeakers.length > 5 ? (
                                <span className={cl("speaker-pill")}>+{activeSpeakers.length - 5}</span>
                            ) : null}
                        </div>
                    ) : (
                        <span className={cl("live-quiet")}>{t("Quiet right now", "Şu an sessiz", lang)}</span>
                    )}
                </div>
            </div>

            <div className={cl("live-banner-stats")}>
                <div className={cl("live-stat")}>
                    <span className={cl("live-stat-label")}>{t("Elapsed", "Geçen Süre", lang)}</span>
                    <span className={cl("live-stat-value")}>{formatDurationExact(session.durationMs, lang)}</span>
                </div>
                <div className={cl("live-stat")}>
                    <span className={cl("live-stat-label")}>{t("Talk Time", "Konuşma", lang)}</span>
                    <span className={cl("live-stat-value")}>{formatDurationExact(session.totalSpeakingMs, lang)}</span>
                </div>
                <div className={cl("live-stat")}>
                    <span className={cl("live-stat-label")}>{t("Active", "Aktif", lang)}</span>
                    <span className={cl("live-stat-value")}>{presentCount}</span>
                </div>

                {!isViewingLive ? (
                    <Button size="small" variant="positive" onClick={onSelectLive}>
                        {t("View Live", "Canlıyı Aç", lang)}
                    </Button>
                ) : null}
            </div>
        </div>
    );
}

function VoiceSessionStatsViewInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const liveSession = useVoiceSessionStats(s => s.liveSession);
    const sessions = useVoiceSessionStats(s => s.sessions);
    const loaded = useVoiceSessionStats(s => s.loaded);

    const [selectedId, setSelectedId] = useState<string>(LIVE_SELECTION_ID);

    useEffect(() => {
        void loadVoiceSessionStats();
    }, []);

    const visibleLiveSession = useMemo<LiveSessionSnapshot | null>(() => {
        void concealKey;
        if (!liveSession) return null;
        if (isHiddenGuild(liveSession.guildId) || isHiddenChannel(liveSession.channelId)) return null;
        const participants = liveSession.participants.filter(p => !isHiddenUser(p.userId));
        if (participants.length === liveSession.participants.length) return liveSession;
        const totalSpeakingMs = participants.reduce((acc, p) => acc + p.speakingMs, 0);
        return { ...liveSession, participants, totalSpeakingMs };
    }, [liveSession, concealKey]);

    const visibleSessions = useMemo<VoiceSessionRecord[]>(() => {
        void concealKey;
        const list: VoiceSessionRecord[] = [];
        for (const session of sessions) {
            if (isHiddenGuild(session.guildId) || isHiddenChannel(session.channelId)) continue;
            const participants = session.participants.filter(p => !isHiddenUser(p.userId));
            if (session.participants.length > 0 && participants.length === 0) continue;
            if (participants.length === session.participants.length) {
                list.push(session);
            } else {
                const totalSpeakingMs = participants.reduce((acc, p) => acc + p.speakingMs, 0);
                list.push({ ...session, participants, totalSpeakingMs });
            }
        }
        return list;
    }, [sessions, concealKey]);

    const effectiveSelection = useMemo(() => {
        if (selectedId === LIVE_SELECTION_ID) {
            if (visibleLiveSession) return LIVE_SELECTION_ID;
            return visibleSessions[0]?.id ?? "";
        }
        if (visibleSessions.some(s => s.id === selectedId)) return selectedId;
        if (visibleLiveSession) return LIVE_SELECTION_ID;
        return visibleSessions[0]?.id ?? "";
    }, [selectedId, visibleLiveSession, visibleSessions]);

    const viewingLive = effectiveSelection === LIVE_SELECTION_ID && visibleLiveSession !== null;
    const selectedSaved: VoiceSessionRecord | null = useMemo(() => {
        if (viewingLive || !effectiveSelection) return null;
        return visibleSessions.find(s => s.id === effectiveSelection) ?? null;
    }, [viewingLive, effectiveSelection, visibleSessions]);

    const activeDetail = viewingLive ? visibleLiveSession : selectedSaved;

    const detailTotals = useMemo(() => {
        if (!activeDetail) {
            return { turns: 0, ghosts: 0, participantsCount: 0 };
        }
        let turns = 0;
        let ghosts = 0;
        for (const p of activeDetail.participants) {
            turns += p.turnCount;
            if (isGhostParticipant(p)) ghosts += 1;
        }
        return {
            turns,
            ghosts,
            participantsCount: activeDetail.participants.length
        };
    }, [activeDetail]);

    function handleCopyReport() {
        if (!activeDetail) return;
        const text = buildSessionReportText(activeDetail, lang);
        void copyWithToast(
            text,
            t("Session summary report copied.", "Oturum özet raporu kopyalandı.", lang)
        );
    }

    function handleDeleteSession(session: VoiceSessionRecord) {
        Alerts.show({
            title: t("Delete saved voice session?", "Kayıtlı ses oturumu silinsin mi?", lang),
            body: t(
                `The session from "#${session.channelName}" (${formatSessionDateTime(session.startedAt)}) will be permanently removed.`,
                `"#${session.channelName}" (${formatSessionDateTime(session.startedAt)}) oturumu kalıcı olarak silinecek.`,
                lang
            ),
            confirmText: t("Delete", "Sil", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                deleteSavedSession(session.id);
                showToast({
                    text: t("Voice session deleted.", "Ses oturumu silindi.", lang),
                    variant: "success"
                });
            }
        });
    }

    function handleClearAll() {
        if (visibleSessions.length === 0) return;
        Alerts.show({
            title: t("Clear all saved voice sessions?", "Tüm kayıtlı ses oturumları silinsin mi?", lang),
            body: t(
                `${visibleSessions.length} past voice call records will be permanently deleted.`,
                `${visibleSessions.length} geçmiş sesli arama kaydı kalıcı olarak silinecek.`,
                lang
            ),
            confirmText: t("Clear All", "Tümünü Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                clearSavedSessions();
                showToast({
                    text: t("All past voice sessions cleared.", "Tüm geçmiş ses oturumları temizlendi.", lang),
                    variant: "success"
                });
            }
        });
    }

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon={<VoiceStatsIcon />}
                color="#22c55e"
                title={t("Voice Session Stats", "Ses Oturumu İstatistikleri", lang)}
                subtitle={visibleLiveSession
                    ? t(
                        `Live in #${visibleLiveSession.channelName} · ${visibleSessions.length} saved calls`,
                        `#${visibleLiveSession.channelName} kanalında canlı · ${visibleSessions.length} kayıtlı arama`,
                        lang
                    )
                    : t(
                        `${visibleSessions.length} saved voice sessions`,
                        `${visibleSessions.length} kayıtlı ses oturumu`,
                        lang
                    )}
            >
                {activeDetail ? (
                    <Button size="small" variant="secondary" onClick={handleCopyReport}>
                        {t("Copy Report", "Raporu Kopyala", lang)}
                    </Button>
                ) : null}
                <Button
                    size="small"
                    variant="dangerSecondary"
                    disabled={visibleSessions.length === 0}
                    onClick={handleClearAll}
                >
                    {t("Clear History", "Geçmişi Temizle", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("body")}>
                {visibleLiveSession ? (
                    <LiveCallBanner
                        session={visibleLiveSession}
                        isViewingLive={viewingLive}
                        onSelectLive={() => setSelectedId(LIVE_SELECTION_ID)}
                        lang={lang}
                    />
                ) : null}

                <div className={cl("split")}>
                    <aside className={cl("sidebar")}>
                        <div className={cl("sidebar-header")}>
                            <span>{t("Call Sessions", "Arama Oturumları", lang)}</span>
                            <span className={cl("sidebar-count")}>
                                {visibleSessions.length + (visibleLiveSession ? 1 : 0)}
                            </span>
                        </div>

                        <div className={cl("sidebar-list")}>
                            {visibleLiveSession ? (
                                <button
                                    type="button"
                                    className={classes(
                                        cl("session-item", "session-item-live"),
                                        viewingLive && cl("session-item-active")
                                    )}
                                    onClick={() => setSelectedId(LIVE_SELECTION_ID)}
                                >
                                    <div className={cl("session-item-top")}>
                                        <span className={cl("session-live-label")}>
                                            <span className={cl("live-dot-sm")} aria-hidden="true" />
                                            #{visibleLiveSession.channelName}
                                        </span>
                                        <span className={cl("session-dur")}>
                                            {formatDurationExact(visibleLiveSession.durationMs, lang)}
                                        </span>
                                    </div>
                                    <div className={cl("session-item-meta")}>
                                        <span>{visibleLiveSession.guildName}</span>
                                        <span>
                                            {t(
                                                `${visibleLiveSession.participants.length} users`,
                                                `${visibleLiveSession.participants.length} kişi`,
                                                lang
                                            )}
                                        </span>
                                    </div>
                                </button>
                            ) : null}

                            {visibleSessions.map(item => {
                                const selected = !viewingLive && selectedSaved?.id === item.id;
                                return (
                                    <div
                                        key={item.id}
                                        className={classes(
                                            cl("session-item-wrap"),
                                            selected && cl("session-item-active")
                                        )}
                                    >
                                        <button
                                            type="button"
                                            className={cl("session-item-btn")}
                                            onClick={() => setSelectedId(item.id)}
                                        >
                                            <div className={cl("session-item-top")}>
                                                <span className={cl("session-name")}>#{item.channelName}</span>
                                                <span className={cl("session-dur")}>
                                                    {formatDurationExact(item.durationMs, lang)}
                                                </span>
                                            </div>
                                            <div className={cl("session-item-meta")}>
                                                <span>{item.guildName}</span>
                                                <span>{formatSessionShortDate(item.startedAt, lang)}</span>
                                            </div>
                                        </button>
                                        <button
                                            type="button"
                                            className={cl("session-delete-btn")}
                                            title={t("Delete session", "Oturumu sil", lang)}
                                            aria-label={t("Delete session", "Oturumu sil", lang)}
                                            onClick={() => handleDeleteSession(item)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                );
                            })}

                            {!visibleLiveSession && visibleSessions.length === 0 && loaded ? (
                                <div className={cl("sidebar-empty")}>
                                    {t("No calls recorded yet.", "Henüz kayıtlı arama yok.", lang)}
                                </div>
                            ) : null}
                        </div>
                    </aside>

                    <section className={cl("detail")}>
                        {!loaded ? (
                            <div className={cl("empty")}>
                                {t("Loading voice session history...", "Ses oturumu geçmişi yükleniyor...", lang)}
                            </div>
                        ) : !activeDetail ? (
                            <div className={cl("empty")}>
                                <div className={cl("empty-title")}>
                                    {t("Join a voice channel to track live stats", "Canlı istatistik için bir ses kanalına katılın", lang)}
                                </div>
                                <div className={cl("empty-sub")}>
                                    {t(
                                        "Speaking times, turn counts, muted and streaming durations, and silent ghost listeners are recorded automatically and saved when you leave calls longer than 10 seconds.",
                                        "Konuşma süreleri, konuşma turları, susturulma ve yayın süreleri ile sessiz hayalet dinleyiciler otomatik olarak takip edilir ve 10 saniyeden uzun aramalar ayrıldığınızda kaydedilir.",
                                        lang
                                    )}
                                </div>
                            </div>
                        ) : (
                            <>
                                <div className={cl("detail-header")}>
                                    <div className={cl("detail-title-group")}>
                                        <div className={cl("detail-title-row")}>
                                            <span className={cl("detail-channel")}>#{activeDetail.channelName}</span>
                                            {viewingLive ? (
                                                <span className={cl("detail-badge-live")}>
                                                    {t("Live", "Canlı", lang)}
                                                </span>
                                            ) : (
                                                <span className={cl("detail-badge-saved")}>
                                                    {t("Completed", "Tamamlandı", lang)}
                                                </span>
                                            )}
                                        </div>
                                        <span className={cl("detail-sub")}>
                                            {activeDetail.guildName} · {formatSessionDateTime(activeDetail.startedAt)}
                                            {selectedSaved ? ` → ${formatSessionDateTime(selectedSaved.endedAt)}` : ""}
                                        </span>
                                    </div>

                                    {selectedSaved ? (
                                        <Button
                                            size="xs"
                                            variant="dangerSecondary"
                                            onClick={() => handleDeleteSession(selectedSaved)}
                                        >
                                            {t("Delete", "Sil", lang)}
                                        </Button>
                                    ) : null}
                                </div>

                                <div className={cl("kpi-grid")}>
                                    <div className={cl("kpi-card")}>
                                        <span className={cl("kpi-label")}>{t("Call Duration", "Arama Süresi", lang)}</span>
                                        <span className={cl("kpi-val")}>{formatDurationExact(activeDetail.durationMs, lang)}</span>
                                    </div>
                                    <div className={cl("kpi-card", "kpi-green")}>
                                        <span className={cl("kpi-label")}>{t("Total Talk Time", "Toplam Konuşma", lang)}</span>
                                        <span className={cl("kpi-val")}>{formatDurationExact(activeDetail.totalSpeakingMs, lang)}</span>
                                    </div>
                                    <div className={cl("kpi-card")}>
                                        <span className={cl("kpi-label")}>{t("Participants", "Katılımcılar", lang)}</span>
                                        <span className={cl("kpi-val")}>{detailTotals.participantsCount}</span>
                                    </div>
                                    <div className={cl("kpi-card")}>
                                        <span className={cl("kpi-label")}>{t("Speaking Turns", "Konuşma Turu", lang)}</span>
                                        <span className={cl("kpi-val")}>{detailTotals.turns}</span>
                                    </div>
                                    <div className={cl("kpi-card", detailTotals.ghosts > 0 && "kpi-ghost")}>
                                        <span className={cl("kpi-label")}>{t("Silent / Ghosts", "Sessiz / Hayalet", lang)}</span>
                                        <span className={cl("kpi-val")}>{detailTotals.ghosts}</span>
                                    </div>
                                </div>

                                <div className={cl("participants-list")}>
                                    {activeDetail.participants.map((p, idx) => (
                                        <ParticipantRow
                                            key={p.userId}
                                            participant={p}
                                            rank={idx + 1}
                                            totalSpeakingMs={activeDetail.totalSpeakingMs}
                                            isLiveSession={viewingLive}
                                            lang={lang}
                                        />
                                    ))}
                                </div>
                            </>
                        )}
                    </section>
                </div>
            </div>
        </div>
    );
}

export const VoiceSessionStatsView = ErrorBoundary.wrap(VoiceSessionStatsViewInner);
