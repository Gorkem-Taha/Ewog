import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { ChannelType, RelationshipType } from "@ewog/discord-types/enums";
import { addReport, type Category, type Tone } from "@userplugins/reportsHub";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore,
    Constants,
    GuildAvailabilityStore,
    GuildMemberStore,
    GuildStore,
    lodash,
    moment,
    PermissionsBits,
    PermissionStore,
    RelationshipStore,
    RestAPI,
    SnowflakeUtils,
    UserStore,
    UserUtils,
    VoiceStateStore
} from "@webpack/common";

const settings = definePluginSettings({
    friends: { type: OptionType.BOOLEAN, description: "Report when someone removes you from their friends list.", default: true },
    requests: { type: OptionType.BOOLEAN, description: "Report cancelled and declined friend requests.", default: true },
    voice: { type: OptionType.BOOLEAN, description: "Report server mutes, deafens, moves, and disconnects in voice channels.", default: true },
    timeouts: { type: OptionType.BOOLEAN, description: "Report when you receive or are released from a server timeout.", default: true },
    lookupActor: { type: OptionType.BOOLEAN, description: "Show who performed the action in servers where you can view the audit log.", default: true },
    offline: { type: OptionType.BOOLEAN, description: "Report events that happened while Discord was closed upon startup.", default: true }
});

interface Snapshot {
    friends: string[];
    incoming: string[];
    outgoing: string[];
}

interface VoiceModerationState {
    channelId: string | null;
    mute: boolean;
    deaf: boolean;
    suppress: boolean;
}

interface RawVoiceState {
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    oldChannelId?: string | null;
    mute?: boolean;
    deaf?: boolean;
    suppress?: boolean;
}

interface GuildMemberUpdateEvent {
    guildId: string;
    user?: { id: string; };
    communicationDisabledUntil?: string | null;
    communication_disabled_until?: string | null;
}

interface AuditLogEntry {
    id: string;
    action_type: number;
    user_id?: string | null;
    target_id?: string | null;
    reason?: string | null;
}

interface AuditLogUser {
    id: string;
    username: string;
    global_name?: string | null;
}

interface AuditLogResponse {
    audit_log_entries?: AuditLogEntry[];
    users?: AuditLogUser[];
}

interface AuditActor {
    actorText?: string;
    reason?: string;
}

const AUDIT_ACTION_MEMBER_UPDATE = 24;
const AUDIT_ACTION_MEMBER_MOVE = 26;
const AUDIT_ACTION_MEMBER_DISCONNECT = 27;
const AUDIT_MAX_AGE_MS = 25_000;
const LOCAL_VOICE_WINDOW_MS = 2500;
const offlineLine = () => t("Occurred while Discord was closed.", "Discord kapalıyken oldu.");

let snapshot: Snapshot | undefined;
let manualFriend: string | undefined;
let localVoiceAction: { channelId: string | null; at: number; } | undefined;
const voiceModeration = new Map<string, VoiceModerationState>();
const activeTimeouts = new Map<string, string>();

const snapshotKey = () => `ERadar_snapshot_${UserStore.getCurrentUser().id}`;
const timeoutsKey = () => `ERadar_timeouts_${UserStore.getCurrentUser().id}`;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function takeSnapshot(): Snapshot {
    const snap: Snapshot = { friends: [], incoming: [], outgoing: [] };

    for (const [id, type] of RelationshipStore.getMutableRelationships()) {
        if (type === RelationshipType.FRIEND) snap.friends.push(id);
        else if (type === RelationshipType.INCOMING_REQUEST) snap.incoming.push(id);
        else if (type === RelationshipType.OUTGOING_REQUEST) snap.outgoing.push(id);
    }
    return snap;
}

function sync() {
    if (!UserStore.getCurrentUser()) return Promise.resolve();
    snapshot = takeSnapshot();
    return DataStore.set(snapshotKey(), snapshot);
}

const syncSoon = proxyLazy(() => lodash.debounce(sync, 2000));

function saveTimeouts() {
    if (!UserStore.getCurrentUser()) return Promise.resolve();
    return DataStore.set(timeoutsKey(), Object.fromEntries(activeTimeouts));
}

function seedVoiceModeration() {
    const me = UserStore.getCurrentUser()?.id;
    if (!me) return;
    const state = VoiceStateStore.getVoiceStateForUser(me);
    if (!state) return;
    const guildId = state.guildId ?? (state.channelId ? ChannelStore.getChannel(state.channelId)?.guild_id : undefined);
    if (!guildId) return;

    voiceModeration.set(guildId, {
        channelId: state.channelId ?? null,
        mute: Boolean(state.mute),
        deaf: Boolean(state.deaf),
        suppress: Boolean(state.suppress)
    });
}

function isLocalVoiceTransition(prevChannelId: string | null, nextChannelId: string | null): boolean {
    if (!localVoiceAction || Date.now() - localVoiceAction.at > LOCAL_VOICE_WINDOW_MS) return false;
    if (localVoiceAction.channelId === nextChannelId) return true;
    if (nextChannelId === null && localVoiceAction.channelId !== null && localVoiceAction.channelId !== prevChannelId) return true;
    return false;
}

function formatRemaining(untilMs: number): string {
    const totalSec = Math.max(1, Math.round((untilMs - Date.now()) / 1000));
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const parts: string[] = [];
    if (days > 0) parts.push(t(`${days}d`, `${days} gün`));
    if (hours > 0) parts.push(t(`${hours}h`, `${hours} saat`));
    if (minutes > 0 && days === 0) parts.push(t(`${minutes}m`, `${minutes} dakika`));
    if (parts.length === 0) parts.push(t(`${seconds}s`, `${seconds} saniye`));
    return parts.join(" ");
}

function formatActor(userId: string | null | undefined, users?: AuditLogUser[]): string | undefined {
    if (!userId) return undefined;
    const apiUser = users?.find(u => u.id === userId);
    if (apiUser) {
        const display = apiUser.global_name ?? apiUser.username;
        return t(`Action by: ${display} (@${apiUser.username})`, `İşlemi yapan: ${display} (@${apiUser.username})`);
    }
    const storeUser = UserStore.getUser(userId);
    if (storeUser) {
        const display = storeUser.globalName ?? storeUser.username;
        return t(`Action by: ${display} (@${storeUser.username})`, `İşlemi yapan: ${display} (@${storeUser.username})`);
    }
    return undefined;
}

async function lookupAuditActor(guildId: string, actionTypes: number[], targetUserId: string, delayMs = 650): Promise<AuditActor | null> {
    if (!settings.store.lookupActor) return null;
    const guild = GuildStore.getGuild(guildId);
    if (!guild || !PermissionStore.can(PermissionsBits.VIEW_AUDIT_LOG, guild)) return null;

    if (delayMs > 0) await sleep(delayMs);

    try {
        const endpoint = Constants.Endpoints?.GUILD_AUDIT_LOG;
        const url = typeof (endpoint as unknown) === "function"
            ? endpoint(guildId)
            : `/guilds/${guildId}/audit-logs`;
        const res = await RestAPI.get({ url, query: { limit: 6 } });
        const body = res?.body as AuditLogResponse | undefined;
        const entries = body?.audit_log_entries;
        if (!Array.isArray(entries)) return null;

        const now = Date.now();
        const entry = entries.find(item => {
            if (!actionTypes.includes(item.action_type)) return false;
            if (item.target_id && item.target_id !== targetUserId) return false;
            const createdAt = SnowflakeUtils.extractTimestamp(item.id);
            const age = now - createdAt;
            return Number.isFinite(createdAt) && age >= -5000 && age < AUDIT_MAX_AGE_MS;
        });
        if (!entry) return null;

        const actorText = formatActor(entry.user_id, body?.users);
        const reason = entry.reason?.trim() || undefined;
        return actorText || reason ? { actorText, reason } : null;
    } catch {
        return null;
    }
}

function auditLines(audit: AuditActor | null): string[] {
    if (!audit) return [];
    const lines: string[] = [];
    if (audit.actorText) lines.push(audit.actorText);
    if (audit.reason) lines.push(t(`Reason: ${audit.reason}`, `Sebep: ${audit.reason}`));
    return lines;
}

interface UserEvent {
    title(name: string): string;
    line(): string;
    tone: Tone;
}

interface PlaceEvent {
    title: string;
    text: string;
    lines?: string[];
    tone: Tone;
    category: Category;
    guildId?: string;
    channelId?: string;
}

async function reportUser(id: string, event: UserEvent, offline = false) {
    const user = await UserUtils.getUser(id).catch(() => null);
    await addReport({
        title: event.title(user ? user.globalName ?? user.username : t("Unknown user", "Bilinmeyen kullanıcı")),
        tone: event.tone,
        text: user ? `@${user.username}` : t("Could not load user info", "Kullanıcı bilgisi alınamadı"),
        lines: [event.line(), ...offline ? [offlineLine()] : []],
        category: "friends",
        userId: id,
        avatarUrl: user?.getAvatarURL(undefined, 64, false)
    }, { offline });
}

function reportPlace(event: PlaceEvent, offline = false) {
    return addReport({ ...event, lines: [...event.lines ?? [], ...offline ? [offlineLine()] : []] }, { offline });
}

const FRIEND_REMOVED: UserEvent = {
    title: name => t(`${name} removed you as a friend`, `${name} seni arkadaşlıktan çıkardı`),
    line: () => t("They may also have blocked you; Discord does not distinguish between the two.", "Seni engellemiş de olabilir; Discord ikisini ayırt etmiyor."),
    tone: "danger"
};
const REQUEST_CANCELLED: UserEvent = {
    title: name => t(`${name} cancelled their friend request`, `${name} arkadaşlık isteğini geri çekti`),
    line: () => t("They withdrew the friend request sent to you.", "Sana gönderdiği isteği iptal etti."),
    tone: "warning"
};
const REQUEST_DECLINED: UserEvent = {
    title: name => t(`${name} declined your friend request`, `${name} arkadaşlık isteğini reddetti`),
    line: () => t("Your outgoing request is no longer pending.", "Gönderdiğin istek artık bekleyenler arasında değil."),
    tone: "warning"
};

let offlineCheck: Promise<void> | undefined;

function checkOfflineOnce() {
    return offlineCheck ??= checkOffline().finally(() => offlineCheck = undefined);
}

async function checkOfflineTimeouts(me: string) {
    const saved = await DataStore.get<Record<string, string>>(timeoutsKey()) ?? {};
    activeTimeouts.clear();
    for (const [guildId, until] of Object.entries(saved)) {
        if (typeof until === "string") activeTimeouts.set(guildId, until);
    }

    const now = Date.now();
    const guilds = Object.values(GuildStore.getGuilds());
    const seenGuilds = new Set<string>();

    for (const guild of guilds) {
        seenGuilds.add(guild.id);
        const until = GuildMemberStore.getMember(guild.id, me)?.communicationDisabledUntil ?? null;
        const prevUntil = activeTimeouts.get(guild.id);
        const untilMs = until ? Date.parse(until) : NaN;

        if (until && Number.isFinite(untilMs) && untilMs > now) {
            if (prevUntil !== until) {
                activeTimeouts.set(guild.id, until);
                if (settings.store.timeouts && settings.store.offline) {
                    const audit = await lookupAuditActor(guild.id, [AUDIT_ACTION_MEMBER_UPDATE], me, 0);
                    await reportPlace({
                        title: t("You were timed out", "Zaman aşımı aldın"),
                        text: t(`**${guild.name}** server`, `**${guild.name}** sunucusu`),
                        guildId: guild.id,
                        lines: [
                            t(
                                `You cannot send messages or join voice until ${moment(until).format("D MMMM HH:mm")} (remaining: ${formatRemaining(untilMs)}).`,
                                `${moment(until).format("D MMMM HH:mm")} saatine kadar mesaj yazamaz ve sese giremezsin (kalan: ${formatRemaining(untilMs)}).`
                            ),
                            ...auditLines(audit)
                        ],
                        tone: "danger",
                        category: "moderation"
                    }, true);
                }
            }
        } else if (prevUntil) {
            activeTimeouts.delete(guild.id);
            const prevMs = Date.parse(prevUntil);
            if (Number.isFinite(prevMs) && prevMs > now + 2000 && settings.store.timeouts && settings.store.offline) {
                const audit = await lookupAuditActor(guild.id, [AUDIT_ACTION_MEMBER_UPDATE], me, 0);
                await reportPlace({
                    title: t("Your timeout was removed", "Zaman aşımın kaldırıldı"),
                    text: t(`**${guild.name}** server`, `**${guild.name}** sunucusu`),
                    guildId: guild.id,
                    lines: [t("Your timeout was lifted before it expired.", "Zaman aşımın süresi dolmadan kaldırıldı."), ...auditLines(audit)],
                    tone: "success",
                    category: "moderation"
                }, true);
            }
        }
    }

    for (const [guildId, until] of activeTimeouts) {
        if (!seenGuilds.has(guildId) && !GuildAvailabilityStore.isUnavailable(guildId)) {
            const ms = Date.parse(until);
            if (!Number.isFinite(ms) || ms <= now) activeTimeouts.delete(guildId);
        }
    }

    await saveTimeouts();
}

async function checkOffline() {
    const me = UserStore.getCurrentUser()?.id;
    if (!me) return;

    seedVoiceModeration();

    const old = await DataStore.get<Snapshot>(snapshotKey());
    await sync();

    if (old && snapshot && settings.store.offline) {
        const now = snapshot;
        const { friends, requests } = settings.store;
        const isNowRelated = (id: string) => RelationshipStore.getRelationshipType(id) !== RelationshipType.NONE;

        if (friends) for (const id of old.friends) if (!now.friends.includes(id)) await reportUser(id, FRIEND_REMOVED, true);
        if (requests) {
            for (const id of old.incoming) if (!isNowRelated(id)) await reportUser(id, REQUEST_CANCELLED, true);
            for (const id of old.outgoing) if (!isNowRelated(id)) await reportUser(id, REQUEST_DECLINED, true);
        }
    }

    await checkOfflineTimeouts(me);
}

async function handleVoiceModeration(guildId: string, me: string, prev: VoiceModerationState, next: VoiceModerationState) {
    const guild = GuildStore.getGuild(guildId);
    const guildName = guild?.name ?? t("Unknown server", "Bilinmeyen sunucu");
    const guildText = t(`**${guildName}** server`, `**${guildName}** sunucusu`);

    if (prev.channelId && next.channelId) {
        const channel = ChannelStore.getChannel(next.channelId);
        const isStage = channel?.type === ChannelType.GUILD_STAGE_VOICE;

        const events: PlaceEvent[] = [];
        if (next.mute && !prev.mute) {
            events.push({
                title: t("Server muted", "Sunucuda susturuldun"),
                text: guildText,
                guildId,
                channelId: next.channelId,
                lines: [t("A moderator server-muted you.", "Bir yetkili seni sunucu genelinde susturdu.")],
                tone: "danger",
                category: "moderation"
            });
        }
        if (!next.mute && prev.mute) {
            events.push({
                title: t("Server mute removed", "Sunucu susturman kaldırıldı"),
                text: guildText,
                guildId,
                channelId: next.channelId,
                lines: [t("Your server-wide mute was lifted.", "Sunucu genelindeki susturman kaldırıldı.")],
                tone: "success",
                category: "moderation"
            });
        }
        if (next.deaf && !prev.deaf) {
            events.push({
                title: t("Server deafened", "Sunucuda sağırlaştırıldın"),
                text: guildText,
                guildId,
                channelId: next.channelId,
                lines: [t("A moderator server-deafened you.", "Bir yetkili seni sunucu genelinde sağırlaştırdı.")],
                tone: "danger",
                category: "moderation"
            });
        }
        if (!next.deaf && prev.deaf) {
            events.push({
                title: t("Server deafen removed", "Sunucu sağırlaştırman kaldırıldı"),
                text: guildText,
                guildId,
                channelId: next.channelId,
                lines: [t("Your server-wide deafen was lifted.", "Sunucu genelindeki sağırlaştırman kaldırıldı.")],
                tone: "success",
                category: "moderation"
            });
        }
        if (prev.channelId === next.channelId && isStage && next.suppress && !prev.suppress) {
            events.push({
                title: t("Moved to stage audience", "Sahne kanalında susturuldun"),
                text: guildText,
                guildId,
                channelId: next.channelId,
                lines: [t("A moderator moved you to the audience in the stage channel.", "Bir yetkili seni sahne kanalında dinleyici konumuna aldı.")],
                tone: "warning",
                category: "moderation"
            });
        }

        if (events.length) {
            const audit = await lookupAuditActor(guildId, [AUDIT_ACTION_MEMBER_UPDATE], me);
            const extra = auditLines(audit);
            for (const event of events) {
                await reportPlace({ ...event, lines: [...event.lines ?? [], ...extra] });
            }
        }
    }

    if (prev.channelId && !next.channelId && !isLocalVoiceTransition(prev.channelId, null)) {
        if (guild && !GuildAvailabilityStore.isUnavailable(guildId)) {
            const oldChannelName = ChannelStore.getChannel(prev.channelId)?.name;
            const audit = await lookupAuditActor(guildId, [AUDIT_ACTION_MEMBER_DISCONNECT], me);
            await reportPlace({
                title: t("Disconnected from voice channel", "Sesli kanaldan çıkarıldın"),
                text: guildText,
                guildId,
                channelId: prev.channelId,
                lines: [
                    oldChannelName
                        ? t(`Channel: ${oldChannelName}`, `Kanal: ${oldChannelName}`)
                        : t("A moderator disconnected you from the voice channel.", "Bir yetkili seni sesli kanaldan çıkardı."),
                    ...auditLines(audit)
                ],
                tone: "danger",
                category: "moderation"
            });
        }
    } else if (prev.channelId && next.channelId && prev.channelId !== next.channelId && !isLocalVoiceTransition(prev.channelId, next.channelId)) {
        const oldName = ChannelStore.getChannel(prev.channelId)?.name ?? t("Unknown channel", "Bilinmeyen kanal");
        const newName = ChannelStore.getChannel(next.channelId)?.name ?? t("Unknown channel", "Bilinmeyen kanal");
        const audit = await lookupAuditActor(guildId, [AUDIT_ACTION_MEMBER_MOVE], me);
        await reportPlace({
            title: t("Moved to another voice channel", "Başka sesli kanala taşındın"),
            text: guildText,
            guildId,
            channelId: next.channelId,
            lines: [`${oldName} → ${newName}`, ...auditLines(audit)],
            tone: "warning",
            category: "moderation"
        });
    }
}

export default definePlugin({
    name: "ModerationRadar",
    description: "Reports unfriends, cancelled or declined friend requests, voice moderation (mutes, deafens, moves, disconnects), and server timeouts to ReportsHub.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,
    settings,

    patches: [
        {
            find: "removeRelationship:(",
            replacement: {
                match: /removeRelationship:\((\i),\i,\i\)=>/,
                replace: "$&($self.markFriend($1),0)||"
            }
        }
    ],

    flux: {
        CONNECTION_OPEN() {
            seedVoiceModeration();
            void checkOfflineOnce();
        },
        RELATIONSHIP_ADD: syncSoon,
        RELATIONSHIP_UPDATE: syncSoon,

        VOICE_CHANNEL_SELECT({ channelId }: { channelId?: string | null; }) {
            localVoiceAction = { channelId: channelId ?? null, at: Date.now() };
        },

        async RELATIONSHIP_REMOVE({ relationship: { id, type } }: { relationship: { id: string; type: number; }; }) {
            if (manualFriend === id) manualFriend = undefined;
            else if (type === RelationshipType.FRIEND && settings.store.friends) await reportUser(id, FRIEND_REMOVED);
            else if (type === RelationshipType.INCOMING_REQUEST && settings.store.requests) await reportUser(id, REQUEST_CANCELLED);
            else if (type === RelationshipType.OUTGOING_REQUEST && settings.store.requests) await reportUser(id, REQUEST_DECLINED);
            await sync();
        },

        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[]; }) {
            const me = UserStore.getCurrentUser()?.id;
            if (!me) return;

            for (const state of voiceStates) {
                if (state.userId !== me) continue;
                const guildId = state.guildId
                    ?? (state.channelId ? ChannelStore.getChannel(state.channelId)?.guild_id : undefined)
                    ?? (state.oldChannelId ? ChannelStore.getChannel(state.oldChannelId)?.guild_id : undefined);
                if (!guildId) continue;

                const next: VoiceModerationState = {
                    channelId: state.channelId ?? null,
                    mute: Boolean(state.mute),
                    deaf: Boolean(state.deaf),
                    suppress: Boolean(state.suppress)
                };
                const existing = voiceModeration.get(guildId);
                voiceModeration.set(guildId, next);

                if (!settings.store.voice) continue;

                const prev = existing ?? (
                    state.oldChannelId
                        ? { channelId: state.oldChannelId, mute: false, deaf: false, suppress: next.suppress }
                        : undefined
                );
                if (!prev) continue;

                void handleVoiceModeration(guildId, me, prev, next);
            }
        },

        async GUILD_MEMBER_UPDATE(event: GuildMemberUpdateEvent) {
            const me = UserStore.getCurrentUser()?.id;
            if (!me || event.user?.id !== me) return;

            if (offlineCheck) await offlineCheck;

            const { guildId } = event;
            const hasField = "communicationDisabledUntil" in event || "communication_disabled_until" in event;
            const rawUntil = hasField
                ? (event.communicationDisabledUntil ?? event.communication_disabled_until ?? null)
                : (GuildMemberStore.getMember(guildId, me)?.communicationDisabledUntil ?? null);

            const now = Date.now();
            const prevUntil = activeTimeouts.get(guildId);
            const untilMs = rawUntil ? Date.parse(rawUntil) : NaN;

            if (rawUntil && Number.isFinite(untilMs) && untilMs > now) {
                if (prevUntil === rawUntil) return;
                activeTimeouts.set(guildId, rawUntil);
                await saveTimeouts();
                if (!settings.store.timeouts) return;

                const name = GuildStore.getGuild(guildId)?.name ?? t("Unknown server", "Bilinmeyen sunucu");
                const audit = await lookupAuditActor(guildId, [AUDIT_ACTION_MEMBER_UPDATE], me);
                await reportPlace({
                    title: t("You were timed out", "Zaman aşımı aldın"),
                    text: t(`**${name}** server`, `**${name}** sunucusu`),
                    guildId,
                    lines: [
                        t(
                            `You cannot send messages or join voice until ${moment(rawUntil).format("D MMMM HH:mm")} (remaining: ${formatRemaining(untilMs)}).`,
                            `${moment(rawUntil).format("D MMMM HH:mm")} saatine kadar mesaj yazamaz ve sese giremezsin (kalan: ${formatRemaining(untilMs)}).`
                        ),
                        ...auditLines(audit)
                    ],
                    tone: "danger",
                    category: "moderation"
                });
            } else if (prevUntil) {
                activeTimeouts.delete(guildId);
                await saveTimeouts();
                const prevMs = Date.parse(prevUntil);
                if (!settings.store.timeouts || !Number.isFinite(prevMs) || prevMs <= now + 2000) return;

                const name = GuildStore.getGuild(guildId)?.name ?? t("Unknown server", "Bilinmeyen sunucu");
                const audit = await lookupAuditActor(guildId, [AUDIT_ACTION_MEMBER_UPDATE], me);
                await reportPlace({
                    title: t("Your timeout was removed", "Zaman aşımın kaldırıldı"),
                    text: t(`**${name}** server`, `**${name}** sunucusu`),
                    guildId,
                    lines: [t("Your timeout was lifted before it expired.", "Zaman aşımın süresi dolmadan kaldırıldı."), ...auditLines(audit)],
                    tone: "success",
                    category: "moderation"
                });
            }
        }
    },

    start() {
        if (UserStore.getCurrentUser()) {
            seedVoiceModeration();
            void checkOfflineOnce();
        }
    },

    stop() {
        syncSoon.cancel();
        snapshot = undefined;
        manualFriend = undefined;
        localVoiceAction = undefined;
        voiceModeration.clear();
        activeTimeouts.clear();
    },

    markFriend(id: string) {
        manualFriend = id;
    }
});
