import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Activity } from "@ewog/discord-types";
import { isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import {
    Alerts,
    Clickable,
    IconUtils,
    moment,
    PresenceStore,
    React,
    RelationshipStore,
    RunningGameStore,
    SelfPresenceStore,
    showToast,
    SpotifyStore,
    Tooltip,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";

import {
    aggregateActivityHistory,
    clearActivityHistory,
    loadActivityHistory,
    normalizeKey,
    type PeriodFilter,
    triggerLiveSync,
    useActivityHistoryStore
} from "./store";

const cl = classNameFactory("vc-acthist-");

type SubTab = "myGames" | "friendsGames" | "spotify";

const PERIOD_OPTIONS: readonly PeriodFilter[] = ["7d", "30d", "all"] as const;

function formatMinutes(totalMinutes: number, lang: EwogLanguage): string {
    const rounded = Math.round(totalMinutes);
    if (rounded < 1) {
        return totalMinutes > 0
            ? t("<1m", "<1 dk", lang)
            : t("0m", "0 dk", lang);
    }
    const hours = Math.floor(rounded / 60);
    const mins = rounded % 60;
    if (hours > 0) {
        return mins > 0
            ? t(`${hours}h ${mins}m`, `${hours}s ${mins}dk`, lang)
            : t(`${hours}h`, `${hours} saat`, lang);
    }
    return t(`${mins}m`, `${mins} dk`, lang);
}

function formatHoursDecimal(totalMinutes: number, lang: EwogLanguage): string {
    if (totalMinutes < 60) return formatMinutes(totalMinutes, lang);
    const hours = totalMinutes / 60;
    const formatted = hours >= 10 ? hours.toFixed(1) : hours.toFixed(2);
    return t(`${formatted} hrs`, `${formatted} saat`, lang);
}

function periodLabel(period: PeriodFilter, lang: EwogLanguage): string {
    switch (period) {
        case "7d": return t("7 Days", "7 Gün", lang);
        case "30d": return t("30 Days", "30 Gün", lang);
        case "all": return t("All Time", "Tüm Zamanlar", lang);
    }
}

function resolveUserInfo(userId: string): { displayName: string; avatarUrl: string; } {
    const user = UserStore?.getUser?.(userId);
    const displayName = user?.globalName || user?.username || userId;
    const avatarUrl = user
        ? IconUtils.getUserAvatarURL(user, false, 64)
        : IconUtils.getDefaultAvatarURL(userId);
    return { displayName, avatarUrl };
}

function hashString(hash: number, value: string): number {
    let next = hash;
    for (let i = 0; i < value.length; i++) {
        next = Math.imul(next ^ value.charCodeAt(i), 16777619);
    }
    return next;
}

function hashActivities(hash: number, acts: Activity[]): number {
    let next = Math.imul(hash ^ acts.length, 16777619);
    for (const a of acts) {
        next = Math.imul(next ^ a.type, 16777619);
        next = hashString(next, a.name ?? "");
        if (a.details) next = hashString(next, a.details);
        if (a.state) next = hashString(next, a.state);
    }
    return next;
}

function computeLiveFingerprint(): number {
    let hash = 2166136261;
    const running = RunningGameStore?.getRunningGames?.() ?? [];
    hash = Math.imul(hash ^ running.length, 16777619);
    for (const g of running) {
        hash = hashString(hash, g.name);
    }
    const selfActs = SelfPresenceStore?.getActivities?.() ?? [];
    hash = hashActivities(hash, selfActs);
    const me = UserStore?.getCurrentUser?.();
    if (me) {
        const acts = PresenceStore?.getActivities?.(me.id) ?? [];
        hash = hashActivities(hash, acts);
    }
    const spotAct = SpotifyStore?.getActivity?.();
    if (spotAct) {
        hash = hashString(hash, `${spotAct.details ?? ""}|${spotAct.state ?? ""}`);
    }
    const spotTrack = SpotifyStore?.getTrack?.();
    if (spotTrack) {
        const artistSig = Array.isArray(spotTrack.artists)
            ? spotTrack.artists.map(a => a.name).join(",")
            : "";
        hash = hashString(hash, `${spotTrack.id}|${spotTrack.name}|${artistSig}`);
    }
    const friendsCount = RelationshipStore?.getFriendCount?.() ?? 0;
    hash = Math.imul(hash ^ friendsCount, 16777619);
    return hash >>> 0;
}

function collectMyLiveState(): { runningGames: string[]; spotifyNow: { track: string; artist: string; } | null; } {
    const gameSet = new Map<string, string>();
    const running = RunningGameStore?.getRunningGames?.() ?? [];
    for (const g of running) {
        if (!g.name || g.hidden || g.isLauncher) continue;
        const k = normalizeKey(g.name);
        if (k && !gameSet.has(k)) gameSet.set(k, g.name.trim());
    }
    const me = UserStore?.getCurrentUser?.();
    const combinedActs: Activity[] = [
        ...(SelfPresenceStore?.getActivities?.() ?? []),
        ...(me ? (PresenceStore?.getActivities?.(me.id) ?? []) : [])
    ];
    let spotifyNow: { track: string; artist: string; } | null = null;
    for (const a of combinedActs) {
        if (a.type === 0 && a.name) {
            const k = normalizeKey(a.name);
            if (k && !gameSet.has(k)) gameSet.set(k, a.name.trim());
        } else if (!spotifyNow && a.type === 2 && a.name.toLowerCase() === "spotify" && a.details && a.state) {
            spotifyNow = { track: a.details, artist: a.state.replace(/;\s*/g, ", ") };
        }
    }
    if (!spotifyNow) {
        const spotAct = SpotifyStore?.getActivity?.();
        if (spotAct?.details && spotAct.state) {
            spotifyNow = { track: spotAct.details, artist: spotAct.state.replace(/;\s*/g, ", ") };
        }
    }
    if (!spotifyNow) {
        const spotTrack = SpotifyStore?.getTrack?.();
        if (spotTrack?.name) {
            const artist = Array.isArray(spotTrack.artists)
                ? spotTrack.artists.map(a => a.name).filter(Boolean).join(", ")
                : "";
            if (artist) {
                spotifyNow = { track: spotTrack.name.trim(), artist };
            }
        }
    }
    return {
        runningGames: Array.from(gameSet.values()),
        spotifyNow
    };
}

function ActivityHistoryInner() {
    const lang = useEwogLanguage();
    const localeCode = lang === "tr" ? "tr" : "en";
    const concealKey = useConcealKey();
    const [period, setPeriod] = useState<PeriodFilter>("7d");
    const [tab, setTab] = useState<SubTab>("myGames");

    const loaded = useActivityHistoryStore(s => s.loaded);
    const revision = useActivityHistoryStore(s => s.revision);
    const data = useActivityHistoryStore(s => s.data);

    useEffect(() => {
        void loadActivityHistory().then(() => {
            triggerLiveSync();
        });
    }, []);

    const liveStores = useMemo(
        () => [RunningGameStore, SelfPresenceStore, PresenceStore, SpotifyStore, UserStore, RelationshipStore].filter(Boolean),
        []
    );
    const liveFingerprint = useStateFromStores(liveStores, computeLiveFingerprint, []);

    const liveState = useMemo(() => {
        void liveFingerprint;
        return collectMyLiveState();
    }, [liveFingerprint]);

    const runningGameKeys = useMemo(
        () => new Set(liveState.runningGames.map(normalizeKey)),
        [liveState.runningGames]
    );

    const report = useMemo(() => {
        void revision;
        void concealKey;
        return aggregateActivityHistory(data, period, Date.now(), isHiddenUser);
    }, [data, period, revision, concealKey]);

    function confirmClearHistory() {
        Alerts.show({
            title: t("Clear Activity History?", "Aktivite Geçmişi Temizlensin mi?", lang),
            body: t(
                "This removes all locally recorded game playtime, friend activity stats, and Spotify history. Active sessions will start fresh.",
                "Bu işlem yerel olarak kaydedilmiş tüm oyun sürelerini, arkadaş aktivite istatistiklerini ve Spotify geçmişini siler. Aktif oturumlar sıfırdan başlar.",
                lang
            ),
            confirmText: t("Clear All", "Tümünü Sil", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: async () => {
                await clearActivityHistory();
                showToast({
                    text: t("Activity history cleared.", "Aktivite geçmişi temizlendi.", lang),
                    variant: "success"
                });
            }
        });
    }

    const totalSessions = report.myGames.reduce((sum, g) => sum + g.sessions, 0);
    const maxDailyMinutes = Math.max(1, ...report.myDailyGamePoints.map(p => p.minutes));
    const maxMyGameMinutes = Math.max(0.01, report.myGames[0]?.minutes ?? 0.01);
    const maxArtistPlays = Math.max(1, report.myTopArtists[0]?.plays ?? 1);
    const maxTrackPlays = Math.max(1, report.myTopTracks[0]?.plays ?? 1);
    const matchedFriendsCount = report.musicMatches.filter(m => m.sharedArtists.length > 0).length;

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="🎮"
                color="#10b981"
                title={t("Activity History", "Aktivite Geçmişi", lang)}
                subtitle={t(
                    "Local game playtime charts, friend group leaderboards, and Spotify Music Taste Match",
                    "Yerel oyun süresi grafikleri, arkadaş grubu liderlik tablosu ve Spotify Müzik Uyumu",
                    lang
                )}
            >
                <div className={cl("header-actions")}>
                    <div className={cl("period-group")}>
                        {PERIOD_OPTIONS.map(opt => (
                            <Clickable
                                key={opt}
                                className={cl("period-pill", { "period-active": period === opt })}
                                onClick={() => setPeriod(opt)}
                            >
                                {periodLabel(opt, lang)}
                            </Clickable>
                        ))}
                    </div>
                    <Button
                        size="small"
                        variant="dangerSecondary"
                        onClick={confirmClearHistory}
                    >
                        {t("Clear History", "Geçmişi Temizle", lang)}
                    </Button>
                </div>
            </PaneHeader>

            <div className={cl("scroll")}>
                <div className={cl("info-banner")}>
                    <span className={cl("info-icon")}>ℹ️</span>
                    <span>
                        {t(
                            "Discord does not provide an API for past game playtime or Spotify history — ActivityHistory records locally from the moment Ewog is running. Make sure Discord Game Activity / Spotify connection is enabled for live detection.",
                            "Discord geçmiş oyun veya Spotify sürelerini API üzerinden sunmaz — bu sekme Ewog açıkken bugünden itibaren yerel olarak kaydeder. Canlı algılama için Discord Oyun Etkinliği / Spotify bağlantısının açık olduğundan emin ol.",
                            lang
                        )}
                    </span>
                </div>

                <div className={cl("tabs")}>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "myGames" })}
                        onClick={() => setTab("myGames")}
                    >
                        <span>🕹️ {t("My Games", "Oyunlarım", lang)}</span>
                        <span className={cl("tab-count")}>{report.myGames.length}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "friendsGames" })}
                        onClick={() => setTab("friendsGames")}
                    >
                        <span>👥 {t("Friends' Games", "Arkadaşların Oyunları", lang)}</span>
                        <span className={cl("tab-count")}>{report.friendsLeaderboard.length}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "spotify" })}
                        onClick={() => setTab("spotify")}
                    >
                        <span>🎧 {t("Spotify & Music Match", "Spotify ve Müzik Uyumu", lang)}</span>
                        <span className={cl("tab-count")}>{report.musicMatches.length}</span>
                    </Clickable>
                </div>

                {!loaded ? (
                    <div className={cl("empty")}>
                        {t("Loading local activity history...", "Yerel aktivite geçmişi yükleniyor...", lang)}
                    </div>
                ) : null}

                {loaded && tab === "myGames" ? (
                    <>
                        {liveState.runningGames.length > 0 ? (
                            <div className={cl("live-strip", "live-strip-game")}>
                                <span>
                                    <strong>{t("Currently Running:", "Şu An Açık:", lang)}</strong>{" "}
                                    {liveState.runningGames.join(", ")}
                                </span>
                                <span className={cl("pill", "pill-live")}>● {t("Tracking Live", "Canlı Kayıt", lang)}</span>
                            </div>
                        ) : null}

                        <div className={cl("kpi-grid")}>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Total Playtime", "Toplam Oyun Süresi", lang)}</span>
                                <span className={cl("kpi-val")}>{formatHoursDecimal(report.myTotalGameMinutes, lang)}</span>
                                <span className={cl("kpi-sub")}>{periodLabel(period, lang)}</span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Games Played", "Oynanan Oyunlar", lang)}</span>
                                <span className={cl("kpi-val")}>{report.myGames.length}</span>
                                <span className={cl("kpi-sub")}>
                                    {report.myGames[0]
                                        ? t(`Top: ${report.myGames[0].name}`, `En çok: ${report.myGames[0].name}`, lang)
                                        : t("No games logged yet", "Henüz oyun kaydı yok", lang)}
                                </span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Sessions", "Oturum Sayısı", lang)}</span>
                                <span className={cl("kpi-val")}>{totalSessions}</span>
                                <span className={cl("kpi-sub")}>
                                    {t(`${report.trackedDaysCount} active day(s)`, `${report.trackedDaysCount} aktif gün`, lang)}
                                </span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Now Playing", "Şu An Oynanan", lang)}</span>
                                <span className={cl("kpi-val")}>
                                    {liveState.runningGames[0] ?? t("Idle", "Boşta", lang)}
                                </span>
                                <span className={cl("kpi-sub")}>
                                    {liveState.runningGames.length > 1
                                        ? t(`+${liveState.runningGames.length - 1} more`, `+${liveState.runningGames.length - 1} diğer`, lang)
                                        : t("Tracked passively every 30s", "Her 30 sn pasif kaydedilir", lang)}
                                </span>
                            </div>
                        </div>

                        <section className={cl("card")}>
                            <div className={cl("card-head")}>
                                <span className={cl("card-title")}>
                                    {period === "7d"
                                        ? t("Daily Playtime (Last 7 Days)", "Günlük Oyun Süresi (Son 7 Gün)", lang)
                                        : t("Daily Playtime (Last 30 Days)", "Günlük Oyun Süresi (Son 30 Gün)", lang)}
                                </span>
                                <span className={cl("bar-sub")}>
                                    {t("Peak:", "Zirve:", lang)} {formatMinutes(maxDailyMinutes === 1 && report.myTotalGameMinutes === 0 ? 0 : maxDailyMinutes, lang)}
                                </span>
                            </div>
                            <div className={cl("chart")}>
                                {report.myDailyGamePoints.map((pt, idx) => {
                                    const pct = pt.minutes > 0 ? Math.max(8, Math.round((pt.minutes / maxDailyMinutes) * 100)) : 3;
                                    const parsed = moment(pt.date, "YYYY-MM-DD").locale(localeCode);
                                    const showLabel = period === "7d"
                                        || idx === 0
                                        || idx === report.myDailyGamePoints.length - 1
                                        || idx % 5 === 0;
                                    const shortLabel = period === "7d" ? parsed.format("ddd") : parsed.format("D/M");
                                    const tooltipText = `${parsed.format("D MMM YYYY")} · ${formatMinutes(pt.minutes, lang)}`;
                                    return (
                                        <Tooltip key={pt.date} text={tooltipText}>
                                            {tooltipProps => (
                                                <div {...tooltipProps} className={cl("chart-col")}>
                                                    <div className={cl("chart-bar-wrap")}>
                                                        <div
                                                            className={cl("chart-bar", { "chart-bar-empty": pt.minutes <= 0 })}
                                                            style={{ height: `${pct}%` }}
                                                        />
                                                    </div>
                                                    <span className={cl("chart-label")}>
                                                        {showLabel ? shortLabel : ""}
                                                    </span>
                                                </div>
                                            )}
                                        </Tooltip>
                                    );
                                })}
                            </div>
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-head")}>
                                <span className={cl("card-title")}>
                                    {t("Ranked Game Time", "Oyun Süresi Sıralaması", lang)}
                                </span>
                            </div>

                            {report.myGames.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t(
                                        "No game sessions recorded for this period yet. Play any game detected by Discord and it will appear here automatically.",
                                        "Bu dönem için henüz oyun oturumu kaydedilmedi. Discord'un algıladığı herhangi bir oyunu oynadığında burada otomatik görünür.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {report.myGames.map((game, idx) => {
                                        const widthPct = Math.min(100, Math.max(4, Math.round((game.minutes / maxMyGameMinutes) * 100)));
                                        const isLive = runningGameKeys.has(game.key);
                                        const lastPlayedText = game.lastPlayedAt > 0
                                            ? moment(game.lastPlayedAt).locale(localeCode).fromNow()
                                            : "";
                                        return (
                                            <div key={game.key} className={cl("bar-row")}>
                                                <div className={cl("bar-top")}>
                                                    <div className={cl("bar-name-wrap")}>
                                                        <span className={cl("rank")}>#{idx + 1}</span>
                                                        <span className={cl("bar-name")}>{game.name}</span>
                                                        {isLive ? (
                                                            <span className={cl("pill", "pill-live")}>
                                                                ● {t("Playing", "Oynuyor", lang)}
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    <div className={cl("bar-meta")}>
                                                        <strong>{formatMinutes(game.minutes, lang)}</strong>
                                                        <span>·</span>
                                                        <span>{game.sessions} {t(game.sessions === 1 ? "session" : "sessions", "oturum", lang)}</span>
                                                        {lastPlayedText ? (
                                                            <>
                                                                <span>·</span>
                                                                <span>{lastPlayedText}</span>
                                                            </>
                                                        ) : null}
                                                    </div>
                                                </div>
                                                <div className={cl("progress-track")}>
                                                    <div className={cl("progress-fill")} style={{ width: `${widthPct}%` }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </>
                ) : null}

                {loaded && tab === "friendsGames" ? (
                    <>
                        <section className={cl("card")}>
                            <div className={cl("card-head")}>
                                <span className={cl("card-title")}>
                                    {t("Most Played Games Across Your Friends", "Arkadaş Grubunda En Çok Oynanan Oyunlar", lang)}
                                </span>
                            </div>

                            {report.groupTopGames.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t(
                                        "No friend game activity recorded for this period yet. Friends' game presences are logged passively while Discord is open.",
                                        "Bu dönem için henüz arkadaş oyun aktivitesi kaydedilmedi. Arkadaşların oyun oynadıkça burada pasif olarak birikir.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {report.groupTopGames.map((game, idx) => {
                                        const topGroupMax = Math.max(0.01, report.groupTopGames[0]?.totalMinutes ?? 0.01);
                                        const widthPct = Math.min(100, Math.max(4, Math.round((game.totalMinutes / topGroupMax) * 100)));
                                        return (
                                            <div key={game.key} className={cl("bar-row")}>
                                                <div className={cl("bar-top")}>
                                                    <div className={cl("bar-name-wrap")}>
                                                        <span className={cl("rank")}>#{idx + 1}</span>
                                                        <span className={cl("bar-name")}>{game.name}</span>
                                                        <span className={cl("pill")}>
                                                            👥 {game.friendCount} {t(game.friendCount === 1 ? "friend" : "friends", "arkadaş", lang)}
                                                        </span>
                                                    </div>
                                                    <div className={cl("bar-meta")}>
                                                        <div className={cl("avatar-stack")}>
                                                            {game.topFriendIds.map(uid => {
                                                                const u = resolveUserInfo(uid);
                                                                return (
                                                                    <Tooltip key={uid} text={u.displayName}>
                                                                        {tooltipProps => (
                                                                            <Clickable
                                                                                {...tooltipProps}
                                                                                onClick={() => openUserProfile(uid)}
                                                                            >
                                                                                <img className={cl("avatar-sm")} src={u.avatarUrl} alt="" loading="lazy" />
                                                                            </Clickable>
                                                                        )}
                                                                    </Tooltip>
                                                                );
                                                            })}
                                                        </div>
                                                        <strong>{formatMinutes(game.totalMinutes, lang)}</strong>
                                                    </div>
                                                </div>
                                                <div className={cl("progress-track")}>
                                                    <div className={cl("progress-fill")} style={{ width: `${widthPct}%` }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        <section className={cl("card")}>
                            <div className={cl("card-head")}>
                                <span className={cl("card-title")}>
                                    {t("Friends Playtime Leaderboard", "Arkadaş Oyun Süresi Liderlik Tablosu", lang)}
                                </span>
                            </div>

                            {report.friendsLeaderboard.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t("No friend leaderboard entries yet.", "Henüz liderlik tablosu kaydı yok.", lang)}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {report.friendsLeaderboard.map((row, idx) => {
                                        const user = resolveUserInfo(row.userId);
                                        return (
                                            <div key={row.userId} className={cl("friend-row")}>
                                                <Clickable
                                                    className={cl("friend-ident")}
                                                    onClick={() => openUserProfile(row.userId)}
                                                >
                                                    <span className={cl("rank")}>#{idx + 1}</span>
                                                    <img className={cl("avatar")} src={user.avatarUrl} alt="" loading="lazy" />
                                                    <div className={cl("friend-info")}>
                                                        <span className={cl("friend-name")}>{user.displayName}</span>
                                                        <span className={cl("friend-sub")}>
                                                            {formatHoursDecimal(row.totalMinutes, lang)} · {row.totalSessions} {t(row.totalSessions === 1 ? "session" : "sessions", "oturum", lang)}
                                                        </span>
                                                    </div>
                                                </Clickable>
                                                <div className={cl("chips")}>
                                                    {row.topGames.map(g => (
                                                        <span key={g.name} className={cl("pill")}>
                                                            🎮 {g.name} · {formatMinutes(g.minutes, lang)}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </>
                ) : null}

                {loaded && tab === "spotify" ? (
                    <>
                        {liveState.spotifyNow ? (
                            <div className={cl("live-strip")}>
                                <span>
                                    <strong>🎵 {t("Listening Now:", "Şu An Dinleniyor:", lang)}</strong>{" "}
                                    {liveState.spotifyNow.track} — {liveState.spotifyNow.artist}
                                </span>
                                <span className={cl("pill", "pill-live")}>● Spotify</span>
                            </div>
                        ) : null}

                        <div className={cl("kpi-grid")}>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Listening Time", "Dinleme Süresi", lang)}</span>
                                <span className={cl("kpi-val")}>{formatHoursDecimal(report.myTotalSpotifyMinutes, lang)}</span>
                                <span className={cl("kpi-sub")}>{periodLabel(period, lang)}</span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Tracks Played", "Çalınan Parça", lang)}</span>
                                <span className={cl("kpi-val")}>{report.myTotalSpotifyPlays}</span>
                                <span className={cl("kpi-sub")}>
                                    {report.myTopTracks[0]
                                        ? t(`Top: ${report.myTopTracks[0].track}`, `En çok: ${report.myTopTracks[0].track}`, lang)
                                        : t("No Spotify plays yet", "Henüz Spotify kaydı yok", lang)}
                                </span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Unique Artists", "Farklı Sanatçı", lang)}</span>
                                <span className={cl("kpi-val")}>{report.myTopArtists.length}</span>
                                <span className={cl("kpi-sub")}>
                                    {report.myTopArtists[0]
                                        ? t(`#1: ${report.myTopArtists[0].artist}`, `#1: ${report.myTopArtists[0].artist}`, lang)
                                        : t("Connect Spotify to track", "Takip için Spotify bağla", lang)}
                                </span>
                            </div>
                            <div className={cl("kpi")}>
                                <span className={cl("kpi-label")}>{t("Music Matches", "Müzik Eşleşmesi", lang)}</span>
                                <span className={cl("kpi-val")}>{matchedFriendsCount}</span>
                                <span className={cl("kpi-sub")}>
                                    {t(
                                        `${report.musicMatches.length} friend(s) with Spotify history`,
                                        `Spotify geçmişi olan ${report.musicMatches.length} arkadaş`,
                                        lang
                                    )}
                                </span>
                            </div>
                        </div>

                        <div className={cl("two-col")}>
                            <section className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        {t("Your Top Artists", "En Çok Dinlediğin Sanatçılar", lang)}
                                    </span>
                                </div>
                                {report.myTopArtists.length === 0 ? (
                                    <div className={cl("empty")}>
                                        {t("No Spotify artists logged for this period yet.", "Bu dönem için kayıtlı Spotify sanatçısı yok.", lang)}
                                    </div>
                                ) : (
                                    <div className={cl("list")}>
                                        {report.myTopArtists.slice(0, 12).map((artist, idx) => {
                                            const widthPct = Math.min(100, Math.max(6, Math.round((artist.plays / maxArtistPlays) * 100)));
                                            return (
                                                <div key={artist.key} className={cl("bar-row")}>
                                                    <div className={cl("bar-top")}>
                                                        <div className={cl("bar-name-wrap")}>
                                                            <span className={cl("rank")}>#{idx + 1}</span>
                                                            <span className={cl("bar-name")}>{artist.artist}</span>
                                                        </div>
                                                        <div className={cl("bar-meta")}>
                                                            <strong>{artist.plays} {t("plays", "çalma", lang)}</strong>
                                                            <span>·</span>
                                                            <span>{formatMinutes(artist.minutes, lang)}</span>
                                                        </div>
                                                    </div>
                                                    <div className={cl("progress-track")}>
                                                        <div className={cl("progress-fill", "progress-spotify")} style={{ width: `${widthPct}%` }} />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </section>

                            <section className={cl("card")}>
                                <div className={cl("card-head")}>
                                    <span className={cl("card-title")}>
                                        {t("Your Top Tracks", "En Çok Dinlediğin Parçalar", lang)}
                                    </span>
                                </div>
                                {report.myTopTracks.length === 0 ? (
                                    <div className={cl("empty")}>
                                        {t("No Spotify tracks logged for this period yet.", "Bu dönem için kayıtlı Spotify parçası yok.", lang)}
                                    </div>
                                ) : (
                                    <div className={cl("list")}>
                                        {report.myTopTracks.slice(0, 12).map((track, idx) => {
                                            const widthPct = Math.min(100, Math.max(6, Math.round((track.plays / maxTrackPlays) * 100)));
                                            return (
                                                <div key={track.key} className={cl("bar-row")}>
                                                    <div className={cl("bar-top")}>
                                                        <div className={cl("bar-name-wrap")}>
                                                            <span className={cl("rank")}>#{idx + 1}</span>
                                                            <div className={cl("friend-info")}>
                                                                <span className={cl("bar-name")}>{track.track}</span>
                                                                <span className={cl("bar-sub")}>{track.artist}</span>
                                                            </div>
                                                        </div>
                                                        <div className={cl("bar-meta")}>
                                                            <strong>{track.plays}×</strong>
                                                            <span>·</span>
                                                            <span>{formatMinutes(track.minutes, lang)}</span>
                                                        </div>
                                                    </div>
                                                    <div className={cl("progress-track")}>
                                                        <div className={cl("progress-fill", "progress-spotify")} style={{ width: `${widthPct}%` }} />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </section>
                        </div>

                        <section className={cl("card")}>
                            <div className={cl("card-head")}>
                                <span className={cl("card-title")}>
                                    {t("Music Taste Compatibility", "Müzik Zevki Uyumu", lang)}
                                </span>
                                <span className={cl("bar-sub")}>
                                    {t("Weighted overlap of shared artists & tracks", "Ortak sanatçı ve parçaların ağırlıklı eşleşmesi", lang)}
                                </span>
                            </div>

                            {report.musicMatches.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t(
                                        "No friends with Spotify listening history yet. As you and your friends listen on Spotify, taste match cards will appear here.",
                                        "Henüz Spotify dinleme geçmişi olan arkadaş yok. Sen ve arkadaşların Spotify dinledikçe müzik uyumu kartları burada görünecek.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("match-grid")}>
                                    {report.musicMatches.map(match => {
                                        const user = resolveUserInfo(match.userId);
                                        const toneClass = match.matchPct >= 55
                                            ? "match-high"
                                            : match.matchPct >= 20
                                                ? "match-mid"
                                                : "match-low";
                                        return (
                                            <div key={match.userId} className={cl("match-card")}>
                                                <div className={cl("match-head")}>
                                                    <Clickable
                                                        className={cl("friend-ident")}
                                                        onClick={() => openUserProfile(match.userId)}
                                                    >
                                                        <img className={cl("avatar")} src={user.avatarUrl} alt="" loading="lazy" />
                                                        <div className={cl("friend-info")}>
                                                            <span className={cl("friend-name")}>{user.displayName}</span>
                                                            <span className={cl("friend-sub")}>
                                                                {match.friendTotalPlays} {t("plays", "çalma", lang)} · {formatMinutes(match.friendTotalMinutes, lang)}
                                                            </span>
                                                        </div>
                                                    </Clickable>
                                                    <span className={cl("match-score", toneClass)}>
                                                        {match.matchPct}%
                                                    </span>
                                                </div>

                                                <div className={cl("progress-track")}>
                                                    <div
                                                        className={cl("progress-fill", "progress-spotify")}
                                                        style={{ width: `${Math.max(match.matchPct, 2)}%` }}
                                                    />
                                                </div>

                                                {match.sharedArtists.length > 0 ? (
                                                    <>
                                                        <span className={cl("match-label")}>
                                                            {t(
                                                                `Shared Artists (${match.sharedArtists.length})`,
                                                                `Ortak Sanatçılar (${match.sharedArtists.length})`,
                                                                lang
                                                            )}
                                                        </span>
                                                        <div className={cl("chips")}>
                                                            {match.sharedArtists.slice(0, 8).map(artist => (
                                                                <span key={artist} className={cl("pill", "pill-shared")}>
                                                                    🎵 {artist}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <span className={cl("match-label")}>
                                                            {t("No shared artists yet · Their top artists", "Henüz ortak sanatçı yok · Favori sanatçıları", lang)}
                                                        </span>
                                                        <div className={cl("chips")}>
                                                            {match.friendTopArtists.map(artist => (
                                                                <span key={artist} className={cl("pill")}>
                                                                    {artist}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </>
                                                )}

                                                {match.sharedTracks.length > 0 ? (
                                                    <span className={cl("friend-sub")}>
                                                        {t("Shared tracks:", "Ortak parçalar:", lang)} {match.sharedTracks.slice(0, 2).join(" · ")}
                                                    </span>
                                                ) : null}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>
                    </>
                ) : null}
            </div>
        </div>
    );
}

export const ActivityHistoryView = ErrorBoundary.wrap(ActivityHistoryInner);
