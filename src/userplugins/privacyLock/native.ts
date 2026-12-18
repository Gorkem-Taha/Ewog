import { execFile } from "child_process";
import { app, type IpcMainInvokeEvent, powerMonitor } from "electron";
import { readdir, readFile } from "fs/promises";

const LOCKERS = new Set(["hyprlock", "swaylock", "gtklock", "waylock", "i3lock", "xsecurelock", "kscreenlocker_g", "slock"]);
const QUICKSHELL = new Set(["qs", "quickshell"]);
const PROC_CONCURRENCY = 32;

let powerMonitorLocked = false;
let powerMonitorBound = false;
let loginctlUnavailable = false;

function ensurePowerMonitor() {
    if (powerMonitorBound) return;
    try {
        powerMonitor.on("lock-screen", () => {
            powerMonitorLocked = true;
        });
        powerMonitor.on("unlock-screen", () => {
            powerMonitorLocked = false;
        });
        powerMonitorBound = true;
    } catch {
        // powerMonitor events may be unavailable before app ready
    }
}

if (app.isReady()) {
    ensurePowerMonitor();
} else {
    void app.whenReady().then(ensurePowerMonitor);
}

export function initSystemLockMonitor(_event: IpcMainInvokeEvent) {
    ensurePowerMonitor();
    return powerMonitorBound;
}

function checkLoginctlLocked(): Promise<boolean> {
    if (loginctlUnavailable) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
        execFile(
            "loginctl",
            ["show-session", "auto", "-p", "LockedHint", "--value"],
            { timeout: 1500 },
            (error, stdout) => {
                if (error) {
                    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                        loginctlUnavailable = true;
                    }
                    resolve(false);
                    return;
                }
                resolve(stdout.trim().toLowerCase() === "yes");
            }
        );
    });
}

async function scanProcLockers(): Promise<{ locked: boolean; hasQuickshell: boolean; }> {
    const entries = await readdir("/proc");
    const pids = entries.filter(entry => /^\d+$/.test(entry));
    let hasQuickshell = false;

    for (let i = 0; i < pids.length; i += PROC_CONCURRENCY) {
        const batch = pids.slice(i, i + PROC_CONCURRENCY);
        const names = await Promise.all(
            batch.map(pid => readFile(`/proc/${pid}/comm`, "utf8").catch(() => ""))
        );
        for (const raw of names) {
            const name = raw.trim();
            if (!name) continue;
            if (LOCKERS.has(name)) {
                return { locked: true, hasQuickshell };
            }
            if (QUICKSHELL.has(name)) {
                hasQuickshell = true;
            }
        }
    }

    return { locked: false, hasQuickshell };
}

function caelestiaLocked() {
    return new Promise<boolean>(resolve => {
        execFile("qs", ["-c", "caelestia", "ipc", "call", "lock", "isLocked"], { timeout: 2000 }, (error, stdout) => resolve(!error && stdout.trim() === "true"));
    });
}

export async function isSystemLocked(_: IpcMainInvokeEvent) {
    ensurePowerMonitor();
    if (powerMonitorLocked) return true;
    if (process.platform !== "linux") return false;
    if (await checkLoginctlLocked()) return true;
    const { locked, hasQuickshell } = await scanProcLockers().catch(() => ({ locked: false, hasQuickshell: false }));
    if (locked) return true;
    return hasQuickshell && caelestiaLocked();
}
