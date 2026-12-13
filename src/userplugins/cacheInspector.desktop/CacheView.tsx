import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { clearSecurityLog } from "@userplugins/accountGuard/store";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { clearReports } from "@userplugins/reportsHub/store";
import { clearAllThreads, flushVoiceLogs } from "@userplugins/voiceActivityLog/store";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import type { PluginNative } from "@utils/types";
import { Alerts, React, showToast, Tooltip, useCallback, useEffect, useRef, useState } from "@webpack/common";

import type { DiskFolderId, DiskFolderStat, OpenableDiskFolderId } from "./native";

const cl = classNameFactory("vc-ecache-");
const logger = new Logger("CacheInspector", "#14b8a6");
const textEncoder = new TextEncoder();
const reportsArchiveStore = proxyLazy(() => DataStore.createStore("EInboxArchive", "reports"));

const PROTECTED_KEY_PATTERN = /pin|token|secret|auth|cred|identity|password|encrypt|private|vault|key/i;

type BucketId =
    | "ReportsHub"
    | "VoiceActivityLog"
    | "MessageLogger"
    | "MessageBookmarks"
    | "MessageReminders"
    | "CustomSounds"
    | "CustomBackground"
    | "ProfileHistory"
    | "DailySummary"
    | "MediaAlbum"
    | "AccountGuard"
    | "QuickStatusPresets"
    | "Other";

interface BucketDefinition {
    id: BucketId;
    labelEn: string;
    labelTr: string;
    color: string;
    clearable: boolean;
    hintEn?: string;
    hintTr?: string;
}

const BUCKET_DEFS: Record<BucketId, BucketDefinition> = {
    ReportsHub: {
        id: "ReportsHub",
        labelEn: "ReportsHub",
        labelTr: "Rapor Merkezi (ReportsHub)",
        color: "#9214c4",
        clearable: true,
        hintEn: "Clears unstarred reports only",
        hintTr: "Yalnızca yıldızsız raporları temizler"
    },
    VoiceActivityLog: {
        id: "VoiceActivityLog",
        labelEn: "VoiceActivityLog",
        labelTr: "Ses Etkinlik Günlüğü",
        color: "#14b8a6",
        clearable: true,
        hintEn: "Voice join/leave log cache",
        hintTr: "Ses giriş/çıkış günlük önbelleği"
    },
    MessageLogger: {
        id: "MessageLogger",
        labelEn: "MessageLogger",
        labelTr: "Mesaj Kaydedici",
        color: "#f23f43",
        clearable: true,
        hintEn: "Cached deleted/edited message history",
        hintTr: "Önbelleğe alınan silinen/düzenlenen mesajlar"
    },
    MessageBookmarks: {
        id: "MessageBookmarks",
        labelEn: "MessageBookmarks",
        labelTr: "Mesaj Yer İmleri",
        color: "#5865f2",
        clearable: false,
        hintEn: "Saved user bookmarks",
        hintTr: "Kaydedilmiş yer imlerin"
    },
    MessageReminders: {
        id: "MessageReminders",
        labelEn: "MessageReminders",
        labelTr: "Mesaj Hatırlatıcıları",
        color: "#f0b232",
        clearable: false,
        hintEn: "Scheduled reminders",
        hintTr: "Planlı hatırlatıcıların"
    },
    CustomSounds: {
        id: "CustomSounds",
        labelEn: "CustomSounds",
        labelTr: "Özel Sesler",
        color: "#ec4899",
        clearable: false,
        hintEn: "Custom audio overrides",
        hintTr: "Özel bildirim seslerin"
    },
    CustomBackground: {
        id: "CustomBackground",
        labelEn: "CustomBackground",
        labelTr: "Özel Arka Plan",
        color: "#8b5cf6",
        clearable: false,
        hintEn: "Wallpaper & shader preferences",
        hintTr: "Duvar kağıdı ve efekt ayarların"
    },
    ProfileHistory: {
        id: "ProfileHistory",
        labelEn: "ProfileHistory",
        labelTr: "Profil Geçmişi",
        color: "#1abc9c",
        clearable: true,
        hintEn: "Cached username & avatar snapshots",
        hintTr: "Önbellekteki ad ve avatar geçmişi"
    },
    DailySummary: {
        id: "DailySummary",
        labelEn: "DailySummary",
        labelTr: "Günlük Özet",
        color: "#3b82f6",
        clearable: false,
        hintEn: "Daily activity statistics",
        hintTr: "Günlük etkinlik istatistiklerin"
    },
    MediaAlbum: {
        id: "MediaAlbum",
        labelEn: "MediaAlbum",
        labelTr: "Medya Albümleri",
        color: "#7064b2",
        clearable: false,
        hintEn: "Album index metadata",
        hintTr: "Albüm dizin verileri"
    },
    AccountGuard: {
        id: "AccountGuard",
        labelEn: "AccountGuard",
        labelTr: "Hesap Koruması",
        color: "#23a55a",
        clearable: true,
        hintEn: "Security threat log cache",
        hintTr: "Güvenlik olay günlüğü önbelleği"
    },
    QuickStatusPresets: {
        id: "QuickStatusPresets",
        labelEn: "QuickStatusPresets",
        labelTr: "Hızlı Durum Ön Ayarları",
        color: "#06b6d4",
        clearable: false,
        hintEn: "Saved status presets",
        hintTr: "Kaydedilmiş durum ön ayarların"
    },
    Other: {
        id: "Other",
        labelEn: "Other",
        labelTr: "Diğer",
        color: "#64748b",
        clearable: false,
        hintEn: "Protected settings, keys & misc plugin data",
        hintTr: "Korumalı ayarlar, anahtarlar ve diğer veriler"
    }
};

const BUCKET_ORDER: BucketId[] = [
    "ReportsHub",
    "VoiceActivityLog",
    "MessageLogger",
    "MessageBookmarks",
    "MessageReminders",
    "CustomSounds",
    "CustomBackground",
    "ProfileHistory",
    "DailySummary",
    "MediaAlbum",
    "AccountGuard",
    "QuickStatusPresets",
    "Other"
];

interface PluginStorageBucket {
    id: BucketId;
    bytes: number;
    entryCount: number;
    clearableKeys: IDBValidKey[];
    unstarredReportCount: number;
}

interface QuotaInfo {
    usage: number | null;
    quota: number | null;
    indexedDbUsage: number | null;
    percent: number | null;
}

interface HeapInfo {
    usedBytes: number;
    limitBytes: number;
    percent: number;
}

interface StorageScanState {
    quota: QuotaInfo;
    heap: HeapInfo | null;
    buckets: PluginStorageBucket[];
    totalIdbBytes: number;
    totalIdbEntries: number;
    diskFolders: DiskFolderStat[];
    diskTotalBytes: number;
    diskAvailable: boolean;
    diskError: string | null;
    scannedAt: number | null;
}

interface PerformanceMemoryInfo {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
}

interface PerformanceWithMemory extends Performance {
    memory?: PerformanceMemoryInfo;
}

interface StorageEstimateWithDetails extends StorageEstimate {
    usageDetails?: Record<string, number>;
}

let cachedScanState: StorageScanState | null = null;

export function resetCacheInspectorState(): void {
    cachedScanState = null;
}

function getNative(): PluginNative<typeof import("./native")> | undefined {
    return typeof EwogNative !== "undefined"
        ? EwogNative.pluginHelpers?.CacheInspector as PluginNative<typeof import("./native")> | undefined
        : undefined;
}

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function isProtectedKey(key: string): boolean {
    if (key.startsWith("ELock_") || key.startsWith("EEncrypt_")) return true;
    return PROTECTED_KEY_PATTERN.test(key);
}

function classifyDataStoreKey(rawKey: IDBValidKey): BucketId {
    const key = String(rawKey);
    if (key.startsWith("EInbox_") || key.startsWith("ReportsHub_")) return "ReportsHub";
    if (key.startsWith("ESesGunlugu_") || key.startsWith("VoiceActivityLog_")) return "VoiceActivityLog";
    if (key.startsWith("MessageLogger_") || key.startsWith("EMesajKayit_")) return "MessageLogger";
    if (key.startsWith("MessageBookmarks_")) return "MessageBookmarks";
    if (key.startsWith("MessageReminders_")) return "MessageReminders";
    if (key.startsWith("CustomSounds_")) return "CustomSounds";
    if (key.startsWith("EArkaPlan_") || key.startsWith("CustomBackground_")) return "CustomBackground";
    if (key.startsWith("EProfileHistory_") || key.startsWith("ProfileHistory_")) return "ProfileHistory";
    if (key.startsWith("EDaily_") || key.startsWith("DailySummary_")) return "DailySummary";
    if (key.startsWith("MediaAlbum_") || key.startsWith("EAlbum_") || key.startsWith("EMedyaAlbum_")) return "MediaAlbum";
    if (key.startsWith("AccountGuard_")) return "AccountGuard";
    if (key.startsWith("QuickStatusPresets_")) return "QuickStatusPresets";
    return "Other";
}

function estimateValueBytes(value: unknown, seen = new WeakSet<object>(), depth = 0): number {
    if (value === null || value === undefined) return 4;
    if (typeof value === "boolean") return 4;
    if (typeof value === "number") return 8;
    if (typeof value === "bigint") return String(value).length * 2;
    if (typeof value === "string") return textEncoder.encode(value).byteLength;
    if (typeof value !== "object") return 8;

    if (value instanceof Blob) return value.size;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (value instanceof Date) return 8;
    if (value instanceof RegExp) return value.source.length + value.flags.length + 4;

    if (depth >= 16 || seen.has(value)) return 8;
    seen.add(value);

    let total = 0;
    if (Array.isArray(value)) {
        total += 4;
        for (let i = 0; i < value.length; i++) {
            total += estimateValueBytes(value[i], seen, depth + 1) + 2;
        }
        return total;
    }

    if (value instanceof Map) {
        total += 8;
        for (const [k, v] of value.entries()) {
            total += estimateValueBytes(k, seen, depth + 1) + estimateValueBytes(v, seen, depth + 1) + 4;
        }
        return total;
    }

    if (value instanceof Set) {
        total += 8;
        for (const entry of value.values()) {
            total += estimateValueBytes(entry, seen, depth + 1) + 2;
        }
        return total;
    }

    total += 4;
    const record = value as Record<string, unknown>;
    for (const [propKey, propVal] of Object.entries(record)) {
        total += textEncoder.encode(propKey).byteLength + estimateValueBytes(propVal, seen, depth + 1) + 4;
    }
    return total;
}

function estimateEntryBytes(key: IDBValidKey, value: unknown): number {
    return textEncoder.encode(String(key)).byteLength + estimateValueBytes(value);
}

function readHeapInfo(): HeapInfo | null {
    const perf = performance as PerformanceWithMemory;
    const mem = perf.memory;
    if (!mem || mem.jsHeapSizeLimit <= 0) return null;
    const percent = Math.min(100, Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100));
    return {
        usedBytes: mem.usedJSHeapSize,
        limitBytes: mem.jsHeapSizeLimit,
        percent
    };
}

async function readQuotaInfo(): Promise<QuotaInfo> {
    if (!navigator.storage || typeof navigator.storage.estimate !== "function") {
        return { usage: null, quota: null, indexedDbUsage: null, percent: null };
    }
    try {
        const estimate = await navigator.storage.estimate() as StorageEstimateWithDetails;
        const usage = typeof estimate.usage === "number" ? estimate.usage : null;
        const quota = typeof estimate.quota === "number" ? estimate.quota : null;
        const rawIdb = estimate.usageDetails?.indexedDB;
        const indexedDbUsage = typeof rawIdb === "number" ? rawIdb : null;
        const percent = usage !== null && quota !== null && quota > 0
            ? Math.min(100, Number(((usage / quota) * 100).toFixed(2)))
            : null;
        return { usage, quota, indexedDbUsage, percent };
    } catch {
        return { usage: null, quota: null, indexedDbUsage: null, percent: null };
    }
}

function isStarredReportValue(value: unknown): boolean {
    if (!value || typeof value !== "object") return false;
    return "starred" in value && (value as { starred?: unknown; }).starred === true;
}

async function scanIndexedDbBuckets(): Promise<{
    buckets: PluginStorageBucket[];
    totalBytes: number;
    totalEntries: number;
}> {
    const map = new Map<BucketId, PluginStorageBucket>();
    for (const id of BUCKET_ORDER) {
        map.set(id, {
            id,
            bytes: 0,
            entryCount: 0,
            clearableKeys: [],
            unstarredReportCount: 0
        });
    }

    const [defaultEntries, archiveEntries] = await Promise.all([
        DataStore.entries<IDBValidKey, unknown>().catch(error => {
            logger.warn("Failed to read default DataStore entries.", error);
            return [] as [IDBValidKey, unknown][];
        }),
        DataStore.entries<IDBValidKey, unknown>(reportsArchiveStore).catch(error => {
            logger.warn("Failed to read EInboxArchive entries.", error);
            return [] as [IDBValidKey, unknown][];
        })
    ]);

    for (const [key, value] of defaultEntries) {
        const bucketId = classifyDataStoreKey(key);
        const bucket = map.get(bucketId);
        if (!bucket) continue;

        const size = estimateEntryBytes(key, value);
        bucket.bytes += size;
        bucket.entryCount += 1;

        const def = BUCKET_DEFS[bucketId];
        const keyStr = String(key);
        if (def.clearable && bucketId !== "ReportsHub" && !isProtectedKey(keyStr)) {
            bucket.clearableKeys.push(key);
        }
    }

    const reportsBucket = map.get("ReportsHub");
    if (reportsBucket) {
        for (const [key, value] of archiveEntries) {
            const keyStr = String(key);
            reportsBucket.bytes += estimateEntryBytes(key, value);
            reportsBucket.entryCount += 1;
            if (keyStr.startsWith("report:") && !isStarredReportValue(value)) {
                reportsBucket.unstarredReportCount += 1;
            }
        }
    }

    const buckets = [...map.values()].sort(
        (a, b) => b.bytes - a.bytes || b.entryCount - a.entryCount || a.id.localeCompare(b.id)
    );
    const totalBytes = buckets.reduce((sum, bucket) => sum + bucket.bytes, 0);
    const totalEntries = buckets.reduce((sum, bucket) => sum + bucket.entryCount, 0);

    return { buckets, totalBytes, totalEntries };
}

function getDiskFolderMeta(id: DiskFolderId, lang: EwogLanguage): { title: string; subtitle: string; } {
    switch (id) {
        case "pictures":
            return {
                title: t("Screenshots (Pictures/Ewog)", "Ekran Görüntüleri (Pictures/Ewog)", lang),
                subtitle: t("Captured screenshots saved by ScreenRecorder", "ScreenRecorder ile kaydedilen ekran görüntüleri", lang)
            };
        case "videos":
            return {
                title: t("Recordings (Videos/Ewog)", "Kayıtlar (Videos/Ewog)", lang),
                subtitle: t("Screen recordings saved by ScreenRecorder", "ScreenRecorder ile kaydedilen ekran videoları", lang)
            };
        case "ewogConfig":
            return {
                title: t("Ewog Config", "Ewog Yapılandırması", lang),
                subtitle: t("Local Ewog configuration and theme files", "Yerel Ewog ayarları ve tema dosyaları", lang)
            };
        case "electronCache":
            return {
                title: t("Chromium Cache", "Chromium Önbelleği", lang),
                subtitle: t("Cache, Code Cache, and GPUCache inside userData", "userData altındaki Cache, Code Cache ve GPUCache", lang)
            };
    }
}

function isOpenableFolder(id: DiskFolderId): id is OpenableDiskFolderId {
    return id === "pictures" || id === "videos" || id === "ewogConfig";
}

function canClearBucket(bucket: PluginStorageBucket): boolean {
    const def = BUCKET_DEFS[bucket.id];
    if (!def.clearable) return false;
    if (bucket.id === "ReportsHub") return bucket.unstarredReportCount > 0;
    return bucket.clearableKeys.length > 0 && bucket.bytes > 0;
}

function CacheViewInner() {
    const lang = useEwogLanguage();
    const [scanState, setScanState] = useState<StorageScanState>(() => cachedScanState ?? {
        quota: { usage: null, quota: null, indexedDbUsage: null, percent: null },
        heap: readHeapInfo(),
        buckets: [],
        totalIdbBytes: 0,
        totalIdbEntries: 0,
        diskFolders: [],
        diskTotalBytes: 0,
        diskAvailable: Boolean(getNative()),
        diskError: null,
        scannedAt: null
    });
    const [scanning, setScanning] = useState(false);
    const [clearingBucket, setClearingBucket] = useState<BucketId | null>(null);
    const [clearingDiskCache, setClearingDiskCache] = useState(false);

    const mountedRef = useRef(true);
    const scanSeqRef = useRef(0);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const runScan = useCallback(async () => {
        const seq = ++scanSeqRef.current;
        setScanning(true);
        try {
            const native = getNative();
            const [quota, idb, diskRes] = await Promise.all([
                readQuotaInfo(),
                scanIndexedDbBuckets(),
                native
                    ? native.scanDiskFolders().catch(() => ({
                        ok: false,
                        folders: [] as DiskFolderStat[],
                        totalBytes: 0,
                        error: "Could not scan local disk folders."
                    }))
                    : Promise.resolve(null)
            ]);

            if (!mountedRef.current || seq !== scanSeqRef.current) return;

            const nextState: StorageScanState = {
                quota,
                heap: readHeapInfo(),
                buckets: idb.buckets,
                totalIdbBytes: idb.totalBytes,
                totalIdbEntries: idb.totalEntries,
                diskFolders: diskRes?.ok ? diskRes.folders : [],
                diskTotalBytes: diskRes?.ok ? diskRes.totalBytes : 0,
                diskAvailable: Boolean(native),
                diskError: diskRes && !diskRes.ok ? (diskRes.error ?? "Disk scan failed.") : null,
                scannedAt: Date.now()
            };

            cachedScanState = nextState;
            setScanState(nextState);
        } catch (error) {
            logger.warn("Storage scan failed.", error);
        } finally {
            if (mountedRef.current && seq === scanSeqRef.current) {
                setScanning(false);
            }
        }
    }, []);

    useEffect(() => {
        void runScan();
    }, [runScan]);

    const handleClearBucket = useCallback((bucket: PluginStorageBucket) => {
        const def = BUCKET_DEFS[bucket.id];
        if (!canClearBucket(bucket)) return;
        const label = t(def.labelEn, def.labelTr, lang);

        const body = bucket.id === "ReportsHub"
            ? t(
                `Delete ${bucket.unstarredReportCount} unstarred reports from ReportsHub? Starred reports will be preserved.`,
                `ReportsHub içindeki ${bucket.unstarredReportCount} yıldızsız rapor silinsin mi? Yıldızlı raporlar korunur.`,
                lang
            )
            : t(
                `Clear ${formatBytes(bucket.bytes)} of cached data for ${label}? Protected credentials and PINs are never touched.`,
                `${label} için ${formatBytes(bucket.bytes)} önbellek verisi temizlensin mi? Korumalı kimlik bilgileri ve PIN kayıtlarına dokunulmaz.`,
                lang
            );

        Alerts.show({
            title: t(`Clear ${label}?`, `${label} temizlensin mi?`, lang),
            body,
            confirmText: t("Clear", "Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                void (async () => {
                    setClearingBucket(bucket.id);
                    try {
                        if (bucket.id === "ReportsHub") {
                            await clearReports(null);
                        } else if (bucket.id === "VoiceActivityLog") {
                            clearAllThreads();
                            await flushVoiceLogs();
                            if (bucket.clearableKeys.length > 0) {
                                await DataStore.delMany(bucket.clearableKeys);
                            }
                        } else if (bucket.id === "AccountGuard") {
                            await clearSecurityLog();
                            if (bucket.clearableKeys.length > 0) {
                                await DataStore.delMany(bucket.clearableKeys);
                            }
                        } else {
                            const safeKeys = bucket.clearableKeys.filter(key => !isProtectedKey(String(key)));
                            if (safeKeys.length > 0) {
                                await DataStore.delMany(safeKeys);
                            }
                        }

                        showToast({
                            text: t(`${label} cache cleared.`, `${label} önbelleği temizlendi.`, lang),
                            variant: "success"
                        });
                        await runScan();
                    } catch (error) {
                        logger.warn(`Failed to clear ${bucket.id} cache.`, error);
                        showToast({
                            text: t(`Could not clear ${label} cache.`, `${label} önbelleği temizlenemedi.`, lang),
                            variant: "critical"
                        });
                    } finally {
                        if (mountedRef.current) setClearingBucket(null);
                    }
                })();
            }
        });
    }, [lang, runScan]);

    const handleOpenDiskFolder = useCallback((folderId: OpenableDiskFolderId) => {
        const native = getNative();
        if (!native) return;
        void native.openDiskFolder(folderId).then(res => {
            if (!res.ok) {
                showToast({
                    text: res.error ?? t("Could not open folder.", "Klasör açılamadı.", lang),
                    variant: "critical"
                });
            }
        }).catch(() => {
            showToast({
                text: t("Could not open folder.", "Klasör açılamadı.", lang),
                variant: "critical"
            });
        });
    }, [lang]);

    const handleClearElectronCache = useCallback((folder: DiskFolderStat) => {
        const native = getNative();
        if (!native) return;

        Alerts.show({
            title: t("Clear Chromium Cache?", "Chromium Önbelleği Temizlensin mi?", lang),
            body: t(
                `Remove cached files inside Cache, Code Cache, and GPUCache (${formatBytes(folder.bytes)})? Files currently locked by Discord are skipped safely, and your login session is not affected.`,
                `Cache, Code Cache ve GPUCache içindeki önbellek dosyaları (${formatBytes(folder.bytes)}) silinsin mi? Discord tarafından kullanılan kilitli dosyalar güvenle atlanır ve oturumun etkilenmez.`,
                lang
            ),
            confirmText: t("Clear Cache", "Önbelleği Temizle", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: () => {
                void (async () => {
                    setClearingDiskCache(true);
                    try {
                        const res = await native.clearElectronCache();
                        if (!res.ok) {
                            showToast({
                                text: res.error ?? t("Could not clear Chromium cache.", "Chromium önbelleği temizlenemedi.", lang),
                                variant: "critical"
                            });
                            return;
                        }
                        showToast({
                            text: t(
                                `Cleared ${res.deletedFiles} files (${formatBytes(res.freedBytes)} freed).`,
                                `${res.deletedFiles} dosya temizlendi (${formatBytes(res.freedBytes)} yer açıldı).`,
                                lang
                            ),
                            variant: "success"
                        });
                        await runScan();
                    } catch {
                        showToast({
                            text: t("Could not clear Chromium cache.", "Chromium önbelleği temizlenemedi.", lang),
                            variant: "critical"
                        });
                    } finally {
                        if (mountedRef.current) setClearingDiskCache(false);
                    }
                })();
            }
        });
    }, [lang, runScan]);

    const nonEmptyBuckets = scanState.buckets.filter(bucket => bucket.bytes > 0);
    const totalDiskFiles = scanState.diskFolders.reduce((sum, folder) => sum + folder.fileCount, 0);
    const headerSubtitle = scanState.scannedAt
        ? t(
            `IndexedDB ${formatBytes(scanState.totalIdbBytes)} · Disk ${formatBytes(scanState.diskTotalBytes)}`,
            `IndexedDB ${formatBytes(scanState.totalIdbBytes)} · Disk ${formatBytes(scanState.diskTotalBytes)}`,
            lang
        )
        : t("Scanning storage and cache folders...", "Depolama ve önbellek klasörleri taranıyor...", lang);

    const quotaToneClass = scanState.quota.percent !== null && scanState.quota.percent >= 80
        ? "danger"
        : scanState.quota.percent !== null && scanState.quota.percent >= 50
            ? "warn"
            : "";

    const heapToneClass = scanState.heap && scanState.heap.percent >= 80
        ? "danger"
        : scanState.heap && scanState.heap.percent >= 60
            ? "warn"
            : "";

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="💾"
                color="#14b8a6"
                title={t("Storage & Cache", "Depolama ve Önbellek", lang)}
                subtitle={headerSubtitle}
            >
                <Button
                    variant="secondary"
                    size="small"
                    disabled={scanning}
                    onClick={() => void runScan()}
                >
                    {scanning
                        ? t("Scanning...", "Taranıyor...", lang)
                        : t("Refresh Scan", "Taramayı Yenile", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("content")}>
                <div className={cl("summary-grid")}>
                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {t("Browser Storage Quota", "Tarayıcı Depolama Kotası", lang)}
                        </span>
                        <span className={cl("stat-value")}>
                            {scanState.quota.usage !== null ? formatBytes(scanState.quota.usage) : t("Unavailable", "Kullanılamıyor", lang)}
                        </span>
                        {scanState.quota.percent !== null ? (
                            <div className={cl("mini-bar")}>
                                <div
                                    className={cl("mini-bar-fill", quotaToneClass || undefined)}
                                    style={{ width: `${Math.max(2, scanState.quota.percent)}%` }}
                                />
                            </div>
                        ) : null}
                        <span className={cl("stat-sub")}>
                            {scanState.quota.quota !== null
                                ? t(
                                    `${scanState.quota.percent ?? 0}% of ${formatBytes(scanState.quota.quota)} quota`,
                                    `${formatBytes(scanState.quota.quota)} kotanın %${scanState.quota.percent ?? 0}'i`,
                                    lang
                                )
                                : t("Quota estimate not exposed", "Kota tahmini desteklenmiyor", lang)}
                        </span>
                    </div>

                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {t("Ewog IndexedDB Data", "Ewog IndexedDB Verisi", lang)}
                        </span>
                        <span className={cl("stat-value")}>{formatBytes(scanState.totalIdbBytes)}</span>
                        <span className={cl("stat-sub")}>
                            {scanState.quota.indexedDbUsage !== null
                                ? t(
                                    `${scanState.totalIdbEntries} entries · Origin IDB ${formatBytes(scanState.quota.indexedDbUsage)}`,
                                    `${scanState.totalIdbEntries} kayıt · Toplam IDB ${formatBytes(scanState.quota.indexedDbUsage)}`,
                                    lang
                                )
                                : t(
                                    `${scanState.totalIdbEntries} stored entries`,
                                    `${scanState.totalIdbEntries} kayıtlı öğe`,
                                    lang
                                )}
                        </span>
                    </div>

                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {t("Local Disk Folders", "Yerel Disk Klasörleri", lang)}
                        </span>
                        <span className={cl("stat-value")}>
                            {scanState.diskAvailable ? formatBytes(scanState.diskTotalBytes) : t("Desktop Only", "Yalnızca Masaüstü", lang)}
                        </span>
                        <span className={cl("stat-sub")}>
                            {scanState.diskAvailable
                                ? t(
                                    `${totalDiskFiles} files across ${scanState.diskFolders.length} locations`,
                                    `${scanState.diskFolders.length} konumda ${totalDiskFiles} dosya`,
                                    lang
                                )
                                : t("Native helper unavailable", "Yerel yardımcı kullanılamıyor", lang)}
                        </span>
                    </div>

                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {t("JS Heap Memory", "JS Yığın Belleği", lang)}
                        </span>
                        <span className={cl("stat-value")}>
                            {scanState.heap ? formatBytes(scanState.heap.usedBytes) : t("N/A", "Yok", lang)}
                        </span>
                        {scanState.heap ? (
                            <div className={cl("mini-bar")}>
                                <div
                                    className={cl("mini-bar-fill", heapToneClass || undefined)}
                                    style={{ width: `${Math.max(2, scanState.heap.percent)}%` }}
                                />
                            </div>
                        ) : null}
                        <span className={cl("stat-sub")}>
                            {scanState.heap
                                ? t(
                                    `${scanState.heap.percent}% of ${formatBytes(scanState.heap.limitBytes)} limit`,
                                    `${formatBytes(scanState.heap.limitBytes)} sınırının %${scanState.heap.percent}'i`,
                                    lang
                                )
                                : t("Memory API not available", "Bellek API'si kullanılamıyor", lang)}
                        </span>
                    </div>
                </div>

                <section className={cl("section")}>
                    <div className={cl("section-head")}>
                        <div>
                            <h3 className={cl("section-title")}>
                                {t("IndexedDB Breakdown by Plugin", "Eklentiye Göre IndexedDB Dağılımı", lang)}
                            </h3>
                            <p className={cl("section-sub")}>
                                {t(
                                    "Inspects Ewog DataStore and the EInboxArchive store. Credentials, encryption keys, and PrivacyLock PINs are always protected.",
                                    "Ewog DataStore ve EInboxArchive deposunu tarar. Kimlik bilgileri, şifreleme anahtarları ve Gizlilik Kilidi PIN kayıtları her zaman korunur.",
                                    lang
                                )}
                            </p>
                        </div>
                        <span className={cl("section-total")}>
                            {formatBytes(scanState.totalIdbBytes)}
                        </span>
                    </div>

                    {nonEmptyBuckets.length > 0 ? (
                        <div className={cl("stacked-wrap")}>
                            <div className={cl("stacked-bar")} role="img" aria-label={t("IndexedDB plugin usage chart", "IndexedDB eklenti kullanım grafiği", lang)}>
                                {nonEmptyBuckets.map(bucket => {
                                    const def = BUCKET_DEFS[bucket.id];
                                    const share = scanState.totalIdbBytes > 0
                                        ? (bucket.bytes / scanState.totalIdbBytes) * 100
                                        : 0;
                                    const label = t(def.labelEn, def.labelTr, lang);
                                    const tooltipText = `${label}: ${formatBytes(bucket.bytes)} (${share.toFixed(1)}%)`;
                                    return (
                                        <Tooltip key={bucket.id} text={tooltipText}>
                                            {tooltipProps => (
                                                <div
                                                    {...tooltipProps}
                                                    className={cl("stacked-seg")}
                                                    style={{
                                                        width: `${share}%`,
                                                        backgroundColor: def.color
                                                    }}
                                                />
                                            )}
                                        </Tooltip>
                                    );
                                })}
                            </div>
                            <div className={cl("legend")}>
                                {nonEmptyBuckets.slice(0, 8).map(bucket => {
                                    const def = BUCKET_DEFS[bucket.id];
                                    const share = scanState.totalIdbBytes > 0
                                        ? ((bucket.bytes / scanState.totalIdbBytes) * 100).toFixed(1)
                                        : "0.0";
                                    return (
                                        <span key={bucket.id} className={cl("legend-item")}>
                                            <span className={cl("dot")} style={{ backgroundColor: def.color }} />
                                            <span>{t(def.labelEn, def.labelTr, lang)}</span>
                                            <span>({share}%)</span>
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className={cl("empty")}>
                            {scanning
                                ? t("Scanning IndexedDB entries...", "IndexedDB kayıtları taranıyor...", lang)
                                : t("No Ewog IndexedDB plugin data found yet.", "Henüz Ewog IndexedDB eklenti verisi bulunamadı.", lang)}
                        </div>
                    )}

                    <div className={cl("table-wrap")}>
                        <table className={cl("table")}>
                            <thead>
                                <tr>
                                    <th>{t("Plugin", "Eklenti", lang)}</th>
                                    <th className={cl("col-num")}>{t("Entries", "Kayıt", lang)}</th>
                                    <th className={cl("col-num")}>{t("Share", "Pay", lang)}</th>
                                    <th className={cl("col-num")}>{t("Size", "Boyut", lang)}</th>
                                    <th className={cl("col-action")}>{t("Action", "İşlem", lang)}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {scanState.buckets.map(bucket => {
                                    const def = BUCKET_DEFS[bucket.id];
                                    const share = scanState.totalIdbBytes > 0
                                        ? ((bucket.bytes / scanState.totalIdbBytes) * 100).toFixed(1)
                                        : "0.0";
                                    const clearableNow = canClearBucket(bucket);
                                    const isBusy = clearingBucket === bucket.id;
                                    const hintText = def.hintEn && def.hintTr ? t(def.hintEn, def.hintTr, lang) : null;

                                    return (
                                        <tr key={bucket.id}>
                                            <td>
                                                <div className={cl("plugin-cell")}>
                                                    <span className={cl("dot")} style={{ backgroundColor: def.color }} />
                                                    <div className={cl("plugin-info")}>
                                                        <span className={cl("plugin-name")}>
                                                            {t(def.labelEn, def.labelTr, lang)}
                                                        </span>
                                                        {hintText ? (
                                                            <span className={cl("plugin-hint")}>{hintText}</span>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className={cl("col-num")}>{bucket.entryCount}</td>
                                            <td className={cl("col-num")}>{share}%</td>
                                            <td className={cl("col-num")}>{formatBytes(bucket.bytes)}</td>
                                            <td className={cl("col-action")}>
                                                {def.clearable ? (
                                                    <Button
                                                        variant="dangerSecondary"
                                                        size="xs"
                                                        disabled={!clearableNow || isBusy || scanning}
                                                        onClick={() => handleClearBucket(bucket)}
                                                    >
                                                        {isBusy
                                                            ? t("Clearing...", "Temizleniyor...", lang)
                                                            : t("Clear", "Temizle", lang)}
                                                    </Button>
                                                ) : (
                                                    <span className={cl("badge", "protected")}>
                                                        {t("Protected", "Korumalı", lang)}
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className={cl("section")}>
                    <div className={cl("section-head")}>
                        <div>
                            <h3 className={cl("section-title")}>
                                {t("Local Disk Folders", "Yerel Disk Klasörleri", lang)}
                            </h3>
                            <p className={cl("section-sub")}>
                                {t(
                                    "Allowlisted Ewog media, configuration, and Electron Chromium cache locations.",
                                    "İzinli Ewog medya, yapılandırma ve Electron Chromium önbellek konumları.",
                                    lang
                                )}
                            </p>
                        </div>
                        {scanState.diskAvailable ? (
                            <span className={cl("section-total")}>
                                {formatBytes(scanState.diskTotalBytes)}
                            </span>
                        ) : null}
                    </div>

                    {!scanState.diskAvailable ? (
                        <div className={cl("empty")}>
                            {t(
                                "Local disk inspection is available only in the Ewog desktop client.",
                                "Yerel disk incelemesi yalnızca Ewog masaüstü istemcisinde kullanılabilir.",
                                lang
                            )}
                        </div>
                    ) : scanState.diskError ? (
                        <div className={cl("empty")}>{scanState.diskError}</div>
                    ) : (
                        <div className={cl("disk-list")}>
                            {scanState.diskFolders.map(folder => {
                                const meta = getDiskFolderMeta(folder.id, lang);
                                const openableId = isOpenableFolder(folder.id) ? folder.id : null;
                                return (
                                    <div key={folder.id} className={cl("disk-card")}>
                                        <div className={cl("disk-main")}>
                                            <div className={cl("disk-title-row")}>
                                                <span className={cl("disk-title")}>{meta.title}</span>
                                                {!folder.exists ? (
                                                    <span className={cl("badge", "missing")}>
                                                        {t("Not created yet", "Henüz oluşturulmadı", lang)}
                                                    </span>
                                                ) : null}
                                                {folder.truncated ? (
                                                    <span className={cl("badge")}>
                                                        {t("Scan capped at 10k entries", "10 bin öğeyle sınırlı", lang)}
                                                    </span>
                                                ) : null}
                                            </div>
                                            <span className={cl("plugin-hint")}>{meta.subtitle}</span>
                                            <span className={cl("disk-path")} title={folder.path}>{folder.path}</span>
                                        </div>

                                        <div className={cl("disk-meta")}>
                                            <div className={cl("disk-stats")}>
                                                <span className={cl("disk-size")}>{formatBytes(folder.bytes)}</span>
                                                <span className={cl("disk-count")}>
                                                    {t(
                                                        `${folder.fileCount} files`,
                                                        `${folder.fileCount} dosya`,
                                                        lang
                                                    )}
                                                </span>
                                            </div>

                                            <div className={cl("disk-actions")}>
                                                {openableId ? (
                                                    <Button
                                                        variant="secondary"
                                                        size="small"
                                                        disabled={!folder.exists}
                                                        onClick={() => handleOpenDiskFolder(openableId)}
                                                    >
                                                        {t("Open Folder", "Klasörü Aç", lang)}
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        variant="dangerSecondary"
                                                        size="small"
                                                        disabled={!folder.exists || folder.fileCount === 0 || clearingDiskCache || scanning}
                                                        onClick={() => handleClearElectronCache(folder)}
                                                    >
                                                        {clearingDiskCache
                                                            ? t("Clearing...", "Temizleniyor...", lang)
                                                            : t("Clear Chromium Cache", "Chromium Önbelleğini Temizle", lang)}
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <p className={cl("note")}>
                        {t(
                            "Disk scans are bounded (depth ≤ 4, max 10,000 entries per folder) so Discord stays responsive.",
                            "Discord'un akıcı kalması için disk taramaları sınırlandırılmıştır (derinlik ≤ 4, klasör başına en fazla 10.000 öğe).",
                            lang
                        )}
                    </p>
                </section>
            </div>
        </div>
    );
}

export const CacheView = ErrorBoundary.wrap(CacheViewInner);
