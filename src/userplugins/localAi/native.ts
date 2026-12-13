import { DATA_DIR } from "@main/utils/constants";
import { randomUUID } from "crypto";
import { type IpcMainInvokeEvent, safeStorage } from "electron";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { join } from "path";

export type LocalAiProvider = "ollama" | "lmstudio" | "openai-compat";

export interface LocalAiChatMessage {
    role: "user" | "assistant";
    content: string;
}

export interface LocalAiRequest {
    provider: LocalAiProvider;
    endpointUrl: string;
    model: string;
    apiKey?: string;
    systemPrompt: string;
    messages: LocalAiChatMessage[];
}

export type LocalAiResponse =
    | { ok: true; text: string; model: string; durationMs: number; }
    | { ok: false; error: string; };

export type LocalAiModelsResponse =
    | { ok: true; models: string[]; }
    | { ok: false; error: string; };

export interface LocalAiSecretStatus {
    available: boolean;
    configured: boolean;
    backend?: string;
}

export type LocalAiSecretWriteResult =
    | { ok: true; configured: boolean; }
    | { ok: false; error: string; };

const API_KEY_SECRET_PATH = join(DATA_DIR, "ewog-localai-secret.enc");

const MAX_PROMPT_CHARS = 24_000;
const MAX_MODEL_LENGTH = 160;
const MAX_API_KEY_LENGTH = 512;
const MAX_MESSAGES = 24;
const CHAT_TIMEOUT_MS = 45_000;
const MODELS_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_ERROR_PREVIEW = 220;

const VALID_PROVIDERS: ReadonlySet<string> = new Set(["ollama", "lmstudio", "openai-compat"]);
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const IPV6_LINK_LOCAL_RE = /^fe[89ab][0-9a-f]:/i;
const IPV6_UNIQUE_LOCAL_RE = /^f[cd][0-9a-f]{2}:/i;

let secretQueue = Promise.resolve();

function serialSecret<T>(operation: () => Promise<T>): Promise<T> {
    const result = secretQueue.then(operation);
    secretQueue = result.then(() => undefined, () => undefined);
    return result;
}

function getKeyringInfo(): { available: boolean; backend?: string; } {
    let backend: string | undefined;
    if (process.platform === "linux" && typeof safeStorage.getSelectedStorageBackend === "function") {
        try {
            backend = safeStorage.getSelectedStorageBackend();
        } catch {
            backend = undefined;
        }
    }

    if (!safeStorage.isEncryptionAvailable()) {
        return backend !== undefined ? { available: false, backend } : { available: false };
    }

    if (process.platform === "linux" && (backend === "basic_text" || backend === "unknown")) {
        return { available: false, backend };
    }

    return backend !== undefined ? { available: true, backend } : { available: true };
}

function isEnoent(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

async function readSecretPayload(): Promise<string | null> {
    try {
        const raw = (await readFile(API_KEY_SECRET_PATH, "utf8")).trim();
        return raw || null;
    } catch {
        return null;
    }
}

async function deleteSecretFile(): Promise<void> {
    try {
        await unlink(API_KEY_SECRET_PATH);
    } catch (error) {
        if (!isEnoent(error)) throw error;
    }
}

async function loadStoredApiKey(): Promise<string | undefined> {
    if (!getKeyringInfo().available) return undefined;
    const raw = await readSecretPayload();
    if (!raw) return undefined;
    try {
        const decrypted = safeStorage.decryptString(Buffer.from(raw, "base64")).trim();
        if (!decrypted || decrypted.length > MAX_API_KEY_LENGTH || /[\r\n]/.test(decrypted)) {
            return undefined;
        }
        return decrypted;
    } catch {
        return undefined;
    }
}

export function hasApiKey(_event: IpcMainInvokeEvent): Promise<LocalAiSecretStatus> {
    return serialSecret(async () => {
        const info = getKeyringInfo();
        const configured = info.available
            ? Boolean(await loadStoredApiKey())
            : Boolean(await readSecretPayload());
        return info.backend !== undefined
            ? { available: info.available, configured, backend: info.backend }
            : { available: info.available, configured };
    });
}

export function setApiKey(_event: IpcMainInvokeEvent, value: unknown): Promise<LocalAiSecretWriteResult> {
    return serialSecret(async () => {
        if (typeof value !== "string") {
            return { ok: false, error: "API key must be a string." };
        }
        const trimmed = value.trim();
        if (!trimmed) {
            try {
                await deleteSecretFile();
                return { ok: true, configured: false };
            } catch {
                return { ok: false, error: "Could not clear stored API key." };
            }
        }
        if (trimmed.length > MAX_API_KEY_LENGTH || /[\r\n]/.test(trimmed)) {
            return { ok: false, error: "API key is invalid." };
        }
        if (!getKeyringInfo().available) {
            return { ok: false, error: "OS secure keyring is unavailable on this system." };
        }

        const tempPath = `${API_KEY_SECRET_PATH}.${randomUUID()}`;
        try {
            const encrypted = safeStorage.encryptString(trimmed).toString("base64");
            await mkdir(DATA_DIR, { recursive: true });
            await writeFile(tempPath, encrypted, { mode: 0o600, flag: "wx", encoding: "utf8" });
            await rename(tempPath, API_KEY_SECRET_PATH);
            return { ok: true, configured: true };
        } catch {
            return { ok: false, error: "Could not save encrypted API key." };
        } finally {
            await unlink(tempPath).catch(() => undefined);
        }
    });
}

export function clearApiKey(_event: IpcMainInvokeEvent): Promise<LocalAiSecretWriteResult> {
    return serialSecret(async () => {
        try {
            await deleteSecretFile();
            return { ok: true, configured: false };
        } catch {
            return { ok: false, error: "Could not remove stored API key." };
        }
    });
}

function isValidProvider(value: unknown): value is LocalAiProvider {
    return typeof value === "string" && VALID_PROVIDERS.has(value);
}

function stripIpv6Brackets(hostname: string): string {
    return hostname.startsWith("[") && hostname.endsWith("]")
        ? hostname.slice(1, -1)
        : hostname;
}

function isLoopbackHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    return LOOPBACK_HOSTS.has(normalized) || LOOPBACK_HOSTS.has(stripIpv6Brackets(normalized));
}

function isBlockedHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase().replace(/\.+$/, "");
    const bare = stripIpv6Brackets(normalized);

    if (
        bare === "0.0.0.0" ||
        bare === "::" ||
        bare === "metadata.google.internal" ||
        bare.endsWith(".metadata.google.internal")
    ) {
        return true;
    }

    if (bare.startsWith("169.254.")) {
        return true;
    }

    if (bare.includes(":")) {
        if (IPV6_LINK_LOCAL_RE.test(bare) || IPV6_UNIQUE_LOCAL_RE.test(bare)) {
            return true;
        }
        if (
            bare === "::ffff:0:0" ||
            bare === "::ffff:0.0.0.0" ||
            bare.startsWith("::ffff:a9fe:") ||
            bare.startsWith("::ffff:169.254.")
        ) {
            return true;
        }
    }

    return false;
}

function validateEndpointUrl(
    rawUrl: unknown,
    provider: LocalAiProvider
): { ok: true; base: string; } | { ok: false; error: string; } {
    if (typeof rawUrl !== "string") {
        return { ok: false, error: "Endpoint URL must start with http:// or https://." };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 512) {
        return { ok: false, error: "Endpoint URL must start with http:// or https://." };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return { ok: false, error: "Endpoint URL must be a valid http:// or https:// URL." };
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, error: "Endpoint URL must start with http:// or https://." };
    }

    if (parsed.username || parsed.password) {
        return { ok: false, error: "Endpoint URL must not include embedded credentials." };
    }

    const { hostname } = parsed;
    if (isBlockedHost(hostname)) {
        return { ok: false, error: "Endpoint host is blocked for security reasons." };
    }

    const loopback = isLoopbackHost(hostname);
    if ((provider === "ollama" || provider === "lmstudio") && !loopback) {
        return {
            ok: false,
            error: "Ollama and LM Studio endpoints must use a loopback host (127.0.0.1, localhost, or ::1)."
        };
    }

    if (provider === "openai-compat" && !loopback && parsed.protocol !== "https:") {
        return {
            ok: false,
            error: "Remote OpenAI-compatible endpoints must use https://."
        };
    }

    return { ok: true, base: parsed.toString().replace(/\/+$/, "") };
}

function normalizeOllamaBase(base: string): string {
    return base.replace(/\/api(?:\/(?:chat|tags|generate))?$/i, "");
}

function normalizeOpenAiBase(base: string): string {
    return base.replace(/\/v1(?:\/(?:chat\/completions|models))?$/i, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeErrorSnippet(text: string): string {
    return text.replace(/\s+/g, " ").trim().slice(0, MAX_ERROR_PREVIEW);
}

function extractServerError(rawBody: string): string | null {
    const trimmed = rawBody.trim();
    if (!trimmed) return null;

    try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) {
            if (typeof parsed.error === "string" && parsed.error.trim()) {
                return sanitizeErrorSnippet(parsed.error);
            }
            if (isRecord(parsed.error) && typeof parsed.error.message === "string" && parsed.error.message.trim()) {
                return sanitizeErrorSnippet(parsed.error.message);
            }
            if (typeof parsed.message === "string" && parsed.message.trim()) {
                return sanitizeErrorSnippet(parsed.message);
            }
        }
    } catch {
        return null;
    }

    return null;
}

function formatConnectionError(provider: LocalAiProvider, base: string, isTimeout: boolean, timeoutSeconds: number): string {
    if (isTimeout) {
        return `The request timed out after ${timeoutSeconds} seconds. Try a smaller model or fewer messages.`;
    }
    if (provider === "ollama") {
        return `Could not connect to ${base}. Make sure Ollama is running (ollama serve).`;
    }
    if (provider === "lmstudio") {
        return `Could not connect to ${base}. Make sure the LM Studio local server is running.`;
    }
    return `Could not connect to ${base}. Check your endpoint URL and network connection.`;
}

function formatHttpError(status: number, provider: LocalAiProvider, model: string, rawBody: string): string {
    if (status === 401 || status === 403) {
        return `Authentication failed (HTTP ${status}). Check your API key in LocalAI settings.`;
    }

    const detail = extractServerError(rawBody);
    if (status === 404 && provider === "ollama" && model) {
        if (detail) {
            return `${detail} (run "ollama pull ${model}" if the model is not installed).`;
        }
        return `Model "${model}" was not found on Ollama. Run "ollama pull ${model}" or pick an installed model in settings.`;
    }

    if (detail) {
        return `AI server returned HTTP ${status}: ${detail}`;
    }
    return `AI server returned HTTP ${status}.`;
}

async function readLimitedText(response: Response): Promise<{ ok: true; text: string; } | { ok: false; error: string; }> {
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
            return { ok: false, error: "AI response exceeded the 512 KB size limit." };
        }
    }

    if (!response.body) {
        const text = await response.text();
        if (Buffer.byteLength(text, "utf8") > MAX_RESPONSE_BYTES) {
            return { ok: false, error: "AI response exceeded the 512 KB size limit." };
        }
        return { ok: true, text };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;

            totalBytes += value.byteLength;
            if (totalBytes > MAX_RESPONSE_BYTES) {
                await reader.cancel();
                return { ok: false, error: "AI response exceeded the 512 KB size limit." };
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function extractChatText(provider: LocalAiProvider, payload: unknown, fallbackModel: string): { text: string; model: string; } | null {
    if (!isRecord(payload)) return null;

    const reportedModel = typeof payload.model === "string" && payload.model.trim()
        ? payload.model.trim()
        : fallbackModel;

    if (provider === "ollama") {
        if (isRecord(payload.message) && typeof payload.message.content === "string") {
            const text = payload.message.content.trim();
            if (text) return { text, model: reportedModel };
        }
        if (typeof payload.response === "string" && payload.response.trim()) {
            return { text: payload.response.trim(), model: reportedModel };
        }
        return null;
    }

    if (Array.isArray(payload.choices) && payload.choices.length > 0) {
        const firstChoice = payload.choices[0];
        if (isRecord(firstChoice)) {
            if (isRecord(firstChoice.message) && typeof firstChoice.message.content === "string") {
                const text = firstChoice.message.content.trim();
                if (text) return { text, model: reportedModel };
            }
            if (typeof firstChoice.text === "string" && firstChoice.text.trim()) {
                return { text: firstChoice.text.trim(), model: reportedModel };
            }
        }
    }

    return null;
}

function extractModelIds(provider: LocalAiProvider, payload: unknown): string[] {
    if (!isRecord(payload)) return [];

    const names = new Set<string>();
    if (provider === "ollama") {
        if (Array.isArray(payload.models)) {
            for (const entry of payload.models) {
                if (isRecord(entry) && typeof entry.name === "string" && entry.name.trim()) {
                    names.add(entry.name.trim());
                } else if (isRecord(entry) && typeof entry.model === "string" && entry.model.trim()) {
                    names.add(entry.model.trim());
                }
            }
        }
    } else if (Array.isArray(payload.data)) {
        for (const entry of payload.data) {
            if (isRecord(entry) && typeof entry.id === "string" && entry.id.trim()) {
                names.add(entry.id.trim());
            }
        }
    }

    return Array.from(names).sort((a, b) => a.localeCompare(b));
}

export async function chatComplete(
    _event: IpcMainInvokeEvent,
    req: LocalAiRequest
): Promise<LocalAiResponse> {
    if (!isRecord(req)) {
        return { ok: false, error: "Invalid AI request payload." };
    }

    const { provider, endpointUrl, model, apiKey, systemPrompt, messages } = req;

    if (!isValidProvider(provider)) {
        return { ok: false, error: "Unsupported AI provider selected." };
    }

    const validated = validateEndpointUrl(endpointUrl, provider);
    if (!validated.ok) {
        return validated;
    }
    const { base } = validated;

    if (typeof model !== "string" || !model.trim() || model.trim().length > MAX_MODEL_LENGTH) {
        return { ok: false, error: "Please configure a valid AI model name in LocalAI settings." };
    }
    const cleanModel = model.trim();

    if (apiKey !== undefined && (typeof apiKey !== "string" || apiKey.length > MAX_API_KEY_LENGTH || /[\r\n]/.test(apiKey))) {
        return { ok: false, error: "API key is invalid." };
    }
    const storedApiKey = await serialSecret(() => loadStoredApiKey());
    const explicitApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    const cleanApiKey = storedApiKey || explicitApiKey;

    if (typeof systemPrompt !== "string") {
        return { ok: false, error: "System prompt must be a string." };
    }
    const cleanSystem = systemPrompt.trim();

    if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
        return { ok: false, error: "AI request must include at least one message." };
    }

    const wireMessages: Array<{ role: "system" | "user" | "assistant"; content: string; }> = [];
    let totalChars = cleanSystem.length;

    if (cleanSystem) {
        wireMessages.push({ role: "system", content: cleanSystem });
    }

    for (const msg of messages) {
        if (!isRecord(msg) || (msg.role !== "user" && msg.role !== "assistant") || typeof msg.content !== "string") {
            return { ok: false, error: "Invalid conversation message format." };
        }
        const content = msg.content.trim();
        if (!content) continue;
        totalChars += content.length;
        if (totalChars > MAX_PROMPT_CHARS) {
            return { ok: false, error: `Prompt exceeds the ${MAX_PROMPT_CHARS} character safety limit.` };
        }
        wireMessages.push({ role: msg.role, content });
    }

    if (wireMessages.every(msg => msg.role === "system")) {
        return { ok: false, error: "There is no prompt text to send to the AI." };
    }

    const endpoint = provider === "ollama"
        ? `${normalizeOllamaBase(base)}/api/chat`
        : `${normalizeOpenAiBase(base)}/v1/chat/completions`;

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json"
    };
    if (cleanApiKey) {
        headers.Authorization = `Bearer ${cleanApiKey}`;
    }

    const body = provider === "ollama"
        ? JSON.stringify({
            model: cleanModel,
            stream: false,
            messages: wireMessages
        })
        : JSON.stringify({
            model: cleanModel,
            messages: wireMessages,
            temperature: 0.3
        });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    const startedAt = Date.now();

    try {
        const response = await fetch(endpoint, {
            method: "POST",
            headers,
            body,
            redirect: "error",
            signal: controller.signal
        });

        const rawResult = await readLimitedText(response);
        if (!rawResult.ok) return rawResult;

        if (!response.ok) {
            return { ok: false, error: formatHttpError(response.status, provider, cleanModel, rawResult.text) };
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(rawResult.text);
        } catch {
            return { ok: false, error: "Could not parse the JSON response from the AI server." };
        }

        const extracted = extractChatText(provider, parsed, cleanModel);
        if (!extracted) {
            return { ok: false, error: "The AI server returned an empty response." };
        }

        return {
            ok: true,
            text: extracted.text,
            model: extracted.model,
            durationMs: Math.max(1, Date.now() - startedAt)
        };
    } catch (error) {
        return {
            ok: false,
            error: formatConnectionError(provider, base, isAbortError(error), Math.round(CHAT_TIMEOUT_MS / 1000))
        };
    } finally {
        clearTimeout(timer);
    }
}

export async function listLocalModels(
    _event: IpcMainInvokeEvent,
    endpointUrl: string,
    provider: string,
    apiKey?: string
): Promise<LocalAiModelsResponse> {
    if (!isValidProvider(provider)) {
        return { ok: false, error: "Unsupported AI provider selected." };
    }

    const validated = validateEndpointUrl(endpointUrl, provider);
    if (!validated.ok) {
        return validated;
    }
    const { base } = validated;

    if (apiKey !== undefined && (typeof apiKey !== "string" || apiKey.length > MAX_API_KEY_LENGTH || /[\r\n]/.test(apiKey))) {
        return { ok: false, error: "API key is invalid." };
    }
    const storedApiKey = await serialSecret(() => loadStoredApiKey());
    const explicitApiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    const cleanApiKey = storedApiKey || explicitApiKey;

    const endpoint = provider === "ollama"
        ? `${normalizeOllamaBase(base)}/api/tags`
        : `${normalizeOpenAiBase(base)}/v1/models`;

    const headers: Record<string, string> = {
        Accept: "application/json"
    };
    if (cleanApiKey) {
        headers.Authorization = `Bearer ${cleanApiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);

    try {
        const response = await fetch(endpoint, {
            method: "GET",
            headers,
            redirect: "error",
            signal: controller.signal
        });

        const rawResult = await readLimitedText(response);
        if (!rawResult.ok) return rawResult;

        if (!response.ok) {
            return { ok: false, error: formatHttpError(response.status, provider, "", rawResult.text) };
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(rawResult.text);
        } catch {
            return { ok: false, error: "Could not parse the model list returned by the server." };
        }

        return {
            ok: true,
            models: extractModelIds(provider, parsed)
        };
    } catch (error) {
        return {
            ok: false,
            error: formatConnectionError(provider, base, isAbortError(error), Math.round(MODELS_TIMEOUT_MS / 1000))
        };
    } finally {
        clearTimeout(timer);
    }
}
