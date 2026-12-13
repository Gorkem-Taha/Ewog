import { execFile } from "child_process";
import { IpcMainInvokeEvent, powerMonitor } from "electron";
import { readdir, readFile } from "fs/promises";

const LOCKERS = new Set(["hyprlock", "swaylock", "gtklock", "waylock", "i3lock", "xsecurelock", "kscreenlocker_g", "slock"]);
const QUICKSHELL = new Set(["qs", "quickshell"]);

let powerMonitorLocked = false;
let powerMonitorBound = false;

function ensurePowerMonitor() {
    if (powerMonitorBound) return;
    powerMonitorBound = true;
    try {
        powerMonitor.on("lock-screen", () => {
            powerMonitorLocked = true;
        });
        powerMonitor.on("unlock-screen", () => {
            powerMonitorLocked = false;
        });
    } catch {
        // powerMonitor events may be unavailable before app ready
    }
}

async function processNames() {
    const names = new Set<string>();
    for (const entry of await readdir("/proc")) {
        if (!/^\d+$/.test(entry)) continue;
        const name = await readFile(`/proc/${entry}/comm`, "utf8").catch(() => "");
        names.add(name.trim());
    }
    return names;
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
    const names = await processNames().catch(() => new Set<string>());
    if ([...names].some(n => LOCKERS.has(n))) return true;
    return [...names].some(n => QUICKSHELL.has(n)) && caelestiaLocked();
}
