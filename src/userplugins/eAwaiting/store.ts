import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenTarget } from "@userplugins/eLock/state";
import { proxyLazy } from "@utils/lazy";
import { OptionType } from "@utils/types";
import { ChannelStore, lodash, UserStore, zustandCreate } from "@webpack/common";

export const settings = definePluginSettings({
    hours: {
        type: OptionType.SELECT,
        description: "Kaç saattir cevapsız kalan sohbetler listelensin?",
        options: [
            { label: "1 saat", value: 1 },
            { label: "3 saat", value: 3, default: true },
            { label: "6 saat", value: 6 },
            { label: "12 saat", value: 12 },
            { label: "24 saat", value: 24 }
        ]
    },
    groups: {
        type: OptionType.BOOLEAN,
        description: "Grup sohbetlerini de takip et.",
        default: false
    }
});

export interface LastMessage {
    authorId: string;
    messageId: string;
    time: number;
    snippet: string;
}

interface AwaitingState {
    last: Record<string, LastMessage>;
    dismissed: Record<string, string>;
}

interface AwaitingHook {
    <T>(selector: (state: AwaitingState) => T): T;
    getState(): AwaitingState;
    setState(partial: Partial<AwaitingState>): void;
}

const LAST_KEY = "EAwaiting_last";
const DISMISSED_KEY = "EAwaiting_dismissed";

export const useAwaiting: AwaitingHook = proxyLazy(() => zustandCreate(() => ({ last: {}, dismissed: {} })));

const persist = proxyLazy(() => lodash.debounce(() => {
    const { last, dismissed } = useAwaiting.getState();
    return DataStore.setMany([[LAST_KEY, last], [DISMISSED_KEY, dismissed]]);
}, 2000));

export async function loadAwaiting() {
    const [last, dismissed] = await DataStore.getMany([LAST_KEY, DISMISSED_KEY]);
    useAwaiting.setState({ last: last ?? {}, dismissed: dismissed ?? {} });
}

export const flushAwaiting = () => persist.flush();

export function record(channelId: string, message: LastMessage) {
    const { last } = useAwaiting.getState();
    if (last[channelId] && last[channelId].time >= message.time) return;
    useAwaiting.setState({ last: { ...last, [channelId]: message } });
    persist();
}

export function dismiss(channelId: string, messageId: string) {
    useAwaiting.setState({ dismissed: { ...useAwaiting.getState().dismissed, [channelId]: messageId } });
    persist();
}

export function isTracked(channelId: string) {
    const type = ChannelStore.getChannel(channelId)?.type;
    return type === ChannelType.DM || (settings.store.groups && type === ChannelType.GROUP_DM);
}

export interface AwaitingItem extends LastMessage {
    channelId: string;
}

export function getAwaiting(state: AwaitingState = useAwaiting.getState(), now = Date.now()): AwaitingItem[] {
    const me = UserStore.getCurrentUser()?.id;
    const threshold = settings.store.hours * 3_600_000;
    return Object.entries(state.last)
        .filter(([channelId, m]) =>
            m.authorId !== me
            && now - m.time >= threshold
            && state.dismissed[channelId] !== m.messageId
            && isTracked(channelId)
            && !UserStore.getUser(m.authorId)?.bot
            && !isHiddenTarget({ channelId, userId: m.authorId }))
        .map(([channelId, m]) => ({ ...m, channelId }))
        .sort((a, b) => a.time - b.time);
}
