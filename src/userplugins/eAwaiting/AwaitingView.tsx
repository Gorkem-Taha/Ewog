import { replyTo } from "@userplugins/eInbox/actions";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { VIEW_META } from "@userplugins/eInbox/viewMeta";
import { useConcealKey } from "@userplugins/eLock/state";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import { useFixedTimer } from "@utils/react";
import { ChannelStore, Clickable, moment, NavigationRouter, UserStore } from "@webpack/common";

import { type AwaitingItem, dismiss, getAwaiting, settings, useAwaiting } from "./store";

const cl = classNameFactory("vc-eawaiting-");

function waitedFor(ms: number) {
    const hours = Math.floor(ms / 3_600_000);
    if (hours < 1) return `${Math.max(1, Math.floor(ms / 60_000))} dk`;
    if (hours < 24) return `${hours} sa`;
    const days = Math.floor(hours / 24);
    return hours % 24 ? `${days} gün ${hours % 24} sa` : `${days} gün`;
}

function chatName(channelId: string, authorId: string) {
    const channel = ChannelStore.getChannel(channelId);
    const user = UserStore.getUser(authorId);
    const name = user ? user.globalName ?? user.username : "Bilinmeyen kullanıcı";
    return channel?.isDM() ? name : `${channel?.name || "Grup"} · ${name}`;
}

function Item({ item }: { item: AwaitingItem; }) {
    const user = UserStore.getUser(item.authorId);
    const link = `/channels/@me/${item.channelId}/${item.messageId}`;
    const waited = Date.now() - item.time;

    return (
        <div className={cl("item", { old: waited > 24 * 3_600_000 })}>
            <img className={cl("avatar")} src={user?.getAvatarURL(undefined, 64, false)} alt="" onClick={() => openUserProfile(item.authorId)} />
            <div className={cl("body")}>
                <div className={cl("top")}>
                    <span className={cl("name")}>{chatName(item.channelId, item.authorId)}</span>
                    <span className={cl("waited")}>{waitedFor(waited)} bekliyor</span>
                </div>
                <div className={cl("snippet")}>“{item.snippet}”</div>
                <div className={cl("meta")}>{moment(item.time).format("D MMMM HH:mm")}</div>
                <div className={cl("actions")}>
                    <Clickable className={cl("action")} onClick={() => NavigationRouter.transitionTo(link)}>Sohbeti aç</Clickable>
                    <Clickable className={cl("action")} onClick={() => void replyTo(link)}>↩ Yanıtla</Clickable>
                    <Clickable className={cl("action")} onClick={() => dismiss(item.channelId, item.messageId)}>Yok say</Clickable>
                </div>
            </div>
        </div>
    );
}

export default function AwaitingView() {
    const state = useAwaiting(s => s);
    useConcealKey();
    useFixedTimer({ interval: 60_000 });
    const items = getAwaiting(state);

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon={VIEW_META.awaiting.icon}
                color={VIEW_META.awaiting.color}
                title={VIEW_META.awaiting.name}
                subtitle={items.length ? `${items.length} sohbet ${settings.store.hours} saatten uzun süredir cevap bekliyor` : "Cevap bekleyen sohbet yok"}
            />
            <div className={cl("list")}>
                {items.length
                    ? items.map(item => <Item key={item.channelId} item={item} />)
                    : (
                        <div className={cl("empty")}>
                            Şu an cevap bekleyen bir DM yok. Son mesajı karşı tarafın attığı ve {settings.store.hours} saattir cevaplamadığın sohbetler burada listelenir. Takip, eklenti açıldıktan sonra gelen ve açtığın sohbetlerdeki mesajlarla başlar.
                        </div>
                    )}
            </div>
        </div>
    );
}
