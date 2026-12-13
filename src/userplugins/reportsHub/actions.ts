import { t } from "@api/EwogI18n";
import { sleep } from "@utils/misc";
import { ChannelStore, FluxDispatcher, MessageStore, NavigationRouter, showToast } from "@webpack/common";

export function parseChannelPath(path: string | undefined) {
    const match = /^\/channels\/(@me|\d+)\/(\d+)(?:\/(\d+))?$/.exec(path ?? "");
    return match ? { guildId: match[1] === "@me" ? undefined : match[1], channelId: match[2], messageId: match[3] || undefined } : undefined;
}

export function parseJump(jump: string | undefined) {
    const target = parseChannelPath(jump);
    if (target?.messageId) return { ...target, messageId: target.messageId };
}

export async function replyTo(jump: string) {
    const target = parseJump(jump);
    if (!target) return;
    NavigationRouter.transitionTo(jump);

    for (let i = 0; i < 20; i++) {
        const message = MessageStore.getMessage(target.channelId, target.messageId);
        const channel = ChannelStore.getChannel(target.channelId);
        if (message && channel) {
            FluxDispatcher.dispatch({ type: "CREATE_PENDING_REPLY", message, channel, shouldMention: true, showMentionToggle: !channel.isPrivate() });
            return;
        }
        await sleep(250);
    }
    showToast({ text: t("Could not load message. Right-click the message to reply.", "Mesaj yüklenemedi. Yanıtlamak için mesaja sağ tıklayabilirsin."), variant: "critical" });
}
