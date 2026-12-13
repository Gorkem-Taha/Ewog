import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { type EwogLanguage, getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { ChannelToolbarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, Message } from "@ewog/discord-types";
import { isHiddenTarget, isLocked } from "@userplugins/privacyLock/state";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { classes, parseUrl } from "@utils/misc";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { ChannelStore, closeModal, Menu, MessageStore, openModal, PermissionsBits, PermissionStore, React, SelectedChannelStore, showToast, TextInput, useEffect, useState } from "@webpack/common";
import type { KeyboardEvent, ReactNode } from "react";

import { AiModal, type AiQuickMode, SparkleAiIcon } from "./AiModal";
import type { LocalAiChatMessage, LocalAiModelsResponse, LocalAiProvider, LocalAiResponse, LocalAiSecretStatus } from "./native";

const logger = new Logger("LocalAI");
const cl = classNameFactory("vc-localai-");

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const DEFAULT_LMSTUDIO_URL = "http://127.0.0.1:1234";
const MAX_TRANSCRIPT_CHARS = 18_500;
const MAX_SINGLE_MESSAGE_CHARS = 16_000;
const CONTEXT_PREVIEW_LIMIT = 260;

type MessageActionId = "explain" | "review" | "reply" | "translate" | "custom";

interface MessageContextMenuProps {
    message?: Message;
}

const openModalKeys = new Set<string>();
let pluginActive = false;
let apiKeyMigrationPromise: Promise<void> | undefined;

function isValidHttpUrl(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return false;
    const parsed = parseUrl(trimmed);
    return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:");
}

const settings = definePluginSettings({
    provider: {
        type: OptionType.SELECT,
        description: "Local server or OpenAI-compatible API backend used for AI requests.",
        options: [
            { label: "Ollama (Local — http://127.0.0.1:11434)", value: "ollama", default: true },
            { label: "LM Studio (Local — http://127.0.0.1:1234)", value: "lmstudio" },
            { label: "Custom OpenAI-Compatible API", value: "openai-compat" }
        ],
        onChange(newValue: string) {
            const currentUrl = settings.store.endpointUrl.trim();
            if (newValue === "lmstudio" && (!currentUrl || currentUrl === DEFAULT_OLLAMA_URL)) {
                settings.store.endpointUrl = DEFAULT_LMSTUDIO_URL;
            } else if (newValue === "ollama" && (!currentUrl || currentUrl === DEFAULT_LMSTUDIO_URL)) {
                settings.store.endpointUrl = DEFAULT_OLLAMA_URL;
            }
        }
    },
    endpointUrl: {
        type: OptionType.STRING,
        description: "Base URL for Ollama, LM Studio, or your custom OpenAI-compatible API (http:// or https://).",
        default: DEFAULT_OLLAMA_URL,
        isValid(value: string) {
            if (isValidHttpUrl(value)) return true;
            return t("Endpoint URL must start with http:// or https://.", "Uç nokta adresi http:// veya https:// ile başlamalıdır.");
        }
    },
    model: {
        type: OptionType.STRING,
        description: "Model name to request from your server (for example llama3.2, qwen2.5, gemma3, or gpt-4o-mini).",
        default: "llama3.2",
        isValid(value: string) {
            if (value.trim().length > 0) return true;
            return t("Please enter a model name.", "Lütfen bir model adı gir.");
        }
    },
    apiKey: {
        type: OptionType.STRING,
        description: "Legacy API key storage migrated to OS keyring.",
        default: "",
        hidden: true
    },
    apiKeyStore: {
        type: OptionType.COMPONENT,
        component: () => <LocalAiApiKeySetting />
    },
    summaryMessageCount: {
        type: OptionType.SLIDER,
        description: "Number of recent channel messages to summarize.",
        markers: [20, 40, 60, 80, 100, 150],
        default: 60,
        stickToMarkers: false
    },
    responseLanguage: {
        type: OptionType.SELECT,
        description: "Language that LocalAI uses when writing summaries and replies.",
        options: [
            { label: "Follow Ewog Language (EN / TR)", value: "auto-ewog", default: true },
            { label: "Turkish", value: "tr" },
            { label: "English", value: "en" }
        ]
    }
});

function getNativeHelper(): PluginNative<typeof import("./native")> | undefined {
    if (IS_WEB || typeof EwogNative === "undefined") return undefined;
    return EwogNative.pluginHelpers?.LocalAI as PluginNative<typeof import("./native")> | undefined;
}

function migrateLegacyApiKey(): Promise<void> {
    const legacy = settings.store.apiKey.trim();
    if (!legacy) return Promise.resolve();

    const native = getNativeHelper();
    if (!native?.setApiKey) return Promise.resolve();

    if (apiKeyMigrationPromise) return apiKeyMigrationPromise;

    apiKeyMigrationPromise = native.setApiKey(legacy)
        .then(result => {
            if (result.ok) {
                settings.store.apiKey = "";
            }
        })
        .catch(error => {
            logger.warn("Failed to migrate legacy LocalAI API key to OS keyring.", error);
        })
        .finally(() => {
            apiKeyMigrationPromise = undefined;
        });

    return apiKeyMigrationPromise;
}

function resolveProvider(raw: unknown): LocalAiProvider {
    if (raw === "lmstudio" || raw === "openai-compat") return raw;
    return "ollama";
}

function getProviderLabel(provider: LocalAiProvider, lang: EwogLanguage): string {
    if (provider === "lmstudio") return "LM Studio";
    if (provider === "openai-compat") return t("OpenAI-Compatible", "OpenAI Uyumlu", lang);
    return "Ollama";
}

function resolveResponseLanguage(): EwogLanguage {
    const selected = String(settings.plain.responseLanguage);
    if (selected === "tr") return "tr";
    if (selected === "en") return "en";
    return getEwogLanguage();
}

function resolveEndpointForProvider(provider: LocalAiProvider, rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (trimmed) return trimmed;
    return provider === "lmstudio" ? DEFAULT_LMSTUDIO_URL : DEFAULT_OLLAMA_URL;
}

async function callLocalAi(systemPrompt: string, messages: LocalAiChatMessage[]): Promise<LocalAiResponse> {
    const native = getNativeHelper();
    if (!native?.chatComplete) {
        return {
            ok: false,
            error: t(
                "LocalAI native bridge is only available in the Ewog desktop app.",
                "LocalAI yerel bağlantısı yalnızca Ewog masaüstü uygulamasında kullanılabilir."
            )
        };
    }

    await migrateLegacyApiKey();

    const provider = resolveProvider(settings.plain.provider);
    const endpointUrl = resolveEndpointForProvider(provider, settings.plain.endpointUrl);
    const model = settings.plain.model.trim() || "llama3.2";
    const legacyApiKey = settings.plain.apiKey.trim();

    try {
        return await native.chatComplete({
            provider,
            endpointUrl,
            model,
            apiKey: legacyApiKey,
            systemPrompt,
            messages
        });
    } catch {
        return {
            ok: false,
            error: t("LocalAI request failed unexpectedly.", "LocalAI isteği beklenmedik bir şekilde başarısız oldu.")
        };
    }
}

async function fetchInstalledModels(): Promise<LocalAiModelsResponse> {
    const native = getNativeHelper();
    if (!native?.listLocalModels) {
        return {
            ok: false,
            error: t(
                "Model detection requires the Ewog desktop app.",
                "Model algılama için Ewog masaüstü uygulaması gerekir."
            )
        };
    }

    await migrateLegacyApiKey();

    const provider = resolveProvider(settings.plain.provider);
    const endpointUrl = resolveEndpointForProvider(provider, settings.plain.endpointUrl);
    const legacyApiKey = settings.plain.apiKey.trim();

    try {
        return await native.listLocalModels(endpointUrl, provider, legacyApiKey);
    } catch {
        return {
            ok: false,
            error: t("Could not query local models.", "Yerel modeller sorgulanamadı.")
        };
    }
}

function getMessageAuthorLabel(message: Message): string {
    return message.author?.globalName || message.author?.username || "User";
}

function getMessageText(message: Message): string {
    const parts: string[] = [];
    const content = message.content?.trim();
    if (content) parts.push(content);

    if (Array.isArray(message.embeds) && message.embeds.length > 0) {
        for (const embed of message.embeds) {
            const embedLine = [embed.rawTitle, embed.rawDescription].filter(Boolean).join(" — ").trim();
            if (embedLine) parts.push(embedLine);
        }
    }

    if (parts.length === 0 && Array.isArray(message.attachments) && message.attachments.length > 0) {
        const names = message.attachments
            .map(item => item.filename)
            .filter(Boolean)
            .slice(0, 4);
        if (names.length > 0) {
            parts.push(`[Attachments: ${names.join(", ")}]`);
        }
    }

    return parts.join("\n").trim();
}

function canInspectChannel(channel: Channel | undefined): channel is Channel {
    if (!channel) return false;
    if (isLocked() || isHiddenTarget({ channelId: channel.id, guildId: channel.guild_id })) {
        return false;
    }
    if (channel.guild_id && !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)) {
        return false;
    }
    return true;
}

function formatChannelLabel(channel: Channel, lang: EwogLanguage): string {
    if (channel.name) return `#${channel.name}`;
    return t("Direct Message", "Özel Mesaj", lang);
}

function buildSystemPrompt(responseLang: EwogLanguage): string {
    const langInstruction = responseLang === "tr"
        ? "Write your entire response in natural, clear Turkish."
        : "Write your entire response in clear, natural English.";

    return [
        "You are LocalAI, a concise and privacy-first Discord assistant.",
        langInstruction,
        "Use clean markdown with short bullet points and fenced code blocks when helpful.",
        "Do not invent facts that are not present in the provided Discord messages."
    ].join(" ");
}

function buildSummaryPrompt(channelLabel: string, transcript: string, count: number, responseLang: EwogLanguage): string {
    if (responseLang === "tr") {
        return [
            `${channelLabel} kanalındaki son ${count} mesajı özetle.`,
            "Şu başlıklarla kısa ve net maddeler oluştur: Ana Konular, Kararlar / Sonuçlar ve Açık Sorular (varsa).",
            "",
            transcript
        ].join("\n");
    }

    return [
        `Summarize what was missed in the last ${count} messages from ${channelLabel}.`,
        "Provide a crisp bullet-point summary covering Key Topics, Decisions or Takeaways, and Open Questions (if any).",
        "",
        transcript
    ].join("\n");
}

function buildMessageActionPrompt(action: Exclude<MessageActionId, "custom">, author: string, text: string, responseLang: EwogLanguage): string {
    const clipped = text.slice(0, MAX_SINGLE_MESSAGE_CHARS);
    const block = `[${author}]:\n${clipped}`;

    if (action === "explain") {
        return responseLang === "tr"
            ? `Aşağıdaki Discord mesajını veya kodu adım adım, anlaşılır şekilde açıkla:\n\n${block}`
            : `Explain the following Discord message or code clearly and concisely:\n\n${block}`;
    }

    if (action === "review") {
        return responseLang === "tr"
            ? `Aşağıdaki mesajdaki veya koddaki hataları, mantık sorunlarını ve iyileştirme önerilerini listele. Kod varsa düzeltilmiş halini paylaş:\n\n${block}`
            : `Review the following message or code for bugs, edge cases, and improvements. Include a fixed snippet if code is present:\n\n${block}`;
    }

    if (action === "reply") {
        return responseLang === "tr"
            ? `Aşağıdaki Discord mesajına gönderilebilecek kibar, doğal ve kısa bir yanıt taslağı yaz. Yalnızca doğrudan sohbete yapıştırılabilecek yanıt metnini ver:\n\n${block}`
            : `Draft a polite, natural, ready-to-send reply to the following Discord message. Output only the reply text so it can be pasted directly into chat:\n\n${block}`;
    }

    return responseLang === "tr"
        ? `Aşağıdaki mesajı İngilizce ise doğal Türkçeye, Türkçe ise akıcı İngilizceye çevir ve yazımı/akıcılığı düzelt:\n\n${block}`
        : `Translate the following message between English and Turkish (translate English to Turkish or Turkish to English, or other languages to English) and polish its clarity and grammar:\n\n${block}`;
}

function buildQuickModes(author: string, text: string, uiLang: EwogLanguage, responseLang: EwogLanguage): AiQuickMode[] {
    return [
        {
            id: "explain",
            label: t("Explain", "Açıkla", uiLang),
            title: t("Explain Message / Code", "Mesajı / Kodu Açıkla", uiLang),
            prompt: buildMessageActionPrompt("explain", author, text, responseLang)
        },
        {
            id: "review",
            label: t("Review Code", "Kodu İncele", uiLang),
            title: t("Find Bugs / Review Code", "Kodda Hata Bul / İncele", uiLang),
            prompt: buildMessageActionPrompt("review", author, text, responseLang)
        },
        {
            id: "reply",
            label: t("Draft Reply", "Yanıt Taslağı", uiLang),
            title: t("Draft Polite Reply", "Yanıt Taslağı Yaz", uiLang),
            prompt: buildMessageActionPrompt("reply", author, text, responseLang)
        },
        {
            id: "translate",
            label: t("Translate & Polish", "Çevir ve Düzenle", uiLang),
            title: t("Translate & Polish (EN/TR)", "Çevir ve Düzenle", uiLang),
            prompt: buildMessageActionPrompt("translate", author, text, responseLang)
        }
    ];
}

function openTrackedAiModal(render: (modalProps: { transitionState: number; onClose(): void; }) => ReactNode) {
    if (!pluginActive) return;

    let key = "";
    key = openModal(
        modalProps => render(modalProps),
        {
            onCloseCallback() {
                if (key) openModalKeys.delete(key);
            }
        }
    );
    if (key) openModalKeys.add(key);
}

function collectRecentTranscript(channelId: string, maxCount: number): { transcript: string; count: number; } {
    const channelMessages = MessageStore.getMessages(channelId);
    const list: readonly Message[] = channelMessages?._array ?? [];
    const recent = list.slice(-maxCount);

    const formattedLines: string[] = [];
    let totalChars = 0;

    for (let i = recent.length - 1; i >= 0; i -= 1) {
        const msg = recent[i];
        if (!msg || msg.deleted) continue;
        const text = getMessageText(msg);
        if (!text) continue;

        const author = getMessageAuthorLabel(msg);
        const line = `[${author}]: ${text.replace(/\s+/g, " ").trim()}`;
        if (totalChars + line.length + 1 > MAX_TRANSCRIPT_CHARS) break;

        formattedLines.push(line);
        totalChars += line.length + 1;
    }

    formattedLines.reverse();
    return {
        transcript: formattedLines.join("\n"),
        count: formattedLines.length
    };
}

function openSummarizeCurrentChannel() {
    const uiLang = getEwogLanguage();
    const channelId = SelectedChannelStore.getChannelId();
    const channel = channelId ? ChannelStore.getChannel(channelId) : undefined;

    if (!canInspectChannel(channel)) {
        showToast({
            text: t(
                "Cannot summarize this channel while it is hidden or locked.",
                "Bu kanal gizli veya kilitliyken özetlenemez.",
                uiLang
            ),
            variant: "default"
        });
        return;
    }

    const limit = Math.max(20, Math.min(150, Math.round(settings.plain.summaryMessageCount || 60)));
    const { transcript, count } = collectRecentTranscript(channel.id, limit);

    if (count === 0 || !transcript) {
        showToast({
            text: t("No recent text messages loaded in this channel to summarize.", "Bu kanalda özetlenecek yüklü metin mesajı bulunamadı.", uiLang),
            variant: "default"
        });
        return;
    }

    const responseLang = resolveResponseLanguage();
    const provider = resolveProvider(settings.plain.provider);
    const configuredModel = settings.plain.model.trim() || "llama3.2";
    const channelLabel = formatChannelLabel(channel, uiLang);
    const systemPrompt = buildSystemPrompt(responseLang);
    const initialPrompt = buildSummaryPrompt(channelLabel, transcript, count, responseLang);

    openTrackedAiModal(modalProps => (
        <AiModal
            {...modalProps}
            title={t("Channel Summary", "Kanal Özeti", uiLang)}
            subtitle={t(
                `${channelLabel} · Last ${count} loaded messages`,
                `${channelLabel} · Yüklü son ${count} mesaj`,
                uiLang
            )}
            systemPrompt={systemPrompt}
            initialPrompt={initialPrompt}
            providerLabel={getProviderLabel(provider, uiLang)}
            configuredModel={configuredModel}
            runCompletion={callLocalAi}
        />
    ));
}

function openMessageAssistant(message: Message, action: MessageActionId) {
    const uiLang = getEwogLanguage();
    const channel = ChannelStore.getChannel(message.channel_id);
    if (isLocked() || isHiddenTarget({ channelId: message.channel_id, guildId: channel?.guild_id })) {
        showToast({
            text: t("This conversation is protected by PrivacyLock.", "Bu sohbet PrivacyLock ile korunuyor.", uiLang),
            variant: "default"
        });
        return;
    }

    const text = getMessageText(message);
    if (!text) {
        showToast({
            text: t("This message has no text content for LocalAI to analyze.", "Bu mesajda LocalAI'ın inceleyebileceği metin yok.", uiLang),
            variant: "default"
        });
        return;
    }

    const author = getMessageAuthorLabel(message);
    const responseLang = resolveResponseLanguage();
    const provider = resolveProvider(settings.plain.provider);
    const configuredModel = settings.plain.model.trim() || "llama3.2";
    const systemPrompt = buildSystemPrompt(responseLang);
    const quickModes = buildQuickModes(author, text, uiLang, responseLang);
    const preview = text.length > CONTEXT_PREVIEW_LIMIT
        ? `${text.slice(0, CONTEXT_PREVIEW_LIMIT)}...`
        : text;

    const selectedMode = action === "custom"
        ? undefined
        : quickModes.find(mode => mode.id === action);

    const title = selectedMode
        ? selectedMode.title
        : t("Ask LocalAI", "LocalAI'a Sor", uiLang);

    openTrackedAiModal(modalProps => (
        <AiModal
            {...modalProps}
            title={title}
            subtitle={t(`Message by ${author}`, `${author} mesajı`, uiLang)}
            contextLabel={author}
            contextPreview={preview}
            systemPrompt={systemPrompt}
            initialPrompt={selectedMode?.prompt}
            askCustom={action === "custom"}
            customPromptBuilder={question => {
                const clipped = text.slice(0, MAX_SINGLE_MESSAGE_CHARS);
                return responseLang === "tr"
                    ? `Aşağıdaki Discord mesajı hakkında sorumu yanıtla.\n\n[${author}]:\n${clipped}\n\nSoru: ${question}`
                    : `Answer my question about the following Discord message.\n\n[${author}]:\n${clipped}\n\nQuestion: ${question}`;
            }}
            quickModes={quickModes}
            activeModeId={selectedMode?.id}
            providerLabel={getProviderLabel(provider, uiLang)}
            configuredModel={configuredModel}
            runCompletion={callLocalAi}
        />
    ));
}

const SummarizeToolbarButton = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();

    return (
        <ChannelToolbarButton
            icon={SparkleAiIcon}
            tooltip={t("Summarize Recent Messages", "Son Mesajları Özetle", lang)}
            onClick={openSummarizeCurrentChannel}
        />
    );
}, { noop: true });

const SETTINGS_ABOUT_KEYS: ["provider", "endpointUrl", "model"] = ["provider", "endpointUrl", "model"];
const API_KEY_SETTING_KEYS: ["apiKey"] = ["apiKey"];

const LocalAiApiKeySetting = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const { apiKey: legacyApiKey } = settings.use(API_KEY_SETTING_KEYS);
    const native = getNativeHelper();
    const hasNativeBridge = typeof native?.hasApiKey === "function"
        && typeof native.setApiKey === "function"
        && typeof native.clearApiKey === "function";

    const [status, setStatus] = useState<LocalAiSecretStatus | null>(null);
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!native?.hasApiKey) return;
        let alive = true;

        void (async () => {
            await migrateLegacyApiKey();
            const current = await native.hasApiKey();
            if (alive) setStatus(current);
        })().catch(error => {
            logger.warn("Failed to read LocalAI API key status.", error);
        });

        return () => {
            alive = false;
        };
    }, [native]);

    async function refreshStatus() {
        if (!native?.hasApiKey) return;
        const current = await native.hasApiKey();
        setStatus(current);
    }

    async function handleSave() {
        const trimmed = draft.trim();
        if (busy || !trimmed || !native?.setApiKey) return;

        setBusy(true);
        try {
            const result = await native.setApiKey(trimmed);
            if (!result.ok) {
                showToast({ text: result.error, variant: "critical" });
                return;
            }
            settings.store.apiKey = "";
            setDraft("");
            await refreshStatus();
            showToast({
                text: t(
                    "API key encrypted and saved in OS keyring.",
                    "API anahtarı işletim sistemi anahtarlığına şifreli olarak kaydedildi.",
                    lang
                ),
                variant: "success"
            });
        } catch {
            showToast({
                text: t("Could not save API key.", "API anahtarı kaydedilemedi.", lang),
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    }

    async function handleClear() {
        if (busy || !native?.clearApiKey) return;

        setBusy(true);
        try {
            const result = await native.clearApiKey();
            if (!result.ok) {
                showToast({ text: result.error, variant: "critical" });
                return;
            }
            settings.store.apiKey = "";
            setDraft("");
            await refreshStatus();
            showToast({
                text: t("API key cleared.", "API anahtarı temizlendi.", lang),
                variant: "success"
            });
        } catch {
            showToast({
                text: t("Could not clear API key.", "API anahtarı temizlenemedi.", lang),
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    }

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key === "Enter" && draft.trim() && status?.available && !busy) {
            event.preventDefault();
            void handleSave();
        }
    }

    const canClear = Boolean(status?.configured || legacyApiKey.trim());
    const keyringUnavailable = Boolean(status && !status.available);

    let badgeLabel = t("Checking...", "Kontrol ediliyor...", lang);
    let badgeToneClass = cl("badge-muted");

    if (!hasNativeBridge) {
        badgeLabel = t("Desktop app required", "Masaüstü uygulaması gerekli", lang);
        badgeToneClass = cl("about-status-error");
    } else if (keyringUnavailable) {
        badgeLabel = t("OS keyring unavailable", "Sistem anahtarlığı kullanılamıyor", lang);
        badgeToneClass = cl("about-status-error");
    } else if (status?.configured) {
        badgeLabel = t("Encrypted & saved in OS keyring", "İşletim sistemi anahtarlığında şifreli kayıtlı", lang);
        badgeToneClass = cl("about-status-ok");
    } else if (status) {
        badgeLabel = t("Not set", "Ayarlı değil", lang);
        badgeToneClass = cl("badge-muted");
    }

    return (
        <div className={cl("about")}>
            <div className={cl("about-header")}>
                <span className={cl("about-title")}>
                    {t("API Key (Optional)", "API Anahtarı (İsteğe Bağlı)", lang)}
                </span>
                <span className={classes(cl("badge"), badgeToneClass)}>
                    {badgeLabel}
                </span>
            </div>
            <p className={cl("about-desc")}>
                {t(
                    "Optional Bearer token for custom OpenAI-compatible endpoints. Stored encrypted in your OS keyring and never kept in plaintext settings.",
                    "Özel OpenAI uyumlu uç noktalar için isteğe bağlı Bearer anahtarı. İşletim sistemi anahtarlığında şifreli olarak saklanır ve düz metin ayar dosyasında tutulmaz.",
                    lang
                )}
            </p>
            {keyringUnavailable ? (
                <div className={classes(cl("about-status"), cl("about-status-error"))}>
                    {t(
                        "OS secure keyring storage (safeStorage) is unavailable on this system. Enable or unlock a system keyring (such as GNOME Keyring or KWallet on Linux) to store encrypted API keys.",
                        "İşletim sistemi güvenli anahtarlığı (safeStorage) bu sistemde kullanılamıyor. Şifreli API anahtarı kaydetmek için sistem anahtarlığını (Linux'ta GNOME Keyring veya KWallet gibi) etkinleştirin.",
                        lang
                    )}
                    {status?.backend ? ` (${status.backend})` : ""}
                </div>
            ) : null}
            <div className={cl("followup")}>
                <div className={cl("followup-input")}>
                    <TextInput
                        type="password"
                        autoComplete="off"
                        value={draft}
                        onChange={setDraft}
                        onKeyDown={handleKeyDown}
                        disabled={busy || !hasNativeBridge || !status?.available}
                        maxLength={512}
                        placeholder={status?.configured
                            ? t("Enter a new API key to replace the saved one", "Kayıtlı anahtarı değiştirmek için yeni API anahtarı gir", lang)
                            : t("sk-... (optional)", "sk-... (isteğe bağlı)", lang)}
                        aria-label={t("API Key", "API Anahtarı", lang)}
                    />
                </div>
                <Button
                    size="small"
                    variant="primary"
                    disabled={busy || !hasNativeBridge || !status?.available || !draft.trim()}
                    onClick={() => void handleSave()}
                >
                    {t("Save", "Kaydet", lang)}
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    disabled={busy || !hasNativeBridge || !canClear}
                    onClick={() => void handleClear()}
                >
                    {t("Clear", "Temizle", lang)}
                </Button>
            </div>
        </div>
    );
}, { noop: true });

const LocalAiSettingsAbout = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const { provider: rawProvider, endpointUrl, model } = settings.use(SETTINGS_ABOUT_KEYS);
    const provider = resolveProvider(rawProvider);
    const resolvedEndpoint = resolveEndpointForProvider(provider, endpointUrl);

    const [checking, setChecking] = useState(false);
    const [models, setModels] = useState<string[]>([]);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [statusOk, setStatusOk] = useState<boolean | null>(null);

    async function handleDetectModels() {
        if (checking) return;
        setChecking(true);
        setStatusMessage(null);
        setStatusOk(null);

        const result = await fetchInstalledModels();
        setChecking(false);

        if (!result.ok) {
            setModels([]);
            setStatusOk(false);
            setStatusMessage(result.error);
            return;
        }

        setModels(result.models);
        setStatusOk(true);
        if (result.models.length === 0) {
            setStatusMessage(
                t(
                    "Connected, but no installed models were returned by the server.",
                    "Bağlantı başarılı ancak sunucu yüklü model döndürmedi.",
                    lang
                )
            );
        } else {
            setStatusMessage(
                t(
                    `Connected to ${getProviderLabel(provider, lang)} · ${result.models.length} models found. Click one to select it.`,
                    `${getProviderLabel(provider, lang)} bağlantısı kuruldu · ${result.models.length} model bulundu. Seçmek için birine tıkla.`,
                    lang
                )
            );
        }
    }

    function handleSelectModel(modelName: string) {
        settings.store.model = modelName;
        showToast({
            text: t(`Selected model: ${modelName}`, `Seçilen model: ${modelName}`, lang),
            variant: "success"
        });
    }

    return (
        <div className={cl("about")}>
            <div className={cl("about-header")}>
                <div className={cl("about-title")}>
                    <SparkleAiIcon width={18} height={18} />
                    <span>{t("LocalAI Connection & Model Discovery", "LocalAI Bağlantısı ve Model Algılama", lang)}</span>
                </div>
                <Button
                    size="small"
                    variant="primary"
                    disabled={checking}
                    onClick={() => void handleDetectModels()}
                >
                    {checking
                        ? t("Checking...", "Kontrol ediliyor...", lang)
                        : t("Detect Local Models & Test Connection", "Yerel Modelleri Algıla ve Bağlantıyı Test Et", lang)}
                </Button>
            </div>
            <p className={cl("about-desc")}>
                {t(
                    `Requests go directly to your configured endpoint (${resolvedEndpoint}). Use local Ollama or LM Studio to keep all chat messages on your machine.`,
                    `İstekler doğrudan ayarladığın uç noktaya (${resolvedEndpoint}) gider. Tüm sohbet mesajlarını bilgisayarında tutmak için yerel Ollama veya LM Studio kullanabilirsin.`,
                    lang
                )}
            </p>
            {statusMessage ? (
                <div
                    className={classes(
                        cl("about-status"),
                        statusOk ? cl("about-status-ok") : cl("about-status-error")
                    )}
                >
                    {statusMessage}
                </div>
            ) : null}
            {models.length > 0 ? (
                <div className={cl("models")}>
                    {models.map(item => (
                        <Button
                            key={item}
                            size="xs"
                            variant={model.trim() === item ? "primary" : "secondary"}
                            onClick={() => handleSelectModel(item)}
                        >
                            {item}
                        </Button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}, { noop: true });

const patchMessageContextMenu: NavContextMenuPatchCallback = (children, props: MessageContextMenuProps) => {
    const { message } = props;
    if (!message || !getMessageText(message)) return;

    const channel = ChannelStore.getChannel(message.channel_id);
    if (isLocked() || isHiddenTarget({ channelId: message.channel_id, guildId: channel?.guild_id })) {
        return;
    }

    const submenu: ReactNode = (
        <Menu.MenuItem
            key="vc-localai-menu"
            id="vc-localai-menu"
            label={t("LocalAI Assistant", "LocalAI Asistanı")}
            leadingAccessory={{ type: "icon", icon: SparkleAiIcon }}
        >
            <Menu.MenuItem
                id="vc-localai-explain"
                label={t("Explain Message / Code", "Mesajı / Kodu Açıkla")}
                action={() => openMessageAssistant(message, "explain")}
            />
            <Menu.MenuItem
                id="vc-localai-review"
                label={t("Find Bugs / Review Code", "Kodda Hata Bul / İncele")}
                action={() => openMessageAssistant(message, "review")}
            />
            <Menu.MenuItem
                id="vc-localai-reply"
                label={t("Draft Polite Reply", "Yanıt Taslağı Yaz")}
                action={() => openMessageAssistant(message, "reply")}
            />
            <Menu.MenuItem
                id="vc-localai-translate"
                label={t("Translate & Polish (EN/TR)", "Çevir ve Düzenle")}
                action={() => openMessageAssistant(message, "translate")}
            />
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-localai-custom"
                label={t("Ask Custom Question...", "Özel Soru Sor...")}
                action={() => openMessageAssistant(message, "custom")}
            />
        </Menu.MenuItem>
    );

    const group = findGroupChildrenByChildId("copy-text", children)
        ?? findGroupChildrenByChildId("mark-unread", children);

    if (group) {
        group.push(submenu);
    } else {
        children.push(<Menu.MenuGroup key="vc-localai-group">{submenu}</Menu.MenuGroup>);
    }
};

export default definePlugin({
    name: "LocalAI",
    description: "Privacy-first AI chat summarizer and message assistant powered by your own local Ollama / LM Studio server or optional custom OpenAI-compatible API key.",
    tags: ["Chat", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI", "MessagePopoverAPI"],
    enabledByDefault: true,
    settings,
    settingsAboutComponent: LocalAiSettingsAbout,

    headerBarButton: {
        icon: SparkleAiIcon,
        location: "channeltoolbar",
        priority: 4,
        render: () => <SummarizeToolbarButton />
    },

    contextMenus: {
        message: patchMessageContextMenu
    },

    messagePopoverButton: {
        icon: SparkleAiIcon,
        render(message) {
            if (!getMessageText(message)) return null;
            const channel = ChannelStore.getChannel(message.channel_id);
            if (isLocked() || isHiddenTarget({ channelId: message.channel_id, guildId: channel?.guild_id })) {
                return null;
            }
            return {
                label: t("LocalAI Assistant", "LocalAI Asistanı"),
                icon: SparkleAiIcon,
                onClick: () => openMessageAssistant(message, "explain")
            };
        }
    },

    start() {
        pluginActive = true;
        void migrateLegacyApiKey();
    },

    stop() {
        pluginActive = false;
        for (const key of openModalKeys) {
            closeModal(key);
        }
        openModalKeys.clear();
    }
});
