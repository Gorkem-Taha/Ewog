import * as DataStore from "@api/DataStore";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { addReport } from "@userplugins/reportsHub";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import {
    Constants,
    GuildAvailabilityStore,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    PermissionsBits,
    PermissionStore,
    RestAPI,
    SnowflakeUtils,
    UserStore
} from "@webpack/common";

const settings = definePluginSettings({
    offline: {
        type: OptionType.BOOLEAN,
        description: "Report role changes that occurred while Discord was closed on startup.",
        default: true
    },
    lookupActor: {
        type: OptionType.BOOLEAN,
        description: "Show who added or removed the role on servers where you have audit log permission.",
        default: true
    }
});

type RoleSnapshot = Record<string, string[]>;

interface GuildMemberUpdateEvent {
    guildId: string;
    user?: { id: string; };
    roles?: string[];
}

interface AuditLogRoleValue {
    id?: string;
    name?: string;
}

interface AuditLogChange {
    key?: string;
    new_value?: AuditLogRoleValue[] | unknown;
}

interface AuditLogEntry {
    id: string;
    action_type: number;
    user_id?: string | null;
    target_id?: string | null;
    reason?: string | null;
    changes?: AuditLogChange[];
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

const AUDIT_ACTION_MEMBER_ROLE_UPDATE = 25;
const AUDIT_MAX_AGE_MS = 30_000;

let snapshot: RoleSnapshot | undefined;
let offlineCheck: Promise<void> | undefined;

const snapshotKey = () => `ERolDegisimleri_snapshot_${UserStore.getCurrentUser().id}`;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function takeSnapshot(me: string): RoleSnapshot {
    const snap: RoleSnapshot = {};
    for (const guild of Object.values(GuildStore.getGuilds())) {
        const member = GuildMemberStore.getMember(guild.id, me);
        if (member) snap[guild.id] = [...member.roles];
    }
    return snap;
}

function saveSnapshot() {
    if (!UserStore.getCurrentUser() || !snapshot) return Promise.resolve();
    return DataStore.set(snapshotKey(), snapshot);
}

function resolveRoleNames(guildId: string, roleIds: string[]): string[] {
    return roleIds.map(roleId => GuildRoleStore.getRole(guildId, roleId)?.name ?? roleId);
}

function formatActor(userId: string | null | undefined, users?: AuditLogUser[]): string | undefined {
    if (!userId) return undefined;
    const apiUser = users?.find(u => u.id === userId);
    if (apiUser) {
        const actorName = apiUser.global_name ?? apiUser.username;
        return t(`Changed by: ${actorName} (@${apiUser.username})`, `İşlemi yapan: ${actorName} (@${apiUser.username})`);
    }
    const storeUser = UserStore.getUser(userId);
    if (storeUser) {
        const actorName = storeUser.globalName ?? storeUser.username;
        return t(`Changed by: ${actorName} (@${storeUser.username})`, `İşlemi yapan: ${actorName} (@${storeUser.username})`);
    }
    return undefined;
}

function entryMatchesRoles(entry: AuditLogEntry, changeKey: "$add" | "$remove", roleIds: string[]): boolean {
    if (!Array.isArray(entry.changes) || !roleIds.length) return false;
    const wanted = new Set(roleIds);
    for (const change of entry.changes) {
        if (change.key !== changeKey || !Array.isArray(change.new_value)) continue;
        for (const item of change.new_value) {
            if (item && typeof item === "object" && "id" in item && typeof item.id === "string" && wanted.has(item.id)) {
                return true;
            }
        }
    }
    return false;
}

async function fetchRoleAuditLog(guildId: string, offline: boolean): Promise<AuditLogResponse | null> {
    if (!settings.store.lookupActor) return null;
    const guild = GuildStore.getGuild(guildId);
    if (!guild || !PermissionStore.can(PermissionsBits.VIEW_AUDIT_LOG, guild)) return null;

    if (!offline) await sleep(650);

    try {
        const endpoint = Constants.Endpoints?.GUILD_AUDIT_LOG;
        const url = typeof (endpoint as unknown) === "function"
            ? endpoint(guildId)
            : `/guilds/${guildId}/audit-logs`;
        const res = await RestAPI.get({
            url,
            query: { action_type: AUDIT_ACTION_MEMBER_ROLE_UPDATE, limit: 5 }
        });
        return (res?.body as AuditLogResponse | undefined) ?? null;
    } catch {
        return null;
    }
}

function matchAuditActor(
    log: AuditLogResponse | null,
    me: string,
    changeKey: "$add" | "$remove",
    roleIds: string[],
    offline: boolean
): AuditActor | null {
    const entries = log?.audit_log_entries;
    if (!Array.isArray(entries)) return null;

    const now = Date.now();
    const candidates = entries.filter(entry => {
        if (entry.action_type !== AUDIT_ACTION_MEMBER_ROLE_UPDATE) return false;
        if (entry.target_id !== me) return false;
        if (offline) return true;
        const createdAt = SnowflakeUtils.extractTimestamp(entry.id);
        const age = now - createdAt;
        return Number.isFinite(createdAt) && age >= -5000 && age < AUDIT_MAX_AGE_MS;
    });

    const entry = candidates.find(item => entryMatchesRoles(item, changeKey, roleIds))
        ?? (!offline ? candidates[0] : undefined);
    if (!entry) return null;

    const actorText = formatActor(entry.user_id, log?.users);
    const reason = entry.reason?.trim() || undefined;
    return actorText || reason ? { actorText, reason } : null;
}

function buildLines(audit: AuditActor | null, offline: boolean): string[] | undefined {
    const lines: string[] = [];
    if (audit?.actorText) lines.push(audit.actorText);
    if (audit?.reason) lines.push(t(`Reason: ${audit.reason}`, `Sebep: ${audit.reason}`));
    if (offline) lines.push(t("Occurred while Discord was closed.", "Discord kapalıyken oldu."));
    return lines.length ? lines : undefined;
}

async function reportRoleChanges(guildId: string, me: string, added: string[], removed: string[], offline = false) {
    if (!added.length && !removed.length) return;

    const guildName = GuildStore.getGuild(guildId)?.name ?? t("Unknown server", "Bilinmeyen sunucu");
    const auditLog = await fetchRoleAuditLog(guildId, offline);

    if (added.length) {
        const addedNames = resolveRoleNames(guildId, added);
        const audit = matchAuditActor(auditLog, me, "$add", added, offline);
        await addReport({
            category: "roles",
            tone: "success",
            title: added.length === 1
                ? t("Role added", "Rol eklendi")
                : t(`${added.length} roles added`, `${added.length} rol eklendi`),
            text: t(
                `**${addedNames.join(", ")}** in **${guildName}**`,
                `**${guildName}** sunucusunda **${addedNames.join(", ")}**`
            ),
            lines: buildLines(audit, offline),
            guildId,
            roleIds: added
        }, { offline });
    }

    if (removed.length) {
        const removedNames = resolveRoleNames(guildId, removed);
        const audit = matchAuditActor(auditLog, me, "$remove", removed, offline);
        await addReport({
            category: "roles",
            tone: "danger",
            title: removed.length === 1
                ? t("Role removed", "Rol alındı")
                : t(`${removed.length} roles removed`, `${removed.length} rol alındı`),
            text: t(
                `**${removedNames.join(", ")}** in **${guildName}**`,
                `**${guildName}** sunucusunda **${removedNames.join(", ")}**`
            ),
            lines: buildLines(audit, offline),
            guildId,
            roleIds: removed
        }, { offline });
    }
}

function checkOfflineOnce() {
    return offlineCheck ??= checkOffline().finally(() => offlineCheck = undefined);
}

async function checkOffline() {
    const me = UserStore.getCurrentUser()?.id;
    if (!me) return;

    const old = await DataStore.get<RoleSnapshot>(snapshotKey());
    const now = takeSnapshot(me);

    if (old) {
        for (const [guildId, roles] of Object.entries(old)) {
            if (!(guildId in now) && (GuildStore.getGuild(guildId) || GuildAvailabilityStore.isUnavailable(guildId))) {
                now[guildId] = roles;
            }
        }
    }

    snapshot = now;
    await saveSnapshot();

    if (!old || !settings.store.offline) return;

    for (const [guildId, nextRoles] of Object.entries(now)) {
        const prevRoles = old[guildId];
        if (!prevRoles) continue;

        const prevSet = new Set(prevRoles);
        const nextSet = new Set(nextRoles);
        const added = nextRoles.filter(r => !prevSet.has(r));
        const removed = prevRoles.filter(r => !nextSet.has(r));

        if (added.length || removed.length) {
            await reportRoleChanges(guildId, me, added, removed, true);
        }
    }
}

export default definePlugin({
    name: "RoleChanges",
    description: "Report roles added to or removed from your account in servers to ReportsHub, including the responsible moderator when audit log access is available.",
    tags: ["Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,
    settings,

    flux: {
        CONNECTION_OPEN() {
            void checkOfflineOnce();
        },

        GUILD_CREATE({ guild }: { guild: { id: string; }; }) {
            const me = UserStore.getCurrentUser()?.id;
            if (!me || !snapshot || guild.id in snapshot) return;
            const member = GuildMemberStore.getMember(guild.id, me);
            if (!member) return;
            snapshot[guild.id] = [...member.roles];
            void saveSnapshot();
        },

        GUILD_DELETE({ guild: { id, unavailable } }: { guild: { id: string; unavailable?: boolean; }; }) {
            if (unavailable || GuildAvailabilityStore.isUnavailable(id) || !snapshot || !(id in snapshot)) return;
            delete snapshot[id];
            void saveSnapshot();
        },

        async GUILD_MEMBER_UPDATE(event: GuildMemberUpdateEvent) {
            const me = UserStore.getCurrentUser()?.id;
            if (!me || event.user?.id !== me) return;

            if (offlineCheck) await offlineCheck;
            if (!snapshot) snapshot = takeSnapshot(me);

            const { guildId } = event;
            const nextRoles = Array.isArray(event.roles)
                ? [...event.roles]
                : GuildMemberStore.getMember(guildId, me)?.roles;
            if (!nextRoles) return;

            const prevRoles = snapshot[guildId];
            snapshot[guildId] = [...nextRoles];
            await saveSnapshot();

            if (!prevRoles) return;

            const prevSet = new Set(prevRoles);
            const nextSet = new Set(nextRoles);
            const added = nextRoles.filter(r => !prevSet.has(r));
            const removed = prevRoles.filter(r => !nextSet.has(r));

            if (added.length || removed.length) {
                await reportRoleChanges(guildId, me, added, removed, false);
            }
        }
    },

    start() {
        if (UserStore.getCurrentUser()) void checkOfflineOnce();
    },

    stop() {
        snapshot = undefined;
    }
});
