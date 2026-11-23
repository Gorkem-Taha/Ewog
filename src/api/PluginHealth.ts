export type FaultPhase = "start" | "stop" | "event" | "command" | "patch" | "runtime";

export interface PluginFault {
    plugin: string;
    phase: FaultPhase;
    count: number;
    last: number;
}

const faults = new Map<string, PluginFault>();
const MAX_GROUPS = 150;

export function notePluginFault(plugin: string, phase: FaultPhase) {
    const key = `${plugin}/${phase}`;
    const count = (faults.get(key)?.count ?? 0) + 1;
    faults.delete(key);
    faults.set(key, { plugin, phase, count, last: Date.now() });
    if (faults.size > MAX_GROUPS) {
        const oldest = faults.keys().next().value;
        if (oldest) faults.delete(oldest);
    }
}

export function getPluginFaults() {
    return [...faults.values()].reverse();
}
