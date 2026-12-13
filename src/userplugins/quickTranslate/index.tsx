import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Message } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast, insertTextIntoChatInputBox } from "@utils/discord";
import { classes } from "@utils/misc";
import definePlugin, { type IconProps, OptionType, type PluginNative } from "@utils/types";
import { ComponentDispatch, DraftStore, Menu, showToast, useEffect, useState } from "@webpack/common";
import type { ReactNode } from "react";

import type { TranslateResult } from "./native";

const cl = classNameFactory("vc-quicktranslate-");

const MAX_STORED_TRANSLATIONS = 200;
const MAX_TEXT_LENGTH = 4000;
const WEB_TIMEOUT_MS = 8000;

const settings = definePluginSettings({
    incomingTargetLang: {
        type: OptionType.SELECT,
        description: "Target language used when translating incoming chat messages.",
        options: [
            { label: "Match Ewog language (EN / TR)", value: "auto-ewog", default: true },
            { label: "English (EN)", value: "en" },
            { label: "Turkish (TR)", value: "tr" },
            { label: "German (DE)", value: "de" },
            { label: "French (FR)", value: "fr" },
            { label: "Spanish (ES)", value: "es" },
            { label: "Russian (RU)", value: "ru" },
            { label: "Japanese (JA)", value: "ja" }
        ]
    },
    outgoingTargetLang: {
        type: OptionType.SELECT,
        description: "Target language used by the chat bar button to translate your draft message.",
        options: [
            { label: "English (EN)", value: "en", default: true },
            { label: "Turkish (TR)", value: "tr" },
            { label: "German (DE)", value: "de" },
            { label: "French (FR)", value: "fr" },
            { label: "Spanish (ES)", value: "es" }
        ]
    },
    showChatBarButton: {
        type: OptionType.BOOLEAN,
        description: "Show a quick translate button in the chat input bar to translate your current draft.",
        default: true
    }
});

type TranslationEntry =
    | { status: "loading"; targetLang: string; }
    | { status: "done"; translated: string; detectedLang: string; targetLang: string; }
    | { status: "error"; error: string; targetLang: string; };

interface MessageContextMenuProps {
    message?: Message;
}

const translations = new Map<string, TranslationEntry>();
const messageListeners = new Map<string, Set<() => void>>();
const activeRequests = new Set<AbortController>();
let pendingDraftFrame: number | null = null;

function notifyMessage(messageId: string) {
    const listeners = messageListeners.get(messageId);
    if (!listeners) return;
    for (const listener of listeners) {
        listener();
    }
}

function setTranslation(messageId: string, entry: TranslationEntry) {
    if (!translations.has(messageId) && translations.size >= MAX_STORED_TRANSLATIONS) {
        const oldestKey = translations.keys().next().value;
        if (oldestKey !== undefined) {
            translations.delete(oldestKey);
            notifyMessage(oldestKey);
        }
    }
    translations.set(messageId, entry);
    notifyMessage(messageId);
}

function hideTranslation(messageId: string) {
    if (!translations.delete(messageId)) return;
    notifyMessage(messageId);
}

function resolveIncomingTargetLang(): string {
    const selected = String(settings.plain.incomingTargetLang);
    if (selected === "auto-ewog") return getEwogLanguage();
    return selected;
}

function getMessageText(message: Message): string {
    const content = message.content?.trim();
    if (content) return content;

    if (Array.isArray(message.embeds) && message.embeds.length > 0) {
        const embedText = message.embeds
            .map(embed => [embed.rawTitle, embed.rawDescription].filter(Boolean).join("\n").trim())
            .filter(Boolean)
            .join("\n\n")
            .trim();
        if (embedText) return embedText;
    }

    return "";
}

function getNativeHelper(): PluginNative<typeof import("./native")> | undefined {
    if (IS_WEB || typeof EwogNative === "undefined") return undefined;
    return EwogNative.pluginHelpers?.QuickTranslate as PluginNative<typeof import("./native")> | undefined;
}

async function translateViaWebFallback(text: string, targetLang: string, sourceLang: string): Promise<TranslateResult> {
    const trimmed = text.trim();
    if (!trimmed) {
        return { ok: false, error: t("There is no text to translate.", "Çevrilecek metin yok.") };
    }
    if (trimmed.length > MAX_TEXT_LENGTH) {
        return { ok: false, error: t("Message is too long to translate (maximum 4000 characters).", "Mesaj çevirmek için çok uzun (en fazla 4000 karakter).") };
    }

    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(trimmed)}`;
    const controller = new AbortController();
    activeRequests.add(controller);
    const timer = setTimeout(() => controller.abort(), WEB_TIMEOUT_MS);

    try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) {
            return { ok: false, error: t(`Translation service returned HTTP ${response.status}.`, `Çeviri servisi HTTP ${response.status} döndürdü.`) };
        }
        const payload: unknown = await response.json();
        if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
            return { ok: false, error: t("Could not read the translation response.", "Çeviri yanıtı okunamadı.") };
        }
        const parts: string[] = [];
        for (const segment of payload[0]) {
            if (Array.isArray(segment) && typeof segment[0] === "string") {
                parts.push(segment[0]);
            }
        }
        const translated = parts.join("").trim();
        if (!translated) {
            return { ok: false, error: t("Translation service returned an empty result.", "Çeviri servisi boş sonuç döndürdü.") };
        }
        const detectedLang = typeof payload[2] === "string" && payload[2].trim()
            ? payload[2].trim().toLowerCase()
            : sourceLang;
        return { ok: true, translated, detectedLang };
    } catch {
        return { ok: false, error: t("Could not reach the translation service.", "Çeviri servisine ulaşılamadı.") };
    } finally {
        clearTimeout(timer);
        activeRequests.delete(controller);
    }
}

async function requestTranslation(text: string, targetLang: string, sourceLang = "auto"): Promise<TranslateResult> {
    const native = getNativeHelper();
    if (native?.translateText) {
        try {
            return await native.translateText(text, targetLang, sourceLang);
        } catch {
            return { ok: false, error: t("Translation request failed.", "Çeviri isteği başarısız oldu.") };
        }
    }
    return translateViaWebFallback(text, targetLang, sourceLang);
}

async function translateMessage(message: Message) {
    const text = getMessageText(message);
    if (!text) {
        showToast({ text: t("This message has no text to translate.", "Bu mesajda çevrilecek metin yok."), variant: "default" });
        return;
    }

    const targetLang = resolveIncomingTargetLang();
    setTranslation(message.id, { status: "loading", targetLang });

    const result = await requestTranslation(text, targetLang, "auto");
    if (!translations.has(message.id)) return;

    if (!result.ok) {
        setTranslation(message.id, { status: "error", error: result.error, targetLang });
        return;
    }

    setTranslation(message.id, {
        status: "done",
        translated: result.translated,
        detectedLang: result.detectedLang,
        targetLang
    });
}

function TranslateIcon({ height = 20, width = 20, className }: IconProps) {
    return (
        <svg
            className={className}
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M5 8l6 6" />
            <path d="M4 14l6-6 2-3" />
            <path d="M2 5h12" />
            <path d="M7 2h1" />
            <path d="M22 22l-5-10-5 10" />
            <path d="M14 18h6" />
        </svg>
    );
}

interface TranslationAccessoryProps {
    message: Message;
}

const TranslationAccessory = ErrorBoundary.wrap(({ message }: TranslationAccessoryProps) => {
    const lang = useEwogLanguage();
    const [entry, setEntry] = useState<TranslationEntry | undefined>(() => translations.get(message.id));

    useEffect(() => {
        const sync = () => setEntry(translations.get(message.id));
        sync();

        let listeners = messageListeners.get(message.id);
        if (!listeners) {
            listeners = new Set();
            messageListeners.set(message.id, listeners);
        }
        listeners.add(sync);

        return () => {
            const set = messageListeners.get(message.id);
            if (!set) return;
            set.delete(sync);
            if (set.size === 0) messageListeners.delete(message.id);
        };
    }, [message.id]);

    if (!entry) return null;

    const badgeText = entry.status === "done"
        ? `${entry.detectedLang.toUpperCase()} → ${entry.targetLang.toUpperCase()}`
        : entry.targetLang.toUpperCase();

    return (
        <div className={cl("card", { error: entry.status === "error" })}>
            <div className={cl("header")}>
                <div className={cl("meta")}>
                    <TranslateIcon width={15} height={15} className={cl("icon")} />
                    <span className={cl("badge")}>{badgeText}</span>
                </div>
                <div className={cl("actions")}>
                    {entry.status === "done" ? (
                        <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => void copyWithToast(entry.translated, t("Translation copied.", "Çeviri kopyalandı.", lang))}
                        >
                            {t("Copy", "Kopyala", lang)}
                        </Button>
                    ) : null}
                    {entry.status === "error" ? (
                        <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => void translateMessage(message)}
                        >
                            {t("Retry", "Tekrar Dene", lang)}
                        </Button>
                    ) : null}
                    <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => hideTranslation(message.id)}
                    >
                        {t("Hide", "Gizle", lang)}
                    </Button>
                </div>
            </div>
            {entry.status === "loading" ? (
                <div className={cl("status")}>{t("Translating...", "Çevriliyor...", lang)}</div>
            ) : entry.status === "error" ? (
                <div className={cl("status")}>{entry.error}</div>
            ) : (
                <div className={cl("body")}>{entry.translated}</div>
            )}
        </div>
    );
}, { noop: true });

const CHAT_BAR_KEYS: ["showChatBarButton", "outgoingTargetLang"] = ["showChatBarButton", "outgoingTargetLang"];

const DraftTranslateButton: ChatBarButtonFactory = ({ channel, isAnyChat, type }) => {
    const lang = useEwogLanguage();
    const { showChatBarButton, outgoingTargetLang } = settings.use(CHAT_BAR_KEYS);
    const [busy, setBusy] = useState(false);

    if (!showChatBarButton || !isAnyChat) return null;

    const targetCode = String(outgoingTargetLang).toUpperCase();

    async function handleClick() {
        if (busy) return;
        const draft = DraftStore.getDraft(channel.id, type.drafts.type).trim();
        if (!draft) {
            showToast({
                text: t("Type a message first to translate your draft.", "Taslağını çevirmek için önce bir mesaj yaz.", lang),
                variant: "default"
            });
            return;
        }

        setBusy(true);
        const result = await requestTranslation(draft, String(outgoingTargetLang), "auto");
        setBusy(false);

        if (!result.ok) {
            showToast({ text: result.error, variant: "critical" });
            return;
        }

        ComponentDispatch.dispatchToLastSubscribed("CLEAR_TEXT");
        if (pendingDraftFrame !== null) cancelAnimationFrame(pendingDraftFrame);
        pendingDraftFrame = requestAnimationFrame(() => {
            pendingDraftFrame = null;
            insertTextIntoChatInputBox(result.translated);
        });
    }

    return (
        <ChatBarButton
            tooltip={busy
                ? t("Translating draft...", "Taslak çevriliyor...", lang)
                : t(`Translate draft (${targetCode})`, `Taslağı çevir (${targetCode})`, lang)}
            onClick={() => void handleClick()}
        >
            <TranslateIcon
                width={20}
                height={20}
                className={classes(cl("chat-icon", { busy }))}
            />
        </ChatBarButton>
    );
};

const messageContextMenuPatch: NavContextMenuPatchCallback = (children, props: MessageContextMenuProps) => {
    const { message } = props;
    if (!message || !getMessageText(message)) return;

    const hasTranslation = translations.has(message.id);
    const item: ReactNode = (
        <Menu.MenuItem
            key="ewog-quick-translate-message"
            id="ewog-quick-translate-message"
            label={hasTranslation
                ? t("Hide Translation", "Çeviriyi Gizle")
                : t("Translate Message", "Mesajı Çevir")}
            action={() => {
                if (translations.has(message.id)) {
                    hideTranslation(message.id);
                } else {
                    void translateMessage(message);
                }
            }}
        />
    );

    const group = findGroupChildrenByChildId("copy-text", children)
        ?? findGroupChildrenByChildId("mark-unread", children);

    if (group) {
        group.push(item);
    } else {
        children.push(<Menu.MenuGroup key="ewog-quick-translate-group">{item}</Menu.MenuGroup>);
    }
};

export default definePlugin({
    name: "QuickTranslate",
    description: "Translates chat messages inline with one click and lets you translate your outgoing draft directly from the chat bar.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        message: messageContextMenuPatch
    },

    messagePopoverButton: {
        icon: TranslateIcon,
        render(message) {
            if (!getMessageText(message)) return null;
            const isShown = translations.has(message.id);
            return {
                label: isShown
                    ? t("Hide Translation", "Çeviriyi Gizle")
                    : t("Translate Message", "Mesajı Çevir"),
                icon: TranslateIcon,
                onClick: () => {
                    if (translations.has(message.id)) {
                        hideTranslation(message.id);
                    } else {
                        void translateMessage(message);
                    }
                }
            };
        }
    },

    chatBarButton: {
        icon: TranslateIcon,
        render: DraftTranslateButton
    },

    renderMessageAccessory(props) {
        const message = props.message as Message | undefined;
        if (!message) return null;
        return <TranslationAccessory message={message} />;
    },

    stop() {
        for (const controller of activeRequests) {
            controller.abort();
        }
        activeRequests.clear();
        if (pendingDraftFrame !== null) {
            cancelAnimationFrame(pendingDraftFrame);
            pendingDraftFrame = null;
        }
        const ids = Array.from(translations.keys());
        translations.clear();
        for (const id of ids) {
            notifyMessage(id);
        }
        messageListeners.clear();
    }
});
