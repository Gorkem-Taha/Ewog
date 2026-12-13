import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { zustandCreate } from "@webpack/common";

export type SecurityThreatKind =
    | "dangerous-file"
    | "ip-grabber"
    | "phishing-domain"
    | "oauth-trap"
    | "token-leak"
    | "svg-trap";

export interface SecurityThreatEvent {
    id: string;
    kind: SecurityThreatKind;
    severity: "high" | "critical";
    title: string;
    detail: string;
    url?: string;
    blocked: boolean;
    timestamp: number;
}

export type NewSecurityThreatEvent = Omit<SecurityThreatEvent, "id" | "timestamp"> & {
    timestamp?: number;
};

interface SecurityLogState {
    events: SecurityThreatEvent[];
}

interface SecurityLogHook {
    (): SecurityLogState;
    <T>(selector: (state: SecurityLogState) => T): T;
    getState(): SecurityLogState;
    setState(partial: Partial<SecurityLogState>): void;
}

export const SECURITY_LOG_KEY = "AccountGuard_events_v1";
const MAX_EVENTS = 200;

export const useSecurityLog: SecurityLogHook = proxyLazy(() => zustandCreate(() => ({ events: [] })));

let writeQueue = Promise.resolve();

function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const operation = writeQueue.then(work);
    writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
}

export function loadSecurityLog(): Promise<SecurityThreatEvent[]> {
    return enqueue(async () => {
        const stored = await DataStore.get<SecurityThreatEvent[]>(SECURITY_LOG_KEY);
        const events = Array.isArray(stored) ? stored.slice(0, MAX_EVENTS) : [];
        useSecurityLog.setState({ events });
        return events;
    });
}

export function recordSecurityEvent(input: NewSecurityThreatEvent): Promise<SecurityThreatEvent> {
    const event: SecurityThreatEvent = {
        ...input,
        id: crypto.randomUUID(),
        timestamp: input.timestamp ?? Date.now()
    };

    return enqueue(async () => {
        let next: SecurityThreatEvent[] = [];
        await DataStore.update<SecurityThreatEvent[]>(SECURITY_LOG_KEY, previous => {
            const list = Array.isArray(previous) ? previous : [];
            next = [event, ...list].slice(0, MAX_EVENTS);
            return next;
        });
        useSecurityLog.setState({ events: next });
        return event;
    });
}

export function clearSecurityLog(): Promise<void> {
    return enqueue(async () => {
        await DataStore.set(SECURITY_LOG_KEY, []);
        useSecurityLog.setState({ events: [] });
    });
}
