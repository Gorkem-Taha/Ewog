import { Button } from "@components/Button";
import type { Channel, Message } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { addReport, jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { useFixedTimer } from "@utils/react";
import definePlugin from "@utils/types";
import { GuildStore, Menu, moment, showToast, UserStore, useState } from "@webpack/common";

interface FollowUp {
    messageId: string;
    channelId: string;
    jump: string;
    place: string;
    created: number;
    due: number;
    closed?: number;
    reply?: string;
    notified?: boolean;
}

interface ReplyEvent {
    id: string;
    channel_id: string;
    author: { id: string; bot?: boolean; };
    message_reference?: { message_id?: string; channel_id?: string; };
}

const logger = new Logger("ETakip");
const followUps = createLocalList<FollowUp>("ETakip");
let timer: ReturnType<typeof setInterval> | undefined;
let checking = false;
let active = false;

function track(message: Message, channel: Channel, hours: number) {
    const created = Date.now();
    const place = channel.guild_id
        ? `${GuildStore.getGuild(channel.guild_id)?.name ?? "Sunucu"} › #${channel.name}`
        : channel.name || channel.rawRecipients.map(r => r.username).join(", ") || "Özel mesaj";
    return followUps.update(items => [
        { messageId: message.id, channelId: channel.id, jump: `/channels/${channel.guild_id ?? "@me"}/${channel.id}/${message.id}`, place, created, due: created + hours * 3_600_000 },
        ...items.filter(item => item.messageId !== message.id)
    ]).then(() => showToast({ text: "Mesaj cevap takibine alındı.", variant: "success" }));
}

function close(messageId: string, reply?: string) {
    return followUps.update(items => items.some(item => item.messageId === messageId && !item.closed)
        ? items.map(item => item.messageId === messageId && !item.closed ? { ...item, closed: Date.now(), reply } : item)
        : items);
}

function observeReply(message: ReplyEvent) {
    if (!message.author || message.author.bot || message.author.id === UserStore.getCurrentUser()?.id) return;
    const id = message.message_reference?.message_id;
    if (!id || (message.message_reference?.channel_id ?? message.channel_id) !== message.channel_id) return;
    const item = followUps.useList.getState().items.find(entry => entry.messageId === id && entry.channelId === message.channel_id && !entry.closed);
    if (item) return close(id, item.jump.slice(0, -id.length) + message.id);
}

async function checkDue() {
    if (!active || checking) return;
    checking = true;
    try {
        for (const item of followUps.useList.getState().items) {
            if (!active) break;
            if (item.closed || item.notified || item.due > Date.now() || isHiddenTarget(item)) continue;
            const current = followUps.useList.getState().items.find(entry => entry.messageId === item.messageId);
            if (current !== item) continue;
            await addReport({ category: "followup", title: "Bu mesaja hâlâ cevap bekliyorsun", text: item.place, jump: item.jump, tone: "warning" });
            await followUps.update(items => items.map(entry => entry === item ? { ...entry, notified: true } : entry));
        }
    } catch (error) {
        logger.warn("Takip hatırlatması kaydedilemedi.", error);
    } finally {
        checking = false;
    }
}

export function FollowUpView() {
    const items = followUps.useList(s => s.items);
    const [closed, setClosed] = useState(false);
    useConcealKey();
    useFixedTimer({ interval: 60_000 });
    const visible = items.filter(item => Boolean(item.closed) === closed && !isHiddenTarget(item));
    return (
        <WorkPane title="Cevap beklediklerin" icon="↪" color="#d16539" count={visible.length}
            empty={closed ? "Tamamlanan takip yok." : "Kendi mesajına sağ tıklayıp Cevap bekliyorum seçeneğini kullan."}
            controls={<Button size="small" onClick={() => setClosed(!closed)}>{closed ? "Bekleyenleri göster" : "Tamamlananları göster"}</Button>}>
            {visible.map(item => (
                <WorkRow key={item.messageId} title={item.place}
                    meta={closed ? `Tamamlandı · ${moment(item.closed).format("D MMM HH:mm")}` : `Başlangıç ${moment(item.created).fromNow()} · Hatırlatma ${moment(item.due).format("D MMM HH:mm")}`}
                    actions={<>
                        <Button size="small" onClick={() => jumpTo(item.jump)}>Mesaja git</Button>
                        {item.reply ? <Button size="small" onClick={() => item.reply && jumpTo(item.reply)}>Yanıta git</Button> : null}
                        {!closed ? <Button size="small" onClick={() => close(item.messageId)}>Yanıtlandı</Button> : null}
                        <Button size="small" variant="dangerSecondary" onClick={() => followUps.update(list => list.filter(entry => entry.messageId !== item.messageId))}>Takibi kaldır</Button>
                    </>} />
            ))}
        </WorkPane>
    );
}

export default definePlugin({
    name: "ETakip",
    description: "Cevap beklediğin mesajları EInbox'ta gösterir ve zamanında cevap gelmezse hatırlatır.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["EInbox"],
    contextMenus: {
        message(children, { message, channel }: { message: Message; channel: Channel; }) {
            if (message.author.id !== UserStore.getCurrentUser()?.id) return;
            children.push(<Menu.MenuItem id="vc-etakip" label="Cevap bekliyorum">
                {[[1, "1 saat"], [24, "1 gün"], [72, "3 gün"]].map(([hours, label]) =>
                    <Menu.MenuItem key={hours} id={`vc-etakip-${hours}`} label={`Hatırlat: ${label}`} action={() => track(message, channel, Number(hours))} />
                )}
            </Menu.MenuItem>);
        }
    },
    flux: {
        async MESSAGE_CREATE({ message, optimistic }: { message: ReplyEvent; optimistic: boolean; }) {
            if (!optimistic) {
                await followUps.load();
                return observeReply(message);
            }
        },
        async LOAD_MESSAGES_SUCCESS({ messages }: { messages: ReplyEvent[]; }) {
            await followUps.load();
            for (const message of messages) await observeReply(message);
        }
    },
    async start() {
        active = true;
        await followUps.load().catch(error => logger.warn("Takip listesi yüklenemedi.", error));
        if (!active) return;
        timer = setInterval(checkDue, 60_000);
        void checkDue();
    },
    stop() {
        active = false;
        clearInterval(timer);
    }
});
