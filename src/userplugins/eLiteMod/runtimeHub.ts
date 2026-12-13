const IDLE_TICK_MS = 30_000;
const IDLE_TIMEOUT_MS = 5_000;

const sleepListeners = new Set<(sleeping: boolean) => void>();
let sleepAttached = false;
let lastSleeping = false;

const idleListeners = new Set<() => void>();
let idleInterval: ReturnType<typeof setInterval> | undefined;
let pendingIdleHandle: number | undefined;
let pendingIdleFallback: ReturnType<typeof setTimeout> | undefined;

export function isWindowSleeping(): boolean {
    return !document.hasFocus() || document.hidden;
}

function handleSleepChange() {
    const sleeping = isWindowSleeping();
    if (sleeping === lastSleeping) return;
    lastSleeping = sleeping;

    for (const listener of sleepListeners) {
        listener(sleeping);
    }
}

function attachSleepListeners() {
    if (sleepAttached) return;
    lastSleeping = isWindowSleeping();
    window.addEventListener("focus", handleSleepChange);
    window.addEventListener("blur", handleSleepChange);
    document.addEventListener("visibilitychange", handleSleepChange);
    sleepAttached = true;
}

function detachSleepListeners() {
    if (!sleepAttached) return;
    window.removeEventListener("focus", handleSleepChange);
    window.removeEventListener("blur", handleSleepChange);
    document.removeEventListener("visibilitychange", handleSleepChange);
    sleepAttached = false;
}

export function subscribeWindowSleep(listener: (sleeping: boolean) => void): () => void {
    const shouldAttach = sleepListeners.size === 0;
    sleepListeners.add(listener);
    if (shouldAttach) attachSleepListeners();

    return () => {
        sleepListeners.delete(listener);
        if (sleepListeners.size === 0) detachSleepListeners();
    };
}

function cancelPendingIdleWork() {
    if (pendingIdleHandle !== undefined) {
        if (typeof window.cancelIdleCallback === "function") {
            window.cancelIdleCallback(pendingIdleHandle);
        }
        pendingIdleHandle = undefined;
    }
    if (pendingIdleFallback !== undefined) {
        clearTimeout(pendingIdleFallback);
        pendingIdleFallback = undefined;
    }
}

function runIdleListeners() {
    pendingIdleHandle = undefined;
    pendingIdleFallback = undefined;
    if (document.hidden || idleListeners.size === 0) return;

    for (const listener of idleListeners) {
        listener();
    }
}

function scheduleIdleTick() {
    if (document.hidden || idleListeners.size === 0) return;
    if (pendingIdleHandle !== undefined || pendingIdleFallback !== undefined) return;

    if (typeof window.requestIdleCallback === "function") {
        pendingIdleHandle = window.requestIdleCallback(runIdleListeners, {
            timeout: IDLE_TIMEOUT_MS,
        });
    } else {
        pendingIdleFallback = setTimeout(runIdleListeners, 0);
    }
}

function startIdleTicker() {
    if (idleInterval !== undefined) return;
    idleInterval = setInterval(scheduleIdleTick, IDLE_TICK_MS);
}

function stopIdleTicker() {
    if (idleInterval !== undefined) {
        clearInterval(idleInterval);
        idleInterval = undefined;
    }
    cancelPendingIdleWork();
}

export function subscribeIdleTick(listener: () => void): () => void {
    const shouldStart = idleListeners.size === 0;
    idleListeners.add(listener);
    if (shouldStart) startIdleTicker();

    return () => {
        idleListeners.delete(listener);
        if (idleListeners.size === 0) stopIdleTicker();
    };
}
