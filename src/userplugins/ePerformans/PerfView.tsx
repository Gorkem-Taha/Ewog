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
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import type { Plugin } from "@utils/types";
import { Clickable, showToast, TextInput, useCallback, useEffect, useMemo, useState } from "@webpack/common";

import { PluginMeta } from "~plugins";

const cl = classNameFactory("vc-eperformans-");
const logger = new Logger("EPerformans", "#2dd4bf");
const SETTINGS_PATHS: Array<"plugins.*"> = ["plugins.*"];

export type ImpactTier = 1 | 2 | 3 | 4;
export type ResourceTag = "GPU" | "CPU" | "Bellek" | "Ağ/IPC" | "DOM" | "Disk";

type SortMode = "impact" | "active" | "name";
type FilterMode = "all" | "active" | "heavy" | "configurable";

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

const TIER_META: Record<ImpactTier, TierMeta> = {
    1: { label: "Çok Düşük", key: "very-low", bars: 1 },
    2: { label: "Düşük", key: "low", bars: 2 },
    3: { label: "Orta", key: "medium", bars: 3 },
    4: { label: "Yüksek", key: "high", bars: 4 }
};

const RESOURCE_PROFILES: Record<string, ResourceProfile> = {
    // Tier 4 — Yüksek
    EArkaPlan: {
        tier: 4,
        tags: ["GPU", "Bellek", "Disk"],
        reason: "Video arka planı GPU video çözücü ve masaüstü duvar kağıdı senkronizasyonu kullanır; pencere arka plandayken otomatik duraklar."
    },
    ESesKayit: {
        tier: 4,
        tags: ["GPU", "CPU", "Disk", "Ağ/IPC"],
        reason: "Yalnızca ekran kaydı veya görüntüsü alırken GPU/CPU kodlayıcı ve disk kullanır; boştayken tüketimi neredeyse %0'dır."
    },

    // Tier 3 — Orta
    EDock: {
        tier: 3,
        tags: ["GPU", "DOM", "CPU"],
        reason: "Alt sunucu çubuğunda büyütme animasyonu, buzlu cam efekti ve fare üzeri canlı ses kartı çalıştırır."
    },
    EMuzikKontrol: {
        tier: 3,
        tags: ["Ağ/IPC", "CPU", "GPU"],
        reason: "2 saniyede bir sistem medya oynatıcısını (MPRIS/GSMTC) veya Spotify bağlantısını yoklar ve mini oynatıcı çizer."
    },
    EDmUi: {
        tier: 3,
        tags: ["DOM", "CPU", "Bellek"],
        reason: "DM listesini özel arayüzle yeniler; DOM değişikliklerini izler ve canlı yazıyor/okunmamış durumu hesaplar."
    },
    ESpotlight: {
        tier: 3,
        tags: ["GPU", "DOM", "CPU"],
        reason: "Komut paleti açıkken buzlu cam efekti ve hızlı arama indekslemesi kullanır; kapalıyken beklemededir."
    },
    ELock: {
        tier: 3,
        tags: ["CPU", "DOM", "Disk"],
        reason: "Gizli sohbet/sunucu filtrelemesi, zaman aşımı kilidi ve yerel doğrulama katmanı çalıştırır."
    },
    EEncrypt: {
        tier: 3,
        tags: ["CPU", "Bellek", "DOM"],
        reason: "Şifreli DM mesajlarını yerel anahtarla çözüp şifreler ve sohbet mesajlarına şifre rozeti uygular."
    },
    EKanalUi: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: "Sunucu kanal listesine buzlu cam hızlı arama çubuğu ve özelleştirilmiş kanal satırları ekler."
    },
    EUstBar: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: "Üst pencere ve kanal başlık çubuğunu yeniler; seste iken canlı kalite, ping ve süre kapsülü günceller."
    },
    EUyeUi: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: "Üye listesine kart görünümü ekler ve seste iken sol alt alanda canlı ses odası mini kartı çizer."
    },
    ESohbetUi: {
        tier: 3,
        tags: ["GPU", "DOM"],
        reason: "Sohbet alanına yüzen mesaj çubuğu, yanıt önizlemeleri ve görsel stil katmanları uygular."
    },
    EInbox: {
        tier: 3,
        tags: ["Bellek", "Disk", "DOM"],
        reason: "Tüm Ewog eklentilerinin raporlarını yerelde indeksler ve Ewog Raporları çalışma alanını barındırır."
    },
    EMesajKayit: {
        tier: 3,
        tags: ["Bellek", "DOM", "Disk"],
        reason: "Silinen ve düzenlenen mesajların yerel geçmişini bellekte/depoda saklar ve sohbette görünür tutar."
    },

    // Tier 2 — Düşük
    EArchive: {
        tier: 2,
        tags: ["Disk", "CPU"],
        reason: "Yalnızca DM arşivi dışa aktarılırken dosya ve medya işler; boştayken arka plan tüketimi yoktur."
    },
    EMedyaAlbumu: {
        tier: 2,
        tags: ["Disk", "Bellek", "Ağ/IPC"],
        reason: "Ctrl+X ile medya kaydederken veya albüm açıldığında disk ve önizleme okur; boştayken uyur."
    },
    EDaily: {
        tier: 2,
        tags: ["CPU", "Disk"],
        reason: "Ses, mesaj ve oyun sürelerini hafif aralıklarla toplayıp yerel günlük deposuna yazar."
    },
    EBildirimKurallari: {
        tier: 2,
        tags: ["CPU", "Bellek"],
        reason: "Gelen bildirimleri kurallara göre süzer ve günlük özet/sessiz saat zamanlayıcısı tutar."
    },
    EFocus: {
        tier: 2,
        tags: ["CPU"],
        reason: "Odak modu durumunu ve sessiz saat zamanlamasını hafif periyotla kontrol eder."
    },
    EMetadata: {
        tier: 2,
        tags: ["CPU", "Disk"],
        reason: "Dosya gönderirken EXIF/konum bilgisini tarayıp temizler ve gönderim kaydı tutar; gönderim dışında boştadır."
    },
    EOtomatikYedek: {
        tier: 2,
        tags: ["Disk", "Ağ/IPC"],
        reason: "Belirlenen yedekleme aralığı geldiğinde yerel klasöre parola korumalı kopya yazar."
    },
    EEtkinlikIkonu: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: "Kullanıcı adlarının yanında aktif etkinlik simgesi ve fare üzeri ayrıntı kartı gösterir."
    },
    ESesGosterge: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: "Seste olan kullanıcıların adının yanında ses simgesi ve katılımcı listesi ipucu çizer."
    },
    ESesKisiHafizasi: {
        tier: 2,
        tags: ["DOM", "Bellek"],
        reason: "Kişiye özel ses seviyesi tercihlerini saklar ve sese girildiğinde otomatik uygular."
    },
    ESesTakip: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: "Üst çubuktan sesteki arkadaşları listeler; detay kartları yalnızca panel açıldığında çizilir."
    },
    EKullaniciAdi: {
        tier: 2,
        tags: ["DOM"],
        reason: "Sohbette görünen adların yanında ilişki durumuna göre renklendirilmiş @kullanıcı etiketi ekler."
    },
    EPlatformIkon: {
        tier: 2,
        tags: ["DOM"],
        reason: "Kullanıcı adlarının yanında masaüstü, mobil, tarayıcı veya konsol durum simgesi gösterir."
    },
    EGelistirilmisRol: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: "Gelişmiş gradyan/holografik rol stillerini ve rol renklerini sohbet, üye listesi, ses ve etiketlere uygular."
    },
    EGizliKanallar: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: "Erişimin olmayan gizli ve kilitli kanalları listeler; izin dökümü ve canlı ses önizlemesi yalnızca kanal veya tarayıcı açıldığında çalışır."
    },
    EMedyaKaydet: {
        tier: 1,
        tags: ["DOM"],
        reason: "Büyütülmüş resim ve videolara sağ tıkla kaydetme ve masaüstü bağlam menüsü desteği ekler; yalnızca sağ tıklandığında çalışır."
    },
    EPhoenixAraclari: {
        tier: 1,
        tags: ["CPU", "GPU", "Bellek"],
        reason: "Arka plan uyku modu, 144 FPS izole kaydırma, Electron bellek bayrakları, sese katılım koruması, DM/AFK/Spotify düzeltmeleri ve sistem ses ölçeklemesi sunar."
    },
    ESesGunlugu: {
        tier: 2,
        tags: ["CPU", "Bellek", "Disk"],
        reason: "Sesli kanallardaki giriş/çıkış, kamera, yayın, susturma ve troll hareketlerini olay bazlı kaydeder ve sol üst canlı günlüğü sunar."
    },
    EShield: {
        tier: 2,
        tags: ["CPU", "DOM"],
        reason: "Mesajlardaki şüpheli, maskelenmiş veya kısaltılmış bağlantıları yerel kurallarla işaretler."
    },
    ERadar: {
        tier: 2,
        tags: ["CPU", "Bellek"],
        reason: "Arkadaşlık, ses moderasyonu ve zaman aşımı Flux olaylarını dinleyip EInbox'a kaydeder."
    },
    EWatchlist: {
        tier: 2,
        tags: ["CPU", "Bellek"],
        reason: "Takip edilen kişilerin ses, yayın, oyun ve çevrimiçi durum değişikliklerini olay bazlı dinler."
    },
    EProfileHistory: {
        tier: 2,
        tags: ["Bellek", "Disk"],
        reason: "Arkadaşların ad ve profil fotoğrafı değişikliklerini Flux üzerinden yakalayıp kaydeder."
    },
    ERolDegisimleri: {
        tier: 2,
        tags: ["CPU"],
        reason: "Sunucularda sana eklenen veya senden alınan rol olaylarını dinleyip EInbox'a raporlar."
    },
    EMention: {
        tier: 2,
        tags: ["CPU"],
        reason: "Gelen mesajlarda etiket ve belirlediğin anahtar kelimeleri olay bazlı denetler."
    },
    ETemaPaleti: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: "Tema renk değişkenlerini uygular; Dinamik veya Bukalemun modunda sunucu rengine göre güncellenir."
    },
    EVoiceTime: {
        tier: 2,
        tags: ["DOM", "CPU"],
        reason: "Sesli kanaldaki üyelerin yanında ne kadar süredir seste olduklarını gösterir."
    },
    EYayinGorunumu: {
        tier: 2,
        tags: ["DOM", "GPU"],
        reason: "Yayın modu etkinleştirildiğinde DM, kullanıcı adı ve avatarları gizleme katmanı uygular."
    },
    EYayinIzleyiciler: {
        tier: 2,
        tags: ["DOM"],
        reason: "Yalnızca ekran paylaşımı yaparken izleyici sayısını ve küçük profil fotoğraflarını gösterir."
    },
    EKonuZamanDamgasi: {
        tier: 2,
        tags: ["DOM"],
        reason: "Yalnızca zaman damgası oluşturucu penceresi açıkken canlı önizleme günceller."
    },

    // Tier 1 — Çok Düşük
    ELiteMod: {
        tier: 1,
        tags: ["GPU", "CPU"],
        reason: "Ağır görsel efektleri ve animasyonları kapatarak toplam GPU ve CPU tüketimini düşürür."
    },
    EPerformans: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: "Yalnızca bu ekran açıkken canlı FPS/RAM/DOM ölçer; kapatıldığında sıfır arka plan yükü bırakır."
    },
    EGuncelleme: {
        tier: 1,
        tags: ["Ağ/IPC"],
        reason: "Yalnızca başlangıçta (saatte en fazla 1 kez) veya elle basıldığında GitHub sürüm kontrolü yapar."
    },
    EBackup: {
        tier: 1,
        tags: ["Disk"],
        reason: "Yalnızca manuel yedek alma veya geri yükleme işlemi sırasında çalışır."
    },
    EBirlesikArama: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca Birleşik Arama görünümü açıkken yerel kayıtları filtreler."
    },
    EEtkinlikPaylas: {
        tier: 1,
        tags: ["DOM"],
        reason: "Sol alt ses düğmelerinin yanına tek bir etkinlik paylaşım düğmesi ekler."
    },
    EGonderim: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca mesaj gönderme anında hedef sohbet ve toplu etiket onayı kontrolü yapar."
    },
    EIzinOnizleme: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca kanal rol izinleri düzenlenirken üye erişim farkını hesaplar."
    },
    EKisiNotlari: {
        tier: 1,
        tags: ["Disk"],
        reason: "Yalnızca kullanıcı profili açıldığında cihazda saklanan özel notu okur/yazar."
    },
    EKullaniciOzeti: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca Kullanıcı Özeti sekmesinde sorgulama yapıldığında istatistik derler."
    },
    ESablon: {
        tier: 1,
        tags: ["DOM"],
        reason: "Yalnızca şablon seçici açıldığında mesaj taslağına metin ekler."
    },
    ESensitive: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca mesaj göndermeden önce TC, IBAN, kart ve parola deseni denetler."
    },
    ESohbetDallari: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: "Yalnızca bir mesajın yanıt ağacı açıldığında zinciri oluşturur."
    },
    ESunucuBotlari: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: "Yalnızca Sunucudaki Botlar penceresi açıldığında botları listeler."
    },
    ESunucuHaritasi: {
        tier: 1,
        tags: ["CPU", "DOM"],
        reason: "Yalnızca Sunucu Haritası açıldığında erişilebilir kanalları kategorilere ayırır."
    },
    ETurkish: {
        tier: 1,
        tags: ["CPU"],
        reason: "Yalnızca mesaj gönderme anında Türkçe karakter düzeltmesi uygular."
    },
    EUndo: {
        tier: 1,
        tags: ["DOM"],
        reason: "Yalnızca mesaj gönderildiğinde kısa süreli geri alma çubuğu gösterir."
    }
};

function inferProfile(plugin: Plugin): ResourceProfile {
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
    if (fluxCount >= 3) tags.push("Bellek");
    if (tags.length === 0) tags.push("CPU");

    const parts: string[] = [];
    if (patchCount > 0) parts.push(`${patchCount} kod yaması`);
    if (fluxCount > 0) parts.push(`${fluxCount} Flux olay dinleyicisi`);
    if (hasDecorations) parts.push("mesaj/üye arayüz katmanı");
    if (hasStyle) parts.push("özel stil");

    const reason = parts.length > 0
        ? `Otomatik analiz: ${parts.join(", ")} içerir.`
        : "Otomatik analiz: yalnızca çağrıldığında çalışan hafif eklenti.";

    return { tier, tags, reason };
}

function getPluginProfile(plugin: Plugin): ResourceProfile {
    return RESOURCE_PROFILES[plugin.name] ?? inferProfile(plugin);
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

function fpsLabel(fps: number | null): string {
    if (fps == null) return "Ölçülüyor…";
    if (fps >= 55) return "Akıcı kare hızı";
    if (fps >= 35) return "Orta kare hızı";
    return "Düşük kare hızı";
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
}

function TelemetryStrip({
    enabledCount,
    totalCount,
    activeHeavyCount,
    configurableCount
}: TelemetryStripProps) {
    const telemetry = useLiveTelemetry();

    return (
        <section className={cl("telemetry-grid")} aria-label="Canlı istemci telemetrisi">
            <div className={cl("stat-card", `tone-${fpsTone(telemetry.fps)}`)}>
                <span className={cl("stat-label")}>Canlı FPS</span>
                <div className={cl("stat-value")}>
                    {telemetry.fps != null ? `${telemetry.fps} FPS` : "…"}
                </div>
                <span className={cl("stat-sub")}>{fpsLabel(telemetry.fps)}</span>
            </div>

            <div className={cl("stat-card", `tone-${ramTone(telemetry.heapPercent)}`)}>
                <span className={cl("stat-label")}>JS Bellek (RAM)</span>
                <div className={cl("stat-value")}>
                    {telemetry.usedHeapMb != null
                        ? `${telemetry.usedHeapMb} MB`
                        : "Desteklenmiyor"}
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
                            {telemetry.limitHeapMb} MB sınırının %{telemetry.heapPercent}’i
                        </span>
                    </>
                ) : (
                    <span className={cl("stat-sub")}>Tarayıcı bellek API’si kapalı</span>
                )}
            </div>

            <div className={cl("stat-card")}>
                <span className={cl("stat-label")}>DOM Düğümü</span>
                <div className={cl("stat-value")}>
                    {telemetry.domNodes.toLocaleString("tr-TR")}
                </div>
                <span className={cl("stat-sub")}>
                    {telemetry.videoCount > 0
                        ? `${telemetry.videoCount} <video> (${telemetry.playingVideoCount} oynuyor)`
                        : "Aktif <video> öğesi yok"}
                </span>
            </div>

            <div className={cl("stat-card")}>
                <span className={cl("stat-label")}>Aktif Eklenti Sayısı</span>
                <div className={cl("stat-value")}>
                    {enabledCount} / {totalCount}
                </div>
                <span className={cl("stat-sub")}>
                    {activeHeavyCount} yüksek/orta · {configurableCount} ayarlanabilir
                </span>
            </div>
        </section>
    );
}

export function PerfView() {
    useSettings(SETTINGS_PATHS);

    const [query, setQuery] = useState("");
    const [sortMode, setSortMode] = useState<SortMode>("impact");
    const [filterMode, setFilterMode] = useState<FilterMode>("all");
    const [restartPlugins, setRestartPlugins] = useState<string[]>([]);

    const markRestartNeeded = useCallback((pluginName: string) => {
        setRestartPlugins(prev => (prev.includes(pluginName) ? prev : [...prev, pluginName]));
        showToast({
            text: `${pluginName} için değişikliklerin uygulanması adına yeniden başlatma gerekir.`,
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
                    text: `${plugin.name} bağımlılıkları başlatılamadı: ${failures.join(", ")}`,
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
                text: `${plugin.name} ${wasEnabled ? "kapatılırken" : "açılırken"} hata oluştu.`,
                variant: "critical",
                position: "bottom"
            });
            return;
        }

        pluginSettings.enabled = !wasEnabled;
        showToast({
            text: `${plugin.name} ${wasEnabled ? "kapatıldı" : "etkinleştirildi"}.`,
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
                text: `${restored} temel Ewog arayüz eklentisi geri yüklendi.`,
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
        profile: getPluginProfile(plugin),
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
    const liteModPlugin = plugins.ELiteMod as Plugin | undefined;
    const liteModEnabled = liteModPlugin ? isPluginEnabled("ELiteMod") : false;

    const normalizedQuery = query.trim().toLocaleLowerCase("tr");
    const visibleEntries = allUserEntries
        .filter(entry => {
            if (filterMode === "active" && !entry.enabled) return false;
            if (filterMode === "heavy" && entry.profile.tier < 3) return false;
            if (filterMode === "configurable" && !entry.hasSettings) return false;

            if (!normalizedQuery) return true;
            const haystack = [
                entry.plugin.name,
                entry.plugin.description,
                entry.profile.reason,
                TIER_META[entry.profile.tier].label,
                ...entry.profile.tags
            ].join(" ").toLocaleLowerCase("tr");
            return haystack.includes(normalizedQuery);
        })
        .sort((a, b) => {
            if (sortMode === "impact") {
                if (b.profile.tier !== a.profile.tier) return b.profile.tier - a.profile.tier;
                if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
                return a.plugin.name.localeCompare(b.plugin.name, "tr");
            }
            if (sortMode === "active") {
                if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
                if (b.profile.tier !== a.profile.tier) return b.profile.tier - a.profile.tier;
                return a.plugin.name.localeCompare(b.plugin.name, "tr");
            }
            return a.plugin.name.localeCompare(b.plugin.name, "tr");
        });

    const subtitle = `${enabledCount}/${totalCount} eklenti aktif · ${activeHeavyCount} yüksek/orta tüketimli`;

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="⚡"
                color="#14b8a6"
                title="Performans ve Kaynaklar"
                subtitle={subtitle}
            >
                {liteModPlugin ? (
                    <div className={cl("lite-pill", { active: liteModEnabled })}>
                        <span className={cl("lite-dot")} />
                        <span>ELiteMod: {liteModEnabled ? "Aktif" : "Kapalı"}</span>
                        <Button
                            size="small"
                            variant={liteModEnabled ? "secondary" : "primary"}
                            onClick={() => togglePlugin(liteModPlugin)}
                        >
                            {liteModEnabled ? "Kapat" : "Aç"}
                        </Button>
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => openSettingsFor(liteModPlugin)}
                        >
                            Ayarlar
                        </Button>
                    </div>
                ) : null}
            </PaneHeader>

            <div className={cl("content")}>
                {restartPlugins.length > 0 ? (
                    <div className={cl("restart-banner")} role="status">
                        <div className={cl("restart-copy")}>
                            <strong>Yeniden başlatma gerekiyor</strong>
                            <span>
                                {restartPlugins.join(", ")} değişikliğinin uygulanması için Ewog yeniden başlatılmalıdır.
                            </span>
                        </div>
                        <Button size="small" variant="primary" onClick={() => location.reload()}>
                            Şimdi Yeniden Başlat
                        </Button>
                    </div>
                ) : null}

                {disabledCoreUiPlugins.length > 0 ? (
                    <div className={cl("restart-banner")} role="alert">
                        <div className={cl("restart-copy")}>
                            <strong>Temel Ewog arayüz eklentileri kapalı</strong>
                            <span>
                                {disabledCoreUiPlugins.join(", ")} kapalı olduğu için Ewog arayüzü eksik görünebilir.
                            </span>
                        </div>
                        <Button size="small" variant="primary" onClick={restoreCoreUiPlugins}>
                            Tek Tıkla Geri Yükle
                        </Button>
                    </div>
                ) : null}

                <TelemetryStrip
                    enabledCount={enabledCount}
                    totalCount={totalCount}
                    activeHeavyCount={activeHeavyCount}
                    configurableCount={configurableCount}
                />

                {liteModPlugin && !liteModEnabled ? (
                    <div className={cl("lite-tip")}>
                        <div className={cl("lite-tip-left")}>
                            <span className={cl("lite-tip-icon")}><BoltIcon /></span>
                            <div>
                                <strong>Daha düşük kaynak tüketimi ister misin?</strong>
                                <p>
                                    ELiteMod ile ağır animasyonları ve görsel efektleri tek tıkla kısıp FPS’i artırabilirsin.
                                </p>
                            </div>
                        </div>
                        <div className={cl("lite-tip-actions")}>
                            <Button size="small" variant="primary" onClick={() => togglePlugin(liteModPlugin)}>
                                ELiteMod’u Aç
                            </Button>
                            <Button size="small" variant="secondary" onClick={() => openSettingsFor(liteModPlugin)}>
                                ELiteMod Ayarları
                            </Button>
                        </div>
                    </div>
                ) : null}

                <section className={cl("controls")} aria-label="Eklenti filtre ve sıralama">
                    <div className={cl("controls-top")}>
                        <div className={cl("search-wrap")}>
                            <TextInput
                                value={query}
                                onChange={setQuery}
                                placeholder="Eklenti ara… (ad, GPU, CPU, açıklama)"
                                aria-label="Eklenti ara"
                            />
                        </div>
                        <label className={cl("sort-wrap")}>
                            <span>Sırala</span>
                            <select
                                className={cl("sort-select")}
                                value={sortMode}
                                onChange={e => setSortMode(e.target.value as SortMode)}
                            >
                                <option value="impact">Kaynak Tüketimi (Yüksek → Düşük)</option>
                                <option value="active">Aktif Önce</option>
                                <option value="name">İsim (A-Z)</option>
                            </select>
                        </label>
                    </div>

                    <div className={cl("chips")} role="group" aria-label="Eklenti filtresi">
                        <Clickable
                            className={cl("chip", { selected: filterMode === "all" })}
                            onClick={() => setFilterMode("all")}
                        >
                            Tümü <span className={cl("chip-count")}>{totalCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "active" })}
                            onClick={() => setFilterMode("active")}
                        >
                            Aktif <span className={cl("chip-count")}>{enabledCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "heavy" })}
                            onClick={() => setFilterMode("heavy")}
                        >
                            Yüksek / Orta Tüketim <span className={cl("chip-count")}>{heavyCount}</span>
                        </Clickable>
                        <Clickable
                            className={cl("chip", { selected: filterMode === "configurable" })}
                            onClick={() => setFilterMode("configurable")}
                        >
                            Ayarlanabilir <span className={cl("chip-count")}>{configurableCount}</span>
                        </Clickable>
                    </div>
                </section>

                <div className={cl("list-meta")}>
                    <span>{visibleEntries.length} eklenti gösteriliyor</span>
                    <span>Ölçüm yalnızca bu sekme açıkken çalışır — kapalıyken sıfır yük.</span>
                </div>

                {visibleEntries.length === 0 ? (
                    <div className={cl("empty")}>
                        Araman veya seçili filtrelere uyan Ewog eklentisi bulunamadı.
                    </div>
                ) : (
                    <div className={cl("list")}>
                        {visibleEntries.map(entry => {
                            const { plugin, profile, enabled, required, hasSettings, patchCount, requiresRestart } = entry;
                            const tierInfo = TIER_META[profile.tier];
                            const pendingRestart = restartPlugins.includes(plugin.name);

                            return (
                                <article
                                    key={plugin.name}
                                    className={cl("row", { inactive: !enabled })}
                                >
                                    <div className={cl("row-main")}>
                                        <div className={cl("row-head")}>
                                            <h3 className={cl("plugin-name")}>{plugin.name}</h3>
                                            <span className={cl("state-badge", { active: enabled })}>
                                                {enabled ? "Aktif" : "Kapalı"}
                                            </span>
                                            {isProtectedEwogPlugin(plugin.name) ? (
                                                <span className={cl("meta-badge")}>Temel Ewog</span>
                                            ) : null}
                                            {required ? (
                                                <span className={cl("meta-badge")}>Bağımlılık</span>
                                            ) : null}
                                            {patchCount > 0 ? (
                                                <span className={cl("meta-badge")}>
                                                    {patchCount} yama
                                                </span>
                                            ) : null}
                                            {hasSettings ? (
                                                <span className={cl("meta-badge", "meta-customizable")}>
                                                    Ayarlanabilir
                                                </span>
                                            ) : null}
                                            {pendingRestart ? (
                                                <span className={cl("meta-badge", "meta-restart")}>
                                                    Yeniden başlatma gerekir
                                                </span>
                                            ) : null}
                                        </div>

                                        <p className={cl("reason")}>{profile.reason}</p>

                                        <div className={cl("footprint-bar")}>
                                            <div
                                                className={cl("meter", `tier-${tierInfo.key}`)}
                                                title={`Etki seviyesi: ${tierInfo.label}`}
                                                aria-label={`Etki seviyesi: ${tierInfo.label}`}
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
                                                        {tag}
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
                                                <span>Ayarlar</span>
                                            </span>
                                        </Button>
                                        <div
                                            className={cl("switch-wrap")}
                                            title={
                                                required
                                                    ? "Diğer aktif eklentiler tarafından gerekli"
                                                    : requiresRestart
                                                        ? "Aç/kapat sonrası yeniden başlatma gerekir"
                                                        : enabled
                                                            ? "Eklentiyi kapat"
                                                            : "Eklentiyi aç"
                                            }
                                        >
                                            <Switch
                                                checked={enabled}
                                                disabled={required}
                                                onChange={() => togglePlugin(plugin)}
                                                aria-label={`${plugin.name} eklentisini aç veya kapat`}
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
