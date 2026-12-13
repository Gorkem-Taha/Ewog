import type { SendMessageOptions } from "@api/MessageEvents";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { ChannelStore, zustandCreate } from "@webpack/common";

export const settings = definePluginSettings({
    seconds: {
        type: OptionType.SELECT,
        description: "How many seconds to hold outgoing messages before sending.",
        options: [
            { label: "3 seconds", value: 3 },
            { label: "5 seconds", value: 5, default: true },
            { label: "10 seconds", value: 10 },
            { label: "20 seconds", value: 20 }
        ]
    },
    scope: {
        type: OptionType.SELECT,
        description: "Choose where the send delay should apply.",
        options: [
            { label: "Everywhere", value: "all", default: true },
            { label: "Servers only", value: "guilds" },
            { label: "DMs and group chats only", value: "dms" }
        ]
    }
});

export interface PendingSend {
    id: number;
    channelId: string;
    content: string;
    place: string;
    sendAt: number;
}

interface UndoState {
    pending: PendingSend[];
}

interface UndoHook {
    <T>(selector: (state: UndoState) => T): T;
    getState(): UndoState;
    setState(partial: UndoState): void;
}

export const useUndo: UndoHook = proxyLazy(() => zustandCreate(() => ({ pending: [] })));

export const bypass = new Set<string>();
export const bypassKey = (channelId: string, content: string) => `${channelId}\0${content}`;

export function undoApplies(channelId: string, options: Partial<SendMessageOptions>) {
    if (!isPluginEnabled("UndoSend") || options.uploads?.length || options.stickers?.length || options.stickerIds?.length) return false;
    const isGuild = Boolean(ChannelStore.getChannel(channelId)?.guild_id);
    const { scope } = settings.store;
    return scope === "all" || (scope === "guilds" ? isGuild : !isGuild);
}
