import * as DataStore from "@api/DataStore";
import { type EwogLanguage, t } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { isProtectedTarget } from "@userplugins/privacyLock/state";
import { parseChannelPath } from "@userplugins/reportsHub/actions";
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
    { value: "immediate", label: "Notify immediately" },
    { value: "digest", label: "Add to digest" },
    { value: "muted", label: "Mute" }
];

export function getModeLabel(mode: Mode, lang?: EwogLanguage): string {
    switch (mode) {
        case "immediate": return t("Notify immediately", "Hemen bildir", lang);
        case "digest": return t("Add to digest", "Özete ekle", lang);
        case "muted": return t("Mute", "Sessize al", lang);
    }
}

export const PENDING_KEY = "EBildirimKurallari_pending";
export const settings = definePluginSettings({
    rules: { type: OptionType.CUSTOM, default: [] as Rule[], description: "Per-channel and per-server notification rules." },
    hour: {
        type: OptionType.SELECT,
        options: Array.from({ length: 24 }, (_, hour) => ({ label: `${String(hour).padStart(2, "0")}:00`, value: hour, default: hour === 20 })),
        description: "Hour of the day to deliver the queued notification digest."
    }
});

const logger = new Logger("NotificationRules");

export function resolveMode(rules: Rule[], channelId?: string | null, guildId?: string | null): Mode {
    const channel = rules.find(item => item.type === "channel" && item.id === channelId);
    return channel?.mode ?? rules.find(item => item.type === "guild" && item.id === guildId)?.mode ?? "immediate";
}

export function allowNotification(target: Target) {
    if (!isPluginEnabled("NotificationRules")) return true;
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
        }).catch(error => logger.warn("Could not queue notification for digest.", error));
    }
    return mode === "immediate";
}
