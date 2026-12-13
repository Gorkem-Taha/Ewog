import "./style.css";

import type { PreprocessAudioData } from "@api/AudioPlayer";
import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { chooseFile } from "@utils/web";
import { showToast, Slider, useEffect, useState } from "@webpack/common";

const cl = classNameFactory("vc-customsounds-");
const logger = new Logger("CustomSounds");

const STORAGE_KEY = "CustomSounds_overrides_v1";
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;
const ALLOWED_AUDIO_EXTENSIONS = [".mp3", ".wav", ".ogg"] as const;

const SOUND_SLOTS = [
    { id: "message1", en: "Message Notification", tr: "Mesaj Bildirimi" },
    { id: "mute", en: "Mute", tr: "Mikrofon Kapat" },
    { id: "unmute", en: "Unmute", tr: "Mikrofon Aç" },
    { id: "deafen", en: "Deafen", tr: "Sağırlaştır" },
    { id: "undeafen", en: "Undeafen", tr: "Sağırlaştırmayı Kaldır" },
    { id: "user_join", en: "Voice Join", tr: "Ses Kanalına Katılma" },
    { id: "user_leave", en: "Voice Leave", tr: "Ses Kanalından Ayrılma" },
    { id: "disconnect", en: "Voice Disconnect", tr: "Bağlantı Kesilme" },
    { id: "call_ringing", en: "Call Ringing", tr: "Arama Zil Sesi" },
    { id: "stream_started", en: "Stream Started", tr: "Yayın Başladı" },
    { id: "stream_ended", en: "Stream Ended", tr: "Yayın Bitti" }
] as const;

type SoundId = typeof SOUND_SLOTS[number]["id"];

interface CustomSoundEntry {
    dataUri: string;
    fileName: string;
    volume: number;
    enabled: boolean;
}

type SoundOverrideMap = Partial<Record<SoundId, CustomSoundEntry>>;

const SOUND_ID_SET = new Set<string>(SOUND_SLOTS.map(slot => slot.id));

let pluginRunning = false;
let soundCache: SoundOverrideMap = {};
let previewAudio: HTMLAudioElement | null = null;
const cacheListeners = new Set<() => void>();

function notifyListeners() {
    for (const listener of cacheListeners) listener();
}

function isSoundId(value: string): value is SoundId {
    return SOUND_ID_SET.has(value);
}

function clampVolume(value: number): number {
    if (!Number.isFinite(value)) return 100;
    return Math.max(0, Math.min(100, Math.round(value)));
}

function sanitizeOverrides(raw: unknown): SoundOverrideMap {
    if (typeof raw !== "object" || raw === null) return {};
    const result: SoundOverrideMap = {};
    for (const [key, value] of Object.entries(raw)) {
        if (!isSoundId(key) || typeof value !== "object" || value === null) continue;
        const candidate = value as Record<string, unknown>;
        if (typeof candidate.dataUri !== "string" || !candidate.dataUri.startsWith("data:audio/")) continue;
        const fileName = typeof candidate.fileName === "string" && candidate.fileName.trim()
            ? candidate.fileName.trim()
            : `${key}.audio`;
        const volume = typeof candidate.volume === "number" ? clampVolume(candidate.volume) : 100;
        const enabled = typeof candidate.enabled === "boolean" ? candidate.enabled : true;
        result[key] = { dataUri: candidate.dataUri, fileName, volume, enabled };
    }
    return result;
}

async function loadOverridesFromDisk(): Promise<SoundOverrideMap> {
    const raw = await DataStore.get<unknown>(STORAGE_KEY);
    return sanitizeOverrides(raw);
}

async function saveOverrides(next: SoundOverrideMap): Promise<void> {
    await DataStore.set(STORAGE_KEY, next);
    if (pluginRunning) {
        soundCache = next;
    }
    notifyListeners();
}

function stopPreviewAudio() {
    if (!previewAudio) return;
    previewAudio.pause();
    previewAudio.src = "";
    previewAudio = null;
}

function isSupportedAudioFile(file: File): boolean {
    if (file.type.startsWith("audio/")) return true;
    const lower = file.name.toLowerCase();
    return ALLOWED_AUDIO_EXTENSIONS.some(ext => lower.endsWith(ext));
}

function readFileAsDataUri(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") {
                resolve(reader.result);
            } else {
                reject(new Error("Could not read audio file."));
            }
        };
        reader.onerror = () => reject(reader.error ?? new Error("Could not read audio file."));
        reader.readAsDataURL(file);
    });
}

function SettingsPanelInner() {
    const lang = useEwogLanguage();
    const [overrides, setOverrides] = useState<SoundOverrideMap>(() => (pluginRunning ? soundCache : {}));
    const [loading, setLoading] = useState(!pluginRunning);
    const [playingId, setPlayingId] = useState<SoundId | null>(null);

    useEffect(() => {
        let active = true;
        const syncFromCache = () => {
            if (pluginRunning) setOverrides({ ...soundCache });
        };
        cacheListeners.add(syncFromCache);

        void loadOverridesFromDisk()
            .then(loaded => {
                if (!active) return;
                if (pluginRunning) soundCache = loaded;
                setOverrides(loaded);
                setLoading(false);
            })
            .catch(err => {
                logger.warn("Failed to load custom sounds.", err);
                if (active) setLoading(false);
            });

        return () => {
            active = false;
            cacheListeners.delete(syncFromCache);
            stopPreviewAudio();
        };
    }, []);

    const activeCount = SOUND_SLOTS.filter(slot => overrides[slot.id]?.enabled).length;
    const configuredCount = SOUND_SLOTS.filter(slot => overrides[slot.id] != null).length;

    async function handleUpload(soundId: SoundId) {
        const file = await chooseFile("audio/*");
        if (!file) return;

        if (!isSupportedAudioFile(file)) {
            showToast({
                text: t("Please choose an MP3, WAV, or OGG audio file.", "Lütfen MP3, WAV veya OGG biçiminde bir ses dosyası seç.", lang),
                variant: "critical"
            });
            return;
        }

        if (file.size > MAX_AUDIO_BYTES) {
            showToast({
                text: t("Audio file must be 2 MB or smaller.", "Ses dosyası 2 MB veya daha küçük olmalı.", lang),
                variant: "critical"
            });
            return;
        }

        try {
            const dataUri = await readFileAsDataUri(file);
            const existing = overrides[soundId];
            const next: SoundOverrideMap = {
                ...overrides,
                [soundId]: {
                    dataUri,
                    fileName: file.name,
                    volume: existing ? existing.volume : 100,
                    enabled: true
                }
            };
            await saveOverrides(next);
            setOverrides(next);
            showToast({
                text: t(`Custom sound saved for ${soundId}.`, `${soundId} için özel ses kaydedildi.`, lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to save custom sound.", err);
            showToast({
                text: t("Could not read or save the selected audio file.", "Seçilen ses dosyası okunamadı veya kaydedilemedi.", lang),
                variant: "critical"
            });
        }
    }

    async function handleToggle(soundId: SoundId, enabled: boolean) {
        const current = overrides[soundId];
        if (!current) return;
        const next: SoundOverrideMap = {
            ...overrides,
            [soundId]: { ...current, enabled }
        };
        try {
            await saveOverrides(next);
            setOverrides(next);
        } catch (err) {
            logger.warn("Failed to toggle custom sound.", err);
            showToast({
                text: t("Could not update sound setting.", "Ses ayarı güncellenemedi.", lang),
                variant: "critical"
            });
        }
    }

    async function handleVolumeChange(soundId: SoundId, value: number) {
        const current = overrides[soundId];
        if (!current) return;
        const volume = clampVolume(value);
        const next: SoundOverrideMap = {
            ...overrides,
            [soundId]: { ...current, volume }
        };
        try {
            await saveOverrides(next);
            setOverrides(next);
        } catch (err) {
            logger.warn("Failed to update custom sound volume.", err);
        }
    }

    function handleTestPlay(soundId: SoundId) {
        const entry = overrides[soundId];
        if (!entry) return;
        stopPreviewAudio();
        const audio = new Audio(entry.dataUri);
        audio.volume = clampVolume(entry.volume) / 100;
        previewAudio = audio;
        setPlayingId(soundId);

        const cleanup = () => {
            if (previewAudio === audio) {
                previewAudio = null;
                setPlayingId(prev => (prev === soundId ? null : prev));
            }
        };
        audio.onended = cleanup;
        audio.onerror = () => {
            cleanup();
            showToast({
                text: t("Could not play this audio file.", "Bu ses dosyası oynatılamadı.", lang),
                variant: "critical"
            });
        };

        void audio.play().catch(err => {
            logger.warn("Preview audio failed to play.", err);
            cleanup();
            showToast({
                text: t("Could not play this audio file.", "Bu ses dosyası oynatılamadı.", lang),
                variant: "critical"
            });
        });
    }

    async function handleReset(soundId: SoundId) {
        if (!overrides[soundId]) return;
        if (playingId === soundId) {
            stopPreviewAudio();
            setPlayingId(null);
        }
        const next: SoundOverrideMap = { ...overrides };
        delete next[soundId];
        try {
            await saveOverrides(next);
            setOverrides(next);
            showToast({
                text: t(`Restored default sound for ${soundId}.`, `${soundId} varsayılan sesine döndürüldü.`, lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to reset custom sound.", err);
            showToast({
                text: t("Could not reset sound.", "Ses sıfırlanamadı.", lang),
                variant: "critical"
            });
        }
    }

    async function handleResetAll() {
        stopPreviewAudio();
        setPlayingId(null);
        try {
            await saveOverrides({});
            setOverrides({});
            showToast({
                text: t("All custom sounds reset to defaults.", "Tüm özel sesler varsayılana sıfırlandı.", lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to reset all custom sounds.", err);
            showToast({
                text: t("Could not reset custom sounds.", "Özel sesler sıfırlanamadı.", lang),
                variant: "critical"
            });
        }
    }

    return (
        <div className={cl("panel")}>
            <div className={cl("header")}>
                <div className={cl("header-info")}>
                    <div className={cl("title")}>
                        {t("System Sound Replacements", "Sistem Sesi Değiştirmeleri", lang)}
                    </div>
                    <div className={cl("subtitle")}>
                        {loading
                            ? t("Loading saved sounds...", "Kayıtlı sesler yükleniyor...", lang)
                            : t(
                                `${activeCount} active of ${SOUND_SLOTS.length} system sounds. Upload MP3, WAV, or OGG files up to 2 MB.`,
                                `${SOUND_SLOTS.length} sistem sesinden ${activeCount} tanesi etkin. En fazla 2 MB MP3, WAV veya OGG dosyası yükleyebilirsin.`,
                                lang
                            )}
                    </div>
                </div>
                {configuredCount > 0 ? (
                    <Button size="small" variant="dangerSecondary" onClick={() => void handleResetAll()}>
                        {t("Reset All", "Tümünü Sıfırla", lang)}
                    </Button>
                ) : null}
            </div>

            <div className={cl("list")}>
                {SOUND_SLOTS.map(slot => {
                    const entry = overrides[slot.id];
                    const isActive = Boolean(entry?.enabled);
                    const isPlaying = playingId === slot.id;

                    return (
                        <div key={slot.id} className={cl("card", { "card-active": isActive })}>
                            <div className={cl("top")}>
                                <div className={cl("meta")}>
                                    <div className={cl("name-row")}>
                                        <span className={cl("name")}>{t(slot.en, slot.tr, lang)}</span>
                                        <span className={cl("id")}>{slot.id}</span>
                                    </div>
                                    <span className={cl("file", { "file-custom": Boolean(entry) })}>
                                        {entry
                                            ? entry.fileName
                                            : t("Default Discord sound", "Varsayılan Discord sesi", lang)}
                                    </span>
                                </div>

                                <div className={cl("actions")}>
                                    <Button size="small" variant="secondary" onClick={() => void handleUpload(slot.id)}>
                                        {entry
                                            ? t("Replace", "Değiştir", lang)
                                            : t("Upload", "Yükle", lang)}
                                    </Button>
                                    {entry ? (
                                        <>
                                            <Button
                                                size="small"
                                                variant="primary"
                                                onClick={() => handleTestPlay(slot.id)}
                                            >
                                                {isPlaying
                                                    ? t("Playing...", "Çalıyor...", lang)
                                                    : t("Test Play", "Test Et", lang)}
                                            </Button>
                                            <Button
                                                size="small"
                                                variant="dangerSecondary"
                                                onClick={() => void handleReset(slot.id)}
                                            >
                                                {t("Reset", "Sıfırla", lang)}
                                            </Button>
                                            <Switch
                                                checked={entry.enabled}
                                                onChange={checked => void handleToggle(slot.id, checked)}
                                            />
                                        </>
                                    ) : null}
                                </div>
                            </div>

                            {entry ? (
                                <div className={cl("controls")}>
                                    <span className={cl("volume-label")}>
                                        {t(`Volume: ${entry.volume}%`, `Ses: %${entry.volume}`, lang)}
                                    </span>
                                    <div className={cl("slider")}>
                                        <Slider
                                            key={`${slot.id}-${entry.fileName}`}
                                            mini
                                            minValue={0}
                                            maxValue={100}
                                            initialValue={entry.volume}
                                            onValueRender={v => `${Math.round(v)}%`}
                                            onValueChange={v => void handleVolumeChange(slot.id, v)}
                                            disabled={!entry.enabled}
                                        />
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

const SettingsPanel = ErrorBoundary.wrap(SettingsPanelInner, { noop: true });

export default definePlugin({
    name: "CustomSounds",
    description: "Replaces Discord system sounds with your own uploaded MP3, WAV, or OGG audio files with per-sound volume controls.",
    authors: [EwogDevs.OWog],
    tags: ["Customisation", "Media", "Notifications", "Voice"],
    dependencies: ["AudioPlayerAPI"],
    enabledByDefault: true,
    settingsAboutComponent: SettingsPanel,

    audioProcessor(data: PreprocessAudioData) {
        if (!pluginRunning || !isSoundId(data.audio)) return;
        const entry = soundCache[data.audio];
        if (!entry?.enabled || !entry.dataUri) return;
        data.audio = entry.dataUri;
        data.volume = clampVolume(entry.volume);
    },

    async start() {
        pluginRunning = true;
        try {
            const loaded = await loadOverridesFromDisk();
            if (pluginRunning) {
                soundCache = loaded;
                notifyListeners();
            }
        } catch (err) {
            logger.warn("Failed to load custom sound overrides.", err);
        }
    },

    stop() {
        pluginRunning = false;
        soundCache = {};
        stopPreviewAudio();
        notifyListeners();
    }
});
