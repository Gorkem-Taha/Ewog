import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import { ChannelType, RelationshipType } from "@ewog/discord-types/enums";
import { addReport, type Category } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, GuildAvailabilityStore, GuildStore, lodash, moment, RelationshipStore, UserStore, UserUtils } from "@webpack/common";

const settings = definePluginSettings({
    friends: { type: OptionType.BOOLEAN, description: "Seni arkadaşlıktan çıkaranları raporla.", default: true },
    requests: { type: OptionType.BOOLEAN, description: "Geri çekilen ve reddedilen arkadaşlık isteklerini raporla.", default: true },
    groups: { type: OptionType.BOOLEAN, description: "Çıkarıldığın grupları raporla.", default: true },
    servers: { type: OptionType.BOOLEAN, description: "Atıldığın ya da yasaklandığın sunucuları raporla.", default: true },
    voice: { type: OptionType.BOOLEAN, description: "Bir yetkili seni sesli kanalda susturunca ya da sağırlaştırınca raporla.", default: true },
    timeouts: { type: OptionType.BOOLEAN, description: "Zaman aşımı aldığında raporla.", default: true },
    offline: { type: OptionType.BOOLEAN, description: "Discord kapalıyken olanları açılışta raporla.", default: true }
});

interface Snapshot {
    friends: string[];
    incoming: string[];
    outgoing: string[];
    groups: Record<string, string>;
    guilds: Record<string, string>;
}

let snapshot: Snapshot | undefined;
let manualFriend: string | undefined;
let manualGuild: string | undefined;
let manualGroup: string | undefined;
const voiceModeration = new Map<string, { mute: boolean; deaf: boolean; }>();
const reportedTimeouts = new Map<string, string>();

const snapshotKey = () => `ERadar_snapshot_${UserStore.getCurrentUser().id}`;

function takeSnapshot(): Snapshot {
    const snap: Snapshot = { friends: [], incoming: [], outgoing: [], groups: {}, guilds: {} };

    for (const [id, type] of RelationshipStore.getMutableRelationships()) {
        if (type === RelationshipType.FRIEND) snap.friends.push(id);
        else if (type === RelationshipType.INCOMING_REQUEST) snap.incoming.push(id);
        else if (type === RelationshipType.OUTGOING_REQUEST) snap.outgoing.push(id);
    }
    for (const channel of ChannelStore.getSortedPrivateChannels()) {
        if (channel.type === ChannelType.GROUP_DM)
            snap.groups[channel.id] = channel.name || channel.rawRecipients.map(r => r.username).join(", ");
    }
    for (const guild of Object.values(GuildStore.getGuilds())) {
        snap.guilds[guild.id] = guild.name;
    }
    return snap;
}

function sync() {
    snapshot = takeSnapshot();
    return DataStore.set(snapshotKey(), snapshot);
}

const syncSoon = proxyLazy(() => lodash.debounce(sync, 2000));

async function reportUser(id: string, action: string, offline = false) {
    const user = await UserUtils.getUser(id).catch(() => null);
    const who = user ? `**${user.globalName ?? user.username}** (@${user.username})` : "**Bilinmeyen kullanıcı**";
    await addReport({
        text: `${who} ${action}${offline ? " (Discord kapalıyken)" : ""}`,
        category: "friends",
        userId: id,
        avatarUrl: user?.getAvatarURL(undefined, 64, false)
    });
}

function reportPlace(text: string, category: Category, offline = false) {
    return addReport({ text: offline ? `${text} (Discord kapalıyken)` : text, category });
}

const FRIEND_REMOVED = "seni arkadaşlıktan çıkardı ya da engelledi.";
const REQUEST_CANCELLED = "sana gönderdiği arkadaşlık isteğini geri çekti.";
const REQUEST_DECLINED = "arkadaşlık isteğini reddetti.";
const groupRemoved = (name: string) => `**${name}** grubundan çıkarıldın.`;
const guildRemoved = (name: string) => `**${name}** sunucusundan atıldın ya da yasaklandın.`;

let offlineCheck: Promise<void> | undefined;

function checkOfflineOnce() {
    return offlineCheck ??= checkOffline().finally(() => offlineCheck = undefined);
}

async function checkOffline() {
    const old = await DataStore.get<Snapshot>(snapshotKey());
    await sync();
    if (!old || !snapshot || !settings.store.offline) return;

    const now = snapshot;
    const { friends, requests, groups, servers } = settings.store;
    const isNowRelated = (id: string) => RelationshipStore.getRelationshipType(id) !== RelationshipType.NONE;

    if (friends) for (const id of old.friends) if (!now.friends.includes(id)) await reportUser(id, FRIEND_REMOVED, true);
    if (requests) {
        for (const id of old.incoming) if (!isNowRelated(id)) await reportUser(id, REQUEST_CANCELLED, true);
        for (const id of old.outgoing) if (!isNowRelated(id)) await reportUser(id, REQUEST_DECLINED, true);
    }
    if (groups) for (const [id, name] of Object.entries(old.groups)) if (!(id in now.groups)) await reportPlace(groupRemoved(name), "servers", true);
    if (servers) {
        for (const [id, name] of Object.entries(old.guilds)) {
            if (!(id in now.guilds) && !GuildAvailabilityStore.isUnavailable(id)) await reportPlace(guildRemoved(name), "servers", true);
        }
    }
}

export default definePlugin({
    name: "ERadar",
    description: "Arkadaşlıktan çıkarılma, engellenme, susturulma ve sunucudan atılma gibi olayları kullanıcı adı ve kimliğiyle EInbox'a raporlar.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    patches: [
        {
            find: "removeRelationship:(",
            replacement: {
                match: /removeRelationship:\((\i),\i,\i\)=>/,
                replace: "$&($self.markFriend($1),0)||"
            }
        },
        {
            find: "async leaveGuild(",
            replacement: {
                match: /leaveGuild\((\i)\){/,
                replace: "$&$self.markGuild($1);"
            }
        },
        {
            find: "},closePrivateChannel(",
            replacement: {
                match: /closePrivateChannel\((\i)\){/,
                replace: "$&$self.markGroup($1);"
            }
        }
    ],

    flux: {
        CONNECTION_OPEN: checkOfflineOnce,
        RELATIONSHIP_ADD: syncSoon,
        RELATIONSHIP_UPDATE: syncSoon,
        GUILD_CREATE: syncSoon,
        CHANNEL_CREATE: syncSoon,

        async RELATIONSHIP_REMOVE({ relationship: { id, type } }: { relationship: { id: string; type: number; }; }) {
            if (manualFriend === id) manualFriend = undefined;
            else if (type === RelationshipType.FRIEND && settings.store.friends) await reportUser(id, FRIEND_REMOVED);
            else if (type === RelationshipType.INCOMING_REQUEST && settings.store.requests) await reportUser(id, REQUEST_CANCELLED);
            else if (type === RelationshipType.OUTGOING_REQUEST && settings.store.requests) await reportUser(id, REQUEST_DECLINED);
            await sync();
        },

        async GUILD_DELETE({ guild: { id, unavailable } }: { guild: { id: string; unavailable?: boolean; }; }) {
            if (unavailable || GuildAvailabilityStore.isUnavailable(id)) return;
            const name = snapshot?.guilds[id];
            if (manualGuild === id) manualGuild = undefined;
            else if (name && settings.store.servers) await reportPlace(guildRemoved(name), "servers");
            await sync();
        },

        async CHANNEL_DELETE({ channel: { id, type } }: { channel: { id: string; type: number; }; }) {
            if (type !== ChannelType.GROUP_DM) return;
            const name = snapshot?.groups[id];
            if (manualGroup === id) manualGroup = undefined;
            else if (name && settings.store.groups) await reportPlace(groupRemoved(name), "servers");
            await sync();
        },

        async VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: { userId: string; guildId?: string; mute: boolean; deaf: boolean; }[]; }) {
            const me = UserStore.getCurrentUser().id;
            for (const { userId, guildId, mute, deaf } of voiceStates) {
                if (userId !== me || !guildId) continue;
                const prev = voiceModeration.get(guildId);
                voiceModeration.set(guildId, { mute, deaf });
                if (!prev || !settings.store.voice) continue;

                const name = GuildStore.getGuild(guildId)?.name ?? "Bilinmeyen sunucu";
                if (deaf && !prev.deaf) await reportPlace(`**${name}** sunucusunda bir yetkili seni sesli kanalda sağırlaştırdı.`, "moderation");
                else if (mute && !prev.mute) await reportPlace(`**${name}** sunucusunda bir yetkili seni sesli kanalda susturdu.`, "moderation");
            }
        },

        async GUILD_MEMBER_UPDATE({ guildId, user, communicationDisabledUntil }: { guildId: string; user: { id: string; }; communicationDisabledUntil?: string | null; }) {
            if (user.id !== UserStore.getCurrentUser().id || !communicationDisabledUntil || !settings.store.timeouts) return;
            if (Date.parse(communicationDisabledUntil) <= Date.now() || reportedTimeouts.get(guildId) === communicationDisabledUntil) return;

            reportedTimeouts.set(guildId, communicationDisabledUntil);
            const name = GuildStore.getGuild(guildId)?.name ?? "Bilinmeyen sunucu";
            await reportPlace(`**${name}** sunucusunda ${moment(communicationDisabledUntil).format("D MMMM HH:mm")} saatine kadar zaman aşımı aldın.`, "moderation");
        }
    },

    start() {
        if (UserStore.getCurrentUser()) checkOfflineOnce();
    },

    stop() {
        syncSoon.cancel();
        snapshot = undefined;
        voiceModeration.clear();
        reportedTimeouts.clear();
    },

    markFriend(id: string) {
        manualFriend = id;
    },
    markGuild(id: string) {
        manualGuild = id;
    },
    markGroup(id: string) {
        manualGroup = id;
    }
});
