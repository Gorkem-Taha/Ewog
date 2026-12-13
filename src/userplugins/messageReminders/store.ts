import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { showNotification } from "@api/Notifications";
import type { Message } from "@ewog/discord-types";
import { addReport } from "@userplugins/reportsHub";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import {
    ChannelStore,
    GuildStore,
    IconUtils,
    NavigationRouter,
    showToast,
    useEffect,
    UserStore,
    zustandCreate
} from "@webpack/common";

export const STORAGE_KEY = "MessageReminders_items_v1";
export const MAX_REMINDERS = 200;

const logger = new Logger("MessageReminders");

export interface MessageReminder {
    id: string;
    messageId: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    authorAvatar: string;
    content: string;
    note: string;
    jumpPath: string;
    createdAt: number;
    remindAt: number;
}

interface RemindersState {
    items: MessageReminder[];
    loaded: boolean;
}

interface RemindersStoreHook {
    <T>(selector: (state: RemindersState) => T): T;
    getState(): RemindersState;
    setState(partial: Partial<RemindersState>): void;
}

export const useRemindersStore: RemindersStoreHook = proxyLazy(() =>
    zustandCreate(() => ({
        items: [],
        loaded: false
    }))
);

let loadingPromise: Promise<void> | undefined;
let checkingDue = false;

function isValidReminder(value: unknown): value is MessageReminder {
    if (typeof value !== "object" || value === null) return false;
    const rec = value as Record<string, unknown>;
    return (
        typeof rec.id === "string" &&
        typeof rec.messageId === "string" &&
        typeof rec.channelId === "string" &&
        (typeof rec.guildId === "string" || rec.guildId === null) &&
        typeof rec.authorId === "string" &&
        typeof rec.authorName === "string" &&
        typeof rec.authorAvatar === "string" &&
        typeof rec.content === "string" &&
        typeof rec.note === "string" &&
        typeof rec.jumpPath === "string" &&
        typeof rec.createdAt === "number" &&
        typeof rec.remindAt === "number"
    );
}

function persistReminders(items: MessageReminder[]): void {
    void DataStore.set(STORAGE_KEY, items).catch(err => {
        logger.warn("Failed to save message reminders.", err);
    });
}

export function loadReminders(): Promise<void> {
    if (loadingPromise) return loadingPromise;
    loadingPromise = (async () => {
        try {
            const raw = await DataStore.get<unknown>(STORAGE_KEY);
            const items: MessageReminder[] = [];
            const seen = new Set<string>();
            if (Array.isArray(raw)) {
                for (const entry of raw) {
                    if (!isValidReminder(entry) || seen.has(entry.id)) continue;
                    seen.add(entry.id);
                    items.push(entry);
                }
            }
            items.sort((a, b) => a.remindAt - b.remindAt);
            useRemindersStore.setState({ items: items.slice(0, MAX_REMINDERS), loaded: true });
        } catch (err) {
            logger.warn("Failed to load message reminders.", err);
            useRemindersStore.setState({ items: [], loaded: true });
        }
    })();
    return loadingPromise;
}

export function resetRemindersLoadState(): void {
    loadingPromise = undefined;
    checkingDue = false;
}

export function getTomorrowTenTimestamp(): number {
    const target = new Date();
    target.setDate(target.getDate() + 1);
    target.setHours(10, 0, 0, 0);
    return target.getTime();
}

export function scheduleReminder(message: Message, remindAt: number, note = ""): MessageReminder {
    const channel = ChannelStore.getChannel(message.channel_id);
    const guildId = channel?.guild_id ?? null;
    const storeUser = UserStore.getUser(message.author.id);
    const authorName =
        storeUser?.globalName ??
        storeUser?.username ??
        message.author.globalName ??
        message.author.username;
    const authorAvatar = storeUser
        ? IconUtils.getUserAvatarURL(storeUser, false, 64)
        : IconUtils.getUserAvatarURL(message.author, false, 64);

    const content = (message.content ?? "").trim().slice(0, 300);
    const jumpPath = `/channels/${guildId ?? "@me"}/${message.channel_id}/${message.id}`;

    const reminder: MessageReminder = {
        id: crypto.randomUUID(),
        messageId: message.id,
        channelId: message.channel_id,
        guildId,
        authorId: message.author.id,
        authorName,
        authorAvatar,
        content,
        note: note.trim().slice(0, 240),
        jumpPath,
        createdAt: Date.now(),
        remindAt
    };

    const next = [...useRemindersStore.getState().items, reminder]
        .sort((a, b) => a.remindAt - b.remindAt)
        .slice(0, MAX_REMINDERS);

    useRemindersStore.setState({ items: next, loaded: true });
    persistReminders(next);

    showToast({
        text: t("Reminder scheduled.", "Hatırlatma planlandı."),
        variant: "success"
    });
    return reminder;
}

export function cancelReminder(id: string): void {
    const { items } = useRemindersStore.getState();
    const next = items.filter(item => item.id !== id);
    if (next.length === items.length) return;
    useRemindersStore.setState({ items: next });
    persistReminders(next);
}

function buildLocationText(reminder: MessageReminder): string {
    const channel = ChannelStore.getChannel(reminder.channelId);
    const guild = reminder.guildId ? GuildStore.getGuild(reminder.guildId) : undefined;
    if (guild && channel?.name) return `${guild.name} · #${channel.name}`;
    if (channel?.name) return `#${channel.name}`;
    if (guild) return guild.name;
    return reminder.guildId ? t("Server channel", "Sunucu kanalı") : t("Direct Message", "Direkt Mesaj");
}

export async function checkDueReminders(): Promise<void> {
    if (checkingDue) return;
    checkingDue = true;
    try {
        await loadReminders();
        const now = Date.now();
        const { items } = useRemindersStore.getState();
        const due: MessageReminder[] = [];
        const remaining: MessageReminder[] = [];

        for (const item of items) {
            if (item.remindAt <= now) due.push(item);
            else remaining.push(item);
        }

        if (due.length === 0) return;

        useRemindersStore.setState({ items: remaining });
        persistReminders(remaining);

        for (const reminder of due) {
            const locationText = buildLocationText(reminder);
            const snippet = reminder.content || t("(No text content)", "(Metin içeriği yok)");
            const notificationBody = reminder.note
                ? `${reminder.note}\n${snippet}`
                : snippet;

            const title = t(
                `Reminder · ${reminder.authorName}`,
                `Hatırlatma · ${reminder.authorName}`
            );

            void showNotification({
                title,
                body: notificationBody,
                icon: reminder.authorAvatar || undefined,
                color: "#9b59b6",
                onClick: () => NavigationRouter.transitionTo(reminder.jumpPath)
            });

            const lines: string[] = [locationText];
            if (reminder.note) {
                lines.push(t(`Note: ${reminder.note}`, `Not: ${reminder.note}`));
            }

            await addReport(
                {
                    category: "watch",
                    title,
                    tone: "info",
                    text: snippet,
                    lines,
                    userId: reminder.authorId,
                    guildId: reminder.guildId ?? undefined,
                    channelId: reminder.channelId,
                    messageId: reminder.messageId,
                    avatarUrl: reminder.authorAvatar || undefined,
                    jump: reminder.jumpPath
                },
                { silent: true }
            ).catch(err => {
                logger.warn("Failed to log reminder to ReportsHub.", err);
            });
        }
    } finally {
        checkingDue = false;
    }
}

export function useReminders(): MessageReminder[] {
    const items = useRemindersStore(state => state.items);
    const loaded = useRemindersStore(state => state.loaded);

    useEffect(() => {
        if (!loaded) void loadReminders();
    }, [loaded]);

    return items;
}
