import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Channel, Guild, User } from "@ewog/discord-types";
import { isProtectedDm, isProtectedTarget, useConcealKey } from "@userplugins/privacyLock/state";
import { addReport, ROUTE } from "@userplugins/reportsHub/store";
import { WorkRow } from "@userplugins/reportsHub/WorkPane";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { ChannelStore, FluxDispatcher, GuildStore, Menu, moment, UserStore } from "@webpack/common";

import { allowNotification, getModeLabel, type Mode, MODES, PENDING_KEY, type PendingNotice, type Rule, settings } from "./rules";

const logger = new Logger("NotificationRules");
const RULE_KEYS: ["rules"] = ["rules"];
let timer: ReturnType<typeof setInterval> | undefined;
let flushing = false;
let active = false;

function setRule(rule: Omit<Rule, "mode">, mode?: Mode) {
    const others = settings.store.rules.filter(item => item.type !== rule.type || item.id !== rule.id);
    settings.store.rules = mode ? [...others, { ...rule, mode }] : others;
}

function ruleMenu(rule: Omit<Rule, "mode">) {
    const chosen = settings.store.rules.find(item => item.type === rule.type && item.id === rule.id);
    return (
        <Menu.MenuItem id="vc-ebildirim-rule" label={t("Notification rule", "Bildirim kuralı")}>
            {MODES.map(({ value }) => (
                <Menu.MenuCheckboxItem key={value} id={`vc-ebildirim-${value}`} checked={chosen?.mode === value} label={getModeLabel(value)} action={() => setRule(rule, value)} />
            ))}
            {chosen ? <Menu.MenuItem id="vc-ebildirim-remove" label={t("Remove rule", "Kuralı kaldır")} action={() => setRule(rule)} /> : null}
        </Menu.MenuItem>
    );
}

function channelMenu(channel?: Channel) {
    if (!channel) return null;
    return ruleMenu({
        type: "channel", id: channel.id, name: channel.name || channel.rawRecipients.map(user => user.username).join(", ") || t("Direct message", "Özel sohbet")
    });
}

function SettingsPanel() {
    const lang = useEwogLanguage();
    const { rules } = settings.use(RULE_KEYS);
    useConcealKey();
    const visible = rules.filter(rule => !isProtectedTarget(rule.type === "guild" ? { guildId: rule.id } : { channelId: rule.id }));
    return <div className="vc-einbox-work-list">
        {visible.length ? visible.map(rule => (
            <WorkRow key={`${rule.type}-${rule.id}`} title={rule.name} meta={getModeLabel(rule.mode, lang)}
                actions={<Button size="small" variant="secondary" onClick={() => setRule(rule)}>{t("Remove", "Kaldır", lang)}</Button>} />
        )) : <p>{t("Right-click a server or chat and choose Notification rule.", "Bir sunucuya veya sohbete sağ tıklayıp Bildirim kuralı seç.", lang)}</p>}
    </div>;
}

interface NotificationAction {
    type: string;
    channelId?: string;
    guildId?: string;
    messageId?: string;
    trackingProps?: { channel_id?: string; guild_id?: string; message_id?: string; };
}

function intercept(action: NotificationAction) {
    if (action.type !== "NOTIFICATION_CREATE") return false;
    const channelId = action.trackingProps?.channel_id ?? action.channelId;
    const guildId = action.trackingProps?.guild_id ?? action.guildId ?? (channelId ? ChannelStore.getChannel(channelId)?.guild_id : undefined);
    if (isProtectedDm(channelId)) return false;
    return !allowNotification({ channelId, guildId, messageId: action.trackingProps?.message_id ?? action.messageId });
}

async function flush() {
    if (!active || flushing || !UserStore.getCurrentUser()) return;
    flushing = true;
    try {
        const now = moment();
        const cutoff = now.clone().hour(settings.store.hour).startOf("hour");
        if (cutoff.isAfter(now)) cutoff.subtract(1, "day");
        const pending = await DataStore.get<PendingNotice[]>(PENDING_KEY) ?? [];
        const ready = pending.filter(item => item.time <= cutoff.valueOf());
        if (!ready.length || !active) return;
        const groups = new Map<string, { name: string; count: number; }>();
        for (const item of ready) {
            if (isProtectedTarget(item)) continue;
            const channel = item.channelId ? ChannelStore.getChannel(item.channelId) : undefined;
            const guild = item.guildId ? GuildStore.getGuild(item.guildId) : undefined;
            const id = item.channelId ?? item.guildId ?? "other";
            const name = channel?.name || guild?.name || t("Direct message", "Özel sohbet");
            const group = groups.get(id) ?? { name, count: 0 };
            group.count++;
            groups.set(id, group);
        }
        const ordered = [...groups.values()].sort((a, b) => b.count - a.count);
        const count = ordered.reduce((total, group) => total + group.count, 0);
        if (count) {
            await addReport({
                title: t("Notification digest", "Bildirim özeti"),
                text: t(`${count} queued notifications`, `${count} biriken bildirim`),
                lines: [
                    ...ordered.slice(0, 10).map(group => `${group.name} · ${group.count}`),
                    ...(ordered.length > 10 ? [t(`${ordered.length - 10} more chats`, `Diğer ${ordered.length - 10} sohbet`)] : [])
                ],
                category: "other",
                tone: "info",
                jump: ROUTE
            });
        }
        const ids = new Set(ready.map(item => item.id));
        await DataStore.update<PendingNotice[]>(PENDING_KEY, list => (list ?? []).filter(item => !ids.has(item.id)));
    } catch (error) {
        logger.warn("Could not build notification digest.", error);
    } finally {
        flushing = false;
    }
}

export default definePlugin({
    name: "NotificationRules",
    description: "Controls chat and server notifications per rule to show immediately, mute, or collect into a daily digest.",
    authors: [EwogDevs.OWog],
    tags: ["Notifications", "Utility"],
    dependencies: ["ReportsHub"],
    settings,
    settingsAboutComponent: SettingsPanel,
    contextMenus: {
        "channel-context"(children, { channel }: { channel?: Channel; }) {
            const item = channelMenu(channel);
            if (item) children.push(item);
        },
        "gdm-context"(children, { channel }: { channel?: Channel; }) {
            const item = channelMenu(channel);
            if (item) children.push(item);
        },
        "user-context"(children, { channel, user }: { channel?: Channel; user?: User; }) {
            const id = user && ChannelStore.getDMFromUserId(user.id);
            const item = channelMenu(channel?.isDM() ? channel : id ? ChannelStore.getChannel(id) : undefined);
            if (item) children.push(item);
        },
        "guild-context"(children, { guild }: { guild?: Guild; }) {
            if (guild) children.push(ruleMenu({ type: "guild", id: guild.id, name: guild.name }));
        }
    },
    flux: { CONNECTION_OPEN: flush },
    start() {
        active = true;
        FluxDispatcher.addInterceptor(intercept);
        timer = setInterval(flush, 60_000);
        void flush();
    },
    stop() {
        active = false;
        clearInterval(timer);
        const interceptors = FluxDispatcher._interceptors ?? [];
        const index = interceptors.indexOf(intercept);
        if (index !== -1) interceptors.splice(index, 1);
    }
});
