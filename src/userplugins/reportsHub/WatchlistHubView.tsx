import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { useBookmarks } from "@userplugins/messageBookmarks";
import { isHiddenTarget, isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { openNote, personNotes } from "@userplugins/userNotes";
import { EVENT_META, formatDateTimeFull, getEventLabel, useVoiceLog, type VoiceLogEvent } from "@userplugins/voiceActivityLog/store";
import { toggleWatchedUser, useWatchedUserIds } from "@userplugins/watchlistAlerts";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import {
    ChannelStore,
    Clickable,
    GuildMemberStore,
    GuildStore,
    moment,
    PresenceStore,
    React,
    RelationshipStore,
    showToast,
    SnowflakeUtils,
    TextInput,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

import { openAvatarLightbox, toHighResAvatarUrl } from "./InboxPage";
import { PaneHeader } from "./PaneHeader";
import { reportSearch } from "./search";
import { categoryOf, getCategoryName, getUserNotifyOverride, jumpTo, type Report, reportTime, settings as reportsSettings, setUserNotifyOverride, useInbox } from "./store";
import { consumePendingInboxTarget } from "./viewMeta";

const cl = classNameFactory("vc-einbox-");
const USER_OVERRIDES_KEY: ["userOverrides"] = ["userOverrides"];

type PersonTab = "all" | "watch" | "profiles" | "roles" | "mentions" | "bookmarks" | "voiceLog";

interface LiveUserSnapshot {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    status: string;
    activityLabel: string | null;
    voiceChannelId: string | null;
    voiceChannelName: string | null;
    voiceGuildId: string | null;
    voiceGuildName: string | null;
    streaming: boolean;
    friendSince: string | null;
    dmChannelId: string | null;
    mutualGuilds: { id: string; name: string; iconUrl: string | null; }[];
    createdAtMs: number;
}

function formatDurationHuman(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const days = Math.floor(safe / 86_400_000);
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const remDays = days % 30;
    const parts: string[] = [];
    if (years > 0) parts.push(t(`${years}y`, `${years} yıl`, lang));
    if (months > 0) parts.push(t(`${months}mo`, `${months} ay`, lang));
    if (remDays > 0 || parts.length === 0) parts.push(t(`${remDays}d`, `${remDays} gün`, lang));
    return parts.slice(0, 2).join(" ");
}

function statusMeta(status: string, lang: EwogLanguage): { label: string; color: string; } {
    switch (status) {
        case "online": return { label: t("Online", "Çevrimiçi", lang), color: "#23a55a" };
        case "idle": return { label: t("Idle", "Boşta", lang), color: "#f0b232" };
        case "dnd": return { label: t("Do Not Disturb", "Rahatsız Etmeyin", lang), color: "#f23f43" };
        default: return { label: t("Offline", "Çevrimdışı", lang), color: "#80848e" };
    }
}

function getWatchStores() {
    return [
        UserStore,
        PresenceStore,
        VoiceStateStore,
        RelationshipStore,
        GuildStore,
        GuildMemberStore,
        ChannelStore
    ].filter(Boolean);
}

function getFriendStores() {
    return [RelationshipStore, UserStore].filter(Boolean);
}

function userSnapshotFingerprint(userId: string): string {
    try {
        const user = UserStore?.getUser?.(userId);
        const status = PresenceStore?.getStatus?.(userId) ?? "offline";
        const act = PresenceStore?.getActivities?.(userId)?.[0];
        const voice = VoiceStateStore?.getVoiceStateForUser?.(userId);
        const isFriend = RelationshipStore?.isFriend?.(userId) ? "1" : "0";
        const since = isFriend === "1" ? (RelationshipStore?.getSince?.(userId) ?? "") : "";
        const dm = ChannelStore?.getDMFromUserId?.(userId) ?? "";
        const guildCount = GuildStore?.getGuildCount?.() ?? 0;
        return `${user?.username ?? ""}|${user?.globalName ?? ""}|${user?.avatar ?? ""}|${status}|${act?.name ?? ""}|${act?.details ?? ""}|${voice?.channelId ?? ""}|${voice?.selfStream ? "1" : "0"}|${isFriend}|${since}|${dm}|${guildCount}`;
    } catch {
        return userId;
    }
}
function buildLiveSnapshot(userId: string): LiveUserSnapshot {
    const user = UserStore?.getUser?.(userId);
    const displayName = user?.globalName ?? user?.username ?? `User ${userId}`;
    const username = user?.username ? `@${user.username}` : userId;
    const avatarUrl = user?.getAvatarURL?.(undefined, 256, true) ?? "";
    const status = PresenceStore?.getStatus?.(userId) ?? "offline";
    const activities = PresenceStore?.getActivities?.(userId) ?? [];
    const primaryActivity = activities.find(a => a.type === 0 || a.type === 1 || a.type === 2 || a.type === 3) ?? activities[0];
    const activityLabel = primaryActivity?.name
        ? (primaryActivity.details ? `${primaryActivity.name} — ${primaryActivity.details}` : primaryActivity.name)
        : null;

    const voice = VoiceStateStore?.getVoiceStateForUser?.(userId);
    const voiceChannel = voice?.channelId ? ChannelStore?.getChannel?.(voice.channelId) : undefined;
    const voiceGuild = voiceChannel?.guild_id ? GuildStore?.getGuild?.(voiceChannel.guild_id) : undefined;

    const isFriend = RelationshipStore?.isFriend?.(userId) ?? false;
    const sinceRaw = isFriend ? (RelationshipStore?.getSince?.(userId) ?? "") : "";
    const friendSince = sinceRaw && sinceRaw.length > 0 ? sinceRaw : null;
    const dmChannelId = ChannelStore?.getDMFromUserId?.(userId) ?? null;

    const mutualGuilds: { id: string; name: string; iconUrl: string | null; }[] = [];
    const guilds = GuildStore?.getGuildsArray?.() ?? [];
    for (const guild of guilds) {
        if (GuildMemberStore?.isMember?.(guild.id, userId)) {
            const iconUrl = guild.icon
                ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.webp?size=64`
                : null;
            mutualGuilds.push({ id: guild.id, name: guild.name, iconUrl });
        }
    }

    let createdAtMs = 0;
    try {
        createdAtMs = SnowflakeUtils.extractTimestamp(userId);
    } catch {
        createdAtMs = 0;
    }

    return {
        id: userId,
        displayName,
        username,
        avatarUrl,
        status,
        activityLabel,
        voiceChannelId: voice?.channelId ?? null,
        voiceChannelName: voiceChannel?.name ?? null,
        voiceGuildId: voiceChannel?.guild_id ?? null,
        voiceGuildName: voiceGuild?.name ?? null,
        streaming: Boolean(voice?.selfStream),
        friendSince,
        dmChannelId,
        mutualGuilds,
        createdAtMs
    };
}

function WatchlistUserDetail({ userId, reports, voiceEvents, onBack }: {
    userId: string;
    reports: Report[];
    voiceEvents: VoiceLogEvent[];
    onBack(): void;
}) {
    const lang = useEwogLanguage();
    const [tab, setTab] = useState<PersonTab>("all");
    const [query, setQuery] = useState("");
    const currentUserId = UserStore.getCurrentUser()?.id;
    const noteEntry = personNotes.useList(s => s.items.find(item => item.ownerId === currentUserId && item.userId === userId));
    const userBookmarks = useBookmarks(userId);
    reportsSettings.use(USER_OVERRIDES_KEY);
    const notifyMode = getUserNotifyOverride(userId);

    function cycleUserNotify() {
        const next = notifyMode === "default" ? "always" : notifyMode === "always" ? "muted" : "default";
        setUserNotifyOverride(userId, next);
        showToast({
            text: next === "always"
                ? t("Notifications set to Always Notify (VIP).", "Bildirimler: Her zaman bildir (VIP) yapıldı.", lang)
                : next === "muted"
                    ? t("Notifications muted for this person.", "Bu kişi için bildirimler sessize alındı.", lang)
                    : t("Notifications reset to Default.", "Bildirimler varsayılana döndürüldü.", lang),
            variant: next === "always" ? "success" : "default"
        });
    }

    useEffect(() => {
        void personNotes.load().catch(() => {});
    }, []);

    const watchStores = useMemo(getWatchStores, []);
    const snapKey = useStateFromStores(
        watchStores,
        () => userSnapshotFingerprint(userId),
        [userId]
    );
    const snap = useMemo(() => buildLiveSnapshot(userId), [userId, snapKey]);

    const status = statusMeta(snap.status, lang);

    const filteredReports = useMemo(() => {
        const matches = reportSearch(query);
        const byTab = reports.filter(report => {
            const cat = categoryOf(report);
            if (tab === "watch") return cat === "watch";
            if (tab === "profiles") return cat === "profiles";
            if (tab === "roles") return cat === "roles" || cat === "moderation";
            if (tab === "mentions") return cat === "mention" || cat === "friends" || cat === "userSummary" || cat === "other";
            return true;
        });
        return byTab.filter(matches).slice().reverse();
    }, [reports, tab, query]);

    const filteredVoice = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return voiceEvents;
        return voiceEvents.filter(ev =>
            ev.channelName.toLowerCase().includes(q) ||
            ev.guildName.toLowerCase().includes(q) ||
            getEventLabel(ev.kind, lang).toLowerCase().includes(q)
        );
    }, [voiceEvents, query, lang]);

    function copyDossier() {
        const lines = [
            `${snap.displayName} (${snap.username}) — ID: ${snap.id}`,
            `${t("Status", "Durum", lang)}: ${status.label}`,
            snap.voiceChannelName ? `${t("Voice", "Ses", lang)}: ${snap.voiceGuildName ?? ""} › ${snap.voiceChannelName}${snap.streaming ? " [LIVE]" : ""}` : "",
            snap.activityLabel ? `${t("Activity", "Etkinlik", lang)}: ${snap.activityLabel}` : "",
            snap.friendSince ? `${t("Friends since", "Arkadaşlık başlangıcı", lang)}: ${moment(snap.friendSince).format("YYYY-MM-DD")}` : "",
            `${t("Mutual servers", "Ortak sunucular", lang)}: ${snap.mutualGuilds.length}`,
            `${t("Logged reports", "Kayıtlı rapor", lang)}: ${reports.length} · ${t("Voice log events", "Ses günlüğü olayı", lang)}: ${voiceEvents.length}`,
            noteEntry?.note ? `${t("Note", "Not", lang)}: ${noteEntry.note}` : ""
        ].filter(Boolean);
        void copyWithToast(lines.join("\n"), t("Watchlist dossier copied.", "İzleme dosyası kopyalandı.", lang));
    }

    const friendSinceMs = snap.friendSince ? Date.parse(snap.friendSince) : NaN;
    const friendSinceText = Number.isFinite(friendSinceMs)
        ? `${moment(friendSinceMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")} (${formatDurationHuman(Date.now() - friendSinceMs, lang)})`
        : t("Not friends", "Arkadaş değil", lang);

    const createdText = snap.createdAtMs > 0
        ? `${moment(snap.createdAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")} (${formatDurationHuman(Date.now() - snap.createdAtMs, lang)})`
        : "—";

    const counts = useMemo(() => {
        let watch = 0;
        let profiles = 0;
        let roles = 0;
        let mentions = 0;
        for (const r of reports) {
            const cat = categoryOf(r);
            if (cat === "watch") watch++;
            else if (cat === "profiles") profiles++;
            else if (cat === "roles" || cat === "moderation") roles++;
            else mentions++;
        }
        return { watch, profiles, roles, mentions };
    }, [reports]);

    return (
        <div className={cl("wl-page")}>
            <PaneHeader
                icon="👁️"
                color="#a855f7"
                title={snap.displayName}
                subtitle={`${snap.username} · ${t("Watchlist Page", "İzleme Sayfası", lang)}`}
            >
                <Button size="small" variant="secondary" onClick={onBack}>
                    {t("← Back to Watchlist", "← İzleme Listesine Dön", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("wl-scroll")}>
                <section className={cl("wl-hero")}>
                    <Clickable
                        className={cl("wl-hero-avatar-wrap")}
                        onClick={() => {
                            if (snap.avatarUrl) {
                                openAvatarLightbox({
                                    url: snap.avatarUrl,
                                    title: snap.displayName,
                                    subtitle: snap.username,
                                    filenameBase: `watchlist-${snap.id}`
                                });
                            }
                        }}
                    >
                        {snap.avatarUrl
                            ? <img className={cl("wl-hero-avatar")} src={toHighResAvatarUrl(snap.avatarUrl, 256)} alt="" />
                            : <div className={cl("wl-hero-avatar", "wl-hero-fallback")}>{snap.displayName[0]}</div>}
                        <span className={cl("wl-status-dot")} style={{ backgroundColor: status.color }} />
                    </Clickable>

                    <div className={cl("wl-hero-info")}>
                        <div className={cl("wl-hero-name-row")}>
                            <h2>{snap.displayName}</h2>
                            <span className={cl("wl-pill")} style={{ borderColor: status.color, color: status.color }}>{status.label}</span>
                            {snap.streaming ? <span className={cl("wl-pill", "wl-pill-live")}>LIVE</span> : null}
                        </div>
                        <div className={cl("wl-hero-sub")}>
                            <span>{snap.username}</span>
                            <span>·</span>
                            <Clickable className={cl("id")} onClick={() => copyWithToast(snap.id, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}>
                                ID: {snap.id}
                            </Clickable>
                        </div>

                        {snap.voiceChannelId && snap.voiceGuildId ? (
                            <div className={cl("wl-live-banner", "wl-live-voice")}>
                                <span>🔊 {t("Currently in voice:", "Şu an seste:", lang)} <strong>{snap.voiceGuildName ?? t("Server", "Sunucu", lang)}</strong> › <strong>{snap.voiceChannelName}</strong></span>
                                <Button size="small" variant="primary" onClick={() => jumpTo(`/channels/${snap.voiceGuildId}/${snap.voiceChannelId}`)}>
                                    {t("Jump to channel", "Kanala git", lang)}
                                </Button>
                            </div>
                        ) : null}

                        {snap.activityLabel ? (
                            <div className={cl("wl-live-banner")}>
                                <span>🎮 {t("Active now:", "Şu an etkinlik:", lang)} <strong>{snap.activityLabel}</strong></span>
                            </div>
                        ) : null}

                        <div className={cl("wl-action-bar")}>
                            <Button size="small" variant="primary" onClick={() => openUserProfile(snap.id)}>
                                {t("Open Profile", "Profili Aç", lang)}
                            </Button>
                            {snap.dmChannelId ? (
                                <Button size="small" variant="secondary" onClick={() => jumpTo(`/channels/@me/${snap.dmChannelId}`)}>
                                    {t("Open DM", "DM Aç", lang)}
                                </Button>
                            ) : null}
                            <Button size="small" variant="secondary" onClick={() => void openNote(snap.id)}>
                                {noteEntry?.note ? t("Edit Note", "Notu Düzenle", lang) : t("Add Note", "Not Ekle", lang)}
                            </Button>
                            <Button size="small" variant="secondary" onClick={copyDossier}>
                                {t("Copy Dossier", "Özeti Kopyala", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant={notifyMode === "always" ? "primary" : notifyMode === "muted" ? "dangerSecondary" : "secondary"}
                                onClick={cycleUserNotify}
                            >
                                {notifyMode === "always"
                                    ? t("⭐ VIP Notify", "⭐ VIP Bildirim", lang)
                                    : notifyMode === "muted"
                                        ? t("🔕 Muted", "🔕 Sessizde", lang)
                                        : t("🔔 Notify: Default", "🔔 Bildirim: Varsayılan", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant="dangerSecondary"
                                onClick={() => {
                                    toggleWatchedUser(snap.id);
                                    showToast({ text: t("Removed from watchlist.", "İzleme listesinden çıkarıldı.", lang), variant: "success" });
                                    onBack();
                                }}
                            >
                                {t("Remove", "İzlemeden Çıkar", lang)}
                            </Button>
                        </div>
                    </div>
                </section>

                <section className={cl("wl-stats-grid")}>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Account Created", "Hesap Kuruluşu", lang)}</span>
                        <strong className={cl("wl-stat-val")}>{createdText}</strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Friends Since", "Arkadaşlık Süresi", lang)}</span>
                        <strong className={cl("wl-stat-val")}>{friendSinceText}</strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Mutual Servers", "Ortak Sunucular", lang)}</span>
                        <strong className={cl("wl-stat-val")}>{snap.mutualGuilds.length}</strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Tracked Events", "Kaydedilen Olay", lang)}</span>
                        <strong className={cl("wl-stat-val")}>{reports.length + voiceEvents.length}</strong>
                    </div>
                </section>

                {snap.mutualGuilds.length > 0 ? (
                    <section className={cl("wl-card")}>
                        <div className={cl("wl-card-title")}>{t("Mutual Servers", "Ortak Sunucular", lang)} ({snap.mutualGuilds.length})</div>
                        <div className={cl("wl-guild-chips")}>
                            {snap.mutualGuilds.map(g => (
                                <Clickable key={g.id} className={cl("wl-guild-chip")} onClick={() => jumpTo(`/channels/${g.id}`)}>
                                    {g.iconUrl ? <img src={g.iconUrl} alt="" /> : <span className={cl("wl-guild-fallback")}>{g.name[0]}</span>}
                                    <span>{g.name}</span>
                                </Clickable>
                            ))}
                        </div>
                    </section>
                ) : null}

                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-header")}>
                        <span className={cl("wl-card-title")}>{t("Personal Note", "Kişisel Not", lang)}</span>
                        <Button size="small" variant="secondary" onClick={() => void openNote(snap.id)}>
                            {noteEntry?.note ? t("Edit", "Düzenle", lang) : t("Add note", "Not ekle", lang)}
                        </Button>
                    </div>
                    <div className={cl("wl-note-body")}>
                        {noteEntry?.note
                            ? noteEntry.note
                            : <span className={cl("wl-muted")}>{t("No private note saved for this user yet.", "Bu kişi için henüz özel not eklenmemiş.", lang)}</span>}
                    </div>
                </section>

                <section className={cl("wl-timeline-section")}>
                    <div className={cl("wl-tabs-row")}>
                        <div className={cl("filters")}>
                            <Clickable className={cl("filter", { selected: tab === "all" })} onClick={() => setTab("all")}>
                                {t("All", "Tümü", lang)} ({reports.length})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "watch" })} onClick={() => setTab("watch")}>
                                {t("Watchlist", "İzleme", lang)} ({counts.watch})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "profiles" })} onClick={() => setTab("profiles")}>
                                {t("Profiles", "Profil", lang)} ({counts.profiles})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "roles" })} onClick={() => setTab("roles")}>
                                {t("Roles & Mod", "Rol & Mod", lang)} ({counts.roles})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "mentions" })} onClick={() => setTab("mentions")}>
                                {t("Mentions & Other", "Etiket & Diğer", lang)} ({counts.mentions})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "bookmarks" })} onClick={() => setTab("bookmarks")}>
                                {t("Bookmarks", "Yer İmleri", lang)} ({userBookmarks.length})
                            </Clickable>
                            <Clickable className={cl("filter", { selected: tab === "voiceLog" })} onClick={() => setTab("voiceLog")}>
                                {t("Voice Log", "Ses Günlüğü", lang)} ({voiceEvents.length})
                            </Clickable>
                        </div>
                        <div className={cl("search")}>
                            <TextInput
                                value={query}
                                onChange={setQuery}
                                placeholder={t("Filter this person's history...", "Bu kişinin geçmişinde ara...", lang)}
                            />
                        </div>
                    </div>

                    {tab === "bookmarks" ? (
                        <div className={cl("wl-feed")}>
                            {userBookmarks.length === 0 ? (
                                <div className={cl("empty")}>{t("No bookmarked messages from this user yet.", "Bu kişiden henüz yer imine kaydedilmiş mesaj yok.", lang)}</div>
                            ) : (
                                userBookmarks.map(bm => (
                                    <div key={bm.id} className={cl("wl-event-row")}>
                                        <span className={cl("wl-event-icon")}>🔖</span>
                                        <div className={cl("wl-event-body")}>
                                            <div className={cl("wl-event-title")}>
                                                {(bm.tags?.length ? bm.tags : [bm.tag]).map(tagName => (
                                                    <span key={tagName} className={cl("bubble-category")}>{tagName}</span>
                                                ))}
                                                <strong>{bm.title || bm.authorName}</strong>
                                            </div>
                                            {bm.note ? <div className={cl("wl-event-detail")}>📝 {bm.note}</div> : null}
                                            <div className={cl("wl-event-text")}>{bm.content || t("(Attachment only)", "(Yalnızca ek dosya)", lang)}</div>
                                            <div className={cl("wl-event-meta")}>
                                                <span>{moment(bm.savedAt).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")}</span>
                                            </div>
                                        </div>
                                        <Button size="small" variant="secondary" onClick={() => jumpTo(bm.jumpPath)}>
                                            {t("Jump", "Git", lang)}
                                        </Button>
                                    </div>
                                ))
                            )}
                        </div>
                    ) : tab === "voiceLog" ? (
                        <div className={cl("wl-feed")}>
                            {filteredVoice.length === 0 ? (
                                <div className={cl("empty")}>{t("No voice log entries recorded for this user yet.", "Bu kullanıcı için henüz ses günlüğü kaydı yok.", lang)}</div>
                            ) : (
                                filteredVoice.slice(0, 150).map(ev => (
                                    <div key={ev.id} className={cl("wl-event-row")}>
                                        <span className={cl("wl-event-icon")}>{EVENT_META[ev.kind].icon}</span>
                                        <div className={cl("wl-event-body")}>
                                            <div className={cl("wl-event-title")}>
                                                <strong>{getEventLabel(ev.kind, lang)}</strong>
                                                {ev.troll ? <span className={cl("wl-pill", "wl-pill-live")}>⚠ {t("Rapid toggle", "Hızlı gir-çık", lang)}</span> : null}
                                            </div>
                                            <div className={cl("wl-event-meta")}>
                                                <span>{ev.guildName} › 🔊 {ev.channelName}</span>
                                                <span>·</span>
                                                <span>{formatDateTimeFull(ev.time)}</span>
                                            </div>
                                            {ev.detail ? <div className={cl("wl-event-detail")}>{ev.detail}</div> : null}
                                        </div>
                                        {ev.guildId ? (
                                            <Button size="small" variant="secondary" onClick={() => jumpTo(`/channels/${ev.guildId}/${ev.channelId}`)}>
                                                {t("Go", "Git", lang)}
                                            </Button>
                                        ) : null}
                                    </div>
                                ))
                            )}
                        </div>
                    ) : (
                        <div className={cl("wl-feed")}>
                            {filteredReports.length === 0 ? (
                                <div className={cl("empty")}>{t("No saved reports for this user under the selected tab.", "Seçili sekmede bu kullanıcıya ait kayıtlı rapor yok.", lang)}</div>
                            ) : (
                                filteredReports.slice(0, 150).map(report => (
                                    <div key={report.id} className={cl("wl-event-row")}>
                                        <div className={cl("wl-event-body")}>
                                            <div className={cl("wl-event-title")}>
                                                <span className={cl("bubble-category")}>{getCategoryName(categoryOf(report), lang)}</span>
                                                <strong>{report.title ?? t("Report", "Rapor", lang)}</strong>
                                            </div>
                                            <div className={cl("wl-event-text")}>{report.text.replaceAll("**", "")}</div>
                                            {report.lines?.map((line, idx) => (
                                                <div key={idx} className={cl("wl-event-detail")}>{line}</div>
                                            ))}
                                            {report.previewImageUrl ? (
                                                <Clickable
                                                    className={cl("wl-inline-thumb")}
                                                    onClick={() => openAvatarLightbox({
                                                        url: report.previewImageUrl ?? "",
                                                        title: report.title ?? snap.displayName,
                                                        subtitle: snap.username,
                                                        filenameBase: `profile-${snap.id}`
                                                    })}
                                                >
                                                    <img src={toHighResAvatarUrl(report.previewImageUrl, 256)} alt="" loading="lazy" />
                                                </Clickable>
                                            ) : null}
                                            <div className={cl("wl-event-meta")}>
                                                <span>{moment(reportTime(report)).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")}</span>
                                            </div>
                                        </div>
                                        {report.jump ? (
                                            <Button size="small" variant="secondary" onClick={() => report.jump && jumpTo(report.jump)}>
                                                {t("Jump", "Git", lang)}
                                            </Button>
                                        ) : null}
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

function WatchlistHubInner() {
    const lang = useEwogLanguage();
    const watchedIds = useWatchedUserIds();
    const allReports = useInbox(s => s.reports);
    const voiceThreads = useVoiceLog(s => s.threads);
    const concealKey = useConcealKey();

    const [selectedUserId, setSelectedUserId] = useState<string | null>(() => consumePendingInboxTarget());
    const [filterText, setFilterText] = useState("");
    const [addInput, setAddInput] = useState("");

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; target?: unknown; }>;
            if (detail?.view === "watchlistHub" && typeof detail?.target === "string" && detail.target.length > 0) {
                setSelectedUserId(detail.target);
            }
        };
        window.addEventListener("ewog:einbox-select", onSelect);
        return () => window.removeEventListener("ewog:einbox-select", onSelect);
    }, []);

    const visibleWatchedIds = useMemo(
        () => watchedIds.filter(id => !isHiddenUser(id)),
        [watchedIds, concealKey]
    );

    const visibleReports = useMemo(
        () => allReports.filter(r => !isHiddenTarget(r)),
        [allReports, concealKey]
    );

    const reportsByUser = useMemo(() => {
        const map = new Map<string, Report[]>();
        const watchedSet = new Set(visibleWatchedIds);
        for (const r of visibleReports) {
            const matchedIds = new Set<string>();
            if (r.userId && watchedSet.has(r.userId)) matchedIds.add(r.userId);
            if (r.members) {
                for (const m of r.members) {
                    if (watchedSet.has(m.id)) matchedIds.add(m.id);
                }
            }
            for (const uid of matchedIds) {
                const list = map.get(uid);
                if (list) list.push(r);
                else map.set(uid, [r]);
            }
        }
        return map;
    }, [visibleReports, visibleWatchedIds]);

    const voiceByUser = useMemo(() => {
        const map = new Map<string, VoiceLogEvent[]>();
        const watchedSet = new Set(visibleWatchedIds);
        for (const thread of Object.values(voiceThreads)) {
            for (const ev of thread.events) {
                if (!watchedSet.has(ev.userId)) continue;
                const list = map.get(ev.userId);
                if (list) list.push(ev);
                else map.set(ev.userId, [ev]);
            }
        }
        for (const list of map.values()) list.sort((a, b) => b.time - a.time);
        return map;
    }, [voiceThreads, visibleWatchedIds]);

    const watchStores = useMemo(getWatchStores, []);
    const friendStores = useMemo(getFriendStores, []);
    const rosterKey = useStateFromStores(
        watchStores,
        () => visibleWatchedIds.map(userSnapshotFingerprint).join("\n"),
        [visibleWatchedIds]
    );
    const snapshots = useMemo(
        () => visibleWatchedIds.map(buildLiveSnapshot),
        [visibleWatchedIds, rosterKey]
    );

    const friendsKey = useStateFromStores(
        friendStores,
        () => {
            try {
                return `${RelationshipStore?.getVersion?.() ?? 0}:${RelationshipStore?.getFriendCount?.() ?? 0}`;
            } catch {
                return "0";
            }
        },
        []
    );
    const friendCandidates = useMemo(() => {
        const watchedSet = new Set(watchedIds);
        const ids = RelationshipStore?.getFriendIDs?.() ?? [];
        return ids
            .filter(id => !watchedSet.has(id) && !isHiddenUser(id))
            .map(id => {
                const u = UserStore?.getUser?.(id);
                return { id, label: u ? `${u.globalName ?? u.username} (@${u.username})` : id };
            })
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [watchedIds, concealKey, friendsKey]);

    if (selectedUserId && visibleWatchedIds.includes(selectedUserId)) {
        return (
            <WatchlistUserDetail
                userId={selectedUserId}
                reports={reportsByUser.get(selectedUserId) ?? []}
                voiceEvents={voiceByUser.get(selectedUserId) ?? []}
                onBack={() => setSelectedUserId(null)}
            />
        );
    }

    const q = filterText.trim().toLowerCase();
    const filteredSnaps = q
        ? snapshots.filter(s =>
            s.displayName.toLowerCase().includes(q) ||
            s.username.toLowerCase().includes(q) ||
            s.id.includes(q) ||
            (s.voiceChannelName?.toLowerCase().includes(q) ?? false)
        )
        : snapshots;

    function handleAddById() {
        const match = /\d{17,20}/.exec(addInput.trim());
        if (!match) {
            showToast({ text: t("Enter a valid numeric Discord User ID.", "Geçerli bir sayısal Discord Kullanıcı ID'si gir.", lang), variant: "critical" });
            return;
        }
        const id = match[0];
        if (watchedIds.includes(id)) {
            setSelectedUserId(id);
            setAddInput("");
            return;
        }
        toggleWatchedUser(id);
        setAddInput("");
        showToast({ text: t("Added to watchlist.", "İzleme listesine eklendi.", lang), variant: "success" });
    }

    return (
        <div className={cl("wl-page")}>
            <PaneHeader
                icon="👁️"
                color="#a855f7"
                title={t("Watchlist Pages", "İzleme Listesi Sayfaları", lang)}
                subtitle={t(`${visibleWatchedIds.length} watched users`, `${visibleWatchedIds.length} izlenen kişi`, lang)}
            />

            <div className={cl("wl-toolbar")}>
                <div className={cl("wl-add-row")}>
                    <TextInput
                        value={addInput}
                        onChange={setAddInput}
                        placeholder={t("Paste User ID to watch...", "İzlemek için Kullanıcı ID yapıştır...", lang)}
                    />
                    <Button size="small" variant="primary" onClick={handleAddById} disabled={!addInput.trim()}>
                        {t("+ Add", "+ Ekle", lang)}
                    </Button>
                    {friendCandidates.length > 0 ? (
                        <select
                            className={cl("wl-friend-select")}
                            value=""
                            onChange={e => {
                                if (e.target.value) {
                                    toggleWatchedUser(e.target.value);
                                    showToast({ text: t("Added friend to watchlist.", "Arkadaş izleme listesine eklendi.", lang), variant: "success" });
                                }
                            }}
                        >
                            <option value="">{t("+ Pick from Friends...", "+ Arkadaşlardan Seç...", lang)}</option>
                            {friendCandidates.map(f => (
                                <option key={f.id} value={f.id}>{f.label}</option>
                            ))}
                        </select>
                    ) : null}
                </div>
                <div className={cl("search")}>
                    <TextInput
                        value={filterText}
                        onChange={setFilterText}
                        placeholder={t("Filter watched users...", "İzlenenlerde ara...", lang)}
                    />
                </div>
            </div>

            <div className={cl("wl-scroll")}>
                {filteredSnaps.length === 0 ? (
                    <div className={cl("empty")}>
                        {visibleWatchedIds.length === 0
                            ? t("No users on your watchlist yet. Pick a friend above, paste a User ID, or right-click any user → Watchlist.", "İzleme listende henüz kimse yok. Yukarıdan bir arkadaş seç, ID yapıştır veya herhangi bir kullanıcıya sağ tıklayıp İzleme listesi'ni işaretle.", lang)
                            : t("No watched users match your search.", "Aramana uyan izlenen kişi bulunamadı.", lang)}
                    </div>
                ) : (
                    <div className={cl("wl-roster-grid")}>
                        {filteredSnaps.map(snap => {
                            const status = statusMeta(snap.status, lang);
                            const rCount = reportsByUser.get(snap.id)?.length ?? 0;
                            const vCount = voiceByUser.get(snap.id)?.length ?? 0;
                            return (
                                <Clickable
                                    key={snap.id}
                                    className={cl("wl-user-card")}
                                    onClick={() => setSelectedUserId(snap.id)}
                                >
                                    <div className={cl("wl-card-top")}>
                                        <div className={cl("wl-card-avatar-wrap")}>
                                            {snap.avatarUrl
                                                ? <img className={cl("wl-card-avatar")} src={snap.avatarUrl} alt="" loading="lazy" />
                                                : <div className={cl("wl-card-avatar", "wl-hero-fallback")}>{snap.displayName[0]}</div>}
                                            <span className={cl("wl-status-dot", "wl-status-dot-sm")} style={{ backgroundColor: status.color }} />
                                        </div>
                                        <div className={cl("wl-card-ident")}>
                                            <div className={cl("wl-card-name")}>{snap.displayName}</div>
                                            <div className={cl("wl-card-handle")}>{snap.username}</div>
                                        </div>
                                        <span className={cl("wl-open-arrow")}>→</span>
                                    </div>

                                    <div className={cl("wl-card-badges")}>
                                        <span className={cl("wl-pill")} style={{ borderColor: status.color, color: status.color }}>{status.label}</span>
                                        {snap.voiceChannelName ? (
                                            <span className={cl("wl-pill", "wl-pill-voice")}>
                                                🔊 {snap.voiceChannelName}{snap.streaming ? " · LIVE" : ""}
                                            </span>
                                        ) : null}
                                        {snap.activityLabel ? (
                                            <span className={cl("wl-pill")}>🎮 {snap.activityLabel}</span>
                                        ) : null}
                                    </div>

                                    <div className={cl("wl-card-foot")}>
                                        <span>{t(`${rCount} reports · ${vCount} voice events`, `${rCount} rapor · ${vCount} ses olayı`, lang)}</span>
                                        <span>{t(`${snap.mutualGuilds.length} mutual`, `${snap.mutualGuilds.length} ortak`, lang)}</span>
                                    </div>
                                </Clickable>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}

export const WatchlistHubView = ErrorBoundary.wrap(WatchlistHubInner);
