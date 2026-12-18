import { app, globalShortcut, type IpcMainInvokeEvent } from "electron";

export interface GlobalKeybindEntry {
    actionId: string;
    accelerator: string;
}

export interface GlobalKeybindStatus {
    registered: boolean;
    reason?: string;
}

export interface SyncGlobalResult {
    ok: true;
    results: Record<string, GlobalKeybindStatus>;
}

const VALID_MODIFIERS = new Set(["Control", "Ctrl", "Alt", "Shift", "Super", "Meta", "Command", "CommandOrControl"]);
const NON_SHIFT_MODIFIERS = new Set(["Control", "Alt", "Super", "Command", "CommandOrControl"]);
const DOM_KEY_TO_ELECTRON: Record<string, string> = {
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backquote: "`"
};
const SAFE_STANDALONE_KEYS = new Set([
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
    "F13", "F14", "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
    "MediaPlayPause", "MediaNextTrack", "MediaPreviousTrack", "MediaStop",
    "VolumeMute", "VolumeUp", "VolumeDown", "Insert", "Scrolllock", "Numlock", "PrintScreen"
]);
const VALID_BASE_KEY_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|num[0-9]|numdec|numadd|numsub|nummult|numdiv|Space|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Return|Escape|Plus|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote|MediaPlayPause|MediaNextTrack|MediaPreviousTrack|MediaStop|VolumeMute|VolumeUp|VolumeDown|Scrolllock|Numlock|PrintScreen)$/;

const registeredAccelerators = new Set<string>();
const pendingQueue: string[] = [];
let waitingResolver: ((actionId: string | null) => void) | null = null;
let quitHookInstalled = false;

function unregisterOwnedShortcuts() {
    for (const accel of registeredAccelerators) {
        try {
            globalShortcut.unregister(accel);
        } catch {
            // Ignore already-unregistered shortcut errors during teardown
        }
    }
    registeredAccelerators.clear();
}

function ensureQuitCleanup() {
    if (quitHookInstalled) return;
    quitHookInstalled = true;
    app.once("will-quit", () => {
        unregisterOwnedShortcuts();
        if (waitingResolver) {
            const resolve = waitingResolver;
            waitingResolver = null;
            resolve(null);
        }
    });
}

function normalizeAcceleratorForElectron(raw: string): { valid: true; accelerator: string; } | { valid: false; reason: string; } {
    if (typeof raw !== "string") return { valid: false, reason: "Invalid accelerator." };
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 64) return { valid: false, reason: "Invalid accelerator length." };

    const parts = trimmed.split("+").map(p => p.trim()).filter(Boolean);
    if (parts.length === 0 || parts.length > 5) return { valid: false, reason: "Invalid key combination." };

    const key = parts[parts.length - 1];
    const mods = parts.slice(0, -1);

    if (!VALID_BASE_KEY_RE.test(key)) {
        return { valid: false, reason: `Unsupported key: ${key}` };
    }

    const normalizedMods: string[] = [];
    const seenMods = new Set<string>();
    for (const mod of mods) {
        if (!VALID_MODIFIERS.has(mod)) {
            return { valid: false, reason: `Invalid modifier: ${mod}` };
        }
        const canonical = mod === "Ctrl" ? "Control" : mod === "Meta" ? "Super" : mod;
        if (seenMods.has(canonical)) continue;
        seenMods.add(canonical);
        normalizedMods.push(canonical);
    }

    // Prevent bare keys or Shift-only combos (e.g. Shift+A / Shift+Space) from hijacking global typing across the OS
    const hasNonShiftMod = normalizedMods.some(mod => NON_SHIFT_MODIFIERS.has(mod));
    if (!hasNonShiftMod && !SAFE_STANDALONE_KEYS.has(key)) {
        return { valid: false, reason: "Global shortcuts require Ctrl, Alt, or Super (not Shift alone) or a Function/Media key." };
    }

    const electronKey = DOM_KEY_TO_ELECTRON[key] ?? key;

    return {
        valid: true,
        accelerator: normalizedMods.length ? `${normalizedMods.join("+")}+${electronKey}` : electronKey
    };
}

function emitTriggeredAction(actionId: string) {
    if (waitingResolver) {
        const resolve = waitingResolver;
        waitingResolver = null;
        resolve(actionId);
        return;
    }
    if (pendingQueue.length >= 16) pendingQueue.shift();
    pendingQueue.push(actionId);
}

export async function syncGlobalKeybinds(
    _event: IpcMainInvokeEvent,
    entries: unknown
): Promise<SyncGlobalResult> {
    ensureQuitCleanup();
    unregisterOwnedShortcuts();

    const results: Record<string, GlobalKeybindStatus> = {};
    if (!Array.isArray(entries)) {
        return { ok: true, results };
    }

    const usedInBatch = new Set<string>();

    for (const rawEntry of entries.slice(0, 32)) {
        if (!rawEntry || typeof rawEntry !== "object") continue;
        const { actionId, accelerator } = rawEntry as Partial<GlobalKeybindEntry>;
        if (typeof actionId !== "string" || !actionId || typeof accelerator !== "string" || !accelerator.trim()) {
            continue;
        }

        const parsed = normalizeAcceleratorForElectron(accelerator);
        if (!parsed.valid) {
            results[actionId] = { registered: false, reason: parsed.reason };
            continue;
        }

        const lowerKey = parsed.accelerator.toLowerCase();
        if (usedInBatch.has(lowerKey)) {
            results[actionId] = { registered: false, reason: "Duplicate shortcut assigned to another action." };
            continue;
        }
        usedInBatch.add(lowerKey);

        try {
            const ok = globalShortcut.register(parsed.accelerator, () => {
                emitTriggeredAction(actionId);
            });
            if (ok) {
                registeredAccelerators.add(parsed.accelerator);
                results[actionId] = { registered: true };
            } else {
                const isWayland = process.platform === "linux" && process.env.XDG_SESSION_TYPE === "wayland";
                results[actionId] = {
                    registered: false,
                    reason: isWayland
                        ? "Global shortcuts are restricted by Wayland. Use In-App mode or XWayland."
                        : "Shortcut is already used by another app or the OS."
                };
            }
        } catch (err) {
            results[actionId] = {
                registered: false,
                reason: err instanceof Error ? err.message : "Could not register global shortcut."
            };
        }
    }

    return { ok: true, results };
}

export async function waitNextTrigger(_event: IpcMainInvokeEvent): Promise<string | null> {
    ensureQuitCleanup();
    if (pendingQueue.length > 0) {
        return pendingQueue.shift() ?? null;
    }
    // Cancel any stale waiter from an earlier renderer reload before attaching the new one
    if (waitingResolver) {
        const prev = waitingResolver;
        waitingResolver = null;
        prev(null);
    }
    return new Promise<string | null>(resolve => {
        waitingResolver = resolve;
    });
}

export async function clearGlobalKeybinds(_event: IpcMainInvokeEvent): Promise<void> {
    unregisterOwnedShortcuts();
    pendingQueue.length = 0;
    if (waitingResolver) {
        const resolve = waitingResolver;
        waitingResolver = null;
        resolve(null);
    }
}
