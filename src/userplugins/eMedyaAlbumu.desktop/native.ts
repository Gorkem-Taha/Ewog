import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from "crypto";
import { app, type IpcMainInvokeEvent, shell } from "electron";
import { mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from "fs/promises";
import { basename, join } from "path";
import { promisify } from "util";

import { type Album, discordMedia, type MediaItem, SAVED_ALBUM } from "./media";

const derive = promisify(scrypt);
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const MAX_BYTES = 100 * 1024 * 1024;
const TYPES = new Map([
    ["image/apng", "apng"], ["image/avif", "avif"], ["image/bmp", "bmp"], ["image/gif", "gif"], ["image/jpeg", "jpg"],
    ["image/png", "png"], ["image/webp", "webp"], ["video/mp4", "mp4"], ["video/webm", "webm"], ["video/ogg", "ogv"],
    ["video/quicktime", "mov"], ["video/x-matroska", "mkv"], ["video/x-m4v", "m4v"]
]);
const safeName = (name: string) => name.replace(/[^\p{L}\p{N}.() _-]/gu, "_").replace(/^\.+|[. ]+$/g, "").slice(0, 70);
const fail = (error: string) => ({ success: false as const, error });
const ok = <T>(data: T) => ({ success: true as const, data });

interface Config {
    name: string;
    protection?: { salt: string; verifier: string; };
    vault?: string;
}

const sessions = new Map<number, Map<string, Buffer>>();
const downloads = new Map<number, AbortController>();
let albumOperations = Promise.resolve();

function queueAlbumOperation<T>(run: () => Promise<T>) {
    const operation = albumOperations.then(run);
    albumOperations = operation.then(() => {}, () => {});
    return operation;
}

function unlockSession(event: IpcMainInvokeEvent) {
    const { sender } = event;
    const existing = sessions.get(sender.id);
    if (existing) return existing;
    const keys = new Map<string, Buffer>();
    sessions.set(sender.id, keys);
    const senderId = sender.id;
    sender.once("destroyed", () => {
        downloads.get(senderId)?.abort();
        sessions.delete(senderId);
    });
    sender.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
        if (!mainFrame || inPlace) return;
        downloads.get(senderId)?.abort();
        sessions.set(senderId, new Map());
    });
    return keys;
}

async function galleryRoot() {
    const base = await realpath(app.getPath("userData"));
    const root = join(base, "Ewog Albümler");
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (await realpath(root) !== root) throw new Error("Invalid album root");
    return root;
}

async function albumDir(id: unknown) {
    if (typeof id !== "string" || !UUID.test(id)) throw new Error("Invalid album");
    const directory = join(await galleryRoot(), id);
    if (await realpath(directory) !== directory) throw new Error("Invalid album directory");
    return directory;
}

async function readWithin(directory: string, file: string, limit: number) {
    const path = join(directory, file);
    if (await realpath(path) !== path) throw new Error("Invalid album file");
    const info = await stat(path);
    if (!info.isFile() || info.size > limit) throw new Error("Invalid file size");
    return readFile(path);
}

async function readConfig(directory: string): Promise<Config> {
    return JSON.parse((await readWithin(directory, "album.json", 4096)).toString("utf8"));
}

function missing(error: unknown) {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function vaultPath(directory: string, config: Config) {
    if (config.vault === undefined) return directory;
    if (!config.protection || !config.vault.startsWith("vault-") || !UUID.test(config.vault.slice(6))) throw new Error("Invalid vault");
    const vault = join(directory, config.vault);
    if (await realpath(vault) !== vault) throw new Error("Invalid vault directory");
    return vault;
}

let initialization: Promise<string> | undefined;

function initialize() {
    return initialization ??= initializeRoot().catch(error => {
        initialization = undefined;
        throw error;
    });
}

async function initializeRoot() {
    const root = await galleryRoot();
    const directory = join(root, SAVED_ALBUM);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (await realpath(directory) !== directory) throw new Error("Invalid default album");
    try {
        await writeFile(join(directory, "album.json"), JSON.stringify({ name: "Kaydedilenler" }), { flag: "wx", mode: 0o600 });
    } catch (error) {
        if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
    }
    return root;
}

function unlockKey(event: IpcMainInvokeEvent, directory: string, config: Config) {
    return config.protection ? sessions.get(event.sender.id)?.get(basename(directory)) : undefined;
}

const verifier = (key: Buffer) => createHmac("sha256", key).update("Ewog media album").digest();
const validPassword = (value: unknown): value is string => typeof value === "string" && value.length >= 8 && value.length <= 128;

async function deriveProtection(password: string) {
    const salt = randomBytes(16);
    const key = await derive(password, salt, 32) as Buffer;
    return { key, protection: { salt: salt.toString("hex"), verifier: verifier(key).toString("hex") } };
}

async function passwordKey(protection: NonNullable<Config["protection"]>, password: string) {
    const key = await derive(password, Buffer.from(protection.salt, "hex"), 32) as Buffer;
    if (timingSafeEqual(verifier(key), Buffer.from(protection.verifier, "hex"))) return key;
}

function encode(data: Buffer, key: Buffer | undefined, context: string) {
    if (!key) return data;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function decode(data: Buffer, key: Buffer | undefined, context: string) {
    if (!key) return data;
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12))
        .setAAD(Buffer.from(context)).setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

async function readItem(directory: string, id: string, key: Buffer | undefined): Promise<MediaItem> {
    const file = id + ".entry";
    const item: MediaItem = JSON.parse(decode(await readWithin(directory, file, 4096), key, file).toString("utf8"));
    if (item.id !== id || typeof item.name !== "string" || !TYPES.has(item.type) || !Number.isFinite(item.savedAt)) throw new Error("Invalid media entry");
    return item;
}

const mediaFile = (item: MediaItem, key: Buffer | undefined) => key ? item.id + ".ewog" : `${item.id}--${safeName(item.name)}`;

async function entryIds(directory: string) {
    const files = await readdir(directory);
    return files.filter(file => file.endsWith(".entry") && UUID.test(file.slice(0, -6))).map(file => file.slice(0, -6));
}

async function readBytes(directory: string, item: MediaItem, key: Buffer | undefined) {
    const file = mediaFile(item, key);
    return decode(await readWithin(directory, file, MAX_BYTES + 28), key, file);
}

async function writeMedia(directory: string, item: MediaItem, bytes: Buffer, key: Buffer | undefined) {
    const file = mediaFile(item, key);
    const entry = item.id + ".entry";
    const suffix = randomUUID();
    const pendingFile = join(directory, suffix + ".payload");
    const pendingEntry = join(directory, suffix + ".pending");
    const mediaPath = join(directory, file);
    let published = false;
    try {
        await writeFile(pendingFile, encode(bytes, key, file), { flag: "wx", mode: 0o600 });
        await writeFile(pendingEntry, encode(Buffer.from(JSON.stringify(item)), key, entry), { flag: "wx", mode: 0o600 });
        await rename(pendingFile, mediaPath);
        published = true;
        await rename(pendingEntry, join(directory, entry));
    } catch (error) {
        await Promise.allSettled([unlink(pendingEntry), unlink(published ? mediaPath : pendingFile)]);
        throw error;
    }
}

async function unlinkIfPresent(file: string) {
    await unlink(file).catch(error => {
        if (!missing(error)) throw error;
    });
}

async function removeMedia(directory: string, item: MediaItem, key: Buffer | undefined) {
    await unlinkIfPresent(join(directory, mediaFile(item, key)));
    await unlinkIfPresent(join(directory, item.id + ".entry"));
}

async function finishProtection(directory: string, vault: string, key: Buffer) {
    for (const id of await entryIds(directory)) {
        const item = await readItem(directory, id, undefined);
        const protectedItem = await readItem(vault, id, key);
        const file = join(vault, mediaFile(protectedItem, key));
        if (await realpath(file) !== file || !(await stat(file)).isFile()) throw new Error("Missing encrypted media");
        await removeMedia(directory, item, undefined);
    }
}

function mediaName(url: URL, type: string) {
    const file = basename(url.pathname);
    let name = file;
    try { name = decodeURIComponent(file); } catch { }
    const stem = safeName(name.replace(/\.[^.]+$/, "")).slice(0, 64) || "medya";
    return `${stem}.${TYPES.get(type)}`;
}

export async function listAlbums(event: IpcMainInvokeEvent) {
    try {
        const root = await initialize();
        const albums: Album[] = [];
        for (const entry of await readdir(root, { withFileTypes: true })) {
            if (!entry.isDirectory() || !UUID.test(entry.name)) continue;
            const config = await readConfig(join(root, entry.name)).catch(() => undefined);
            if (!config) continue;
            albums.push({ id: entry.name, name: config.name, protected: !!config.protection, locked: !!config.protection && !sessions.get(event.sender.id)?.has(entry.name) });
        }
        return ok(albums.sort((a, b) => a.id === SAVED_ALBUM ? -1 : b.id === SAVED_ALBUM ? 1 : a.name.localeCompare(b.name, "tr")));
    } catch {
        return fail("Albüm klasörü okunamadı.");
    }
}

export async function createAlbum(event: IpcMainInvokeEvent, name: unknown, password: unknown) {
    if (typeof name !== "string" || !name.trim() || name.length > 80 || typeof password !== "string" ||
        (password && !validPassword(password))) return fail("Albüm adını ve en az 8 karakterli şifreyi kontrol et.");
    try {
        const session = password ? unlockSession(event) : undefined;
        const root = await initialize();
        const id = randomUUID();
        const directory = join(root, id);
        const secured = password ? await deriveProtection(password) : undefined;
        const config: Config = { name: name.trim(), protection: secured?.protection };
        await mkdir(directory, { mode: 0o700 });
        await writeFile(join(directory, "album.json"), JSON.stringify(config), { flag: "wx", mode: 0o600 });
        if (secured && session === sessions.get(event.sender.id)) session?.set(id, secured.key);
        return ok(id);
    } catch {
        return fail("Albüm oluşturulamadı.");
    }
}

export async function protectAlbum(event: IpcMainInvokeEvent, id: unknown, password: unknown) {
    if (!validPassword(password)) return fail("En az 8 karakterli bir şifre gir.");
    const session = unlockSession(event);
    return queueAlbumOperation(async () => {
        let staged: string | undefined;
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            if (config.protection) return fail("Bu albüm zaten şifreli.");
            const { key, protection } = await deriveProtection(password);
            const vault = "vault-" + randomUUID();
            const destination = join(directory, vault);
            await mkdir(destination, { mode: 0o700 });
            staged = destination;
            for (const itemId of await entryIds(directory)) {
                const item = await readItem(directory, itemId, undefined);
                await writeMedia(destination, item, await readBytes(directory, item, undefined), key);
            }
            if (session !== sessions.get(event.sender.id)) return fail("Albüm şifreleme iptal edildi.");
            const configFile = join(directory, vault + ".json");
            try {
                await writeFile(configFile, JSON.stringify({ name: config.name, protection, vault }), { flag: "wx", mode: 0o600 });
                await rename(configFile, join(directory, "album.json"));
            } catch (error) {
                await unlinkIfPresent(configFile).catch(() => {});
                throw error;
            }
            staged = undefined;
            try {
                await finishProtection(directory, destination, key);
            } catch {
                return fail("Albüm kilitlendi. Eski kopyaların temizlenmesi için şifrenle albümü tekrar aç.");
            }
            return ok(null);
        } catch {
            return fail("Albüm şifrelenemedi. Dosyaların erişilebilir olduğunu ve disk alanını kontrol et.");
        } finally {
            if (staged) await rm(staged, { recursive: true, force: true }).catch(() => {});
        }
    });
}

export async function setUnlocked(event: IpcMainInvokeEvent, id: unknown, password: unknown) {
    if (typeof id !== "string" || !UUID.test(id)) return fail("Geçersiz albüm.");
    if (password === null) {
        const session = new Map(sessions.get(event.sender.id));
        session.delete(id);
        if (sessions.has(event.sender.id)) sessions.set(event.sender.id, session);
        return ok(null);
    }
    if (!validPassword(password)) return fail("Albüm şifresi yanlış.");
    const session = unlockSession(event);
    return queueAlbumOperation(async () => {
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            if (!config.protection) return fail("Bu albüm şifreli değil.");
            const key = await passwordKey(config.protection, password);
            if (!key) return fail("Albüm şifresi yanlış.");
            if (config.vault) await finishProtection(directory, await vaultPath(directory, config), key);
            if (session !== sessions.get(event.sender.id)) return fail("Albüm kilitlendi.");
            session.set(id, key);
            return ok(null);
        } catch {
            return fail("Albüm açılamadı. Klasördeki dosyaların erişilebilir olduğunu kontrol et.");
        }
    });
}

export async function lockAll(event: IpcMainInvokeEvent) {
    const { id } = event.sender;
    downloads.get(id)?.abort();
    if (sessions.has(id)) sessions.set(id, new Map());
}

export async function listMedia(event: IpcMainInvokeEvent, id: unknown) {
    return queueAlbumOperation(async () => {
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            const key = unlockKey(event, directory, config);
            if (config.protection && !key) return fail("Önce albümün kilidini aç.");
            const vault = await vaultPath(directory, config);
            const items: MediaItem[] = [];
            for (const itemId of await entryIds(vault)) {
                const item = await readItem(vault, itemId, key).catch(() => undefined);
                if (item) items.push(item);
            }
            if (key !== unlockKey(event, directory, config)) return fail("Albüm kilitlendi.");
            return ok(items.sort((a, b) => b.savedAt - a.savedAt));
        } catch {
            return fail("Albümdeki dosyalar okunamadı.");
        }
    });
}

async function fetchMedia(url: URL, signal: AbortSignal) {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!response.ok || !response.body || !TYPES.has(type) || Number(response.headers.get("content-length")) > MAX_BYTES) {
        await response.body?.cancel();
        return;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) {
                await reader.cancel();
                return;
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    if (size) return { type, bytes: Buffer.concat(chunks, size) };
}

export async function saveMedia(event: IpcMainInvokeEvent, id: unknown, source: unknown) {
    const url = discordMedia(source);
    if (!url) return fail("Bu medya adresi desteklenmiyor.");
    const senderId = event.sender.id;
    if (downloads.has(senderId)) return fail("Bir medya zaten indiriliyor.");
    const controller = new AbortController();
    unlockSession(event);
    downloads.set(senderId, controller);
    try {
        await initialize();
        const directory = await albumDir(id);
        const config = await readConfig(directory);
        const key = unlockKey(event, directory, config);
        if (config.protection && !key) return fail("Kaydetmek için seçili albümün kilidini aç.");
        const result = await fetchMedia(url, controller.signal);
        if (!result) return fail("Medya indirilemedi, biçimi desteklenmiyor veya boyutu 100 MB’ı aşıyor.");
        return await queueAlbumOperation(async () => {
            const current = await readConfig(directory);
            if (controller.signal.aborted || current.protection?.verifier !== config.protection?.verifier ||
                key !== unlockKey(event, directory, current)) return fail("Albümün kilit durumu değişti. Medyayı tekrar kaydet.");
            const item = { id: randomUUID(), name: mediaName(url, result.type), type: result.type, savedAt: Date.now() };
            await writeMedia(await vaultPath(directory, current), item, result.bytes, key);
            return ok(config.name);
        });
    } catch {
        return fail("Medya indirilemedi veya diske yazılamadı.");
    } finally {
        downloads.delete(senderId);
    }
}

export async function readMedia(event: IpcMainInvokeEvent, id: unknown, itemId: unknown) {
    if (typeof itemId !== "string" || !UUID.test(itemId)) return fail("Geçersiz dosya.");
    return queueAlbumOperation(async () => {
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            const key = unlockKey(event, directory, config);
            if (config.protection && !key) return fail("Önce albümün kilidini aç.");
            const vault = await vaultPath(directory, config);
            const item = await readItem(vault, itemId, key);
            const bytes = await readBytes(vault, item, key);
            if (key !== unlockKey(event, directory, config)) return fail("Albüm kilitlendi.");
            return ok(new Uint8Array(bytes));
        } catch {
            return fail("Dosya açılamadı veya taşınmış.");
        }
    });
}

export async function deleteMedia(event: IpcMainInvokeEvent, id: unknown, itemId: unknown) {
    if (typeof itemId !== "string" || !UUID.test(itemId)) return fail("Geçersiz dosya.");
    return queueAlbumOperation(async () => {
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            const key = unlockKey(event, directory, config);
            if (config.protection && !key) return fail("Önce albümün kilidini aç.");
            const vault = await vaultPath(directory, config);
            const item = await readItem(vault, itemId, key).catch(error => {
                if (!missing(error)) throw error;
            });
            if (key !== unlockKey(event, directory, config)) return fail("Albüm kilitlendi.");
            if (item) await removeMedia(vault, item, key);
            return ok(null);
        } catch {
            return fail("Dosya silinemedi. Dosyanın erişilebilir olduğunu kontrol et.");
        }
    });
}

export async function moveMedia(event: IpcMainInvokeEvent, from: unknown, to: unknown, itemId: unknown, password?: unknown) {
    if (from === to || typeof itemId !== "string" || !UUID.test(itemId)) return fail("Geçersiz dosya veya hedef albüm.");
    const session = unlockSession(event);
    return queueAlbumOperation(async () => {
        try {
            const source = await albumDir(from);
            const target = await albumDir(to);
            const sourceConfig = await readConfig(source);
            const targetConfig = await readConfig(target);
            const sourceKey = unlockKey(event, source, sourceConfig);
            const unlockedTarget = unlockKey(event, target, targetConfig);
            let targetKey = unlockedTarget;
            if (sourceConfig.protection && !sourceKey) return fail("Önce kaynak albümün kilidini aç.");
            if (targetConfig.protection && !targetKey) {
                if (!validPassword(password)) return fail("Hedef albümün şifresini gir.");
                targetKey = await passwordKey(targetConfig.protection, password);
                if (!targetKey) return fail("Hedef albümün şifresi yanlış.");
            }
            const sourceVault = await vaultPath(source, sourceConfig);
            const targetVault = await vaultPath(target, targetConfig);
            if (targetConfig.vault && targetKey) await finishProtection(target, targetVault, targetKey);
            const item = await readItem(sourceVault, itemId, sourceKey);
            const existing = await readItem(targetVault, itemId, targetKey).catch(error => {
                if (!missing(error)) throw error;
            });
            const bytes = await readBytes(sourceVault, item, sourceKey).catch(error => {
                if (!existing || !missing(error)) throw error;
            });
            if (existing) {
                const targetBytes = await readBytes(targetVault, existing, targetKey);
                if (existing.type !== item.type || existing.name !== item.name || existing.savedAt !== item.savedAt ||
                    (bytes && !bytes.equals(targetBytes))) return fail("Hedef albümde farklı bir dosya var.");
            }
            if (session !== sessions.get(event.sender.id) || sourceKey !== unlockKey(event, source, sourceConfig) ||
                unlockedTarget !== unlockKey(event, target, targetConfig)) return fail("Albümün kilit durumu değişti. Tekrar dene.");
            if (!existing && bytes) await writeMedia(targetVault, item, bytes, targetKey);
            try {
                await removeMedia(sourceVault, item, sourceKey);
            } catch {
                return fail("Dosya hedef albüme kaydedildi. Kaynak albümdeki kayıt kaldırılamadı.");
            }
            return ok(targetConfig.name);
        } catch {
            return fail("Dosya taşınamadı. Dosyaların erişilebilir olduğunu ve disk alanını kontrol et.");
        }
    });
}

export async function revealMedia(event: IpcMainInvokeEvent, id: unknown, itemId?: unknown) {
    return queueAlbumOperation(async () => {
        try {
            const directory = await albumDir(id);
            const config = await readConfig(directory);
            const key = unlockKey(event, directory, config);
            if (config.protection && !key) return fail("Önce albümün kilidini aç.");
            const vault = await vaultPath(directory, config);
            if (itemId === undefined) return await shell.openPath(vault) ? fail("Klasör açılamadı.") : ok(null);
            if (typeof itemId !== "string" || !UUID.test(itemId)) return fail("Geçersiz dosya.");
            const file = join(vault, mediaFile(await readItem(vault, itemId, key), key));
            if (await realpath(file) !== file || key !== unlockKey(event, directory, config)) return fail("Dosya gösterilemedi.");
            shell.showItemInFolder(file);
            return ok(null);
        } catch {
            return fail("Dosya klasörde gösterilemedi.");
        }
    });
}
