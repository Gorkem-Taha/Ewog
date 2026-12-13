export const VIEW_META = {
    accountSecurity: {
        plugin: "ReportsHub",
        name: "Account & Security",
        nameTr: "Hesap ve güvenlik",
        icon: "🛡️",
        color: "#22c55e",
        preview: "Badges, account details & security shield",
        previewTr: "Rozetler, hesap detayları ve güvenlik kalkanı"
    },
    notificationSettings: {
        plugin: "ReportsHub",
        name: "Notification Settings",
        nameTr: "Bildirim ayarları",
        icon: "🔔",
        color: "#f59e0b",
        preview: "Per-category, per-person & gaming mute rules",
        previewTr: "Kategori, kişi ve oyun modu bildirim ayarları"
    },
    watchlistHub: {
        plugin: "WatchlistAlerts",
        name: "Watchlist Pages",
        nameTr: "İzleme listesi sayfaları",
        icon: "👁️",
        color: "#a855f7",
        preview: "Dedicated dossier page for each watched user",
        previewTr: "İzlenen her kişi için özel takip sayfası"
    },
    friendsManager: {
        plugin: "FriendsManager",
        name: "Friends Manager",
        nameTr: "Arkadaş yöneticisi",
        icon: "🤝",
        color: "#06b6d4",
        preview: "Sort friends by age, mutual servers, voice & VIP rules",
        previewTr: "Arkadaşlık süresi, ortak sunucular, ses ve VIP yönetimi"
    },
    modCenter: {
        plugin: "ModCommandCenter",
        name: "Mod Command Center",
        nameTr: "Moderasyon merkezi",
        icon: "⚖️",
        color: "#ef4444",
        preview: "Audit log, fake/alt scanner & role permissions matrix",
        previewTr: "Denetim kaydı, sahte hesap tarayıcı ve rol yetkileri"
    },
    automations: {
        plugin: "EwogAutomations",
        name: "Automations",
        nameTr: "Otomasyonlar",
        icon: "⚙️",
        color: "#ec4899",
        preview: "Visual If-This-Then-That rules for Ewog plugins",
        previewTr: "Oyun, ses ve saat kurallarıyla otomatik işlemler"
    },
    storageCache: {
        plugin: "CacheInspector",
        name: "Storage & Cache",
        nameTr: "Depolama ve önbellek",
        icon: "💾",
        color: "#14b8a6",
        preview: "IndexedDB plugin storage & local disk cache cleaner",
        previewTr: "Eklenti veritabanı boyutu ve önbellek temizliği"
    },
    searchAndUsers: {
        plugin: "ReportsHub",
        name: "Search & User Lookup",
        nameTr: "Arama ve kullanıcı özeti",
        icon: "⌕",
        color: "#476eaa",
        preview: "Unified search and user history lookup",
        previewTr: "Birleşik arama ve kullanıcı geçmişi özeti"
    },
    bookmarks: {
        plugin: "MessageBookmarks",
        name: "Bookmarks",
        nameTr: "Yer imleri",
        icon: "🔖",
        color: "#f59e0b",
        preview: "Saved messages with tags and jump links",
        previewTr: "Etiketli kayıtlı mesajlar ve hızlı geçiş"
    },
    daily: {
        plugin: "DailySummary",
        name: "Daily Summary",
        nameTr: "Günlük",
        icon: "📊",
        color: "#2ecc71",
        preview: "Today's summary and past days",
        previewTr: "Bugünün özeti ve geçmiş günler"
    },
    voiceLog: {
        plugin: "VoiceActivityLog",
        name: "Voice Log",
        nameTr: "Ses günlüğü",
        icon: "🎙",
        color: "#5865f2",
        preview: "Activity timeline per voice channel",
        previewTr: "Her ses kanalı için ayrı hareket sohbeti"
    },
    captures: {
        plugin: "ScreenRecorder",
        name: "Screenshots & Recordings",
        nameTr: "Ekran görüntüsü ve kayıt",
        icon: "🎬",
        color: "#e84393",
        preview: "Your saved screenshots and recordings",
        previewTr: "Aldığın ekran görüntüleri ve kayıtlar"
    },
    perf: {
        plugin: "PerformanceMonitor",
        name: "Performance & Plugins",
        nameTr: "Performans ve eklentiler",
        icon: "⚡",
        color: "#00b894",
        preview: "Plugin resource usage and settings hub",
        previewTr: "Eklenti kaynak tüketimi ve ayar merkezi"
    },
    files: {
        plugin: "MetadataGuard",
        name: "Sent Files",
        nameTr: "Gönderilen dosyalar",
        icon: "📁",
        color: "#e67e22",
        preview: "Archive of files you have sent",
        previewTr: "Kime ne gönderdiğinin arşivi"
    }
};

let pendingInboxView: string | null = null;
let pendingInboxTarget: string | null = null;

export function requestInboxView(view: string, target?: string) {
    pendingInboxView = view;
    pendingInboxTarget = target ?? null;
    window.dispatchEvent(new CustomEvent("ewog:einbox-select", { detail: { view, target: target ?? null } }));
}

export function consumePendingInboxView(): string | null {
    const next = pendingInboxView;
    pendingInboxView = null;
    return next;
}

export function consumePendingInboxTarget(): string | null {
    const next = pendingInboxTarget;
    pendingInboxTarget = null;
    return next;
}
