import { randomUUID } from "crypto";
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent, safeStorage } from "electron";
import { readFile, realpath, rename, unlink, writeFile } from "fs/promises";
import { isAbsolute, join, normalize } from "path";

import { decryptBackup, encryptBackup, MAX_BYTES } from "./crypto";

interface Preferences {
    directory?: string;
    encryptedPassword?: string;
    lastBackup?: number;
}

let password: string | undefined;
let preferences: Preferences | undefined;
let queue = Promise.resolve();

const configPath = () => join(app.getPath("userData"), "ewog-auto-backup.json");
const canRemember = () => safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()));
const validPassword = (input: unknown): input is string => typeof input === "string" && input.length >= 8 && input.length <= 256;

function serial<T>(operation: () => Promise<T>) {
    const result = queue.then(operation);
    queue = result.then(() => {}, () => {});
    return result;
}

async function readPreferences() {
    if (preferences) return preferences;
    try {
        const data: Preferences = JSON.parse(await readFile(configPath(), "utf8"));
        preferences = {
            directory: typeof data.directory === "string" && isAbsolute(data.directory) ? normalize(data.directory) : undefined,
            encryptedPassword: typeof data.encryptedPassword === "string" ? data.encryptedPassword : undefined,
            lastBackup: typeof data.lastBackup === "number" ? data.lastBackup : undefined
        };
    } catch {
        preferences = {};
    }
    return preferences;
}

async function writePreferences(value: Preferences) {
    const temp = configPath() + "." + randomUUID();
    try {
        await writeFile(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
        await rename(temp, configPath());
        preferences = value;
    } finally {
        await unlink(temp).catch(() => {});
    }
}

function loadPassword(config: Preferences) {
    if (!password && config.encryptedPassword && canRemember()) {
        try {
            password = safeStorage.decryptString(Buffer.from(config.encryptedPassword, "base64"));
        } catch { }
    }
    return password;
}

export function status(_: IpcMainInvokeEvent) {
    return serial(async () => {
        const config = await readPreferences();
        return {
            directory: config.directory,
            lastBackup: config.lastBackup,
            unlocked: Boolean(loadPassword(config)),
            rememberAvailable: canRemember(),
            remembered: Boolean(config.encryptedPassword)
        };
    });
}

export async function chooseDirectory(event: IpcMainInvokeEvent) {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = { title: "Choose folder for encrypted Ewog backups", properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return false;
    try {
        const directory = await realpath(result.filePaths[0]);
        return await serial(async () => {
            const config = await readPreferences();
            await writePreferences({ ...config, directory, lastBackup: config.directory === directory ? config.lastBackup : undefined });
            return true;
        });
    } catch {
        return false;
    }
}

export function unlock(_: IpcMainInvokeEvent, secret: unknown, remember: unknown) {
    return serial(async () => {
        if (!validPassword(secret) || typeof remember !== "boolean" || (remember && !canRemember())) return false;
        try {
            const config = await readPreferences();
            const encryptedPassword = remember ? safeStorage.encryptString(secret).toString("base64") : undefined;
            await writePreferences({ ...config, encryptedPassword });
            password = secret;
            return true;
        } catch {
            return false;
        }
    });
}

export function forgetPassword(_: IpcMainInvokeEvent) {
    return serial(async () => {
        try {
            const config = await readPreferences();
            await writePreferences({ ...config, encryptedPassword: undefined });
            password = undefined;
            return true;
        } catch {
            return false;
        }
    });
}

export function writeBackup(_: IpcMainInvokeEvent, json: unknown) {
    return serial(async () => {
        if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > MAX_BYTES) return { ok: false, error: "Backup is too large or invalid." };
        const config = await readPreferences();
        const secret = loadPassword(config);
        if (!secret || !config.directory) return { ok: false, error: "A backup folder and password are required." };
        try {
            const directory = await realpath(config.directory);
            if (directory !== config.directory) return { ok: false, error: "Backup folder has changed. Please select it again." };
            const bytes = await encryptBackup(json, secret);
            const now = Date.now();
            const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
            const filename = `ewog-yedek-${stamp}-${randomUUID().slice(0, 8)}.ewogbak`;
            const target = join(directory, filename);
            const temporary = target + ".tmp";
            try {
                await writeFile(temporary, bytes, { mode: 0o600, flag: "wx" });
                await rename(temporary, target);
            } finally {
                await unlink(temporary).catch(() => {});
            }
            await writePreferences({ ...config, lastBackup: now });
            return { ok: true, filename };
        } catch {
            return { ok: false, error: "Failed to write to the backup folder." };
        }
    });
}

export async function openBackup(_: IpcMainInvokeEvent, bytes: unknown, secret: unknown) {
    if (!(bytes instanceof Uint8Array) || !validPassword(secret) || bytes.byteLength > MAX_BYTES + 128) return { ok: false, error: "Invalid backup file or password." };
    try {
        return { ok: true, json: await decryptBackup(bytes, secret) };
    } catch {
        return { ok: false, error: "Could not open backup. Check your password and file." };
    }
}
