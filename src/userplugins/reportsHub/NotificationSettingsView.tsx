import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import { isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import {
    ApplicationStreamingStore,
    Clickable,
    PresenceStore,
    React,
    RelationshipStore,
    RunningGameStore,
    showToast,
    TextInput,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";

import { PaneHeader } from "./PaneHeader";
import {
    CATEGORIES,
    CATEGORY_KEYS,
    getCategoryName,
    isCategoryNotifyEnabled,
    isCurrentlyDnd,
    isCurrentlyGaming,
    isCurrentlyInQuietHours,
    isCurrentlyStreaming,
    setAllCategoriesNotify,
    setCategoryNotify,
    settings,
    setUserNotifyOverride,
    type UserNotifyOverride
} from "./store";

const cl = classNameFactory("vc-einbox-");

const NOTIFY_SETTINGS_KEYS: [
    "notify",
    "suppressStartupBurst",
    "showStartupSummary",
    "muteWhileGaming",
    "vipBypassGameMute",
    "muteWhenDnd",
    "muteWhileStreaming",
    "quietHoursEnabled",
    "quietStart",
    "quietEnd",
    "categoryNotify",
    "userOverrides"
] = [
    "notify",
    "suppressStartupBurst",
    "showStartupSummary",
    "muteWhileGaming",
    "vipBypassGameMute",
    "muteWhenDnd",
    "muteWhileStreaming",
    "quietHoursEnabled",
    "quietStart",
    "quietEnd",
    "categoryNotify",
    "userOverrides"
];

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function formatHour(hour: number): string {
    return `${String(hour).padStart(2, "0")}:00`;
}

function NotificationSettingsInner() {
    const lang = useEwogLanguage();
    const s = settings.use(NOTIFY_SETTINGS_KEYS);
    const concealKey = useConcealKey();
    const [rawUserId, setRawUserId] = useState("");
    const [newMode, setNewMode] = useState<UserNotifyOverride>("always");

    const liveStores = useMemo(
        () => [RunningGameStore, ApplicationStreamingStore, PresenceStore, UserStore, RelationshipStore].filter(Boolean),
        []
    );
    const liveKey = useStateFromStores(
        liveStores,
        () => [
            isCurrentlyGaming() ? "1" : "0",
            isCurrentlyStreaming() ? "1" : "0",
            isCurrentlyDnd() ? "1" : "0",
            String(RelationshipStore?.getVersion?.() ?? 0)
        ].join("|"),
        []
    );

    const liveState = useMemo(() => ({
        gaming: isCurrentlyGaming(),
        streaming: isCurrentlyStreaming(),
        dnd: isCurrentlyDnd(),
        quiet: isCurrentlyInQuietHours()
    }), [liveKey, s.quietHoursEnabled, s.quietStart, s.quietEnd]);

    const overrides = useMemo(() => {
        const map = s.userOverrides ?? {};
        return Object.entries(map)
            .filter(([uid, mode]) => (mode === "always" || mode === "muted") && !isHiddenUser(uid))
            .map(([uid, mode]) => {
                const user = UserStore?.getUser?.(uid);
                return {
                    id: uid,
                    mode,
                    name: user ? (user.globalName ?? user.username) : `User ${uid}`,
                    handle: user?.username ? `@${user.username}` : uid,
                    avatarUrl: user?.getAvatarURL?.(undefined, 64, false) ?? ""
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [s.userOverrides, concealKey, liveKey]);

    const friendCandidates = useMemo(() => {
        const existing = s.userOverrides ?? {};
        const friendIds = RelationshipStore?.getFriendIDs?.() ?? [];
        return friendIds
            .filter(id => !(id in existing) && !isHiddenUser(id))
            .map(id => {
                const u = UserStore?.getUser?.(id);
                return { id, label: u ? `${u.globalName ?? u.username} (@${u.username})` : id };
            })
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [s.userOverrides, concealKey, liveKey]);

    const enabledCatCount = CATEGORY_KEYS.filter(cat => isCategoryNotifyEnabled(cat)).length;

    function handleAddById() {
        const match = /\d{17,20}/.exec(rawUserId.trim());
        if (!match) {
            showToast({
                text: t("Enter a valid numeric Discord User ID.", "Geçerli bir sayısal Discord Kullanıcı ID'si gir.", lang),
                variant: "critical"
            });
            return;
        }
        setUserNotifyOverride(match[0], newMode);
        setRawUserId("");
        showToast({
            text: newMode === "always"
                ? t("User added to Always Notify (VIP).", "Kullanıcı Her Zaman Bildir (VIP) listesine eklendi.", lang)
                : t("User notifications muted.", "Kullanıcı bildirimleri sessize alındı.", lang),
            variant: "success"
        });
    }

    function applyPresetWatchAndMentions() {
        for (const cat of CATEGORY_KEYS) {
            setCategoryNotify(cat, cat === "watch" || cat === "mention" || cat === "moderation");
        }
        showToast({
            text: t("Only Watchlist, Mentions, and Moderation notifications are active.", "Yalnızca İzleme Listesi, Etiketler ve Moderasyon bildirimleri açık.", lang),
            variant: "success"
        });
    }

    return (
        <div className={cl("wl-page")}>
            <PaneHeader
                icon="🔔"
                color="#f59e0b"
                title={t("Notification Settings", "Bildirim Ayarları", lang)}
                subtitle={s.notify
                    ? t(`${enabledCatCount}/${CATEGORY_KEYS.length} categories · ${overrides.length} user rules`, `${enabledCatCount}/${CATEGORY_KEYS.length} kategori · ${overrides.length} kişi kuralı`, lang)
                    : t("All desktop notifications muted", "Tüm masaüstü bildirimleri sessizde", lang)}
            >
                <Button
                    size="small"
                    variant={s.notify ? "dangerSecondary" : "primary"}
                    onClick={() => {
                        settings.store.notify = !s.notify;
                    }}
                >
                    {s.notify ? t("🔕 Mute All", "🔕 Tümünü Sustur", lang) : t("🔔 Unmute", "🔔 Bildirimleri Aç", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("wl-scroll")}>
                {/* Live Suppression Status Banner */}
                <div className={cl("acct-info-note")}>
                    {t(
                        "Reports are always saved locally in Ewog Reports even when desktop popups are muted. Use the switches below to control exactly which categories, people, and situations trigger desktop notifications.",
                        "Masaüstü bildirimlerini kapatsan bile raporlar Ewog Raporları'na sessizce kaydedilmeye devam eder. Aşağıdan hangi kategorilerin, kişilerin ve durumların (ör. oyundayken) bildirim çıkaracağını ayrıntılı seçebilirsin.",
                        lang
                    )}
                    {(liveState.gaming || liveState.streaming || liveState.dnd || liveState.quiet) ? (
                        <div className={cl("wl-card-badges")} style={{ marginTop: 8 }}>
                            {liveState.gaming ? (
                                <span className={cl("wl-pill", s.muteWhileGaming ? "wl-pill-live" : undefined)}>
                                    🎮 {s.muteWhileGaming
                                        ? t("Game detected — notifications paused", "Oyun algılandı — bildirimler susturuldu", lang)
                                        : t("Game detected", "Oyun algılandı", lang)}
                                </span>
                            ) : null}
                            {liveState.streaming ? (
                                <span className={cl("wl-pill", s.muteWhileStreaming ? "wl-pill-live" : undefined)}>
                                    📺 {s.muteWhileStreaming
                                        ? t("Streaming — notifications paused", "Yayın açık — bildirimler susturuldu", lang)
                                        : t("Streaming", "Yayın açık", lang)}
                                </span>
                            ) : null}
                            {liveState.dnd ? (
                                <span className={cl("wl-pill", s.muteWhenDnd ? "wl-pill-live" : undefined)}>
                                    ⛔ {s.muteWhenDnd
                                        ? t("DND active — notifications paused", "Rahatsız Etmeyin açık — bildirimler susturuldu", lang)
                                        : t("DND active", "Rahatsız Etmeyin açık", lang)}
                                </span>
                            ) : null}
                            {liveState.quiet ? (
                                <span className={cl("wl-pill", "wl-pill-live")}>
                                    🌙 {t("Quiet hours active", "Sessiz saatler aktif", lang)}
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                </div>

                {/* Smart Conditions */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-title")}>{t("Smart Conditions & Gaming Mode", "Akıllı Koşullar ve Oyun Modu", lang)}</div>
                    <div className={cl("wl-feed")}>
                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>{t("Desktop Notifications (Master Switch)", "Masaüstü Bildirimleri (Ana Anahtar)", lang)}</strong>
                                <span>{t("Turn off to silence all Ewog popups globally while still logging reports.", "Kapatıldığında tüm Ewog masaüstü bildirimleri susar, raporlar kaydolmaya devam eder.", lang)}</span>
                            </div>
                            <Switch checked={Boolean(s.notify)} onChange={val => { settings.store.notify = val; }} />
                        </div>

                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>🚀 {t("Prevent startup notification flood", "Başlangıçta biriken bildirim selini engelle", lang)}</strong>
                                <span>{t("Suppress individual popups for events that accumulated while Discord was closed (all reports are still saved).", "Discord kapalıyken biriken bildirimlerin açılışta tek tek patlamasını önler (tüm raporlar yine kaydedilir).", lang)}</span>
                            </div>
                            <Switch checked={Boolean(s.suppressStartupBurst)} onChange={val => { settings.store.suppressStartupBurst = val; }} />
                        </div>

                        {s.suppressStartupBurst ? (
                            <div className={cl("notif-row")}>
                                <div className={cl("notif-row-info")}>
                                    <strong>📋 {t("Show one summary notification on startup", "Başlangıçta tek özet bildirim göster", lang)}</strong>
                                    <span>{t("Combine accumulated startup reports into a single summary popup (turn off for completely silent startup).", "Başlangıçta biriken raporları tek bir özet bildirimde toplar (tamamen sessiz açılış için kapat).", lang)}</span>
                                </div>
                                <Switch checked={Boolean(s.showStartupSummary)} onChange={val => { settings.store.showStartupSummary = val; }} />
                            </div>
                        ) : null}

                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>🎮 {t("Mute while playing a game", "Oyundayken bildirimleri kapat", lang)}</strong>
                                <span>{t("Automatically pauses popups whenever Discord detects an active game.", "Discord aktif bir oyun algıladığında masaüstü bildirimlerini otomatik susturur.", lang)}</span>
                            </div>
                            <Switch checked={Boolean(s.muteWhileGaming)} onChange={val => { settings.store.muteWhileGaming = val; }} />
                        </div>

                        {s.muteWhileGaming ? (
                            <div className={cl("notif-row", "notif-row-sub")}>
                                <div className={cl("notif-row-info")}>
                                    <strong>⭐ {t("Let VIP (Always Notify) users bypass game mute", "VIP (Her zaman bildir) kişiler oyundayken yine bildirsin", lang)}</strong>
                                    <span>{t("People you mark as Always Notify below can still notify you in-game.", "Aşağıdan 'Her zaman bildir' seçtiğin kişiler oyundayken de bildirim gönderebilir.", lang)}</span>
                                </div>
                                <Switch checked={Boolean(s.vipBypassGameMute)} onChange={val => { settings.store.vipBypassGameMute = val; }} />
                            </div>
                        ) : null}

                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>⛔ {t("Mute when in Do Not Disturb (DND)", "Rahatsız Etmeyin (DND) modundayken kapat", lang)}</strong>
                                <span>{t("Respects your Discord Do Not Disturb status.", "Discord durumun Rahatsız Etmeyin olduğunda bildirim göstermez.", lang)}</span>
                            </div>
                            <Switch checked={Boolean(s.muteWhenDnd)} onChange={val => { settings.store.muteWhenDnd = val; }} />
                        </div>

                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>📺 {t("Mute while sharing screen / streaming", "Ekran paylaşırken / yayındayken kapat", lang)}</strong>
                                <span>{t("Prevents personal Ewog notifications from popping up on stream.", "Yayın sırasında kişisel Ewog bildirimlerinin ekrana çıkmasını engeller.", lang)}</span>
                            </div>
                            <Switch checked={Boolean(s.muteWhileStreaming)} onChange={val => { settings.store.muteWhileStreaming = val; }} />
                        </div>

                        <div className={cl("notif-row")}>
                            <div className={cl("notif-row-info")}>
                                <strong>🌙 {t("Quiet Hours", "Sessiz Saatler", lang)}</strong>
                                <span>{t("Silence notifications automatically between selected hours.", "Belirlediğin saat aralığında bildirimleri otomatik sessize alır.", lang)}</span>
                            </div>
                            <div className={cl("notif-quiet-controls")}>
                                {s.quietHoursEnabled ? (
                                    <>
                                        <select
                                            className={cl("wl-friend-select")}
                                            value={Number(s.quietStart ?? 23)}
                                            onChange={e => { settings.store.quietStart = Number(e.target.value); }}
                                        >
                                            {HOURS.map(h => <option key={h} value={h}>{formatHour(h)}</option>)}
                                        </select>
                                        <span>–</span>
                                        <select
                                            className={cl("wl-friend-select")}
                                            value={Number(s.quietEnd ?? 8)}
                                            onChange={e => { settings.store.quietEnd = Number(e.target.value); }}
                                        >
                                            {HOURS.map(h => <option key={h} value={h}>{formatHour(h)}</option>)}
                                        </select>
                                    </>
                                ) : null}
                                <Switch checked={Boolean(s.quietHoursEnabled)} onChange={val => { settings.store.quietHoursEnabled = val; }} />
                            </div>
                        </div>
                    </div>
                </section>

                {/* Per-Category Toggles */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-header")}>
                        <span className={cl("wl-card-title")}>
                            {t("Notifications by Category", "Kategoriye Göre Bildirimler", lang)} ({enabledCatCount}/{CATEGORY_KEYS.length})
                        </span>
                        <div className={cl("wl-action-bar")} style={{ marginTop: 0 }}>
                            <Button size="small" variant="secondary" onClick={() => setAllCategoriesNotify(true)}>
                                {t("Enable All", "Tümünü Aç", lang)}
                            </Button>
                            <Button size="small" variant="secondary" onClick={applyPresetWatchAndMentions}>
                                {t("Watchlist & Mentions", "İzleme & Etiketler", lang)}
                            </Button>
                            <Button size="small" variant="dangerSecondary" onClick={() => setAllCategoriesNotify(false)}>
                                {t("Mute All", "Tümünü Kapat", lang)}
                            </Button>
                        </div>
                    </div>

                    <div className={cl("notif-cat-grid")}>
                        {CATEGORY_KEYS.map(catKey => {
                            const meta = CATEGORIES[catKey];
                            const enabled = isCategoryNotifyEnabled(catKey);
                            return (
                                <div key={catKey} className={cl("notif-cat-card", { disabled: !enabled })}>
                                    <div className={cl("notif-cat-left")}>
                                        <span className={cl("pane-icon")} style={{ backgroundColor: meta.color }}>{meta.icon}</span>
                                        <div className={cl("notif-cat-text")}>
                                            <strong>{getCategoryName(catKey, lang)}</strong>
                                            <span>{enabled ? t("Popups ON", "Bildirim AÇIK", lang) : t("Silent (log only)", "Sessiz (sadece kayıt)", lang)}</span>
                                        </div>
                                    </div>
                                    <Switch
                                        checked={enabled}
                                        onChange={val => setCategoryNotify(catKey, val)}
                                    />
                                </div>
                            );
                        })}
                    </div>
                </section>

                {/* Per-User Notification Overrides */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-title")}>
                        {t("Per-Person Notification Rules", "Kişiye Özel Bildirim Kuralları", lang)} ({overrides.length})
                    </div>
                    <div className={cl("wl-event-detail")}>
                        {t(
                            "Tip: You can also right-click any user in Discord → Ewog Notifications to set Always Notify (VIP) or Mute.",
                            "İpucu: Discord'da herhangi bir kullanıcıya sağ tıklayıp Ewog Bildirimleri menüsünden de Her zaman bildir (VIP) veya Sessize al seçebilirsin.",
                            lang
                        )}
                    </div>

                    <div className={cl("wl-add-row")}>
                        <select
                            className={cl("wl-friend-select")}
                            value={newMode}
                            onChange={e => setNewMode(e.target.value === "muted" ? "muted" : "always")}
                        >
                            <option value="always">⭐ {t("Always Notify (VIP)", "Her Zaman Bildir (VIP)", lang)}</option>
                            <option value="muted">🔕 {t("Mute Person", "Kişiyi Sessize Al", lang)}</option>
                        </select>

                        {friendCandidates.length > 0 ? (
                            <select
                                className={cl("wl-friend-select")}
                                value=""
                                onChange={e => {
                                    if (!e.target.value) return;
                                    setUserNotifyOverride(e.target.value, newMode);
                                    showToast({
                                        text: newMode === "always"
                                            ? t("Friend set to Always Notify (VIP).", "Arkadaş Her Zaman Bildir (VIP) olarak ayarlandı.", lang)
                                            : t("Friend notifications muted.", "Arkadaş bildirimleri sessize alındı.", lang),
                                        variant: "success"
                                    });
                                }}
                            >
                                <option value="">{t("+ Pick Friend...", "+ Arkadaş Seç...", lang)}</option>
                                {friendCandidates.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                            </select>
                        ) : null}

                        <TextInput
                            value={rawUserId}
                            onChange={setRawUserId}
                            placeholder={t("Or paste User ID...", "Veya Kullanıcı ID yapıştır...", lang)}
                        />
                        <Button size="small" variant="primary" disabled={!rawUserId.trim()} onClick={handleAddById}>
                            {t("+ Add", "+ Ekle", lang)}
                        </Button>
                    </div>

                    {overrides.length === 0 ? (
                        <div className={cl("empty")}>
                            {t("No per-person rules yet. Add someone above or right-click any user.", "Henüz kişiye özel kural yok. Yukarıdan ekle veya herhangi bir kullanıcıya sağ tıkla.", lang)}
                        </div>
                    ) : (
                        <div className={cl("wl-feed")}>
                            {overrides.map(item => (
                                <div key={item.id} className={cl("notif-user-row")}>
                                    <Clickable className={cl("notif-user-ident")} onClick={() => openUserProfile(item.id)}>
                                        {item.avatarUrl
                                            ? <img className={cl("notif-user-avatar")} src={item.avatarUrl} alt="" />
                                            : <span className={cl("notif-user-avatar", "wl-hero-fallback")}>{item.name[0]}</span>}
                                        <div>
                                            <strong>{item.name}</strong>
                                            <div className={cl("wl-event-detail")}>{item.handle}</div>
                                        </div>
                                    </Clickable>

                                    <div className={cl("wl-action-bar")} style={{ marginTop: 0 }}>
                                        <span className={cl("wl-pill", item.mode === "always" ? "wl-pill-voice" : "wl-pill-live")}>
                                            {item.mode === "always"
                                                ? t("⭐ Always Notify (VIP)", "⭐ Her Zaman Bildir (VIP)", lang)
                                                : t("🔕 Muted", "🔕 Sessizde", lang)}
                                        </span>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setUserNotifyOverride(item.id, item.mode === "always" ? "muted" : "always")}
                                        >
                                            {item.mode === "always" ? t("Switch to Mute", "Sessize Al", lang) : t("Switch to VIP", "VIP Yap", lang)}
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="dangerSecondary"
                                            onClick={() => setUserNotifyOverride(item.id, "default")}
                                        >
                                            {t("Remove", "Kaldır", lang)}
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

export const NotificationSettingsView = ErrorBoundary.wrap(NotificationSettingsInner);
