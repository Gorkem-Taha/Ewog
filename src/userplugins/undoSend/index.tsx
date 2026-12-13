import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import ErrorBoundary from "@components/ErrorBoundary";
import { confirmSensitive } from "@userplugins/sensitiveDataGuard/scan";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { insertTextIntoChatInputBox, sendMessage } from "@utils/discord";
import { useFixedTimer } from "@utils/react";
import definePlugin from "@utils/types";
import { ChannelStore, Clickable, ComponentDispatch, createRoot, FluxDispatcher, GuildStore, SelectedChannelStore, UserStore } from "@webpack/common";
import type { Root } from "react-dom/client";

import { bypass, bypassKey, type PendingSend, settings, undoApplies, useUndo } from "./state";

const cl = classNameFactory("vc-eundo-");

const timers = new Map<number, ReturnType<typeof setTimeout>>();
const senders = new Map<number, () => void>();
let nextId = 1;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

function placeOf(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    if (!channel) return t("chat", "sohbet");
    if (channel.guild_id) return `${GuildStore.getGuild(channel.guild_id)?.name ?? t("Server", "Sunucu")} › #${channel.name}`;
    const recipientId = channel.getRecipientId();
    const user = recipientId ? UserStore.getUser(recipientId) : undefined;
    return user ? `@${user.username}` : channel.name || t("group", "grup");
}

const removePending = (id: number) => useUndo.setState({ pending: useUndo.getState().pending.filter(p => p.id !== id) });

function forget(id: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    senders.delete(id);
    removePending(id);
}

function sendNow(id: number) {
    const send = senders.get(id);
    forget(id);
    send?.();
}

function undo(item: PendingSend) {
    forget(item.id);
    if (SelectedChannelStore.getChannelId() === item.channelId) insertTextIntoChatInputBox(item.content);
}

const PendingBar = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const pending = useUndo(s => s.pending);
    useFixedTimer({ interval: 250 });
    if (!pending.length) return null;

    return (
        <div className={cl("stack")}>
            {pending.map(item => {
                const secs = Math.max(0, Math.ceil((item.sendAt - Date.now()) / 1000));
                return (
                    <div key={item.id} className={cl("bar")}>
                        <div className={cl("text")}>
                            {lang === "tr" ? (
                                <><b>{secs} sn</b> sonra {item.place} gönderilecek</>
                            ) : (
                                <>Sending to {item.place} in <b>{secs}s</b></>
                            )}
                            <span className={cl("preview")}>{item.content}</span>
                        </div>
                        <Clickable className={cl("now")} onClick={() => sendNow(item.id)}>{t("Send now", "Şimdi gönder", lang)}</Clickable>
                        <Clickable className={cl("undo")} onClick={() => undo(item)}>{t("Undo", "Geri al", lang)}</Clickable>
                    </div>
                );
            })}
        </div>
    );
}, { noop: true });

export default definePlugin({
    name: "UndoSend",
    description: "Delays outgoing messages for a few seconds so you can cancel or recall them before they are sent.",
    tags: ["Chat", "Privacy"],
    authors: [EwogDevs.OWog],
    settings,

    async onBeforeMessageSend(channelId, message, options) {
        const key = bypassKey(channelId, message.content);
        if (bypass.has(key) || !message.content.trim() || !undoApplies(channelId, options)) return;
        if (isPluginEnabled("SensitiveDataGuard") && !await confirmSensitive(message.content)) return { cancel: true };

        const id = nextId++;
        const item: PendingSend = { id, channelId, content: message.content, place: placeOf(channelId), sendAt: Date.now() + settings.store.seconds * 1000 };
        const { messageReference, allowedMentions } = options;
        const data = { content: message.content, validNonShortcutEmojis: message.validNonShortcutEmojis, invalidEmojis: message.invalidEmojis, tts: message.tts };

        ComponentDispatch.dispatchToLastSubscribed("CLEAR_TEXT");
        if (messageReference) FluxDispatcher.dispatch({ type: "DELETE_PENDING_REPLY", channelId });
        useUndo.setState({ pending: [...useUndo.getState().pending, item] });
        senders.set(id, () => {
            bypass.add(key);
            void Promise.resolve(sendMessage(channelId, data, true, { messageReference, allowedMentions })).finally(() => bypass.delete(key));
        });
        timers.set(id, setTimeout(() => sendNow(id), settings.store.seconds * 1000));

        return { cancel: true };
    },

    start() {
        container = document.createElement("div");
        container.className = "vc-eundo-root";
        document.body.append(container);
        root = createRoot(container);
        root.render(<PendingBar />);
    },

    stop() {
        for (const item of useUndo.getState().pending) sendNow(item.id);
        useUndo.setState({ pending: [] });
        root?.unmount();
        container?.remove();
        root = container = undefined;
    }
});
