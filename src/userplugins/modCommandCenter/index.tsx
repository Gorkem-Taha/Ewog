import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import type { Guild, User } from "@ewog/discord-types";
import { addReport, jumpTo, ROUTE } from "@userplugins/reportsHub";
import { requestInboxView } from "@userplugins/reportsHub/viewMeta";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { GuildMemberStore, GuildStore, IconUtils, Menu, React, UserStore } from "@webpack/common";

import { type AltPeerUser, type AltScoreUser, evaluateAltRisk } from "./altScore";
import { canModerateGuild, ModCenterView } from "./ModCenterView";

export { ModCenterView };

const RAID_WINDOW_MS = 60_000;
const RAID_COOLDOWN_MS = 60_000;
const USER_ALERT_COOLDOWN_MS = 300_000;
const SUSPICIOUS_SCORE_THRESHOLD = 55;

interface GuildMemberAddUser {
    id: string;
    username?: string;
    global_name?: string | null;
    globalName?: string | null;
    avatar?: string | null;
    public_flags?: number;
    publicFlags?: number;
    bot?: boolean;
}

interface GuildMemberAddEvent {
    guildId?: string;
    guild_id?: string;
    joinedAt?: string;
    joined_at?: string;
    user?: GuildMemberAddUser;
}

interface RecentNewJoin {
    userId: string;
    username: string;
    score: number;
    at: number;
}

const recentNewJoins = new Map<string, RecentNewJoin[]>();
const lastRaidAlertAt = new Map<string, number>();
const recentUserAlerts = new Map<string, number>();

export const settings = definePluginSettings({
    watchSuspiciousJoins: {
        type: OptionType.BOOLEAN,
        description: "Log high-risk newly created accounts joining servers you moderate to ReportsHub.",
        default: true
    },
    newAccountThresholdDays: {
        type: OptionType.SLIDER,
        description: "Accounts younger than this threshold (in days) are flagged as newly created.",
        markers: [1, 3, 7, 14, 30, 60],
        default: 14,
        stickToMarkers: false
    },
    raidJoinBurstCount: {
        type: OptionType.SLIDER,
        description: "Number of new-account joins within 60 seconds that triggers a Raid Alert in ReportsHub.",
        markers: [3, 5, 7, 10],
        default: 5,
        stickToMarkers: true
    }
});

function formatAgeLabel(days: number): string {
    if (days < 1) {
        const hours = Math.max(0, Math.round(days * 24));
        return t(`${hours} hours`, `${hours} saat`);
    }
    const rounded = Math.round(days);
    return t(`${rounded} days`, `${rounded} gün`);
}

function collectGuildPeers(guildId: string, excludeUserId: string): AltPeerUser[] {
    const members = GuildMemberStore.getMembers(guildId);
    const peers: AltPeerUser[] = [];
    for (const member of members) {
        if (member.userId === excludeUserId) continue;
        const user = UserStore.getUser(member.userId) as User | undefined;
        if (!user || user.bot) continue;
        peers.push({ id: user.id, username: user.username, bot: user.bot });
    }
    return peers;
}

function resolveMemberAvatarUrl(userId: string): string {
    const cached = UserStore.getUser(userId) as User | undefined;
    if (cached) return IconUtils.getUserAvatarURL(cached, true, 128);
    return IconUtils.getDefaultAvatarURL(userId);
}

const guildContextMenu: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    children.push(
        <Menu.MenuItem
            id="vc-modcenter-open"
            label={t("Open Mod Command Center", "Moderasyon Komuta Merkezi")}
            action={() => {
                requestInboxView("modCenter", guild.id);
                jumpTo(ROUTE);
            }}
        />
    );
};

export default definePlugin({
    name: "ModCommandCenter",
    description: "Server moderation command center inside ReportsHub featuring live Audit Log viewer, Fake/Alt Account risk scanner & join-raid alerts, and a Role & Dangerous Permissions matrix.",
    tags: ["Servers", "Utility", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "guild-context": guildContextMenu
    },

    flux: {
        GUILD_MEMBER_ADD(event: GuildMemberAddEvent) {
            if (!settings.plain.watchSuspiciousJoins) return;

            const guildId = event.guildId ?? event.guild_id;
            const rawUser = event.user;
            if (!guildId || !rawUser?.id || rawUser.bot) return;

            const me = UserStore.getCurrentUser() as User | undefined;
            if (!me || rawUser.id === me.id) return;

            const guild = GuildStore.getGuild(guildId) as Guild | undefined;
            if (!guild || !canModerateGuild(guild, me.id)) return;

            const cachedUser = UserStore.getUser(rawUser.id) as User | undefined;
            const user: AltScoreUser = {
                id: rawUser.id,
                username: rawUser.username ?? cachedUser?.username ?? rawUser.id,
                globalName: rawUser.globalName ?? rawUser.global_name ?? cachedUser?.globalName ?? null,
                avatar: rawUser.avatar ?? cachedUser?.avatar ?? null,
                publicFlags: rawUser.publicFlags ?? rawUser.public_flags ?? Number(cachedUser?.publicFlags ?? 0),
                bot: rawUser.bot ?? cachedUser?.bot ?? false
            };

            if (user.bot) return;

            const now = Date.now();
            const rawJoined = event.joinedAt ?? event.joined_at;
            const parsedJoin = rawJoined ? Date.parse(rawJoined) : NaN;
            const joinedAtMs = Number.isFinite(parsedJoin) ? parsedJoin : now;
            const thresholdDays = Math.max(1, Math.round(settings.plain.newAccountThresholdDays));
            const raidThreshold = Math.max(3, Math.round(settings.plain.raidJoinBurstCount));

            const peers = collectGuildPeers(guildId, user.id);
            const result = evaluateAltRisk({
                user,
                joinedAtMs,
                thresholdDays,
                peers,
                nowMs: now
            });

            let raidTriggered = false;
            let burstSnapshot: RecentNewJoin[] = [];

            if (result.accountAgeDays < thresholdDays) {
                const existing = (recentNewJoins.get(guildId) ?? []).filter(
                    item => now - item.at <= RAID_WINDOW_MS && item.userId !== user.id
                );
                existing.push({
                    userId: user.id,
                    username: user.username,
                    score: result.score,
                    at: now
                });
                recentNewJoins.set(guildId, existing);

                const lastRaid = lastRaidAlertAt.get(guildId) ?? 0;
                if (existing.length >= raidThreshold && now - lastRaid >= RAID_COOLDOWN_MS) {
                    raidTriggered = true;
                    burstSnapshot = existing;
                    lastRaidAlertAt.set(guildId, now);
                }
            }

            if (raidTriggered) {
                const guildIcon = guild.icon
                    ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 128, canAnimate: true })
                    : undefined;
                const recentList = burstSnapshot
                    .slice(-6)
                    .map(item => `@${item.username} (${item.score}/100)`)
                    .join(", ");

                void addReport({
                    category: "moderation",
                    tone: "danger",
                    title: t(`Raid Alert · ${guild.name}`, `Baskın Uyarısı · ${guild.name}`),
                    text: t(
                        `**${burstSnapshot.length}** newly created accounts (< ${thresholdDays}d) joined **${guild.name}** within 60 seconds.`,
                        `60 saniye içinde **${guild.name}** sunucusuna **${burstSnapshot.length}** yeni hesap (< ${thresholdDays} gün) katıldı.`
                    ),
                    lines: [
                        t(`Recent joins: ${recentList}`, `Son katılanlar: ${recentList}`),
                        t("Heuristic alert based on public Discord signals.", "Herkese açık Discord sinyallerine dayalı sezgisel uyarı.")
                    ],
                    guildId: guild.id,
                    avatarUrl: guildIcon,
                    jump: `/channels/${guild.id}`
                });
                return;
            }

            if (result.score < SUSPICIOUS_SCORE_THRESHOLD) return;

            const dedupeKey = `${guildId}:${user.id}`;
            const lastAlert = recentUserAlerts.get(dedupeKey) ?? 0;
            if (now - lastAlert < USER_ALERT_COOLDOWN_MS) return;
            recentUserAlerts.set(dedupeKey, now);

            const displayName = user.globalName || user.username;
            const ageStr = formatAgeLabel(result.accountAgeDays);
            const reasonSummary = result.reasons
                .map(r => `${t(r.label, r.labelTr)} (+${r.points})`)
                .join(" · ");

            void addReport({
                category: "moderation",
                tone: result.score >= 70 ? "danger" : "warning",
                title: t(
                    `Suspicious Join · Risk ${result.score}/100`,
                    `Şüpheli Katılım · Risk ${result.score}/100`
                ),
                text: t(
                    `**${displayName}** (@${user.username}) joined **${guild.name}** with risk score **${result.score}/100**.`,
                    `**${displayName}** (@${user.username}), **${result.score}/100** risk puanıyla **${guild.name}** sunucusuna katıldı.`
                ),
                lines: [
                    t(`Account age: ${ageStr}`, `Hesap yaşı: ${ageStr}`),
                    ...(reasonSummary ? [t(`Signals: ${reasonSummary}`, `Sinyaller: ${reasonSummary}`)] : []),
                    t("Heuristic score from public Discord signals.", "Herkese açık Discord sinyallerinden hesaplanan sezgisel puan.")
                ],
                userId: user.id,
                guildId: guild.id,
                avatarUrl: resolveMemberAvatarUrl(user.id),
                jump: `/channels/${guild.id}`
            });
        }
    },

    start() {},

    stop() {
        recentNewJoins.clear();
        lastRaidAlertAt.clear();
        recentUserAlerts.clear();
    }
});
