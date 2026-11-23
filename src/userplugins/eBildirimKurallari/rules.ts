import * as DataStore from "@api/DataStore";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { parseChannelPath } from "@userplugins/eInbox/actions";
import { isProtectedTarget } from "@userplugins/eLock/state";
import { Logger } from "@utils/Logger";
import { OptionType } from "@utils/types";

export type Mode = "immediate" | "digest" | "muted";

interface Target {
    jump?: string;
    guildId?: string | null;
    channelId?: string | null;
    messageId?: string;
    userId?: string;
}

export interface Rule {
    type: "channel" | "guild";
    id: string;
    name: string;
    mode: Mode;
}

export interface PendingNotice {
    id: string;
    time: number;
    channelId?: string | null;
    guildId?: string | null;
    userId?: string;
}

export const MODES: { value: Mode; label: string; }[] = [
    { value: "immediate", label: "Hemen bildir" },
    { value: "digest", label: "Özete ekle" },
    { value: "muted", label: "Sessize al" }
];
export const PENDING_KEY = "EBildirimKurallari_pending";
export const settings = definePluginSettings({
    rules: { type: OptionType.CUSTOM, default: [] as Rule[], description: "Kanal ve sunucu bildirim kuralları." },
    hour: {
        type: OptionType.SELECT,
        options: Array.from({ length: 24 }, (_, hour) => ({ label: `${String(hour).padStart(2, "0")}:00`, value: hour, default: hour === 20 })),
        description: "Biriken bildirimlerin özet saati."
    }
});

const logger = new Logger("EBildirimKurallari");

export function resolveMode(rules: Rule[], channelId?: string | null, guildId?: string | null): Mode {
    const channel = rules.find(item => item.type === "channel" && item.id === channelId);
    return channel?.mode ?? rules.find(item => item.type === "guild" && item.id === guildId)?.mode ?? "immediate";
}

export function allowNotification(target: Target) {
    if (!isPluginEnabled("EBildirimKurallari")) return true;
    const path = parseChannelPath(target.jump);
    const channelId = target.channelId ?? path?.channelId;
    const guildId = target.guildId ?? path?.guildId;
    const mode = resolveMode(settings.store.rules, channelId, guildId);
    if (mode === "digest" && !isProtectedTarget({ ...target, channelId, guildId })) {
        const messageId = target.messageId ?? path?.messageId;
        const id = messageId ? `message/${messageId}` : crypto.randomUUID();
        const pending = { id, time: Date.now(), channelId, guildId, userId: target.userId };
        void DataStore.update<PendingNotice[]>(PENDING_KEY, previous => {
            const items = previous ?? [];
            return items.some(item => item.id === id) ? items : [...items, pending];
        }).catch(error => logger.warn("Bildirim özet için kaydedilemedi.", error));
    }
    return mode === "immediate";
}
