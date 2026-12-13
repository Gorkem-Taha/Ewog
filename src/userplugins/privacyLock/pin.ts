import * as DataStore from "@api/DataStore";

import { useLock } from "./state";

interface StoredPin {
    salt: string;
    hash: string;
    iterations?: number;
}

interface BackoffState {
    failures: number;
    blockedUntil: number;
}

const PIN_KEY = "ELock_pin";
const BACKOFF_KEY = "ewog_elock_backoff_v1";
const LEGACY_ITERATIONS = 150_000;
const ITERATIONS = 600_000;
const encoder = new TextEncoder();

const toHex = (buffer: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)?.map(h => parseInt(h, 16)) ?? []);

function constantTimeEqual(a: string, b: string): boolean {
    const aBytes = encoder.encode(a);
    const bBytes = encoder.encode(b);
    const len = Math.max(aBytes.length, bBytes.length);
    let diff = aBytes.length ^ bBytes.length;
    for (let i = 0; i < len; i++) {
        const x = i < aBytes.length ? aBytes[i] : 0;
        const y = i < bBytes.length ? bBytes[i] : 0;
        diff |= x ^ y;
    }
    return diff === 0;
}

function readBackoff(): BackoffState {
    try {
        const raw = localStorage.getItem(BACKOFF_KEY);
        if (!raw) return { failures: 0, blockedUntil: 0 };
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return { failures: 0, blockedUntil: 0 };
        const rec = parsed as Record<string, unknown>;
        const f = typeof rec.failures === "number" && Number.isFinite(rec.failures) && rec.failures >= 0 ? Math.floor(rec.failures) : 0;
        const b = typeof rec.blockedUntil === "number" && Number.isFinite(rec.blockedUntil) && rec.blockedUntil >= 0 ? rec.blockedUntil : 0;
        return { failures: f, blockedUntil: b };
    } catch {
        return { failures: 0, blockedUntil: 0 };
    }
}

function writeBackoff(state: BackoffState) {
    try {
        if (state.failures === 0 && state.blockedUntil === 0) localStorage.removeItem(BACKOFF_KEY);
        else localStorage.setItem(BACKOFF_KEY, JSON.stringify(state));
    } catch {
        return;
    }
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
    const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
    return toHex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

export async function loadPin() {
    useLock.setState({ hasPin: Boolean(await DataStore.get<StoredPin>(PIN_KEY)) });
}

export async function setPin(pin: string) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await DataStore.set(PIN_KEY, { salt: toHex(salt), hash: await derive(pin, salt, ITERATIONS), iterations: ITERATIONS } satisfies StoredPin);
    useLock.setState({ hasPin: true });
}

export async function removePin() {
    await DataStore.del(PIN_KEY);
    failures = 0;
    blockedUntil = 0;
    writeBackoff({ failures, blockedUntil });
    useLock.setState({ hasPin: false, locked: false, guildsOpen: false, dmsOpen: false });
}

let { failures, blockedUntil } = readBackoff();

export function blockedSeconds() {
    return Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000));
}

export async function verifyPin(pin: string) {
    if (blockedSeconds()) return false;
    const stored = await DataStore.get<StoredPin>(PIN_KEY);
    if (!stored) return true;

    const iterations = typeof stored.iterations === "number" && Number.isInteger(stored.iterations) && stored.iterations > 0
        ? stored.iterations
        : LEGACY_ITERATIONS;
    const ok = constantTimeEqual(await derive(pin, fromHex(stored.salt), iterations), stored.hash);
    if (ok) {
        failures = 0;
        blockedUntil = 0;
        writeBackoff({ failures, blockedUntil });
        return true;
    }
    failures++;
    if (failures >= 5) blockedUntil = Date.now() + 30_000 * 2 ** Math.min(failures - 5, 12);
    writeBackoff({ failures, blockedUntil });
    return false;
}
