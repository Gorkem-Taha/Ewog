import { remind } from "@userplugins/eReminder";
import { sleep } from "@utils/misc";
import { ChannelStore, FluxDispatcher, MessageStore, NavigationRouter, showToast, UserStore } from "@webpack/common";

import type { Report } from "./store";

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
    showToast({ text: "Mesaj yüklenemedi. Yanıtlamak için mesaja sağ tıklayabilirsin.", variant: "critical" });
}

export function remindAbout(report: Report, due: number) {
    const target = parseJump(report.jump);
    if (!target || !report.jump) return;
    const user = report.userId ? UserStore.getUser(report.userId) : undefined;
    const quoted = report.lines?.find(l => l.startsWith("“"));

    return remind({
        messageId: target.messageId,
        authorId: report.userId ?? "",
        author: user ? user.globalName ?? user.username : report.title ?? "Bilinmeyen",
        avatarUrl: report.avatarUrl ?? "",
        place: report.text,
        snippet: quoted ? quoted.replace(/^“|”$/g, "") : report.title ?? report.text,
        jump: report.jump
    }, due);
}
