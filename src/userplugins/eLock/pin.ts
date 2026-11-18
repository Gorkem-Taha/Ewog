import * as DataStore from "@api/DataStore";

import { useLock } from "./state";

interface StoredPin {
    salt: string;
    hash: string;
    iterations: number;
}

const PIN_KEY = "ELock_pin";
const ITERATIONS = 150_000;
const encoder = new TextEncoder();

const toHex = (buffer: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)?.map(h => parseInt(h, 16)) ?? []);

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
    useLock.setState({ hasPin: false, locked: false, guildsOpen: false, dmsOpen: false });
}

let failures = 0;
let blockedUntil = 0;

export function blockedSeconds() {
    return Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000));
}

export async function verifyPin(pin: string) {
    if (blockedSeconds()) return false;
    const stored = await DataStore.get<StoredPin>(PIN_KEY);
    if (!stored) return true;

    const ok = await derive(pin, fromHex(stored.salt), stored.iterations) === stored.hash;
    if (ok) {
        failures = 0;
        return true;
    }
    failures++;
    if (failures >= 5) blockedUntil = Date.now() + 30_000 * 2 ** (failures - 5);
    return false;
}
