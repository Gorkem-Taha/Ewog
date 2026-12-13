import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import type { Guild, OnlineStatus, RenderModalProps, Role } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import {
    FluxDispatcher,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    Menu,
    Modal,
    openModal,
    PermissionsBits,
    PresenceStore,
    SelectedGuildStore,
    showToast,
    TextInput,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties } from "react";

const cl = classNameFactory("vc-esunucubotlari-");

const VERIFIED_BOT_FLAG = 1 << 16;
const MAX_VISIBLE_ROLES = 4;
const SHOW_HEADER_KEY: Array<"showHeaderButton"> = ["showHeaderButton"];
const HIGHLIGHT_ADMIN_KEY: Array<"highlightAdminBots"> = ["highlightAdminBots"];

const JOIN_DATE_FORMATTERS: Record<EwogLanguage, Intl.DateTimeFormat> = {
    en: new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric" }),
    tr: new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", year: "numeric" })
};

type BotFilter = "all" | "online" | "verified" | "admin";
type BotStatus = "online" | "idle" | "dnd" | "offline";
type PermissionLevel = "admin" | "high" | "normal";

interface BotRoleChip {
    id: string;
    name: string;
    color?: string;
}

interface BotEntry {
    id: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    nameColor?: string;
    status: BotStatus;
    isOnline: boolean;
    isVerified: boolean;
    permissionLevel: PermissionLevel;
    highRiskLabels: string[];
    roles: BotRoleChip[];
    joinedAtLabel: string;
    searchHaystack: string;
}

const STATUS_LABELS: Record<BotStatus, readonly [string, string]> = {
    online: ["Online", "Çevrimiçi"],
    idle: ["Idle", "Boşta"],
    dnd: ["Do Not Disturb", "Rahatsız Etmeyin"],
    offline: ["Offline", "Çevrimdışı"]
};

const STATUS_RANK: Record<BotStatus, number> = {
    online: 0,
    idle: 1,
    dnd: 2,
    offline: 3
};

const PERMISSION_RANK: Record<PermissionLevel, number> = {
    admin: 0,
    high: 1,
    normal: 2
};

const settings = definePluginSettings({
    showHeaderButton: {
        type: OptionType.BOOLEAN,
        description: "Show the Server Bots button in the header bar.",
        default: true
    },
    highlightAdminBots: {
        type: OptionType.BOOLEAN,
        description: "Highlight bots with Administrator permission using a warning badge.",
        default: true
    }
});

function BotIcon({ width = 20, height = 20, className }: { width?: number; height?: number; className?: string; }) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            className={className}
            aria-hidden="true"
        >
            <path
                fill="currentColor"
                d="M12 2a1.25 1.25 0 0 1 1.25 1.25v1.85A5.5 5.5 0 0 1 18.5 10.5h1.25a1.25 1.25 0 0 1 0 2.5H18.5v2.5A4.5 4.5 0 0 1 14 20h-4a4.5 4.5 0 0 1-4.5-4.5V13H4.25a1.25 1.25 0 0 1 0-2.5H5.5a5.5 5.5 0 0 1 5.25-5.4V3.25A1.25 1.25 0 0 1 12 2Zm-2.5 8.25a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm5 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-4.75 5.25a.75.75 0 0 0 0 1.5h4.5a.75.75 0 0 0 0-1.5h-4.5Z"
            />
        </svg>
    );
}

function VerifiedCheckIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
                fill="currentColor"
                d="M13.78 4.22a.75.75 0 0 1 0 1.06l-6.25 6.25a.75.75 0 0 1-1.06 0L2.72 7.78a.75.75 0 0 1 1.06-1.06L7 9.94l5.72-5.72a.75.75 0 0 1 1.06 0Z"
            />
        </svg>
    );
}

function WarningIcon() {
    return (
        <svg width={12} height={12} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
                fill="currentColor"
                d="M7.13 2.5a1 1 0 0 1 1.74 0l5.42 9.5a1 1 0 0 1-.87 1.5H2.58a1 1 0 0 1-.87-1.5l5.42-9.5ZM8 5.75a.75.75 0 0 0-.75.75v2.75a.75.75 0 0 0 1.5 0V6.5A.75.75 0 0 0 8 5.75Zm0 6a.88.88 0 1 0 0-1.75.88.88 0 0 0 0 1.75Z"
            />
        </svg>
    );
}

function normalizeStatus(status?: OnlineStatus | string): BotStatus {
    if (status === "online" || status === "idle" || status === "dnd") return status;
    return "offline";
}

function formatJoinDate(joinedAt: string | undefined, lang: EwogLanguage): string {
    if (!joinedAt) return t("Unknown", "Bilinmiyor", lang);
    const parsed = Date.parse(joinedAt);
    if (Number.isNaN(parsed)) return t("Unknown", "Bilinmiyor", lang);
    return JOIN_DATE_FORMATTERS[lang].format(new Date(parsed));
}

function toPermissionBits(value: bigint | number | string | undefined): bigint {
    if (typeof value === "bigint") return value;
    if (value == null) return 0n;
    try {
        return BigInt(value);
    } catch {
        return 0n;
    }
}

function getRoleColorHex(role?: Role): string | undefined {
    if (!role) return undefined;
    if (role.colorString && role.colorString !== "#000000") return role.colorString;
    if (role.color) return `#${role.color.toString(16).padStart(6, "0")}`;
    return undefined;
}

function getHighRiskLabels(perms: bigint, lang: EwogLanguage): string[] {
    const labels: string[] = [];
    if (perms & PermissionsBits.MANAGE_GUILD) labels.push(t("Manage Server", "Sunucuyu Yönet", lang));
    if (perms & PermissionsBits.BAN_MEMBERS) labels.push(t("Ban Members", "Üyeleri Yasakla", lang));
    if (perms & PermissionsBits.KICK_MEMBERS) labels.push(t("Kick Members", "Üyeleri At", lang));
    if (perms & PermissionsBits.MANAGE_ROLES) labels.push(t("Manage Roles", "Rolleri Yönet", lang));
    if (perms & PermissionsBits.MANAGE_CHANNELS) labels.push(t("Manage Channels", "Kanalları Yönet", lang));
    return labels;
}

function requestGuildMembers(guildId: string) {
    try {
        FluxDispatcher.dispatch({
            type: "GUILD_MEMBERS_REQUEST",
            guildIds: [guildId],
            query: "",
            limit: 0
        });
    } catch {
        // Ignore gateway dispatch errors if disconnected
    }
}

function ServerBotsModal({ guildId, ...props }: RenderModalProps & { guildId: string; }) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<BotFilter>("all");
    const [refreshing, setRefreshing] = useState(false);

    const { highlightAdminBots } = settings.use(HIGHLIGHT_ADMIN_KEY);
    const guild = useStateFromStores([GuildStore], () => GuildStore.getGuild(guildId), [guildId]);
    const rolesSnapshot = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getRolesSnapshot(guildId), [guildId]);
    const memberVersion = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getMemberVersion());
    const members = useStateFromStores(
        [GuildMemberStore],
        () => GuildMemberStore.getMembers(guildId) ?? [],
        [guildId, memberVersion]
    );

    const botIds = useStateFromStores(
        [GuildMemberStore, UserStore],
        () => {
            const ids: string[] = [];
            for (const member of GuildMemberStore.getMembers(guildId) ?? []) {
                if (UserStore.getUser(member.userId)?.bot) ids.push(member.userId);
            }
            return ids;
        },
        [guildId, memberVersion],
        (prev, next) => prev.length === next.length && prev.every((id, i) => id === next[i])
    );

    const statusSignature = useStateFromStores(
        [PresenceStore],
        () => botIds.map(id => `${id}:${normalizeStatus(PresenceStore.getStatus(id, guildId))}`).join("|"),
        [guildId, botIds]
    );

    useEffect(() => {
        if (!refreshing) return;
        const timer = window.setTimeout(() => setRefreshing(false), 1500);
        return () => window.clearTimeout(timer);
    }, [refreshing]);

    const bots = useMemo<BotEntry[]>(() => {
        const rolesMap = rolesSnapshot ?? {};
        const everyonePerms = toPermissionBits(rolesMap[guildId]?.permissions);
        const list: BotEntry[] = [];

        for (const member of members) {
            const user = UserStore.getUser(member.userId);
            if (!user?.bot) continue;

            const status = normalizeStatus(PresenceStore.getStatus(user.id, guildId));
            const isOnline = status !== "offline";
            const isVerified = Boolean(user.publicFlags && (user.publicFlags & VERIFIED_BOT_FLAG));

            let combinedPerms = everyonePerms;
            const resolvedRoles: Role[] = [];
            for (const roleId of member.roles) {
                const role = rolesMap[roleId];
                if (!role) continue;
                combinedPerms |= toPermissionBits(role.permissions);
                if (role.id !== guildId) resolvedRoles.push(role);
            }
            resolvedRoles.sort((a, b) => b.position - a.position);

            const isAdmin = member.userId === guild?.ownerId || Boolean(combinedPerms & PermissionsBits.ADMINISTRATOR);
            const highRiskLabels = isAdmin ? [] : getHighRiskLabels(combinedPerms, lang);
            const permissionLevel: PermissionLevel = isAdmin
                ? "admin"
                : highRiskLabels.length > 0
                    ? "high"
                    : "normal";

            const roleChips: BotRoleChip[] = resolvedRoles.map(role => ({
                id: role.id,
                name: role.name,
                color: getRoleColorHex(role)
            }));

            const topColoredRole = roleChips.find(role => Boolean(role.color));
            const nameColor = (member.colorString && member.colorString !== "#000000" ? member.colorString : undefined)
                ?? topColoredRole?.color;

            const displayName = member.nick || user.globalName || user.username;
            const roleNames = roleChips.map(r => r.name).join(" ");
            const searchHaystack = `${displayName} @${user.username} ${user.username} ${user.id} ${roleNames}`.toLocaleLowerCase(locale);

            list.push({
                id: user.id,
                displayName,
                username: user.username,
                avatarUrl: user.getAvatarURL(guildId, 64, false),
                nameColor,
                status,
                isOnline,
                isVerified,
                permissionLevel,
                highRiskLabels,
                roles: roleChips,
                joinedAtLabel: formatJoinDate(member.joinedAt, lang),
                searchHaystack
            });
        }

        list.sort((a, b) => {
            const statusDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
            if (statusDiff !== 0) return statusDiff;
            const permDiff = PERMISSION_RANK[a.permissionLevel] - PERMISSION_RANK[b.permissionLevel];
            if (permDiff !== 0) return permDiff;
            return a.displayName.localeCompare(b.displayName, locale);
        });

        return list;
    }, [botIds, guild?.ownerId, guildId, lang, locale, members, rolesSnapshot, statusSignature]);

    const summary = useMemo(() => {
        let online = 0;
        let verified = 0;
        let admin = 0;
        for (const bot of bots) {
            if (bot.isOnline) online++;
            if (bot.isVerified) verified++;
            if (bot.permissionLevel === "admin") admin++;
        }
        return { total: bots.length, online, verified, admin };
    }, [bots]);

    const normalizedQuery = query.trim().toLocaleLowerCase(locale);
    const visibleBots = useMemo(() => {
        return bots.filter(bot => {
            if (filter === "online" && !bot.isOnline) return false;
            if (filter === "verified" && !bot.isVerified) return false;
            if (filter === "admin" && bot.permissionLevel !== "admin") return false;
            if (normalizedQuery && !bot.searchHaystack.includes(normalizedQuery)) return false;
            return true;
        });
    }, [bots, filter, normalizedQuery]);

    function handleRefresh() {
        if (refreshing) return;
        setRefreshing(true);
        requestGuildMembers(guildId);
        showToast({
            text: t("Refreshing server bot list...", "Sunucu bot listesi yenileniyor...", lang),
            variant: "default"
        });
    }

    const filterOptions: Array<{ key: BotFilter; label: string; count: number; }> = [
        { key: "all", label: t("All", "Tümü", lang), count: summary.total },
        { key: "online", label: t("Online", "Çevrimiçi", lang), count: summary.online },
        { key: "verified", label: t("Verified", "Doğrulanmış", lang), count: summary.verified },
        { key: "admin", label: t("Admin", "Yönetici", lang), count: summary.admin }
    ];

    const hasActiveFilter = Boolean(normalizedQuery || filter !== "all");

    return (
        <Modal
            {...props}
            size="lg"
            title={t("Server Bots", "Sunucudaki Botlar", lang)}
            subtitle={guild?.name ?? guildId}
            actions={[
                { text: t("Close", "Kapat", lang), variant: "secondary", onClick: props.onClose }
            ]}
        >
            <section className={cl("root")}>
                <div className={cl("summary")} role="region" aria-label={t("Bot summary", "Bot özeti", lang)}>
                    <button
                        type="button"
                        className={`${cl("stat")} ${filter === "all" ? cl("stat-active") : ""}`}
                        aria-pressed={filter === "all"}
                        onClick={() => setFilter("all")}
                    >
                        <span className={cl("stat-label")}>{t("Total Bots", "Toplam Bot", lang)}</span>
                        <strong className={cl("stat-value")}>{summary.total}</strong>
                    </button>
                    <button
                        type="button"
                        className={`${cl("stat")} ${cl("stat-online")} ${filter === "online" ? cl("stat-active") : ""}`}
                        aria-pressed={filter === "online"}
                        onClick={() => setFilter(prev => prev === "online" ? "all" : "online")}
                    >
                        <span className={cl("stat-label")}>{t("Online", "Çevrimiçi", lang)}</span>
                        <strong className={cl("stat-value")}>{summary.online}</strong>
                    </button>
                    <button
                        type="button"
                        className={`${cl("stat")} ${cl("stat-verified")} ${filter === "verified" ? cl("stat-active") : ""}`}
                        aria-pressed={filter === "verified"}
                        onClick={() => setFilter(prev => prev === "verified" ? "all" : "verified")}
                    >
                        <span className={cl("stat-label")}>{t("Verified ✓", "Doğrulanmış ✓", lang)}</span>
                        <strong className={cl("stat-value")}>{summary.verified}</strong>
                    </button>
                    <button
                        type="button"
                        className={`${cl("stat")} ${cl("stat-admin")} ${filter === "admin" ? cl("stat-active") : ""}`}
                        aria-pressed={filter === "admin"}
                        onClick={() => setFilter(prev => prev === "admin" ? "all" : "admin")}
                    >
                        <span className={cl("stat-label")}>{t("Admin ⚠", "Yönetici ⚠", lang)}</span>
                        <strong className={cl("stat-value")}>{summary.admin}</strong>
                    </button>
                </div>

                <div className={cl("toolbar")}>
                    <div className={cl("search")}>
                        <TextInput
                            value={query}
                            onChange={setQuery}
                            placeholder={t("Search bot name, @username, ID, or role...", "Bot adı, @kullanıcı, ID veya rol ara...", lang)}
                            aria-label={t("Search bot name, username, ID, or role", "Bot adı, kullanıcı adı, kimlik veya rol ara", lang)}
                        />
                    </div>
                    <Button
                        size="small"
                        variant="secondary"
                        disabled={refreshing}
                        onClick={handleRefresh}
                    >
                        {refreshing ? t("Refreshing...", "Yenileniyor...", lang) : t("Refresh Bot List", "Bot Listesini Yenile", lang)}
                    </Button>
                </div>

                <div className={cl("filters")} role="group" aria-label={t("Bot filter", "Bot filtresi", lang)}>
                    {filterOptions.map(option => (
                        <Button
                            key={option.key}
                            size="small"
                            variant={filter === option.key ? "primary" : "secondary"}
                            aria-pressed={filter === option.key}
                            onClick={() => setFilter(option.key)}
                        >
                            {option.label} ({option.count})
                        </Button>
                    ))}
                    <span className={cl("result-count")} aria-live="polite">
                        {visibleBots.length === summary.total
                            ? t(`${summary.total} bots loaded`, `${summary.total} bot yüklü`, lang)
                            : t(`Showing ${visibleBots.length} of ${summary.total} bots`, `${visibleBots.length} / ${summary.total} bot gösteriliyor`, lang)}
                    </span>
                </div>

                {visibleBots.length > 0 ? (
                    <ul className={cl("list")}>
                        {visibleBots.map(bot => {
                            const visibleRoles = bot.roles.slice(0, MAX_VISIBLE_ROLES);
                            const overflowRoles = bot.roles.slice(MAX_VISIBLE_ROLES);
                            const isHighlightedAdmin = highlightAdminBots && bot.permissionLevel === "admin";
                            const rowClassName = isHighlightedAdmin
                                ? `${cl("row")} ${cl("row-admin")}`
                                : cl("row");
                            const statusText = t(STATUS_LABELS[bot.status][0], STATUS_LABELS[bot.status][1], lang);

                            return (
                                <li key={bot.id} className={rowClassName}>
                                    <div className={cl("avatar-wrap")} title={statusText}>
                                        <img
                                            className={cl("avatar")}
                                            src={bot.avatarUrl}
                                            alt={t(`${bot.displayName} avatar`, `${bot.displayName} avatarı`, lang)}
                                            loading="lazy"
                                        />
                                        <span
                                            className={`${cl("status-dot")} ${cl(`status-${bot.status}`)}`}
                                            aria-label={statusText}
                                        />
                                    </div>

                                    <div className={cl("info")}>
                                        <div className={cl("header-line")}>
                                            <span
                                                className={cl("name")}
                                                style={bot.nameColor ? { color: bot.nameColor } : undefined}
                                            >
                                                {bot.displayName}
                                            </span>
                                            <span className={cl("username")}>@{bot.username}</span>

                                            {bot.isVerified && (
                                                <span
                                                    className={`${cl("pill")} ${cl("pill-verified")}`}
                                                    title={t("Bot verified by Discord", "Discord tarafından doğrulanmış bot", lang)}
                                                >
                                                    <VerifiedCheckIcon />
                                                    <span>{t("Verified", "Doğrulanmış", lang)}</span>
                                                </span>
                                            )}

                                            {isHighlightedAdmin && (
                                                <span
                                                    className={`${cl("pill")} ${cl("pill-admin")}`}
                                                    title={t("This bot has full Administrator permission on this server", "Bu bot sunucuda tam Yönetici (ADMINISTRATOR) yetkisine sahip", lang)}
                                                >
                                                    <WarningIcon />
                                                    <span>{t("Admin", "Yönetici", lang)}</span>
                                                </span>
                                            )}

                                            {bot.permissionLevel === "high" && (
                                                <span
                                                    className={`${cl("pill")} ${cl("pill-high")}`}
                                                    title={t(`Elevated permissions: ${bot.highRiskLabels.join(", ")}`, `Yüksek yetkiler: ${bot.highRiskLabels.join(", ")}`, lang)}
                                                >
                                                    <span>{t("High Permissions", "Yüksek Yetki", lang)}</span>
                                                </span>
                                            )}
                                        </div>

                                        <div className={cl("roles")}>
                                            {visibleRoles.length > 0 ? (
                                                <>
                                                    {visibleRoles.map(role => {
                                                        const style = role.color
                                                            ? ({ "--role-color": role.color } as CSSProperties)
                                                            : undefined;
                                                        return (
                                                            <span key={role.id} className={cl("role-chip")} style={style}>
                                                                <span className={cl("role-dot")} aria-hidden="true" />
                                                                <span className={cl("role-name")}>{role.name}</span>
                                                            </span>
                                                        );
                                                    })}
                                                    {overflowRoles.length > 0 && (
                                                        <span
                                                            className={`${cl("role-chip")} ${cl("role-overflow")}`}
                                                            title={overflowRoles.map(r => r.name).join(", ")}
                                                        >
                                                            +{overflowRoles.length}
                                                        </span>
                                                    )}
                                                </>
                                            ) : (
                                                <span className={cl("muted-note")}>{t("No custom roles", "Özel rol yok", lang)}</span>
                                            )}
                                        </div>

                                        <div className={cl("meta")}>
                                            <span>{t(`Joined: ${bot.joinedAtLabel}`, `Katılım: ${bot.joinedAtLabel}`, lang)}</span>
                                            <span aria-hidden="true">·</span>
                                            <span>{statusText}</span>
                                        </div>
                                    </div>

                                    <div className={cl("actions")}>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => void openUserProfile(bot.id)}
                                        >
                                            {t("Profile", "Profil", lang)}
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => void copyWithToast(bot.id, t("Bot ID copied.", "Bot kimliği kopyalandı.", lang))}
                                        >
                                            ID
                                        </Button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <div className={cl("empty")}>
                        <p>
                            {hasActiveFilter
                                ? t("No bots match your search or filter.", "Arama veya filtre kriterlerine uyan bot bulunamadı.", lang)
                                : t("No cached bots found for this server. Refresh the list to load all bots.", "Bu sunucu için önbellekte yüklü bot bulunamadı. Tüm botları yüklemek için listeyi yenileyebilirsin.", lang)}
                        </p>
                        {hasActiveFilter ? (
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => {
                                    setQuery("");
                                    setFilter("all");
                                }}
                            >
                                {t("Reset Filters", "Filtreleri Sıfırla", lang)}
                            </Button>
                        ) : (
                            <Button
                                size="small"
                                variant="primary"
                                disabled={refreshing}
                                onClick={handleRefresh}
                            >
                                {refreshing ? t("Refreshing...", "Yenileniyor...", lang) : t("Refresh Bot List", "Bot Listesini Yenile", lang)}
                            </Button>
                        )}
                    </div>
                )}
            </section>
        </Modal>
    );
}

function openServerBotsModal(guildId?: string | null) {
    if (!guildId) return;
    openModal(props => <ServerBotsModal {...props} guildId={guildId} />);
}

function ServerBotsHeaderButton() {
    const lang = useEwogLanguage();
    const { showHeaderButton } = settings.use(SHOW_HEADER_KEY);
    const guildId = useStateFromStores([SelectedGuildStore], () => SelectedGuildStore.getGuildId());

    if (!showHeaderButton || !guildId) return null;

    const label = t("Server Bots", "Sunucudaki Botlar", lang);
    return (
        <HeaderBarButton
            icon={BotIcon}
            tooltip={label}
            aria-label={label}
            onClick={() => openServerBotsModal(guildId)}
        />
    );
}

export default definePlugin({
    name: "ServerBots",
    description: "List all bots in the active server with verification badges, online status, roles, and administrator permission warnings.",
    authors: [EwogDevs.OWog],
    tags: ["Servers", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: BotIcon,
        render: () => <ServerBotsHeaderButton />
    },

    contextMenus: {
        "guild-context"(children, { guild }: { guild?: Guild; }) {
            if (!guild) return;
            children.push(
                <Menu.MenuItem
                    id="vc-esunucu-botlari-open"
                    label={t("Show Server Bots", "Sunucudaki Botları Göster")}
                    icon={BotIcon}
                    action={() => openServerBotsModal(guild.id)}
                />
            );
        }
    }
});
