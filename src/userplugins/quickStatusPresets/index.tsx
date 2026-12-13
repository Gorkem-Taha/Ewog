import "./style.css";

import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { getUserSettingLazy } from "@api/UserSettings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import {
    ContextMenuApi,
    Menu,
    PresenceStore,
    Select,
    showToast,
    TextInput,
    useEffect,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { MouseEvent } from "react";

const cl = classNameFactory("vc-quickstatus-");
const logger = new Logger("QuickStatusPresets");

const STORAGE_KEY = "QuickStatusPresets_list_v1";

const ONLINE_STATUSES = ["online", "idle", "dnd", "invisible"] as const;
type OnlineStatus = typeof ONLINE_STATUSES[number];

const STATUS_META: Record<OnlineStatus, { en: string; tr: string; color: string; }> = {
    online: { en: "Online", tr: "Çevrimiçi", color: "#23a55a" },
    idle: { en: "Idle", tr: "Boşta", color: "#f0b232" },
    dnd: { en: "Do Not Disturb", tr: "Rahatsız Etmeyin", color: "#f23f43" },
    invisible: { en: "Invisible", tr: "Görünmez", color: "#80848e" }
};

interface CustomStatusValue {
    text?: string;
    emojiId?: string;
    emojiName?: string;
    expiresAtMs?: string;
}

interface StatusPreset {
    id: string;
    label: string;
    labelTr?: string;
    status: OnlineStatus;
    emoji: string;
    text: string;
    textTr?: string;
    isDefault?: boolean;
}

const DEFAULT_PRESETS: readonly StatusPreset[] = [
    {
        id: "default-clear",
        label: "Online — Clear Status",
        labelTr: "Çevrimiçi — Durumu Temizle",
        status: "online",
        emoji: "",
        text: "",
        textTr: "",
        isDefault: true
    },
    {
        id: "default-gaming",
        label: "Gaming",
        labelTr: "Oyunda",
        status: "dnd",
        emoji: "🎮",
        text: "In a game",
        textTr: "Oyundayım",
        isDefault: true
    },
    {
        id: "default-coding",
        label: "Working / Coding",
        labelTr: "Çalışıyor / Kodluyor",
        status: "dnd",
        emoji: "💻",
        text: "Focused & coding",
        textTr: "Odaklanmış kodluyor",
        isDefault: true
    },
    {
        id: "default-music",
        label: "Listening to Music",
        labelTr: "Müzik Dinliyor",
        status: "online",
        emoji: "🎧",
        text: "Vibing to music",
        textTr: "Müzik keyfinde",
        isDefault: true
    },
    {
        id: "default-afk",
        label: "Away / AFK",
        labelTr: "Uzakta / AFK",
        status: "idle",
        emoji: "☕",
        text: "Be right back",
        textTr: "Hemen döneceğim",
        isDefault: true
    }
];

const StatusSetting = getUserSettingLazy<OnlineStatus>("status", "status");
const CustomStatusSetting = getUserSettingLazy<CustomStatusValue | undefined>("status", "customStatus");

let pluginRunning = false;
let customPresets: StatusPreset[] = [];
const stateListeners = new Set<() => void>();

function notifyListeners() {
    for (const listener of stateListeners) listener();
}

function isOnlineStatus(value: unknown): value is OnlineStatus {
    return typeof value === "string" && (ONLINE_STATUSES as readonly string[]).includes(value);
}

function sanitizeCustomPresets(raw: unknown): StatusPreset[] {
    if (!Array.isArray(raw)) return [];
    const result: StatusPreset[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
        const label = typeof record.label === "string" ? record.label.trim() : "";
        if (!id || !label || seen.has(id)) continue;
        const status = isOnlineStatus(record.status) ? record.status : "online";
        const emoji = typeof record.emoji === "string" ? record.emoji.trim().slice(0, 16) : "";
        const text = typeof record.text === "string" ? record.text.trim().slice(0, 128) : "";
        seen.add(id);
        result.push({ id, label: label.slice(0, 48), status, emoji, text });
    }
    return result;
}

async function loadCustomPresets(): Promise<StatusPreset[]> {
    const raw = await DataStore.get<unknown>(STORAGE_KEY);
    return sanitizeCustomPresets(raw);
}

async function persistCustomPresets(next: StatusPreset[]): Promise<void> {
    await DataStore.set(STORAGE_KEY, next);
    if (pluginRunning) {
        customPresets = next;
    }
    notifyListeners();
}

function getCurrentStatus(): OnlineStatus {
    try {
        const settingVal = StatusSetting?.getSetting();
        if (isOnlineStatus(settingVal)) return settingVal;
    } catch (err) {
        logger.debug("Falling back to PresenceStore for current status.", err);
    }
    const me = UserStore.getCurrentUser()?.id;
    const presence = me ? PresenceStore.getStatus(me) : "online";
    return isOnlineStatus(presence) ? presence : "online";
}

function getCurrentCustomStatus(): { emoji: string; text: string; } {
    try {
        const current = CustomStatusSetting?.getSetting();
        return {
            emoji: typeof current?.emojiName === "string" ? current.emojiName.trim() : "",
            text: typeof current?.text === "string" ? current.text.trim() : ""
        };
    } catch (err) {
        logger.debug("Could not read current custom status.", err);
        return { emoji: "", text: "" };
    }
}

function getPresetLabel(preset: StatusPreset, lang: EwogLanguage): string {
    return preset.labelTr ? t(preset.label, preset.labelTr, lang) : preset.label;
}

function getPresetText(preset: StatusPreset, lang: EwogLanguage): string {
    return preset.textTr !== undefined ? t(preset.text, preset.textTr, lang) : preset.text;
}

function formatPresetSummary(preset: StatusPreset, lang: EwogLanguage): string {
    const statusText = t(STATUS_META[preset.status].en, STATUS_META[preset.status].tr, lang);
    const customText = getPresetText(preset, lang);
    const body = [preset.emoji, customText].filter(Boolean).join(" ");
    if (!body) {
        return `${statusText} · ${t("No custom status", "Özel durum yok", lang)}`;
    }
    return `${statusText} · ${body}`;
}

function isPresetActive(preset: StatusPreset, currentStatus: OnlineStatus, currentCustom: { emoji: string; text: string; }, lang: EwogLanguage): boolean {
    if (preset.status !== currentStatus) return false;
    const presetEmoji = preset.emoji.trim();
    const textEn = preset.text.trim();
    const textTr = (preset.textTr ?? preset.text).trim();
    const activeText = getPresetText(preset, lang).trim();
    const textMatches = currentCustom.text === activeText || currentCustom.text === textEn || currentCustom.text === textTr;
    return currentCustom.emoji === presetEmoji && textMatches;
}

async function applyPreset(preset: StatusPreset, lang: EwogLanguage): Promise<void> {
    if (!StatusSetting || !CustomStatusSetting) {
        showToast({
            text: t("User status settings are not ready yet.", "Kullanıcı durum ayarları henüz hazır değil.", lang),
            variant: "critical"
        });
        return;
    }

    const customText = getPresetText(preset, lang).trim();
    const emoji = preset.emoji.trim();

    try {
        await StatusSetting.updateSetting(preset.status);
        if (!customText && !emoji) {
            await CustomStatusSetting.updateSetting(undefined);
        } else {
            await CustomStatusSetting.updateSetting({
                text: customText,
                emojiId: "0",
                emojiName: emoji,
                expiresAtMs: "0"
            });
        }
        notifyListeners();
        const label = getPresetLabel(preset, lang);
        showToast({
            text: t(`Status set to ${label}.`, `Durum "${label}" olarak ayarlandı.`, lang),
            variant: "success"
        });
    } catch (err) {
        logger.warn("Failed to apply status preset.", err);
        showToast({
            text: t("Could not update your Discord status.", "Discord durumun güncellenemedi.", lang),
            variant: "critical"
        });
    }
}

async function saveCurrentStatusAsPreset(lang: EwogLanguage): Promise<StatusPreset | null> {
    const status = getCurrentStatus();
    const { emoji, text } = getCurrentCustomStatus();
    const statusLabel = t(STATUS_META[status].en, STATUS_META[status].tr, lang);
    const label = text
        ? `${emoji ? `${emoji} ` : ""}${text}`.slice(0, 48)
        : (emoji ? `${emoji} ${statusLabel}` : statusLabel);

    const created: StatusPreset = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label,
        status,
        emoji,
        text
    };

    try {
        const existing = pluginRunning ? customPresets : await loadCustomPresets();
        const next = [...existing, created];
        await persistCustomPresets(next);
        showToast({
            text: t(`Saved preset "${created.label}".`, `"${created.label}" ön ayarı kaydedildi.`, lang),
            variant: "success"
        });
        return created;
    } catch (err) {
        logger.warn("Failed to save current status as preset.", err);
        showToast({
            text: t("Could not save the current status preset.", "Mevcut durum ön ayarı kaydedilemedi.", lang),
            variant: "critical"
        });
        return null;
    }
}

function StatusGlyph({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                fill="currentColor"
                d="M12 2a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm-.75 2.75a.75.75 0 0 1 1.5 0v3.94l2.47 1.48a.75.75 0 1 1-.77 1.29l-2.85-1.71a.75.75 0 0 1-.35-.64V7.25Z"
            />
        </svg>
    );
}

function HeaderStatusIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const [, setTick] = useState(0);
    const status = useStateFromStores([PresenceStore, UserStore], getCurrentStatus);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    return (
        <span className={cl("icon-wrap")}>
            <StatusGlyph width={width} height={height} />
            <span className={cl("dot")} style={{ backgroundColor: STATUS_META[status].color }} />
        </span>
    );
}

function StatusPresetsMenu() {
    const lang = useEwogLanguage();
    const [, setTick] = useState(0);
    const currentStatus = useStateFromStores([PresenceStore, UserStore], getCurrentStatus);
    const currentCustom = getCurrentCustomStatus();

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        stateListeners.add(listener);
        return () => {
            stateListeners.delete(listener);
        };
    }, []);

    const formatMenuLabel = (preset: StatusPreset) => {
        const name = getPresetLabel(preset, lang);
        const prefix = preset.emoji ? `${preset.emoji} ` : "";
        return `${prefix}${name}`;
    };

    return (
        <Menu.Menu navId="vc-quickstatus-menu" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuGroup label={t("Status Presets", "Durum Ön Ayarları", lang)}>
                {DEFAULT_PRESETS.map(preset => (
                    <Menu.MenuRadioItem
                        key={preset.id}
                        id={`vc-quickstatus-${preset.id}`}
                        group="vc-quickstatus-group"
                        label={formatMenuLabel(preset)}
                        checked={isPresetActive(preset, currentStatus, currentCustom, lang)}
                        action={() => {
                            void applyPreset(preset, lang);
                            ContextMenuApi.closeContextMenu();
                        }}
                    />
                ))}
            </Menu.MenuGroup>

            {customPresets.length > 0 ? (
                <Menu.MenuGroup label={t("Custom Presets", "Özel Ön Ayarlar", lang)}>
                    {customPresets.map(preset => (
                        <Menu.MenuRadioItem
                            key={preset.id}
                            id={`vc-quickstatus-${preset.id}`}
                            group="vc-quickstatus-group"
                            label={formatMenuLabel(preset)}
                            checked={isPresetActive(preset, currentStatus, currentCustom, lang)}
                            action={() => {
                                void applyPreset(preset, lang);
                                ContextMenuApi.closeContextMenu();
                            }}
                        />
                    ))}
                </Menu.MenuGroup>
            ) : null}

            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-quickstatus-save-current"
                label={t("Save current status as preset", "Mevcut durumu ön ayar olarak kaydet", lang)}
                action={() => {
                    void saveCurrentStatusAsPreset(lang);
                    ContextMenuApi.closeContextMenu();
                }}
            />
        </Menu.Menu>
    );
}

function openPresetsMenu(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    ContextMenuApi.openContextMenu(e, () => <StatusPresetsMenu />);
}

function QuickStatusHeaderButtonInner() {
    const lang = useEwogLanguage();
    const status = useStateFromStores([PresenceStore, UserStore], getCurrentStatus);
    const statusLabel = t(STATUS_META[status].en, STATUS_META[status].tr, lang);

    return (
        <HeaderBarButton
            icon={HeaderStatusIcon}
            tooltip={t(`Quick Status · ${statusLabel}`, `Hızlı Durum · ${statusLabel}`, lang)}
            aria-label={t(`Quick Status Presets: ${statusLabel}`, `Hızlı Durum Ön Ayarları: ${statusLabel}`, lang)}
            onClick={openPresetsMenu}
            onContextMenu={openPresetsMenu}
        />
    );
}

const QuickStatusHeaderButton = ErrorBoundary.wrap(QuickStatusHeaderButtonInner, { noop: true });

function SettingsPanelInner() {
    const lang = useEwogLanguage();
    const [savedPresets, setSavedPresets] = useState<StatusPreset[]>(() => (pluginRunning ? customPresets : []));
    const [label, setLabel] = useState("");
    const [status, setStatus] = useState<OnlineStatus>("online");
    const [emoji, setEmoji] = useState("");
    const [text, setText] = useState("");

    useEffect(() => {
        let active = true;
        const sync = () => {
            if (pluginRunning) setSavedPresets([...customPresets]);
        };
        stateListeners.add(sync);

        void loadCustomPresets()
            .then(list => {
                if (!active) return;
                if (pluginRunning) customPresets = list;
                setSavedPresets(list);
            })
            .catch(err => logger.warn("Failed to load custom status presets.", err));

        return () => {
            active = false;
            stateListeners.delete(sync);
        };
    }, []);

    const statusOptions = ONLINE_STATUSES.map(value => ({
        value,
        label: t(STATUS_META[value].en, STATUS_META[value].tr, lang)
    }));

    async function handleAddPreset() {
        const trimmedLabel = label.trim();
        if (!trimmedLabel) {
            showToast({
                text: t("Enter a name for the preset.", "Ön ayar için bir ad gir.", lang),
                variant: "critical"
            });
            return;
        }

        const nextPreset: StatusPreset = {
            id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            label: trimmedLabel.slice(0, 48),
            status,
            emoji: emoji.trim().slice(0, 16),
            text: text.trim().slice(0, 128)
        };

        try {
            const nextList = [...savedPresets, nextPreset];
            await persistCustomPresets(nextList);
            setSavedPresets(nextList);
            setLabel("");
            setEmoji("");
            setText("");
            showToast({
                text: t(`Added preset "${nextPreset.label}".`, `"${nextPreset.label}" ön ayarı eklendi.`, lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to add custom status preset.", err);
            showToast({
                text: t("Could not save preset.", "Ön ayar kaydedilemedi.", lang),
                variant: "critical"
            });
        }
    }

    async function handleDeletePreset(presetId: string) {
        const nextList = savedPresets.filter(item => item.id !== presetId);
        try {
            await persistCustomPresets(nextList);
            setSavedPresets(nextList);
            showToast({
                text: t("Custom preset deleted.", "Özel ön ayar silindi.", lang),
                variant: "success"
            });
        } catch (err) {
            logger.warn("Failed to delete custom status preset.", err);
            showToast({
                text: t("Could not delete preset.", "Ön ayar silinemedi.", lang),
                variant: "critical"
            });
        }
    }

    async function handleSaveCurrent() {
        const created = await saveCurrentStatusAsPreset(lang);
        if (created) {
            setSavedPresets(prev => (prev.some(item => item.id === created.id) ? prev : [...prev, created]));
        }
    }

    return (
        <div className={cl("panel")}>
            <div className={cl("section")}>
                <div className={cl("section-header")}>
                    <div>
                        <div className={cl("heading")}>
                            {t("Built-in Presets", "Yerleşik Ön Ayarlar", lang)}
                        </div>
                        <div className={cl("hint")}>
                            {t("Click the clock icon in the top header bar to switch in one click.", "Tek tıkla geçiş yapmak için üst çubuktaki saat simgesine tıkla.", lang)}
                        </div>
                    </div>
                    <Button size="small" variant="secondary" onClick={() => void handleSaveCurrent()}>
                        {t("Save Current Status", "Mevcut Durumu Kaydet", lang)}
                    </Button>
                </div>

                <div className={cl("list")}>
                    {DEFAULT_PRESETS.map(preset => (
                        <div key={preset.id} className={cl("row")}>
                            <div className={cl("row-info")}>
                                <span
                                    className={cl("badge-dot")}
                                    style={{ backgroundColor: STATUS_META[preset.status].color }}
                                />
                                <div className={cl("row-text")}>
                                    <span className={cl("row-label")}>{getPresetLabel(preset, lang)}</span>
                                    <span className={cl("row-detail")}>{formatPresetSummary(preset, lang)}</span>
                                </div>
                            </div>
                            <div className={cl("row-actions")}>
                                <Button size="small" variant="secondary" onClick={() => void applyPreset(preset, lang)}>
                                    {t("Apply", "Uygula", lang)}
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            <div className={cl("section")}>
                <div className={cl("heading")}>
                    {t("Custom Presets", "Özel Ön Ayarlar", lang)}
                </div>

                {savedPresets.length > 0 ? (
                    <div className={cl("list")}>
                        {savedPresets.map(preset => (
                            <div key={preset.id} className={cl("row")}>
                                <div className={cl("row-info")}>
                                    <span
                                        className={cl("badge-dot")}
                                        style={{ backgroundColor: STATUS_META[preset.status].color }}
                                    />
                                    <div className={cl("row-text")}>
                                        <span className={cl("row-label")}>{preset.label}</span>
                                        <span className={cl("row-detail")}>{formatPresetSummary(preset, lang)}</span>
                                    </div>
                                </div>
                                <div className={cl("row-actions")}>
                                    <Button size="small" variant="secondary" onClick={() => void applyPreset(preset, lang)}>
                                        {t("Apply", "Uygula", lang)}
                                    </Button>
                                    <Button size="small" variant="dangerSecondary" onClick={() => void handleDeletePreset(preset.id)}>
                                        {t("Delete", "Sil", lang)}
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className={cl("hint")}>
                        {t("No custom presets yet. Create one below or save your current Discord status.", "Henüz özel ön ayar yok. Aşağıdan oluşturabilir veya mevcut Discord durumunu kaydedebilirsin.", lang)}
                    </div>
                )}

                <div className={cl("form")}>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Preset Name", "Ön Ayar Adı", lang)}</span>
                        <TextInput
                            value={label}
                            onChange={setLabel}
                            maxLength={48}
                            placeholder={t("e.g. Studying", "örn. Ders çalışıyor", lang)}
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Online Status", "Çevrimiçi Durumu", lang)}</span>
                        <Select
                            options={statusOptions}
                            isSelected={value => value === status}
                            select={value => {
                                if (isOnlineStatus(value)) setStatus(value);
                            }}
                            serialize={value => String(value)}
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Emoji (optional)", "Emoji (isteğe bağlı)", lang)}</span>
                        <TextInput
                            value={emoji}
                            onChange={setEmoji}
                            maxLength={16}
                            placeholder="📚"
                        />
                    </div>
                    <div className={cl("field")}>
                        <span className={cl("field-label")}>{t("Custom Status Text", "Özel Durum Metni", lang)}</span>
                        <TextInput
                            value={text}
                            onChange={setText}
                            maxLength={128}
                            placeholder={t("Leave empty to clear", "Temizlemek için boş bırak", lang)}
                        />
                    </div>
                </div>

                <div className={cl("form-actions")}>
                    <Button size="small" variant="primary" onClick={() => void handleAddPreset()}>
                        {t("Add Preset", "Ön Ayar Ekle", lang)}
                    </Button>
                </div>
            </div>
        </div>
    );
}

const SettingsPanel = ErrorBoundary.wrap(SettingsPanelInner, { noop: true });

export default definePlugin({
    name: "QuickStatusPresets",
    description: "Adds a header bar menu to switch between customizable Discord online and custom status presets in one click.",
    authors: [EwogDevs.OWog],
    tags: ["Customisation", "Shortcuts", "Utility"],
    dependencies: ["HeaderBarAPI", "UserSettingsAPI"],
    enabledByDefault: true,
    settingsAboutComponent: SettingsPanel,

    headerBarButton: {
        icon: StatusGlyph,
        render: () => <QuickStatusHeaderButton />
    },

    async start() {
        pluginRunning = true;
        try {
            const loaded = await loadCustomPresets();
            if (pluginRunning) {
                customPresets = loaded;
                notifyListeners();
            }
        } catch (err) {
            logger.warn("Failed to load custom status presets.", err);
        }
    },

    stop() {
        pluginRunning = false;
        customPresets = [];
        notifyListeners();
    }
});
