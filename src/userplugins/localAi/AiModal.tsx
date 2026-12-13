import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { isLocked, useLock } from "@userplugins/privacyLock/state";
import { classNameFactory } from "@utils/css";
import { copyWithToast, insertTextIntoChatInputBox } from "@utils/discord";
import { classes } from "@utils/misc";
import type { IconProps } from "@utils/types";
import { Modal, React, showToast, TextInput, useCallback, useEffect, useRef, useState } from "@webpack/common";
import type { KeyboardEvent, ReactNode } from "react";

import type { LocalAiChatMessage, LocalAiResponse } from "./native";

const cl = classNameFactory("vc-localai-");

export interface AiQuickMode {
    id: string;
    label: string;
    title: string;
    prompt: string;
}

export interface AiModalProps extends RenderModalProps {
    title: string;
    subtitle?: string;
    contextLabel?: string;
    contextPreview?: string;
    systemPrompt: string;
    initialPrompt?: string;
    askCustom?: boolean;
    customPromptBuilder?: (question: string) => string;
    quickModes?: AiQuickMode[];
    activeModeId?: string;
    providerLabel: string;
    configuredModel: string;
    runCompletion: (systemPrompt: string, messages: LocalAiChatMessage[]) => Promise<LocalAiResponse>;
}

interface DisplayTurn {
    id: number;
    role: "user" | "assistant";
    text: string;
    model?: string;
    durationMs?: number;
}

type MarkdownBlock =
    | { kind: "code"; lang: string; content: string; }
    | { kind: "heading"; text: string; }
    | { kind: "ul"; items: string[]; }
    | { kind: "ol"; items: string[]; }
    | { kind: "paragraph"; text: string; };

const INLINE_TOKEN_RE = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const HEADING_RE = /^#{1,3}\s+(.+)$/;
const UL_RE = /^\s*[-*•]\s+(.+)$/;
const OL_RE = /^\s*\d+[.)]\s+(.+)$/;

export function SparkleAiIcon({ height = 20, width = 20, className }: IconProps) {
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
            <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
            <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
            <path d="M5 3l.6 1.4L7 5l-1.4.6L5 7l-.6-1.4L3 5l1.4-.6L5 3z" />
        </svg>
    );
}

function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
    const blocks: MarkdownBlock[] = [];
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    let index = 0;

    while (index < lines.length) {
        const line = lines[index];
        const trimmed = line.trim();

        if (!trimmed) {
            index += 1;
            continue;
        }

        if (trimmed.startsWith("```")) {
            const lang = trimmed.slice(3).trim();
            const codeLines: string[] = [];
            index += 1;
            while (index < lines.length && !lines[index].trim().startsWith("```")) {
                codeLines.push(lines[index]);
                index += 1;
            }
            if (index < lines.length) index += 1;
            blocks.push({ kind: "code", lang, content: codeLines.join("\n") });
            continue;
        }

        const headingMatch = HEADING_RE.exec(trimmed);
        if (headingMatch) {
            blocks.push({ kind: "heading", text: headingMatch[1].trim() });
            index += 1;
            continue;
        }

        if (UL_RE.test(line)) {
            const items: string[] = [];
            while (index < lines.length) {
                const match = UL_RE.exec(lines[index]);
                if (!match) break;
                items.push(match[1].trim());
                index += 1;
            }
            blocks.push({ kind: "ul", items });
            continue;
        }

        if (OL_RE.test(line)) {
            const items: string[] = [];
            while (index < lines.length) {
                const match = OL_RE.exec(lines[index]);
                if (!match) break;
                items.push(match[1].trim());
                index += 1;
            }
            blocks.push({ kind: "ol", items });
            continue;
        }

        const paragraphLines: string[] = [];
        while (index < lines.length) {
            const nextLine = lines[index];
            const nextTrimmed = nextLine.trim();
            if (!nextTrimmed || nextTrimmed.startsWith("```") || HEADING_RE.test(nextTrimmed) || UL_RE.test(nextLine) || OL_RE.test(nextLine)) {
                break;
            }
            paragraphLines.push(nextLine);
            index += 1;
        }
        blocks.push({ kind: "paragraph", text: paragraphLines.join("\n") });
    }

    return blocks;
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
    const nodes: ReactNode[] = [];
    let lastIndex = 0;
    let partIndex = 0;

    INLINE_TOKEN_RE.lastIndex = 0;
    let match = INLINE_TOKEN_RE.exec(text);
    while (match !== null) {
        if (match.index > lastIndex) {
            nodes.push(text.slice(lastIndex, match.index));
        }

        const token = match[0];
        if (token.startsWith("`") && token.endsWith("`")) {
            nodes.push(
                <code key={`${keyPrefix}-c-${partIndex}`} className={cl("inline-code")}>
                    {token.slice(1, -1)}
                </code>
            );
        } else if (token.startsWith("**") && token.endsWith("**")) {
            nodes.push(
                <strong key={`${keyPrefix}-b-${partIndex}`}>
                    {token.slice(2, -2)}
                </strong>
            );
        } else {
            nodes.push(token);
        }

        lastIndex = match.index + token.length;
        partIndex += 1;
        match = INLINE_TOKEN_RE.exec(text);
    }

    if (lastIndex < text.length) {
        nodes.push(text.slice(lastIndex));
    }

    return nodes;
}

function formatDurationSeconds(ms: number): string {
    return `${(ms / 1000).toFixed(1)}s`;
}

function MarkdownView({ text, turnId, lang }: { text: string; turnId: number; lang: EwogLanguage; }) {
    const blocks = parseMarkdownBlocks(text);

    return (
        <div className={cl("md")}>
            {blocks.map((block, blockIdx) => {
                const key = `${turnId}-blk-${blockIdx}`;

                if (block.kind === "code") {
                    return (
                        <div key={key} className={cl("codeblock")}>
                            <div className={cl("codeblock-header")}>
                                <span>{block.lang || t("Code", "Kod", lang)}</span>
                                <Button
                                    size="xs"
                                    variant="secondary"
                                    onClick={() => void copyWithToast(block.content, t("Code copied.", "Kod kopyalandı.", lang))}
                                >
                                    {t("Copy", "Kopyala", lang)}
                                </Button>
                            </div>
                            <pre><code>{block.content}</code></pre>
                        </div>
                    );
                }

                if (block.kind === "heading") {
                    return (
                        <h4 key={key} className={cl("md-heading")}>
                            {renderInlineMarkdown(block.text, key)}
                        </h4>
                    );
                }

                if (block.kind === "ul") {
                    return (
                        <ul key={key} className={cl("list")}>
                            {block.items.map((item, itemIdx) => (
                                <li key={`${key}-li-${itemIdx}`}>
                                    {renderInlineMarkdown(item, `${key}-li-${itemIdx}`)}
                                </li>
                            ))}
                        </ul>
                    );
                }

                if (block.kind === "ol") {
                    return (
                        <ol key={key} className={cl("list")}>
                            {block.items.map((item, itemIdx) => (
                                <li key={`${key}-li-${itemIdx}`}>
                                    {renderInlineMarkdown(item, `${key}-li-${itemIdx}`)}
                                </li>
                            ))}
                        </ol>
                    );
                }

                return (
                    <p key={key}>
                        {renderInlineMarkdown(block.text, key)}
                    </p>
                );
            })}
        </div>
    );
}

const AiModalInner = ErrorBoundary.wrap((props: AiModalProps) => {
    const {
        title: initialTitle,
        subtitle,
        contextLabel,
        contextPreview,
        systemPrompt,
        initialPrompt,
        askCustom = false,
        customPromptBuilder,
        quickModes,
        activeModeId: initialModeId,
        providerLabel,
        configuredModel,
        runCompletion,
        onClose,
        transitionState
    } = props;

    const lang = useEwogLanguage();
    useLock(state => state.locked);
    const locked = isLocked();

    const [activeTitle, setActiveTitle] = useState(initialTitle);
    const [activeModeId, setActiveModeId] = useState(initialModeId);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [turns, setTurns] = useState<DisplayTurn[]>([]);
    const [followUp, setFollowUp] = useState("");
    const [lastModel, setLastModel] = useState(configuredModel);
    const [lastDurationMs, setLastDurationMs] = useState<number | null>(null);

    const aliveRef = useRef(true);
    const requestSeqRef = useRef(0);
    const turnIdRef = useRef(1);
    const conversationRef = useRef<LocalAiChatMessage[]>([]);

    const executeRequest = useCallback(async (
        nextConversation: LocalAiChatMessage[],
        nextDisplayTurns: DisplayTurn[]
    ) => {
        const seq = requestSeqRef.current + 1;
        requestSeqRef.current = seq;
        conversationRef.current = nextConversation;

        setTurns(nextDisplayTurns);
        setError(null);
        setLoading(true);

        const response = await runCompletion(systemPrompt, nextConversation);
        if (!aliveRef.current || requestSeqRef.current !== seq) return;

        setLoading(false);

        if (!response.ok) {
            setError(response.error);
            return;
        }

        const assistantTurn: DisplayTurn = {
            id: turnIdRef.current++,
            role: "assistant",
            text: response.text,
            model: response.model,
            durationMs: response.durationMs
        };

        conversationRef.current = [...nextConversation, { role: "assistant", content: response.text }];
        setTurns([...nextDisplayTurns, assistantTurn]);
        setLastModel(response.model);
        setLastDurationMs(response.durationMs);
    }, [runCompletion, systemPrompt]);

    useEffect(() => {
        aliveRef.current = true;
        if (!askCustom && initialPrompt && !isLocked()) {
            void executeRequest([{ role: "user", content: initialPrompt }], []);
        }
        return () => {
            aliveRef.current = false;
            requestSeqRef.current += 1;
        };
    }, [askCustom, initialPrompt, executeRequest]);

    const latestAssistant = turns.slice().reverse().find(turn => turn.role === "assistant");

    function handleRegenerate() {
        if (loading || locked) return;
        const { current } = conversationRef;
        if (current.length === 0) return;

        const trimmedConversation = current[current.length - 1].role === "assistant"
            ? current.slice(0, -1)
            : current;
        if (trimmedConversation.length === 0) return;

        const trimmedTurns = turns.length > 0 && turns[turns.length - 1].role === "assistant"
            ? turns.slice(0, -1)
            : turns;

        void executeRequest(trimmedConversation, trimmedTurns);
    }

    function handleSwitchMode(mode: AiQuickMode) {
        if (loading || locked) return;
        setActiveModeId(mode.id);
        setActiveTitle(mode.title);
        setFollowUp("");
        void executeRequest([{ role: "user", content: mode.prompt }], []);
    }

    function handleSubmitFollowUp() {
        const question = followUp.trim();
        if (!question || loading || locked) return;
        setFollowUp("");

        const isFirstCustom = conversationRef.current.length === 0;
        const wireContent = isFirstCustom && customPromptBuilder
            ? customPromptBuilder(question)
            : question;

        const userTurn: DisplayTurn = {
            id: turnIdRef.current++,
            role: "user",
            text: question
        };

        const nextConversation: LocalAiChatMessage[] = [
            ...conversationRef.current,
            { role: "user", content: wireContent }
        ];
        void executeRequest(nextConversation, [...turns, userTurn]);
    }

    function handleFollowUpKeyDown(e: KeyboardEvent<HTMLInputElement>) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSubmitFollowUp();
        }
    }

    function handleCopyResult() {
        if (!latestAssistant) return;
        void copyWithToast(latestAssistant.text, t("AI response copied to clipboard.", "Yapay zeka yanıtı panoya kopyalandı.", lang));
    }

    function handleInsertIntoChat() {
        if (!latestAssistant) return;
        insertTextIntoChatInputBox(latestAssistant.text);
        showToast({
            text: t("Inserted AI response into chat box.", "Yapay zeka yanıtı sohbet kutusuna eklendi.", lang),
            variant: "success"
        });
        onClose();
    }

    const modalActions: ModalAction[] = [
        {
            text: t("Close", "Kapat", lang),
            variant: "secondary",
            onClick: onClose
        }
    ];

    const badgeText = lastDurationMs !== null
        ? `${lastModel} · ${formatDurationSeconds(lastDurationMs)}`
        : lastModel;

    return (
        <Modal
            transitionState={transitionState}
            onClose={onClose}
            size="lg"
            title={activeTitle}
            subtitle={subtitle}
            actions={modalActions}
        >
            {locked ? (
                <p>{t("LocalAI output is hidden while PrivacyLock is active.", "PrivacyLock etkinken LocalAI çıktısı gizlenir.", lang)}</p>
            ) : (
                <section className={cl("modal")}>
                    <div className={cl("topbar")}>
                        <div className={cl("meta")}>
                            <span className={cl("badge")}>
                                <SparkleAiIcon width={14} height={14} />
                                {badgeText}
                            </span>
                            <span className={classes(cl("badge"), cl("badge-muted"))}>
                                {providerLabel}
                            </span>
                        </div>
                        <div className={cl("toolbar")}>
                            <Button
                                size="xs"
                                variant="secondary"
                                disabled={!latestAssistant || loading}
                                onClick={handleCopyResult}
                            >
                                {t("Copy Result", "Sonucu Kopyala", lang)}
                            </Button>
                            <Button
                                size="xs"
                                variant="primary"
                                disabled={!latestAssistant || loading}
                                onClick={handleInsertIntoChat}
                            >
                                {t("Insert into Chat Box", "Sohbet Kutusuna Ekle", lang)}
                            </Button>
                            <Button
                                size="xs"
                                variant="secondary"
                                disabled={loading || conversationRef.current.length === 0}
                                onClick={handleRegenerate}
                            >
                                {t("Regenerate", "Yeniden Oluştur", lang)}
                            </Button>
                        </div>
                    </div>

                    {quickModes && quickModes.length > 0 ? (
                        <div className={cl("modes")} role="group" aria-label={t("Assistant actions", "Asistan işlemleri", lang)}>
                            {quickModes.map(mode => (
                                <Button
                                    key={mode.id}
                                    size="xs"
                                    variant={activeModeId === mode.id ? "primary" : "secondary"}
                                    disabled={loading}
                                    onClick={() => handleSwitchMode(mode)}
                                >
                                    {mode.label}
                                </Button>
                            ))}
                        </div>
                    ) : null}

                    {contextPreview ? (
                        <div className={cl("context")}>
                            {contextLabel ? <span className={cl("context-label")}>{contextLabel}</span> : null}
                            {contextPreview}
                        </div>
                    ) : null}

                    <div className={cl("output")}>
                        {turns.map(turn => (
                            <article
                                key={turn.id}
                                className={cl("turn", { user: turn.role === "user" })}
                            >
                                {turn.role === "user" ? (
                                    <>
                                        <span className={cl("turn-role")}>{t("Your question", "Sorun", lang)}</span>
                                        <div>{turn.text}</div>
                                    </>
                                ) : (
                                    <MarkdownView text={turn.text} turnId={turn.id} lang={lang} />
                                )}
                            </article>
                        ))}

                        {loading ? (
                            <div className={cl("loading")} role="status" aria-live="polite">
                                <div className={cl("spinner")}>
                                    <SparkleAiIcon width={20} height={20} />
                                </div>
                                <div className={cl("dots")} aria-hidden="true">
                                    <span className={cl("dot")} />
                                    <span className={cl("dot")} />
                                    <span className={cl("dot")} />
                                </div>
                                <div>
                                    {t(`Thinking with ${configuredModel}...`, `${configuredModel} ile yanıt hazırlanıyor...`, lang)}
                                </div>
                            </div>
                        ) : null}

                        {error ? (
                            <div className={cl("error")} role="alert">
                                <div className={cl("error-title")}>
                                    {t("Could not get a response from LocalAI", "LocalAI yanıt üretemedi", lang)}
                                </div>
                                <div>{error}</div>
                                <div>
                                    <Button size="xs" variant="secondary" onClick={handleRegenerate}>
                                        {t("Try Again", "Tekrar Dene", lang)}
                                    </Button>
                                </div>
                            </div>
                        ) : null}
                    </div>

                    <div className={cl("followup")}>
                        <div className={cl("followup-input")}>
                            <TextInput
                                value={followUp}
                                onChange={setFollowUp}
                                onKeyDown={handleFollowUpKeyDown}
                                disabled={loading}
                                placeholder={turns.length === 0 && askCustom
                                    ? t("Ask anything about this message...", "Bu mesaj hakkında istediğini sor...", lang)
                                    : t("Ask a follow-up question...", "Devam sorusu sor...", lang)}
                                aria-label={t("Follow-up prompt", "Devam sorusu", lang)}
                            />
                        </div>
                        <Button
                            size="small"
                            variant="primary"
                            disabled={loading || !followUp.trim()}
                            onClick={handleSubmitFollowUp}
                        >
                            {t("Send", "Gönder", lang)}
                        </Button>
                    </div>
                </section>
            )}
        </Modal>
    );
}, { noop: true });

export function AiModal(props: AiModalProps) {
    return <AiModalInner {...props} />;
}
