import { type EwogLanguage, getLocalizedPluginDescription, getLocalizedPluginTitle, t, useEwogLanguage } from "@api/EwogI18n";
import {
    hasAnyVisibleSettings,
    isPluginEnabled,
    isPluginRequired,
    pluginRequiresRestart,
    plugins,
    startDependenciesRecursive,
    startPlugin,
    stopPlugin
} from "@api/PluginManager";
import { Settings, useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { openPluginModal } from "@components/settings/tabs/plugins/PluginModal";
import { confirmDisablePlugin, CORE_UI_PLUGIN_NAMES, isProtectedEwogPlugin } from "@components/settings/tabs/plugins/protectedPlugins";
import { Switch } from "@components/Switch";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import type { Plugin } from "@utils/types";
import { Clickable, showToast, TextInput, useCallback, useEffect, useMemo, useState } from "@webpack/common";

import { PluginMeta } from "~plugins";

const cl = classNameFactory("vc-eperformans-");
const logger = new Logger("PerformanceMonitor", "#2dd4bf");
const SETTINGS_PATHS: Array<"plugins.*"> = ["plugins.*"];

export type ImpactTier = 1 | 2 | 3 | 4;
export type ResourceTag = "GPU" | "CPU" | "Memory" | "Network/IPC" | "DOM" | "Disk";

type SortMode = "impact" | "active" | "name";
type FilterMode = "all" | "active" | "heavy" | "configurable";

interface BilingualResourceProfile {
    tier: ImpactTier;
    tags: ResourceTag[];
    reason: readonly [en: string, tr: string];
}

interface ResourceProfile {
    tier: ImpactTier;
    tags: ResourceTag[];
    reason: string;
}

interface TierMeta {
    label: string;
    key: "very-low" | "low" | "medium" | "high";
    bars: number;
}

interface PerformanceMemoryInfo {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
}

interface PerformanceWithMemory extends Performance {
    memory?: PerformanceMemoryInfo;
}

interface LiveTelemetry {
    fps: number | null;
    usedHeapMb: number | null;
    limitHeapMb: number | null;
    heapPercent: number | null;
    domNodes: number;
    videoCount: number;
    playingVideoCount: number;
}

interface PluginEntry {
    plugin: Plugin;
    profile: ResourceProfile;
    enabled: boolean;
    required: boolean;
    hasSettings: boolean;
    patchCount: number;
    requiresRestart: boolean;
}

function getTierMeta(tier: ImpactTier, lang: EwogLanguage): TierMeta {
    switch (tier) {
        case 1: return { label: t("Very Low", "Çok Düşük", lang), key: "very-low", bars: 1 };
        case 2: return { label: t("Low", "Düşük", lang), key: "low", bars: 2 };
        case 3: return { label: t("Medium", "Orta", lang), key: "medium", bars: 3 };
        case 4: return { label: t("High", "Yüksek", lang), key: "high", bars: 4 };
    }
}

function getTagLabel(tag: ResourceTag, lang: EwogLanguage): string {
    switch (tag) {
        case "Memory": return t("Memory", "Bellek", lang);
        case "Network/IPC": return t("Network/IPC", "Ağ/IPC", lang);
        default: return tag;
    }
}

const RESOURCE_PROFILES: Record<string, BilingualResourceProfile> = {
    // Tier 4 — High
    CustomBackground: {
        tier: 4,
        tags: ["GPU", "Memory", "Disk"],
        reason: [
            "Uses GPU video decoding or WebGL shaders and desktop wallpaper syncing; automatically pauses when unfocused.",
            "Video arka planı GPU video çözücü ve masaüstü duvar kağıdı senkronizasyonu kullanır; pencere arka plandayken otomatik duraklar."
        ]
    },
    ScreenRecorder: {
        tier: 4,
        tags: ["GPU", "CPU", "Disk", "Network/IPC"],
        reason: [
            "Uses GPU/CPU encoding and disk only while capturing or recording; nearly 0% overhead when idle.",
            "Yalnızca ekran kaydı veya görüntüsü alırken GPU/CPU kodlayıcı ve disk kullanır; boştayken tüketimi neredeyse %0'dır."
        ]
    },

    // Tier 3 — Medium
    ServerDock: {
        tier: 3,
        tags: ["GPU", "DOM", "CPU"],
        reason: [
            "Runs dock magnification animations, frosted glass styling, and live voice hover previews on the bottom server bar.",
            "Alt sunucu çubuğunda büyütme animasyonu, buzlu cam efekti ve fare üzeri canlı ses kartı çalıştırır."
        ]
    },
    MusicControls: {
        tier: 3,
        tags: ["Network/IPC", "CPU", "GPU"],
        reason: [
            "Polls system media players (MPRIS/GSMTC) or Spotify Connect every 2 seconds and renders the mini player card.",
            "2 saniyede bir sistem medya oynatıcısını (MPRIS/GSMTC) veya Spotify bağlantısını yoklar ve mini oynatıcı çizer."
        ]
    },
    DirectMessageUI: {
        tier: 3,
        tags: ["DOM", "CPU", "Memory"],
        reason: [
            "Redesigns the DM sidebar with live search, filters, and real-time typing/unread indicators.",
            "DM listesini özel arayüzle yeniler; DOM değişikliklerini izler ve canlı yazıyor/okunmamış durumu hesaplar."
        ]
    },
    CommandSpotlight: {
        tier: 3,
        tags: ["GPU", "DOM", "CPU"],
        reason: [
            "Uses frosted glass rendering and fast search indexing while the command palette is open; stays idle when closed.",
            "Komut paleti açıkken buzlu cam efekti ve hızlı arama indekslemesi kullanır; kapalıyken beklemededir."
        ]
    },
    PrivacyLock: {
        tier: 3,
        tags: ["CPU", "DOM", "Disk"],
        reason: [
            "Runs concealed chat/server filtering, inactivity lock timers, and a local verification layer.",
            "Gizli sohbet/sunucu filtrelemesi, zaman aşımı kilidi ve yerel doğrulama katmanı çalıştırır."
        ]
    },
    EndToEndEncryption: {
        tier: 3,
        tags: ["CPU", "Memory", "DOM"],
        reason: [
            "Encrypts and decrypts selected DM messages locally and renders encryption badges on chat messages.",
            "Şifreli DM mesajlarını yerel anahtarla çözüp şifreler ve sohbet mesajlarına şifre rozeti uygular."
        ]
    },
    ChannelListUI: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: [
            "Adds a frosted glass quick-search bar and custom channel row styling to the server channel sidebar.",
            "Sunucu kanal listesine buzlu cam hızlı arama çubuğu ve özelleştirilmiş kanal satırları ekler."
        ]
    },
    HeaderBarUI: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: [
            "Applies frosted glass styling to the header bar and updates a live voice quality, ping, and duration pill.",
            "Üst pencere ve kanal başlık çubuğunu yeniler; seste iken canlı kalite, ping ve süre kapsülü günceller."
        ]
    },
    MemberListUI: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: [
            "Adds frosted glass cards to the member list and renders a live voice room mini card above the user panel.",
            "Üye listesine kart görünümü ekler ve seste iken sol alt alanda canlı ses odası mini kartı çizer."
        ]
    },
    ChatInputUI: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: [
            "Applies a floating message bar, reply previews, and visual styling layers to the chat input area.",
            "Sohbet alanına yüzen mesaj çubuğu, yanıt önizlemeleri ve görsel stil katmanları uygular."
        ]
    },
    ReportsHub: {
        tier: 3,
        tags: ["Memory", "Disk", "DOM"],
        reason: [
            "Indexes reports locally across Ewog plugins and hosts the ReportsHub workspace.",
            "Tüm Ewog eklentilerinin raporlarını yerelde indeksler ve Ewog Raporları çalışma alanını barındırır."
        ]
    },
    MessageLogger: {
        tier: 3,
        tags: ["Memory", "DOM", "Disk"],
        reason: [
            "Stores local history for deleted and edited messages and keeps them visible in chat.",
            "Silinen ve düzenlenen mesajların yerel geçmişini bellekte/depoda saklar ve sohbette görünür tutar."
        ]
    },

    // Tier 2 — Low
    ChatArchive: {
        tier: 2,
        tags: ["Disk", "CPU"],
        reason: [
            "Processes messages and media only during manual chat exports; zero background usage when idle.",
            "Yalnızca DM arşivi dışa aktarılırken dosya ve medya işler; boştayken arka plan tüketimi yoktur."
        ]
    },
    MediaAlbum: {
        tier: 2,
        tags: ["Disk", "Memory", "Network/IPC"],
        reason: [
            "Reads or writes disk and previews only when saving media with Ctrl+X or browsing albums.",
            "Ctrl+X ile medya kaydederken veya albüm açıldığında disk ve önizleme okur; boştayken uyur."
        ]
    },
    DailySummary: {
        tier: 2,
        tags: ["CPU", "Disk"],
        reason: [
            "Lightweight periodic aggregation of voice, message, and gaming activity into local daily logs.",
            "Ses, mesaj ve oyun sürelerini hafif aralıklarla toplayıp yerel günlük deposuna yazar."
        ]
    },
    NotificationRules: {
        tier: 2,
        tags: ["CPU", "Memory"],
        reason: [
            "Filters incoming notifications against your rules and runs a lightweight daily digest timer.",
            "Gelen bildirimleri kurallara göre süzer ve günlük özet/sessiz saat zamanlayıcısı tutar."
        ]
    },
    FocusMode: {
        tier: 2,
        tags: ["CPU"],
        reason: [
            "Checks FocusMode status and quiet hours on a lightweight interval.",
            "Odak modu durumunu ve sessiz saat zamanlamasını hafif periyotla kontrol eder."
        ]
    },
    MetadataGuard: {
        tier: 2,
        tags: ["CPU", "Disk"],
        reason: [
            "Scans and strips EXIF/location metadata on upload and archives sent files; idle otherwise.",
            "Dosya gönderirken EXIF/konum bilgisini tarayıp temizler ve gönderim kaydı tutar; gönderim dışında boştadır."
        ]
    },
    AutoBackup: {
        tier: 2,
        tags: ["Disk", "Network/IPC"],
        reason: [
            "Writes a password-protected backup copy to a local folder when the scheduled interval elapses.",
            "Belirlenen yedekleme aralığı geldiğinde yerel klasöre parola korumalı kopya yazar."
        ]
    },
    ActivityIcons: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: [
            "Displays active game/activity icons beside usernames with hover detail cards.",
            "Kullanıcı adlarının yanında aktif etkinlik simgesi ve fare üzeri ayrıntı kartı gösterir."
        ]
    },
    VoiceIndicators: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: [
            "Renders voice status icons and participant tooltips beside users currently in voice.",
            "Seste olan kullanıcıların adının yanında ses simgesi ve katılımcı listesi ipucu çizer."
        ]
    },
    VoiceVolumeMemory: {
        tier: 2,
        tags: ["DOM", "Memory"],
        reason: [
            "Remembers per-user volume preferences and restores them automatically in voice channels.",
            "Kişiye özel ses seviyesi tercihlerini saklar ve sese girildiğinde otomatik uygular."
        ]
    },
    VoiceFriendsTracker: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: [
            "Lists friends in voice from the header bar; detail cards render only when the panel is open.",
            "Üst çubuktan sesteki arkadaşları listeler; detay kartları yalnızca panel açıldığında çizilir."
        ]
    },
    UsernameDisplay: {
        tier: 2,
        tags: ["DOM"],
        reason: [
            "Shows relationship-colored @username handles beside display names in chat.",
            "Sohbette görünen adların yanında ilişki durumuna göre renklendirilmiş @kullanıcı etiketi ekler."
        ]
    },
    PlatformIndicators: {
        tier: 2,
        tags: ["DOM"],
        reason: [
            "Shows desktop, mobile, web, or console online platform icons beside usernames.",
            "Kullanıcı adlarının yanında masaüstü, mobil, tarayıcı veya konsol durum simgesi gösterir."
        ]
    },
    EnhancedRoleStyles: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: [
            "Renders gradient and holographic role styles across chat, member list, voice, and mentions.",
            "Gelişmiş gradyan/holografik rol stillerini ve rol renklerini sohbet, üye listesi, ses ve etiketlere uygular."
        ]
    },
    HiddenChannels: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: [
            "Reveals hidden and locked channels; permission analysis and live voice previews run only on open.",
            "Erişimin olmayan gizli ve kilitli kanalları listeler; izin dökümü ve canlı ses önizlemesi yalnızca kanal veya tarayıcı açıldığında çalışır."
        ]
    },
    MediaSaver: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Adds right-click media save and native context menus; runs only on right-click.",
            "Büyütülmüş resim ve videolara sağ tıkla kaydetme ve masaüstü bağlam menüsü desteği ekler; yalnızca sağ tıklandığında çalışır."
        ]
    },
    ClientBoost: {
        tier: 1,
        tags: ["CPU", "GPU", "Memory"],
        reason: [
            "Provides background sleep, 144 FPS scroll isolation, memory flags, voice join guard, and quality-of-life fixes.",
            "Arka plan uyku modu, 144 FPS izole kaydırma, Electron bellek bayrakları, sese katılım koruması, DM/AFK/Spotify düzeltmeleri ve sistem ses ölçeklemesi sunar."
        ]
    },
    VoiceActivityLog: {
        tier: 2,
        tags: ["CPU", "Memory", "Disk"],
        reason: [
            "Event-driven logging of voice joins, leaves, camera, stream, and mute activity with a live log view.",
            "Sesli kanallardaki giriş/çıkış, kamera, yayın, susturma ve troll hareketlerini olay bazlı kaydeder ve sol üst canlı günlüğü sunar."
        ]
    },
    LinkShield: {
        tier: 2,
        tags: ["CPU", "DOM"],
        reason: [
            "Checks messages for suspicious, masked, or shortened links using local rules.",
            "Mesajlardaki şüpheli, maskelenmiş veya kısaltılmış bağlantıları yerel kurallarla işaretler."
        ]
    },
    ModerationRadar: {
        tier: 2,
        tags: ["CPU", "Memory"],
        reason: [
            "Listens to friend, voice moderation, and timeout Flux events and logs them to ReportsHub.",
            "Arkadaşlık, ses moderasyonu ve zaman aşımı Flux olaylarını dinleyip ReportsHub'a kaydeder."
        ]
    },
    WatchlistAlerts: {
        tier: 2,
        tags: ["CPU", "Memory"],
        reason: [
            "Event-driven monitoring of watched users' voice, streaming, game, and online status changes.",
            "Takip edilen kişilerin ses, yayın, oyun ve çevrimiçi durum değişikliklerini olay bazlı dinler."
        ]
    },
    ProfileHistory: {
        tier: 2,
        tags: ["Memory", "Disk"],
        reason: [
            "Captures and records friends' username and avatar changes via Flux events.",
            "Arkadaşların ad ve profil fotoğrafı değişikliklerini Flux üzerinden yakalayıp kaydeder."
        ]
    },
    RoleChanges: {
        tier: 2,
        tags: ["CPU"],
        reason: [
            "Listens for roles added to or removed from you across servers and reports them to ReportsHub.",
            "Sunucularda sana eklenen veya senden alınan rol olaylarını dinleyip ReportsHub'a raporlar."
        ]
    },
    MentionTracker: {
        tier: 2,
        tags: ["CPU"],
        reason: [
            "Checks incoming messages for mentions and watched keywords on an event-driven basis.",
            "Gelen mesajlarda etiket ve belirlediğin anahtar kelimeleri olay bazlı denetler."
        ]
    },
    ThemePalette: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: [
            "Applies theme color variables and updates dynamically with server accent colors in Dynamic or Chameleon mode.",
            "Tema renk değişkenlerini uygular; Dinamik veya Bukalemun modunda sunucu rengine göre güncellenir."
        ]
    },
    VoiceTimer: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: [
            "Displays how long members have been connected beside users in voice channels.",
            "Sesli kanaldaki üyelerin yanında ne kadar süredir seste olduklarını gösterir."
        ]
    },
    StreamPrivacy: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: [
            "Applies a privacy overlay hiding DMs, usernames, and avatars while Streamer Mode is active.",
            "Yayın modu etkinleştirildiğinde DM, kullanıcı adı ve avatarları gizleme katmanı uygular."
        ]
    },
    StreamViewers: {
        tier: 2,
        tags: ["DOM"],
        reason: [
            "Shows viewer count and mini avatars only while you are sharing your screen.",
            "Yalnızca ekran paylaşımı yaparken izleyici sayısını ve küçük profil fotoğraflarını gösterir."
        ]
    },
    TimestampBuilder: {
        tier: 2,
        tags: ["DOM"],
        reason: [
            "Updates live timestamp previews only while the TimestampBuilder modal is open.",
            "Yalnızca zaman damgası oluşturucu penceresi açıkken canlı önizleme günceller."
        ]
    },

    // Tier 1 — Very Low
    AccountGuard: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Lightweight click and message interceptor checking dangerous downloads, IP grabbers, phishing, OAuth2 traps, and token leaks.",
            "Tehlikeli indirmeleri, IP yakalayıcıları, oltalama linklerini, OAuth2 tuzaklarını ve token sızıntılarını hafif biçimde denetler."
        ]
    },
    ChannelTabs: {
        tier: 2,
        tags: ["DOM"],
        reason: [
            "Renders a lightweight browser-style tab strip for pinned and recently visited channels.",
            "Sabitlenen ve son gezilen kanallar için hafif tarayıcı tarzı sekme çubuğu çizer."
        ]
    },
    MessageBookmarks: {
        tier: 1,
        tags: ["Disk"],
        reason: [
            "Stores bookmarked messages locally in IndexedDB only when you add or open bookmarks.",
            "Yer imine eklediğin mesajları yalnızca ekleme veya görüntüleme sırasında yerel olarak saklar."
        ]
    },
    MessageReminders: {
        tier: 1,
        tags: ["CPU", "Disk"],
        reason: [
            "Schedules a single lightweight timer for the next due message reminder.",
            "Yaklaşan mesaj hatırlatıcısı için tek bir hafif zamanlayıcı çalıştırır."
        ]
    },
    QuickTranslate: {
        tier: 1,
        tags: ["Network/IPC"],
        reason: [
            "Runs translation requests strictly on demand when you click Translate; zero background work.",
            "Çeviri isteklerini yalnızca Çevir düğmesine tıkladığında yapar; arka planda yük oluşturmaz."
        ]
    },
    ImageZoom: {
        tier: 1,
        tags: ["GPU", "DOM"],
        reason: [
            "Mounts the GPU-composited magnifying lens only while actively holding or Shift-hovering an image.",
            "GPU hızlandırmalı büyüteç merceğini yalnızca görseli büyütürken geçici olarak oluşturur."
        ]
    },
    BiggerStreamPreview: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Shows an enlarge button on stream previews only when hovered; zero background polling.",
            "Yalnızca yayın önizleme kartının üzerine gelindiğinde büyütme düğmesini gösterir."
        ]
    },
    CustomSounds: {
        tier: 1,
        tags: ["Memory", "Disk"],
        reason: [
            "Replaces selected Discord notification sounds from cached local audio overrides on playback.",
            "Seçili Discord bildirim seslerini çalma anında yerel özel seslerle değiştirir."
        ]
    },
    QuickStatusPresets: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Adds a single status preset button to the top header bar; updates status only on click.",
            "Üst çubuğa tek bir durum ön ayarı düğmesi ekler; yalnızca tıklandığında çalışır."
        ]
    },
    FriendsSince: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Reads local stores only when a user profile modal or popout is open.",
            "Yalnızca bir kullanıcı profili açıldığında yerel mağazalardan arkadaşlık süresini okur."
        ]
    },
    VoiceFollow: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Listens to voice state events only while actively following a selected user.",
            "Yalnızca seçili bir kullanıcıyı aktif olarak takip ederken ses durumu olaylarını dinler."
        ]
    },
    VoiceSlotWatcher: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Zero overhead when idle; watches voice slot count only while waiting on a full channel.",
            "Boştayken sıfır yük bırakır; yalnızca dolu bir kanalda yer beklerken doluluk kontrolü yapar."
        ]
    },
    UserIntel: {
        tier: 1,
        tags: ["Network/IPC"],
        reason: [
            "Fetches profile data strictly on demand when you open the Inspect User Details modal.",
            "Yalnızca Detaylı İncele penceresini açtığında profil verisi çeker; arka planda sıfır yük bırakır."
        ]
    },
    FriendsManager: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Renders paginated friend analytics only while opened inside ReportsHub; zero background work.",
            "Yalnızca ReportsHub içinde açıldığında sayfalanmış arkadaş panosunu çizer; arka planda yük bırakmaz."
        ]
    },
    VoiceNetLab: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Polls WebRTC getStats() once per second strictly while the diagnostics popover is open.",
            "WebRTC getStats() verisini yalnızca tanı penceresi açıkken saniyede bir okur."
        ]
    },
    EwogAutomations: {
        tier: 1,
        tags: ["CPU", "Disk"],
        reason: [
            "Evaluates local event triggers and a lightweight 30s clock check only for enabled rules.",
            "Yalnızca etkin kurallar için olay tetikleyicilerini ve hafif bir 30 sn saat kontrolünü çalıştırır."
        ]
    },
    LocalAI: {
        tier: 1,
        tags: ["Network/IPC"],
        reason: [
            "Sends requests to your local Ollama/LM Studio or API strictly on demand when clicked.",
            "Yalnızca sen tıkladığında yerel Ollama/LM Studio sunucuna veya API'ye istek gönderir."
        ]
    },
    ModCommandCenter: {
        tier: 1,
        tags: ["CPU", "Network/IPC"],
        reason: [
            "Fetches audit logs and runs member risk scans only when opened; lightweight join watcher for moderated servers.",
            "Denetim kaydı ve risk taramasını yalnızca açıldığında çalıştırır; yönetilen sunucular için hafif giriş izleyici kullanır."
        ]
    },
    VoiceAudioDSP: {
        tier: 2,
        tags: ["CPU"],
        reason: [
            "Runs a lightweight Web Audio limiter and 3-band EQ strictly while connected to a voice channel.",
            "Yalnızca bir ses kanalına bağlıyken hafif Web Audio sınırlayıcı ve 3 bantlı EQ çalıştırır."
        ]
    },
    CacheInspector: {
        tier: 1,
        tags: ["Disk"],
        reason: [
            "Scans IndexedDB and disk cache folders strictly on demand inside ReportsHub; zero background overhead.",
            "IndexedDB ve disk önbelleğini yalnızca ReportsHub içinde açıldığında tarar; arka planda yük bırakmaz."
        ]
    },
    LiteMode: {
        tier: 1,
        tags: ["GPU", "CPU"],
        reason: [
            "Reduces overall GPU and CPU usage by disabling heavy visual effects and animations.",
            "Ağır görsel efektleri ve animasyonları kapatarak toplam GPU ve CPU tüketimini düşürür."
        ]
    },
    PerformanceMonitor: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: [
            "Measures live FPS, RAM, and DOM only while this screen is open; zero overhead when closed.",
            "Yalnızca bu ekran açıkken canlı FPS/RAM/DOM ölçer; kapatıldığında sıfır arka plan yükü bırakır."
        ]
    },
    AutoUpdater: {
        tier: 1,
        tags: ["Network/IPC"],
        reason: [
            "Checks for new releases once on startup (at most hourly) or when triggered manually.",
            "Yalnızca başlangıçta (saatte en fazla 1 kez) veya elle basıldığında GitHub sürüm kontrolü yapar."
        ]
    },
    SettingsBackup: {
        tier: 1,
        tags: ["Disk"],
        reason: [
            "Runs only during manual settings export or restore.",
            "Yalnızca manuel yedek alma veya geri yükleme işlemi sırasında çalışır."
        ]
    },
    UnifiedSearch: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Filters local records only while the Unified Search view is open.",
            "Yalnızca Birleşik Arama görünümü açıkken yerel kayıtları filtreler."
        ]
    },
    ActivityToggle: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Adds a single activity sharing toggle button beside the bottom-left voice controls.",
            "Sol alt ses düğmelerinin yanına tek bir etkinlik paylaşım düğmesi ekler."
        ]
    },
    SendConfirmation: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Runs only on message send to check target channel and mass-mention confirmation rules.",
            "Yalnızca mesaj gönderme anında hedef sohbet ve toplu etiket onayı kontrolü yapar."
        ]
    },
    PermissionPreview: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Computes member access diffs only while editing channel role permissions.",
            "Yalnızca kanal rol izinleri düzenlenirken üye erişim farkını hesaplar."
        ]
    },
    UserNotes: {
        tier: 1,
        tags: ["Disk"],
        reason: [
            "Reads and writes local private user notes only when viewing a user profile.",
            "Yalnızca kullanıcı profili açıldığında cihazda saklanan özel notu okur/yazar."
        ]
    },
    UserSummary: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Compiles user statistics only when queried inside the User Summary tab.",
            "Yalnızca Kullanıcı Özeti sekmesinde sorgulama yapıldığında istatistik derler."
        ]
    },
    MessageTemplates: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Inserts template text into the chat draft only when the template picker is opened.",
            "Yalnızca şablon seçici açıldığında mesaj taslağına metin ekler."
        ]
    },
    SensitiveDataGuard: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Scans for ID, IBAN, card, and password patterns only right before sending a message.",
            "Yalnızca mesaj göndermeden önce TC, IBAN, kart ve parola deseni denetler."
        ]
    },
    ReplyThreads: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: [
            "Builds the reply tree only when you inspect a message's reply thread.",
            "Yalnızca bir mesajın yanıt ağacı açıldığında zinciri oluşturur."
        ]
    },
    ServerBots: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: [
            "Lists server bots only while the Server Bots modal is open.",
            "Yalnızca Sunucudaki Botlar penceresi açıldığında botları listeler."
        ]
    },
    ServerChannelMap: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: [
            "Groups accessible channels by category only when the Server Channel Map is opened.",
            "Yalnızca Sunucu Haritası açıldığında erişilebilir kanalları kategorilere ayırır."
        ]
    },
    TurkishTextFixer: {
        tier: 1,
        tags: ["CPU"],
        reason: [
            "Applies Turkish diacritic restoration only when sending a message.",
            "Yalnızca mesaj gönderme anında Türkçe karakter düzeltmesi uygular."
        ]
    },
    UndoSend: {
        tier: 1,
        tags: ["DOM"],
        reason: [
            "Shows a brief undo countdown bar only after sending a message.",
            "Yalnızca mesaj gönderildiğinde kısa süreli geri alma çubuğu gösterir."
        ]
    }
};

function inferProfile(plugin: Plugin, lang: EwogLanguage): ResourceProfile {
    const patchCount = plugin.patches?.length ?? 0;
    const fluxCount = plugin.flux ? Object.keys(plugin.flux).length : 0;
    const hasDecorations = Boolean(
        plugin.renderMessageDecoration
        || plugin.renderMessageAccessory
        || plugin.renderMemberListDecorator
        || plugin.renderNicknameIcon
    );
    const hasStyle = Boolean(plugin.managedStyle);

    let score = 1;
    if (patchCount >= 4) score += 2;
    else if (patchCount >= 1) score += 1;
    if (fluxCount >= 3) score += 1;
    if (hasDecorations) score += 1;

    const tier = Math.min(4, Math.max(1, score)) as ImpactTier;
    const tags: ResourceTag[] = [];
    if (hasDecorations || hasStyle || patchCount > 0) tags.push("DOM");
    if (fluxCount > 0 || patchCount >= 2) tags.push("CPU");
    if (fluxCount >= 3) tags.push("Memory");
    if (tags.length === 0) tags.push("CPU");

    const parts: string[] = [];
    if (patchCount > 0) parts.push(t(`${patchCount} code patches`, `${patchCount} kod yaması`, lang));
    if (fluxCount > 0) parts.push(t(`${fluxCount} Flux event listeners`, `${fluxCount} Flux olay dinleyicisi`, lang));
    if (hasDecorations) parts.push(t("message/member UI decorators", "mesaj/üye arayüz katmanı", lang));
    if (hasStyle) parts.push(t("custom styles", "özel stil", lang));

    const reason = parts.length > 0
        ? t(`Auto-analyzed: uses ${parts.join(", ")}.`, `Otomatik analiz: ${parts.join(", ")} içerir.`, lang)
        : t("Auto-analyzed: lightweight on-demand plugin.", "Otomatik analiz: yalnızca çağrıldığında çalışan hafif eklenti.", lang);

    return { tier, tags, reason };
}

function getPluginProfile(plugin: Plugin, lang: EwogLanguage): ResourceProfile {
    const known = RESOURCE_PROFILES[plugin.name];
    if (known) {
        return {
            tier: known.tier,
            tags: known.tags,
            reason: t(known.reason[0], known.reason[1], lang)
        };
    }
    return inferProfile(plugin, lang);
}

function readDomAndMemory(): Omit<LiveTelemetry, "fps"> {
    const perf = performance as PerformanceWithMemory;
    const mem = perf.memory;
    const usedHeapMb = mem ? Math.round(mem.usedJSHeapSize / (1024 * 1024)) : null;
    const limitHeapMb = mem ? Math.round(mem.jsHeapSizeLimit / (1024 * 1024)) : null;
    const heapPercent = mem && mem.jsHeapSizeLimit > 0
        ? Math.min(100, Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100))
        : null;

    const domNodes = document.getElementsByTagName("*").length;
    const videos = document.querySelectorAll("video");
    let playingVideoCount = 0;
    for (let i = 0; i < videos.length; i++) {
        const video = videos[i];
        if (!video.paused && !video.ended && video.readyState >= 2) {
            playingVideoCount++;
        }
    }

    return {
        usedHeapMb,
        limitHeapMb,
        heapPercent,
        domNodes,
        videoCount: videos.length,
        playingVideoCount
    };
}

function useLiveTelemetry(): LiveTelemetry {
    const [telemetry, setTelemetry] = useState<LiveTelemetry>(() => ({
        fps: null,
        ...readDomAndMemory()
    }));

    useEffect(() => {
        let cancelled = false;
        let rafId = 0;
        let frames = 0;
        let windowStart = performance.now();

        const tick = (now: number) => {
            if (cancelled) return;
            frames++;
            const elapsed = now - windowStart;
            if (elapsed >= 1000) {
                const fps = Math.round((frames * 1000) / elapsed);
                frames = 0;
                windowStart = now;
                setTelemetry({
                    fps,
                    ...readDomAndMemory()
                });
            }
            rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
        return () => {
            cancelled = true;
            cancelAnimationFrame(rafId);
        };
    }, []);

    return telemetry;
}

function GearIcon() {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="2" />
            <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function BoltIcon() {
    return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function fpsTone(fps: number | null): "good" | "warn" | "bad" | "neutral" {
    if (fps == null) return "neutral";
    if (fps >= 55) return "good";
    if (fps >= 35) return "warn";
    return "bad";
}

function fpsLabel(fps: number | null, lang: EwogLanguage): string {
    if (fps == null) return t("Measuring…", "Ölçülüyor…", lang);
    if (fps >= 55) return t("Smooth frame rate", "Akıcı kare hızı", lang);
    if (fps >= 35) return t("Moderate frame rate", "Orta kare hızı", lang);
    return t("Low frame rate", "Düşük kare hızı", lang);
}

function ramTone(percent: number | null): "good" | "warn" | "bad" | "neutral" {
    if (percent == null) return "neutral";
    if (percent < 60) return "good";
    if (percent < 82) return "warn";
    return "bad";
}

interface TelemetryStripProps {
    enabledCount: number;
    totalCount: number;
    activeHeavyCount: number;
    configurableCount: number;
    lang: EwogLanguage;
}

function TelemetryStrip({
    enabledCount,
    totalCount,
    activeHeavyCount,
    configurableCount,
    lang
}: TelemetryStripProps) {
    const telemetry = useLiveTelemetry();

    return (
        <section className={cl("telemetry-grid")} aria-label={t("Live client telemetry", "Canlı istemci telemetrisi", lang)}>
            <div className={cl("stat-card", `tone-${fpsTone(telemetry.fps)}`)}>
                <span className={cl("stat-label")}>{t("Live FPS", "Canlı FPS", lang)}</span>
                <div className={cl("stat-value")}>
                    {telemetry.fps != null ? `${telemetry.fps} FPS` : "…"}
                </div>
                <span className={cl("stat-sub")}>{fpsLabel(telemetry.fps, lang)}</span>
            </div>

            <div className={cl("stat-card", `tone-${ramTone(telemetry.heapPercent)}`)}>
                <span className={cl("stat-label")}>{t("JS Memory (RAM)", "JS Bellek (RAM)", lang)}</span>
                <div className={cl("stat-value")}>
                    {telemetry.usedHeapMb != null
                        ? `${telemetry.usedHeapMb} MB`
                        : t("Unsupported", "Desteklenmiyor", lang)}
                </div>
                {telemetry.limitHeapMb != null && telemetry.heapPercent != null ? (
                    <>
                        <div className={cl("mini-bar")}>
                            <div
                                className={cl("mini-bar-fill")}
                                style={{ width: `${telemetry.heapPercent}%` }}
                            />
                        </div>
                        <span className={cl("stat-sub")}>
                            {t(
                                `${telemetry.heapPercent}% of ${telemetry.limitHeapMb} MB limit`,
                                `${telemetry.limitHeapMb} MB sınırının %${telemetry.heapPercent}’i`,
                                lang
                            )}
                        </span>
                    </>
                ) : (
                    <span className={cl("stat-sub")}>{t("Browser memory API unavailable", "Tarayıcı bellek API’si kapalı", lang)}</span>
                )}
            </div>

            <div className={cl("stat-card")}>
                <span className={cl("stat-label")}>{t("DOM Nodes", "DOM Düğümü", lang)}</span>
                <div className={cl("stat-value")}>
                    {telemetry.domNodes.toLocaleString(lang === "tr" ? "tr-TR" : "en-US")}
                </div>
                <span className={cl("stat-sub")}>
                    {telemetry.videoCount > 0
                        ? t(
                            `${telemetry.videoCount} <video> (${telemetry.playingVideoCount} playing)`,
                            `${telemetry.videoCount} <video> (${telemetry.playingVideoCount} oynuyor)`,
                            lang
                        )
                        : t("No active <video> elements", "Aktif <video> öğesi yok", lang)}
                </span>
            </div>

            <div className={cl("stat-card")}>
                <span className={cl("stat-label")}>{t("Active Plugins", "Aktif Eklenti Sayısı", lang)}</span>
                <div className={cl("stat-value")}>
                    {enabledCount} / {totalCount}
                </div>
                <span className={cl("stat-sub")}>
                    {t(
                        `${activeHeavyCount} high/medium · ${configurableCount} configurable`,
                        `${activeHeavyCount} yüksek/orta · ${configurableCount} ayarlanabilir`,
                        lang
                    )}
                </span>
            </div>
        </section>
    );
}

export function PerfView() {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    useSettings(SETTINGS_PATHS);

    const [query, setQuery] = useState("");
    const [sortMode, setSortMode] = useState<SortMode>("impact");
    const [filterMode, setFilterMode] = useState<FilterMode>("all");
    const [restartPlugins, setRestartPlugins] = useState<string[]>([]);

    const markRestartNeeded = useCallback((pluginName: string) => {
        setRestartPlugins(prev => (prev.includes(pluginName) ? prev : [...prev, pluginName]));
        showToast({
            text: t(
                `Restart required to apply changes for ${pluginName}.`,
                `${pluginName} için değişikliklerin uygulanması adına yeniden başlatma gerekir.`
            ),
            position: "bottom"
        });
    }, []);

    const applyTogglePlugin = useCallback((plugin: Plugin, wasEnabled: boolean) => {
        const pluginSettings = Settings.plugins[plugin.name];
        if (!pluginSettings) return;

        if (!wasEnabled) {
            const { restartNeeded, failures } = startDependenciesRecursive(plugin);
            if (failures.length > 0) {
                logger.error(`Failed to start dependencies for ${plugin.name}: ${failures.join(", ")}`);
                showToast({
                    text: t(
                        `Failed to start dependencies for ${plugin.name}: ${failures.join(", ")}`,
                        `${plugin.name} bağımlılıkları başlatılamadı: ${failures.join(", ")}`
                    ),
                    variant: "critical",
                    position: "bottom"
                });
                return;
            }
            if (restartNeeded) {
                pluginSettings.enabled = true;
                markRestartNeeded(plugin.name);
                return;
            }
        }

        if (pluginRequiresRestart(plugin)) {
            pluginSettings.enabled = !wasEnabled;
            markRestartNeeded(plugin.name);
            return;
        }

        if (wasEnabled && !plugin.started) {
            pluginSettings.enabled = false;
            return;
        }

        const ok = wasEnabled ? stopPlugin(plugin) : startPlugin(plugin);
        if (!ok) {
            pluginSettings.enabled = false;
            showToast({
                text: wasEnabled
                    ? t(`Error disabling ${plugin.name}.`, `${plugin.name} kapatılırken hata oluştu.`)
                    : t(`Error enabling ${plugin.name}.`, `${plugin.name} açılırken hata oluştu.`),
                variant: "critical",
                position: "bottom"
            });
            return;
        }

        pluginSettings.enabled = !wasEnabled;
        showToast({
            text: wasEnabled
                ? t(`${plugin.name} disabled.`, `${plugin.name} kapatıldı.`)
                : t(`${plugin.name} enabled.`, `${plugin.name} etkinleştirildi.`),
            variant: "success",
            position: "bottom"
        });
    }, [markRestartNeeded]);

    const togglePlugin = useCallback((plugin: Plugin) => {
        if (isPluginRequired(plugin.name) || plugin.isDependency) return;
        if (!Settings.plugins[plugin.name]) return;

        const wasEnabled = isPluginEnabled(plugin.name);
        if (wasEnabled) {
            confirmDisablePlugin(plugin.name, () => applyTogglePlugin(plugin, true));
            return;
        }
        applyTogglePlugin(plugin, false);
    }, [applyTogglePlugin]);

    const disabledCoreUiPlugins = CORE_UI_PLUGIN_NAMES.filter(
        name => Boolean(plugins[name]) && !isPluginEnabled(name)
    );

    const restoreCoreUiPlugins = useCallback(() => {
        let restored = 0;
        for (const name of CORE_UI_PLUGIN_NAMES) {
            const target = plugins[name] as Plugin | undefined;
            if (!target || isPluginEnabled(name)) continue;
            applyTogglePlugin(target, false);
            restored++;
        }
        if (restored > 0) {
            showToast({
                text: t(
                    `Restored ${restored} core Ewog UI plugins.`,
                    `${restored} temel Ewog arayüz eklentisi geri yüklendi.`
                ),
                variant: "success",
                position: "bottom"
            });
        }
    }, [applyTogglePlugin]);

    const openSettingsFor = useCallback((plugin: Plugin) => {
        openPluginModal(plugin, pluginName => {
            markRestartNeeded(pluginName);
        });
    }, [markRestartNeeded]);

    const userPlugins = useMemo(
        () => Object.values(plugins).filter((plugin): plugin is Plugin =>
            Boolean(plugin) && !plugin.hidden && Boolean(PluginMeta[plugin.name]?.userPlugin)
        ),
        []
    );

    const allUserEntries: PluginEntry[] = userPlugins.map(plugin => ({
        plugin,
        profile: getPluginProfile(plugin, lang),
        enabled: isPluginEnabled(plugin.name),
        required: Boolean(isPluginRequired(plugin.name) || plugin.isDependency),
        hasSettings: hasAnyVisibleSettings(plugin),
        patchCount: plugin.patches?.length ?? 0,
        requiresRestart: pluginRequiresRestart(plugin)
    }));

    let enabledCount = 0;
    let heavyCount = 0;
    let activeHeavyCount = 0;
    let configurableCount = 0;

    for (const entry of allUserEntries) {
        if (entry.enabled) enabledCount++;
        if (entry.profile.tier >= 3) {
            heavyCount++;
            if (entry.enabled) activeHeavyCount++;
        }
        if (entry.hasSettings) configurableCount++;
    }

    const totalCount = allUserEntries.length;
    const liteModPlugin = plugins.LiteMode as Plugin | undefined;
    const liteModEnabled = liteModPlugin ? isPluginEnabled("LiteMode") : false;

    const normalizedQuery = query.trim().toLocaleLowerCase(locale);
    const visibleEntries = allUserEntries
        .filter(entry => {
            if (filterMode === "active" && !entry.enabled) return false;
            if (filterMode === "heavy" && entry.profile.tier < 3) return false;
            if (filterMode === "configurable" && !entry.hasSettings) return false;

            if (!normalizedQuery) return true;
            const haystack = [
                entry.plugin.name,
                getLocalizedPluginTitle(entry.plugin.name, lang),
                entry.plugin.description,
                getLocalizedPluginDescription(entry.plugin.name, entry.plugin.description, lang),
                entry.profile.reason,
                getTierMeta(entry.profile.tier, lang).label,
                ...entry.profile.tags.map(tag => getTagLabel(tag, lang))
            ].join(" ").toLocaleLowerCase(locale);
            return haystack.includes(normalizedQuery);
        })
        .sort((a, b) => {
            if (sortMode === "impact") {
                if (b.profile.tier !== a.profile.tier) return b.profile.tier - a.profile.tier;
                if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
                return a.plugin.name.localeCompare(b.plugin.name, locale);
            }
            if (sortMode === "active") {
                if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
                if (b.profile.tier !== a.profile.tier) return b.profile.tier - a.profile.tier;
                return a.plugin.name.localeCompare(b.plugin.name, locale);
            }
            return a.plugin.name.localeCompare(b.plugin.name, locale);
        });

    const subtitle = t(
        `${enabledCount}/${totalCount} plugins active · ${activeHeavyCount} high/medium impact`,
        `${enabledCount}/${totalCount} eklenti aktif · ${activeHeavyCount} yüksek/orta tüketimli`,
        lang
    );

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="⚡"
                color="#14b8a6"
                title={t("Performance & Resources", "Performans ve Kaynaklar", lang)}
                subtitle={subtitle}
            >
                {liteModPlugin ? (
                    <div className={cl("lite-pill", { active: liteModEnabled })}>
                        <span className={cl("lite-dot")} />
                        <span>
                            LiteMode: {liteModEnabled ? t("On", "Aktif", lang) : t("Off", "Kapalı", lang)}
                        </span>
                        <Button
                            size="small"
                            variant={liteModEnabled ? "secondary" : "primary"}
                            onClick={() => togglePlugin(liteModPlugin)}
                        >
                            {liteModEnabled ? t("Disable", "Kapat", lang) : t("Enable", "Aç", lang)}
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => openSettingsFor(liteModPlugin)}
                        >
                            {t("Settings", "Ayarlar", lang)}
                        </Button>
                    </div>
                ) : null}
            </PaneHeader>

            <div className={cl("content")}>
                {restartPlugins.length > 0 ? (
                    <div className={cl("restart-banner")} role="status">
                        <div className={cl("restart-copy")}>
                            <strong>{t("Restart required", "Yeniden başlatma gerekiyor", lang)}</strong>
                            <span>
                                {t(
                                    `Ewog needs to restart to apply changes for: ${restartPlugins.join(", ")}.`,
                                    `${restartPlugins.join(", ")} değişikliğinin uygulanması için Ewog yeniden başlatılmalıdır.`,
                                    lang
                                )}
                            </span>
                        </div>
                        <Button size="small" variant="primary" onClick={() => location.reload()}>
                            {t("Restart Now", "Şimdi Yeniden Başlat", lang)}
                        </Button>
                    </div>
                ) : null}

                {disabledCoreUiPlugins.length > 0 ? (
                    <div className={cl("restart-banner")} role="alert">
                        <div className={cl("restart-copy")}>
                            <strong>{t("Core Ewog UI plugins are disabled", "Temel Ewog arayüz eklentileri kapalı", lang)}</strong>
                            <span>
                                {t(
                                    `The Ewog interface may look incomplete while ${disabledCoreUiPlugins.join(", ")} are disabled.`,
                                    `${disabledCoreUiPlugins.join(", ")} kapalı olduğu için Ewog arayüzü eksik görünebilir.`,
                                    lang
                                )}
                            </span>
                        </div>
                        <Button size="small" variant="primary" onClick={restoreCoreUiPlugins}>
                            {t("Restore All", "Tek Tıkla Geri Yükle", lang)}
                        </Button>
                    </div>
                ) : null}

                <TelemetryStrip
                    enabledCount={enabledCount}
                    totalCount={totalCount}
                    activeHeavyCount={activeHeavyCount}
                    configurableCount={configurableCount}
                    lang={lang}
                />

                {liteModPlugin && !liteModEnabled ? (
                    <div className={cl("lite-tip")}>
                        <div className={cl("lite-tip-left")}>
                            <span className={cl("lite-tip-icon")}><BoltIcon /></span>
                            <div>
                                <strong>{t("Want lower resource usage?", "Daha düşük kaynak tüketimi ister misin?", lang)}</strong>
                                <p>
                                    {t(
                                        "Use LiteMode to disable heavy animations and visual effects in one click and boost FPS.",
                                        "LiteMode ile ağır animasyonları ve görsel efektleri tek tıkla kısıp FPS’i artırabilirsin.",
                                        lang
                                    )}
                                </p>
                            </div>
                        </div>
                        <div className={cl("lite-tip-actions")}>
                            <Button size="small" variant="primary" onClick={() => togglePlugin(liteModPlugin)}>
                                {t("Enable LiteMode", "LiteMode’u Aç", lang)}
                            </Button>
                            <Button size="small" variant="secondary" onClick={() => openSettingsFor(liteModPlugin)}>
                                {t("LiteMode Settings", "LiteMode Ayarları", lang)}
                            </Button>
                        </div>
                    </div>
                ) : null}

                <section className={cl("controls")} aria-label={t("Filter and sort plugins", "Eklenti filtre ve sıralama", lang)}>
                    <div className={cl("controls-top")}>
                        <div className={cl("search-wrap")}>
                            <TextInput
                                value={query}
                                onChange={setQuery}
                                placeholder={t("Search plugins… (name, GPU, CPU, description)", "Eklenti ara… (ad, GPU, CPU, açıklama)", lang)}
                                aria-label={t("Search plugins", "Eklenti ara", lang)}
                            />
                        </div>
                        <label className={cl("sort-wrap")}>
                            <span>{t("Sort", "Sırala", lang)}</span>
                            <select
                                className={cl("sort-select")}
                                value={sortMode}
                                onChange={e => setSortMode(e.target.value as SortMode)}
                            >
                                <option value="impact">{t("Resource Impact (High → Low)", "Kaynak Tüketimi (Yüksek → Düşük)", lang)}</option>
                                <option value="active">{t("Active First", "Aktif Önce", lang)}</option>
                                <option value="name">{t("Name (A-Z)", "İsim (A-Z)", lang)}</option>
                            </select>
                        </label>
                    </div>

                    <div className={cl("chips")} role="group" aria-label={t("Plugin filter", "Eklenti filtresi", lang)}>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "all" })}
                            onClick={() => setFilterMode("all")}
                        >
                            {t("All", "Tümü", lang)} <span className={cl("chip-count")}>{totalCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "active" })}
                            onClick={() => setFilterMode("active")}
                        >
                            {t("Active", "Aktif", lang)} <span className={cl("chip-count")}>{enabledCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "heavy" })}
                            onClick={() => setFilterMode("heavy")}
                        >
                            {t("High / Medium Impact", "Yüksek / Orta Tüketim", lang)} <span className={cl("chip-count")}>{heavyCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "configurable" })}
                            onClick={() => setFilterMode("configurable")}
                        >
                            {t("Configurable", "Ayarlanabilir", lang)} <span className={cl("chip-count")}>{configurableCount}</span>
                        </Clickable>
                    </div>
                </section>

                <div className={cl("list-meta")}>
                    <span>{t(`Showing ${visibleEntries.length} plugins`, `${visibleEntries.length} eklenti gösteriliyor`, lang)}</span>
                    <span>
                        {t(
                            "Telemetry only runs while this tab is open; zero overhead when closed.",
                            "Ölçüm yalnızca bu sekme açıkken çalışır; kapalıyken sıfır yük.",
                            lang
                        )}
                    </span>
                </div>

                {visibleEntries.length === 0 ? (
                    <div className={cl("empty")}>
                        {t(
                            "No Ewog plugins match your search or selected filters.",
                            "Araman veya seçili filtrelere uyan Ewog eklentisi bulunamadı.",
                            lang
                        )}
                    </div>
                ) : (
                    <div className={cl("list")}>
                        {visibleEntries.map(entry => {
                            const { plugin, profile, enabled, required, hasSettings, patchCount, requiresRestart } = entry;
                            const tierInfo = getTierMeta(profile.tier, lang);
                            const pendingRestart = restartPlugins.includes(plugin.name);
                            const displayName = getLocalizedPluginTitle(plugin.name, lang);

                            return (
                                <article
                                    key={plugin.name}
                                    className={cl("row", { inactive: !enabled })}
                                >
                                    <div className={cl("row-main")}>
                                        <div className={cl("row-head")}>
                                            <h3 className={cl("plugin-name")}>{displayName}</h3>
                                            <span className={cl("state-badge", { active: enabled })}>
                                                {enabled ? t("Active", "Aktif", lang) : t("Off", "Kapalı", lang)}
                                            </span>
                                            {isProtectedEwogPlugin(plugin.name) ? (
                                                <span className={cl("meta-badge")}>{t("Core Ewog", "Temel Ewog", lang)}</span>
                                            ) : null}
                                            {required ? (
                                                <span className={cl("meta-badge")}>{t("Dependency", "Bağımlılık", lang)}</span>
                                            ) : null}
                                            {patchCount > 0 ? (
                                                <span className={cl("meta-badge")}>
                                                    {t(patchCount === 1 ? "1 patch" : `${patchCount} patches`, `${patchCount} yama`, lang)}
                                                </span>
                                            ) : null}
                                            {hasSettings ? (
                                                <span className={cl("meta-badge", "meta-customizable")}>
                                                    {t("Configurable", "Ayarlanabilir", lang)}
                                                </span>
                                            ) : null}
                                            {pendingRestart ? (
                                                <span className={cl("meta-badge", "meta-restart")}>
                                                    {t("Restart required", "Yeniden başlatma gerekir", lang)}
                                                </span>
                                            ) : null}
                                        </div>

                                        <p className={cl("reason")}>{profile.reason}</p>

                                        <div className={cl("footprint-bar")}>
                                            <div
                                                className={cl("meter", `tier-${tierInfo.key}`)}
                                                title={t(`Impact level: ${tierInfo.label}`, `Etki seviyesi: ${tierInfo.label}`, lang)}
                                                aria-label={t(`Impact level: ${tierInfo.label}`, `Etki seviyesi: ${tierInfo.label}`, lang)}
                                            >
                                                {[1, 2, 3, 4].map(level => (
                                                    <span
                                                        key={level}
                                                        className={cl("meter-seg", { filled: level <= tierInfo.bars })}
                                                    />
                                                ))}
                                            </div>
                                            <span className={cl("tier-pill", `tier-${tierInfo.key}`)}>
                                                {tierInfo.label}
                                            </span>
                                            <div className={cl("tags")}>
                                                {profile.tags.map(tag => (
                                                    <span key={tag} className={cl("tag")}>
                                                        {getTagLabel(tag, lang)}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    <div className={cl("row-actions")}>
                                        <Button
                                            size="small"
                                            variant={hasSettings ? "secondary" : "none"}
                                            className={cl("settings-btn", { plain: !hasSettings })}
                                            onClick={() => openSettingsFor(plugin)}
                                        >
                                            <span className={cl("settings-btn-inner")}>
                                                <GearIcon />
                                                <span>{t("Settings", "Ayarlar", lang)}</span>
                                            </span>
                                        </Button>
                                        <div
                                            className={cl("switch-wrap")}
                                            title={
                                                required
                                                    ? t("Required by other active plugins", "Diğer aktif eklentiler tarafından gerekli", lang)
                                                    : requiresRestart
                                                        ? t("Restart required after toggling", "Aç/kapat sonrası yeniden başlatma gerekir", lang)
                                                        : enabled
                                                            ? t("Disable plugin", "Eklentiyi kapat", lang)
                                                            : t("Enable plugin", "Eklentiyi aç", lang)
                                            }
                                        >
                                            <Switch
                                                checked={enabled}
                                                disabled={required}
                                                onChange={() => togglePlugin(plugin)}
                                                aria-label={t(`Toggle ${displayName}`, `${displayName} eklentisini aç veya kapat`, lang)}
                                            />
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
