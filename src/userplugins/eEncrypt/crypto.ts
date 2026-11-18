import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { UserStore, zustandCreate } from "@webpack/common";

export const KEY_PREFIX = "🔑EWOG-E2E1:";
export const MSG_PREFIX = "🔒EWOG-E2E1:";
export const isProtocolText = (text: string) => text.startsWith(KEY_PREFIX) || text.startsWith(MSG_PREFIX);

interface Identity {
    keys: CryptoKeyPair;
    publicKey: string;
}

export interface Peer {
    publicKey: string;
    addedAt: number;
}

interface E2EState {
    myKey?: string;
    peers: Record<string, Peer>;
}

interface E2EHook {
    <T>(selector: (state: E2EState) => T): T;
    getState(): E2EState;
    setState(partial: Partial<E2EState>): void;
}

const IDENTITY_KEY = "EEncrypt_identity";
const PEERS_KEY = "EEncrypt_peers";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

export const useE2E: E2EHook = proxyLazy(() => zustandCreate(() => ({ peers: {} })));

let identity: Identity | undefined;
const aesKeys = new Map<string, Promise<CryptoKey>>();

function toBase64(bytes: Uint8Array) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
}

function fromBase64(text: string) {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export async function loadKeys() {
    identity = await DataStore.get<Identity>(IDENTITY_KEY);
    useE2E.setState({ myKey: identity?.publicKey, peers: await DataStore.get<Record<string, Peer>>(PEERS_KEY) ?? {} });
}

export async function myPublicKey() {
    if (!identity) {
        const keys = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
        const publicKey = toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey)));
        identity = { keys, publicKey };
        await DataStore.set(IDENTITY_KEY, identity);
        useE2E.setState({ myKey: publicKey });
    }
    return identity.publicKey;
}

export async function resetIdentity() {
    identity = undefined;
    aesKeys.clear();
    await DataStore.del(IDENTITY_KEY);
    await savePeers({});
    useE2E.setState({ myKey: undefined });
}

async function savePeers(peers: Record<string, Peer>) {
    useE2E.setState({ peers });
    await DataStore.set(PEERS_KEY, peers);
}

export function keyMessage(publicKey: string) {
    return `${KEY_PREFIX}${publicKey}\nBu bir Ewog şifreli sohbet isteğidir. Ewog'da EEncrypt eklentisi açıksa otomatik tanınır.`;
}

export const parseKeyMessage = (content: string) => content.startsWith(KEY_PREFIX) ? content.slice(KEY_PREFIX.length).split(/\s/)[0] : undefined;

export async function acceptPeer(userId: string, publicKey: string) {
    await crypto.subtle.importKey("spki", fromBase64(publicKey), CURVE, false, []);
    aesKeys.delete(userId);
    await savePeers({ ...useE2E.getState().peers, [userId]: { publicKey, addedAt: Date.now() } });
}

export async function forgetPeer(userId: string) {
    aesKeys.delete(userId);
    const { [userId]: _, ...rest } = useE2E.getState().peers;
    await savePeers(rest);
}

export async function safetyCode(theirKey: string) {
    const mine = await myPublicKey();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode([mine, theirKey].sort().join("|"))));
    return Array.from({ length: 6 }, (_, i) => String(((hash[i * 2] << 8) | hash[i * 2 + 1]) % 100000).padStart(5, "0")).join(" ");
}

function aesKeyFor(userId: string) {
    const peer = useE2E.getState().peers[userId];
    if (!peer) return undefined;
    let key = aesKeys.get(userId);
    if (!key) {
        key = (async () => {
            await myPublicKey();
            if (!identity) throw new Error("Kimlik anahtarı yok.");
            const theirs = await crypto.subtle.importKey("spki", fromBase64(peer.publicKey), CURVE, false, []);
            const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, identity.keys.privateKey, 256);
            const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
            const salt = encoder.encode([UserStore.getCurrentUser().id, userId].sort().join(":"));
            return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode("ewog-e2e-v1") }, hkdf, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        })();
        aesKeys.set(userId, key);
    }
    return key;
}

export async function encryptFor(userId: string, text: string) {
    const key = await aesKeyFor(userId);
    if (!key) return undefined;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(text)));
    const payload = new Uint8Array(iv.length + cipher.length);
    payload.set(iv);
    payload.set(cipher, iv.length);
    return MSG_PREFIX + toBase64(payload);
}

export async function decryptFrom(userId: string, content: string) {
    const key = await aesKeyFor(userId);
    if (!key || !content.startsWith(MSG_PREFIX)) return undefined;
    try {
        const payload = fromBase64(content.slice(MSG_PREFIX.length).trim());
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: payload.subarray(0, 12) }, key, payload.subarray(12));
        return decoder.decode(plain);
    } catch {
        return undefined;
    }
}
