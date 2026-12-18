import { type EwogLanguage, t } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { ROUTE as REPORTS_ROUTE } from "@userplugins/reportsHub/store";
import { isBroadcastActive, toggleStreamPrivacy } from "@userplugins/streamPrivacy";
import { openQuickSwitcher } from "@utils/discord";
import {
    ChannelActions,
    ChannelStore,
    MediaEngineStore,
    NavigationRouter,
    RTCConnectionStore,
    showToast,
    VoiceActions
} from "@webpack/common";

export type KeybindActionId =
    | "toggleSelfMute"
    | "toggleSelfDeafen"
    | "toggleCamera"
    | "disconnectVoice"
    | "toggleInputMode"
    | "toggleNoiseCancellation"
    | "jumpToVoice"
    | "toggleStreamPrivacy"
    | "openReportsHub"
    | "openQuickSwitcher";

export type KeybindCategory = "voice" | "ewog";

export interface KeybindActionDef {
    id: KeybindActionId;
    category: KeybindCategory;
    labelEn: string;
    labelTr: string;
    descEn: string;
    descTr: string;
    defaultGlobal: boolean;
}

export interface KeybindConfigItem {
    accelerator: string;
    global: boolean;
}

export type KeybindMap = Partial<Record<KeybindActionId, KeybindConfigItem>>;

export const KEYBIND_ACTIONS: readonly KeybindActionDef[] = [
    {
        id: "toggleSelfMute",
        category: "voice",
        labelEn: "Toggle Self Mute",
        labelTr: "Kendini Sustur / Aç",
        descEn: "Mute or unmute your microphone immediately.",
        descTr: "Mikrofonunu anında sustur veya aç.",
        defaultGlobal: true
    },
    {
        id: "toggleSelfDeafen",
        category: "voice",
        labelEn: "Toggle Self Deafen",
        labelTr: "Sağırlaştır / Aç",
        descEn: "Deafen or undeafen incoming voice audio.",
        descTr: "Sesli sohbet sesini kapat veya geri aç.",
        defaultGlobal: true
    },
    {
        id: "toggleCamera",
        category: "voice",
        labelEn: "Toggle Camera (Video)",
        labelTr: "Kamerayı Aç / Kapat",
        descEn: "Turn your webcam video on or off during a voice call.",
        descTr: "Sesli görüşmedeyken kameranı anında aç veya kapat.",
        defaultGlobal: true
    },
    {
        id: "disconnectVoice",
        category: "voice",
        labelEn: "Disconnect from Voice",
        labelTr: "Ses Kanalından Ayrıl",
        descEn: "Leave your current voice channel or call immediately.",
        descTr: "Bulunduğun ses kanalından veya aramadan anında çık.",
        defaultGlobal: true
    },
    {
        id: "toggleInputMode",
        category: "voice",
        labelEn: "Switch Voice Activity / Push-to-Talk",
        labelTr: "Ses Algılama / Bas-Konuş Geçişi",
        descEn: "Toggle microphone input mode between Voice Activity and Push-to-Talk.",
        descTr: "Mikrofon modunu Ses Algılama ile Bas-Konuş arasında değiştir.",
        defaultGlobal: true
    },
    {
        id: "toggleNoiseCancellation",
        category: "voice",
        labelEn: "Toggle Noise Suppression (Krisp)",
        labelTr: "Gürültü Engelleme (Krisp) Aç / Kapat",
        descEn: "Enable or disable Krisp background noise suppression.",
        descTr: "Krisp arka plan gürültü engellemesini aç veya kapat.",
        defaultGlobal: true
    },
    {
        id: "jumpToVoice",
        category: "voice",
        labelEn: "Jump to Active Voice Channel",
        labelTr: "Aktif Ses Kanalına Git",
        descEn: "Navigate straight to the voice channel you are currently connected to.",
        descTr: "Şu an bağlı olduğun ses kanalına tek tuşla git.",
        defaultGlobal: false
    },
    {
        id: "toggleStreamPrivacy",
        category: "ewog",
        labelEn: "Toggle Stream Privacy (Blur)",
        labelTr: "Yayın Gizliliği (Blur) Aç / Kapat",
        descEn: "Blur DMs, servers, messages, and names instantly for screen sharing.",
        descTr: "Ekran paylaşımı için DM'leri, sunucuları ve mesajları anında bulanıklaştır.",
        defaultGlobal: true
    },
    {
        id: "openReportsHub",
        category: "ewog",
        labelEn: "Open Ewog Reports Hub",
        labelTr: "Ewog Raporlarını Aç",
        descEn: "Jump straight to the Ewog Reports & Data Lab dashboard.",
        descTr: "Ewog Raporları ve Veri Laboratuvarı ekranını anında aç.",
        defaultGlobal: false
    },
    {
        id: "openQuickSwitcher",
        category: "ewog",
        labelEn: "Open Quick Switcher",
        labelTr: "Hızlı Kanal / Sunucu Geçişi",
        descEn: "Open Discord's Quick Switcher search modal.",
        descTr: "Discord'un hızlı kanal/sunucu arama penceresini aç.",
        defaultGlobal: false
    }
] as const;

const CODE_TO_KEY: Record<string, string> = {
    Space: "Space",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Enter: "Return",
    Minus: "Minus",
    Equal: "Equal",
    BracketLeft: "BracketLeft",
    BracketRight: "BracketRight",
    Backslash: "Backslash",
    Semicolon: "Semicolon",
    Quote: "Quote",
    Comma: "Comma",
    Period: "Period",
    Slash: "Slash",
    Backquote: "Backquote",
    NumpadDecimal: "numdec",
    NumpadAdd: "numadd",
    NumpadSubtract: "numsub",
    NumpadMultiply: "nummult",
    NumpadDivide: "numdiv",
    ScrollLock: "Scrolllock",
    NumLock: "Numlock",
    PrintScreen: "PrintScreen"
};

const STANDALONE_SAFE = new Set([
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
    "F13", "F14", "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
    "Insert", "Scrolllock", "Numlock", "PrintScreen"
]);

const MODIFIER_CODES = new Set([
    "ControlLeft", "ControlRight",
    "AltLeft", "AltRight",
    "ShiftLeft", "ShiftRight",
    "MetaLeft", "MetaRight"
]);

export function keyboardEventToAccelerator(event: KeyboardEvent): string | null {
    if (MODIFIER_CODES.has(event.code)) return null;

    let key: string | null = null;
    if (/^Key[A-Z]$/.test(event.code)) {
        key = event.code.slice(3);
    } else if (/^Digit[0-9]$/.test(event.code)) {
        key = event.code.slice(5);
    } else if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.code)) {
        key = event.code;
    } else if (/^Numpad[0-9]$/.test(event.code)) {
        key = `num${event.code.slice(6)}`;
    } else if (CODE_TO_KEY[event.code]) {
        key = CODE_TO_KEY[event.code];
    }

    if (!key) return null;

    const mods: string[] = [];
    if (event.ctrlKey) mods.push("Control");
    if (event.altKey) mods.push("Alt");
    if (event.shiftKey) mods.push("Shift");
    if (event.metaKey) mods.push("Super");

    return mods.length ? `${mods.join("+")}+${key}` : key;
}

const NON_SHIFT_MODIFIERS = new Set([
    "Control", "Ctrl", "Alt", "Super", "Meta", "Command", "CommandOrControl"
]);

export function isGlobalSafeAccelerator(accelerator: string): boolean {
    if (!accelerator) return false;
    const parts = accelerator.split("+").map(p => p.trim()).filter(Boolean);
    if (parts.length === 0) return false;
    const key = parts[parts.length - 1];
    if (STANDALONE_SAFE.has(key)) return true;
    const mods = parts.slice(0, -1);
    return mods.some(mod => NON_SHIFT_MODIFIERS.has(mod));
}

export function formatAcceleratorLabel(accelerator: string): string {
    if (!accelerator) return "";
    return accelerator
        .split("+")
        .map(part => {
            if (part === "Control") return "Ctrl";
            if (part === "Super") return "Win/Meta";
            if (part.startsWith("num") && part.length === 4) return `Num ${part[3]}`;
            return part;
        })
        .join(" + ");
}

function notifyAction(showFeedback: boolean, text: string, variant: "default" | "success" | "critical" = "default") {
    if (!showFeedback) return;
    showToast({ text, variant });
}

export function executeKeybindAction(actionId: KeybindActionId, showFeedback: boolean, lang: EwogLanguage): void {
    const voiceApi = VoiceActions as unknown as {
        toggleSelfMute?: () => void;
        toggleSelfDeaf?: () => void;
        setVideoEnabled?: (enabled: boolean) => void;
        setMode?: (mode: string) => void;
        setNoiseCancellation?: (enabled: boolean, location?: { section: string; object: string; }) => void;
    };

    switch (actionId) {
        case "toggleSelfMute": {
            const wasMuted = Boolean(MediaEngineStore?.isSelfMute?.());
            voiceApi?.toggleSelfMute?.();
            notifyAction(
                showFeedback,
                wasMuted ? t("Microphone unmuted", "Mikrofon açıldı", lang) : t("Microphone muted", "Mikrofon susturuldu", lang),
                wasMuted ? "success" : "critical"
            );
            break;
        }
        case "toggleSelfDeafen": {
            const wasDeaf = Boolean(MediaEngineStore?.isSelfDeaf?.());
            voiceApi?.toggleSelfDeaf?.();
            notifyAction(
                showFeedback,
                wasDeaf ? t("Undeafened", "Sağırlaştırma kapatıldı", lang) : t("Deafened", "Sağırlaştırıldı", lang),
                wasDeaf ? "success" : "critical"
            );
            break;
        }
        case "toggleCamera": {
            if (!RTCConnectionStore?.isConnected?.()) {
                notifyAction(showFeedback, t("Join a voice channel first to toggle camera.", "Kamerayı açmak için önce bir ses kanalına katıl.", lang), "default");
                return;
            }
            const wasVideo = Boolean(MediaEngineStore?.isVideoEnabled?.());
            voiceApi?.setVideoEnabled?.(!wasVideo);
            notifyAction(
                showFeedback,
                wasVideo ? t("Camera turned off", "Kamera kapatıldı", lang) : t("Camera turned on", "Kamera açıldı", lang),
                wasVideo ? "critical" : "success"
            );
            break;
        }
        case "disconnectVoice": {
            if (!RTCConnectionStore?.isConnected?.()) {
                notifyAction(showFeedback, t("You are not in a voice channel.", "Şu an bir ses kanalında değilsin.", lang), "default");
                return;
            }
            ChannelActions?.selectVoiceChannel?.(null);
            notifyAction(showFeedback, t("Disconnected from voice", "Ses kanalından ayrıldın", lang), "critical");
            break;
        }
        case "toggleInputMode": {
            const currentMode = MediaEngineStore?.getMode?.();
            const nextMode = currentMode === "PUSH_TO_TALK" ? "VOICE_ACTIVITY" : "PUSH_TO_TALK";
            voiceApi?.setMode?.(nextMode);
            notifyAction(
                showFeedback,
                nextMode === "PUSH_TO_TALK"
                    ? t("Switched to Push-to-Talk", "Bas-Konuş moduna geçildi", lang)
                    : t("Switched to Voice Activity", "Ses Algılama moduna geçildi", lang),
                "default"
            );
            break;
        }
        case "toggleNoiseCancellation": {
            const current = Boolean((MediaEngineStore as unknown as { getNoiseCancellation?: () => boolean; })?.getNoiseCancellation?.());
            voiceApi?.setNoiseCancellation?.(!current, { section: "Ewog", object: "QuickKeybinds" });
            notifyAction(
                showFeedback,
                current ? t("Noise suppression disabled", "Gürültü engelleme kapatıldı", lang) : t("Noise suppression enabled", "Gürültü engelleme açıldı", lang),
                current ? "default" : "success"
            );
            break;
        }
        case "jumpToVoice": {
            const channelId = RTCConnectionStore?.getChannelId?.();
            if (!channelId) {
                notifyAction(showFeedback, t("You are not in a voice channel.", "Şu an bir ses kanalında değilsin.", lang), "default");
                return;
            }
            const channel = ChannelStore?.getChannel?.(channelId);
            const guildId = channel?.guild_id || RTCConnectionStore?.getGuildId?.();
            NavigationRouter.transitionTo(guildId ? `/channels/${guildId}/${channelId}` : `/channels/@me/${channelId}`);
            break;
        }
        case "toggleStreamPrivacy": {
            if (!isPluginEnabled("StreamPrivacy")) {
                notifyAction(showFeedback, t("Enable StreamPrivacy plugin first.", "Önce StreamPrivacy eklentisini etkinleştir.", lang), "default");
                return;
            }
            const wasActive = isBroadcastActive();
            toggleStreamPrivacy();
            notifyAction(
                showFeedback,
                wasActive ? t("Stream privacy disabled", "Yayın gizliliği kapatıldı", lang) : t("Stream privacy enabled (Blur)", "Yayın gizliliği açıldı (Blur)", lang),
                wasActive ? "default" : "success"
            );
            break;
        }
        case "openReportsHub": {
            if (!isPluginEnabled("ReportsHub")) {
                notifyAction(showFeedback, t("Enable ReportsHub plugin first.", "Önce ReportsHub eklentisini etkinleştir.", lang), "default");
                return;
            }
            NavigationRouter.transitionTo(REPORTS_ROUTE);
            break;
        }
        case "openQuickSwitcher": {
            openQuickSwitcher();
            break;
        }
    }
}
