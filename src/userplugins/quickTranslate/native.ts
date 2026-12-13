import type { IpcMainInvokeEvent } from "electron";

const MAX_TEXT_LENGTH = 4000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const LANG_CODE_RE = /^[a-z]{2,3}(?:-[a-z]{2})?$/i;

export type TranslateResult =
    | { ok: true; translated: string; detectedLang: string; }
    | { ok: false; error: string; };

function isValidLangCode(value: unknown, allowAuto: boolean): value is string {
    if (typeof value !== "string") return false;
    const cleaned = value.trim().toLowerCase();
    if (allowAuto && cleaned === "auto") return true;
    return cleaned.length >= 2 && cleaned.length <= 5 && LANG_CODE_RE.test(cleaned);
}

function extractTranslatedPayload(payload: unknown, fallbackLang: string): { translated: string; detectedLang: string; } | null {
    if (!Array.isArray(payload) || !Array.isArray(payload[0])) return null;

    const parts: string[] = [];
    for (const segment of payload[0]) {
        if (Array.isArray(segment) && typeof segment[0] === "string") {
            parts.push(segment[0]);
        }
    }

    const translated = parts.join("").trim();
    if (!translated) return null;

    const detectedLang = typeof payload[2] === "string" && payload[2].trim()
        ? payload[2].trim().toLowerCase()
        : fallbackLang;

    return { translated, detectedLang };
}

export async function translateText(
    _event: IpcMainInvokeEvent,
    text: string,
    targetLang: string,
    sourceLang = "auto"
): Promise<TranslateResult> {
    if (typeof text !== "string") {
        return { ok: false, error: "Text to translate must be a string." };
    }

    const trimmed = text.trim();
    if (!trimmed) {
        return { ok: false, error: "There is no text to translate." };
    }
    if (trimmed.length > MAX_TEXT_LENGTH) {
        return { ok: false, error: "Message is too long to translate (maximum 4000 characters)." };
    }

    if (!isValidLangCode(targetLang, false)) {
        return { ok: false, error: "Invalid target language code." };
    }
    if (!isValidLangCode(sourceLang, true)) {
        return { ok: false, error: "Invalid source language code." };
    }

    const src = sourceLang.trim().toLowerCase();
    const tgt = targetLang.trim().toLowerCase();
    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(src)}&tl=${encodeURIComponent(tgt)}&dt=t&q=${encodeURIComponent(trimmed)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
        const response = await fetch(endpoint, {
            method: "GET",
            headers: {
                Accept: "application/json"
            },
            signal: controller.signal
        });

        if (!response.ok) {
            return { ok: false, error: `Translation service returned HTTP ${response.status}.` };
        }

        const raw = await response.text();
        if (raw.length > MAX_RESPONSE_BYTES) {
            return { ok: false, error: "Translation response exceeded the size limit." };
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { ok: false, error: "Could not read the translation response." };
        }

        const extracted = extractTranslatedPayload(parsed, src);
        if (!extracted) {
            return { ok: false, error: "Translation service returned an empty result." };
        }

        return {
            ok: true,
            translated: extracted.translated,
            detectedLang: extracted.detectedLang
        };
    } catch (error) {
        const isAbort = error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
        return {
            ok: false,
            error: isAbort
                ? "Translation timed out. Please try again."
                : "Could not reach the translation service."
        };
    } finally {
        clearTimeout(timer);
    }
}
