import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, Role } from "@ewog/discord-types";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { classes } from "@utils/misc";
import { findCssClassesLazy } from "@webpack";
import {
    ChannelStore,
    FluxDispatcher,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    Parser,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

import {
    analyzeChannelAccess,
    buildChannelSummaryText,
    extractSnowflakeTimestamp,
    formatAutoArchive,
    formatDurationSec,
    formatExactDate,
    formatRelativeDate,
    getChannelTypeMeta
} from "./permissions";

const cl = classNameFactory("vc-egizli-");
const ChatScrollClasses = findCssClassesLazy("auto", "managedReactiveScroller", "customTheme");

function getSortOrderLabel(order: number | undefined, lang: EwogLanguage): string {
    return order === 1
        ? t("Creation date", "Oluşturulma tarihi", lang)
        : t("Latest activity", "Son aktivite", lang);
}

function getForumLayoutLabel(layout: number | undefined, lang: EwogLanguage): string {
    if (layout === 1) return t("List view", "Liste görünümü", lang);
    if (layout === 2) return t("Gallery view", "Galeri görünümü", lang);
    return t("Default", "Varsayılan", lang);
}

function getVideoQualityLabel(mode: number | undefined, lang: EwogLanguage): string {
    return mode === 2
        ? t("720p (Full)", "720p (Yüksek)", lang)
        : t("Auto", "Otomatik", lang);
}

interface HiddenChannelScreenProps {
    channel: Channel;
    defaultDropdownOpen: boolean;
    showHiddenVoiceMembers: boolean;
    showDeniedOverrides: boolean;
    onOpenServerModal: (guildId: string) => void;
}

interface VoiceMemberInfo {
    userId: string;
    displayName: string;
    username: string;
    avatarUrl: string;
    selfMute: boolean;
    selfDeaf: boolean;
    mute: boolean;
    deaf: boolean;
    selfVideo: boolean;
    selfStream: boolean;
}

function getMemberDisplay(guildId: string, userId: string, lang: EwogLanguage) {
    const user = UserStore.getUser(userId);
    const member = GuildMemberStore.getMember(guildId, userId);
    const displayName = member?.nick || user?.globalName || user?.username || t(`User (${userId.slice(-4)})`, `Kullanıcı (${userId.slice(-4)})`, lang);
    const username = user?.username ?? userId;
    const avatarUrl = user?.getAvatarURL?.(guildId, 40) ?? "/assets/1f0bfc0865d324c2587920a7d80c609b.png";
    return { displayName, username, avatarUrl, loaded: Boolean(user) };
}

function RoleChip({ role, variant, lang }: { role: Role; variant: "allowed" | "admin" | "denied"; lang: EwogLanguage; }) {
    const dotColor = role.colorString || (variant === "denied" ? "#f87171" : variant === "admin" ? "#fbbf24" : "#94a3b8");
    return (
        <button
            type="button"
            className={classes(cl("role-chip"), cl(`role-chip-${variant}`))}
            title={t(`Copy role ID: ${role.id}`, `Rol ID kopyala: ${role.id}`, lang)}
            onClick={() => void copyWithToast(role.id, t(`Copied "${role.name}" role ID.`, `"${role.name}" rol ID kopyalandı.`, lang))}
        >
            <span className={cl("role-dot")} style={{ backgroundColor: dotColor }} />
            <span className={cl("role-name")}>{role.name}</span>
        </button>
    );
}

function UserChip({
    guildId,
    userId,
    badge,
    variant,
    lang
}: {
    guildId: string;
    userId: string;
    badge?: string;
    variant: "allowed" | "owner" | "denied";
    lang: EwogLanguage;
}) {
    const info = getMemberDisplay(guildId, userId, lang);
    return (
        <button
            type="button"
            className={classes(cl("user-chip"), cl(`user-chip-${variant}`))}
            title={t(`Open ${info.displayName} (@${info.username}) profile`, `${info.displayName} (@${info.username}) profilini aç`, lang)}
            onClick={() => void openUserProfile(userId)}
        >
            <img className={cl("user-avatar")} src={info.avatarUrl} alt="" />
            <span className={cl("user-name")}>{info.displayName}</span>
            {badge && <span className={cl("user-badge")}>{badge}</span>}
        </button>
    );
}

function HiddenChannelScreenInner({
    channel,
    defaultDropdownOpen,
    showHiddenVoiceMembers,
    showDeniedOverrides,
    onOpenServerModal
}: HiddenChannelScreenProps) {
    const lang = useEwogLanguage();
    const [permsOpen, setPermsOpen] = useState(defaultDropdownOpen);
    const channelId = channel.id;
    const guildId = channel.guild_id;

    const meta = getChannelTypeMeta(channel.type, lang);
    const guild = useStateFromStores([GuildStore], () => GuildStore.getGuild(guildId), [guildId]);
    const rolesSnapshot = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getRolesSnapshot(guildId), [guildId]);
    const categoryName = useStateFromStores(
        [ChannelStore],
        () => (channel.parent_id ? ChannelStore.getChannel(channel.parent_id)?.name ?? null : null),
        [channel.parent_id]
    );

    const access = useMemo(
        () => analyzeChannelAccess(channel, rolesSnapshot),
        [channel, rolesSnapshot]
    );

    // Fetch uncached overwrite members + guild owner once per channel view
    useEffect(() => {
        const missingIds = new Set<string>();
        if (access.guildOwnerId && !GuildMemberStore.getMember(guildId, access.guildOwnerId)) {
            missingIds.add(access.guildOwnerId);
        }
        for (const id of access.allowedUserIds) {
            if (!GuildMemberStore.getMember(guildId, id)) missingIds.add(id);
        }
        for (const id of access.deniedUserIds) {
            if (!GuildMemberStore.getMember(guildId, id)) missingIds.add(id);
        }

        if (missingIds.size > 0) {
            FluxDispatcher.dispatch({
                type: "GUILD_MEMBERS_REQUEST",
                guildIds: [guildId],
                userIds: Array.from(missingIds)
            });
        }
    }, [channelId, guildId, access.guildOwnerId, access.allowedUserIds.length, access.deniedUserIds.length]);

    // Subscribe to GuildMemberStore / UserStore ONLY when overwrite users exist so fetched profiles populate immediately
    const trackedUserIdsKey = useMemo(() => {
        const ids = [
            ...(access.guildOwnerId ? [access.guildOwnerId] : []),
            ...access.allowedUserIds,
            ...access.deniedUserIds
        ];
        return ids.join(",");
    }, [access.guildOwnerId, access.allowedUserIds, access.deniedUserIds]);

    useStateFromStores(
        [GuildMemberStore, UserStore],
        () => {
            if (!trackedUserIdsKey) return "";
            return trackedUserIdsKey
                .split(",")
                .map(id => `${id}:${UserStore.getUser(id)?.username ?? ""}:${GuildMemberStore.getMember(guildId, id)?.nick ?? ""}`)
                .join("|");
        },
        [guildId, trackedUserIdsKey]
    );

    // Live voice channel members (active ONLY when viewing a hidden/locked voice or stage channel)
    const voiceMembers: VoiceMemberInfo[] = useStateFromStores(
        [VoiceStateStore, UserStore, GuildMemberStore],
        () => {
            if (!showHiddenVoiceMembers || !meta.isVoiceLike) return [];
            const raw = VoiceStateStore.getVoiceStatesForChannel(channelId);
            if (!raw) return [];
            return Object.values(raw).map(state => {
                const info = getMemberDisplay(guildId, state.userId, lang);
                return {
                    userId: state.userId,
                    displayName: info.displayName,
                    username: info.username,
                    avatarUrl: info.avatarUrl,
                    selfMute: Boolean(state.selfMute),
                    selfDeaf: Boolean(state.selfDeaf),
                    mute: Boolean(state.mute),
                    deaf: Boolean(state.deaf),
                    selfVideo: Boolean(state.selfVideo),
                    selfStream: Boolean(state.selfStream)
                };
            });
        },
        [channelId, guildId, showHiddenVoiceMembers, meta.isVoiceLike, lang]
    );

    const createdTs = extractSnowflakeTimestamp(channelId);
    const lastMsgTs = extractSnowflakeTimestamp(channel.lastMessageId);
    const lastPinTs = channel.lastPinTimestamp ? Date.parse(channel.lastPinTimestamp) : null;
    const threadRateLimit = channel.defaultThreadRateLimitPerUser ?? 0;
    const autoArchiveDuration = channel.defaultAutoArchiveDuration ?? 0;

    const statusBadge = access.missingView
        ? t("Hidden Channel", "Gizli Kanal", lang)
        : t("Locked Voice Channel", "Kilitli Ses Kanalı", lang);
    const statusDescription = access.missingView
        ? t(
            `You do not have permission to view this ${meta.label.toLowerCase()}. Messages are hidden by the server, but you can inspect metadata, permissions, and live voice activity below.`,
            `Bu ${meta.label.toLowerCase()} üzerinde görüntüleme iznin yok. İçerik sunucu tarafından gizleniyor; aşağıdaki meta veriler, izinler ve canlı ses bilgileri incelenebilir.`,
            lang
        )
        : t(
            `You can view this ${meta.label.toLowerCase()}, but you do not have permission to connect. Channel details and active voice members are shown below.`,
            `Bu ${meta.label.toLowerCase()} görüntülenebiliyor ancak bağlanma iznin yok. Aşağıdaki kanal detayları ve bağlı kullanıcılar görüntülenebilir.`,
            lang
        );

    const guildName = guild?.name ?? t("Server", "Sunucu", lang);
    const channelUrl = `https://discord.com/channels/${guildId}/${channelId}`;

    const totalPermissionEntities =
        access.allowedRoles.length +
        access.adminRoles.length +
        access.allowedUserIds.length +
        (access.guildOwnerId ? 1 : 0) +
        (showDeniedOverrides ? access.deniedRoles.length + access.deniedUserIds.length : 0);

    return (
        <div className={classes(ChatScrollClasses.auto, ChatScrollClasses.customTheme, ChatScrollClasses.managedReactiveScroller, cl("scroll-root"))}>
            <div className={cl("screen")}>
                <header className={cl("hero")}>
                    <div className={cl("hero-icon")} aria-hidden="true">
                        <svg width="34" height="34" viewBox="0 0 24 24" fill="none">
                            <path
                                fill="currentColor"
                                fillRule="evenodd"
                                d="M17 11V7C17 4.243 14.756 2 12 2C9.242 2 7 4.243 7 7V11C5.897 11 5 11.896 5 13V20C5 21.103 5.897 22 7 22H17C18.103 22 19 21.103 19 20V13C19 11.896 18.103 11 17 11ZM12 18C11.172 18 10.5 17.328 10.5 16.5C10.5 15.672 11.172 15 12 15C12.828 15 13.5 15.672 13.5 16.5C13.5 17.328 12.828 18 12 18ZM15 11H9V7C9 5.346 10.346 4 12 4C13.654 4 15 5.346 15 7V11Z"
                            />
                        </svg>
                    </div>

                    <div className={cl("hero-body")}>
                        <div className={cl("pill-row")}>
                            <span className={classes(cl("pill"), access.missingView ? cl("pill-hidden") : cl("pill-locked"))}>
                                {statusBadge}
                            </span>
                            <span className={cl("pill")}>{meta.label}</span>
                            {categoryName && <span className={cl("pill")}>{t("Category", "Kategori", lang)}: {categoryName}</span>}
                            {channel.nsfw && <span className={classes(cl("pill"), cl("pill-nsfw"))}>+18 NSFW</span>}
                        </div>

                        <h1 className={cl("channel-title")}>#{channel.name}</h1>
                        <p className={cl("hero-desc")}>{statusDescription}</p>

                        <div className={cl("action-row")}>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(channelId, t("Channel ID copied.", "Kanal ID kopyalandı.", lang))}
                            >
                                {t("Copy Channel ID", "Kanal ID Kopyala", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(channelUrl, t("Channel link copied.", "Kanal bağlantısı kopyalandı.", lang))}
                            >
                                {t("Copy Link", "Bağlantı Kopyala", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(
                                    buildChannelSummaryText(channel, access, guildName, categoryName, lang),
                                    t("Channel summary copied to clipboard.", "Kanal özeti panoya kopyalandı.", lang)
                                )}
                            >
                                {t("Copy Summary", "Özeti Kopyala", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant="primary"
                                onClick={() => onOpenServerModal(guildId)}
                            >
                                {t("All Hidden Channels", "Tüm Gizli Kanallar", lang)}
                            </Button>
                        </div>
                    </div>
                </header>

                {channel.topic && channel.topic.trim().length > 0 && (
                    <section className={cl("card")}>
                        <div className={cl("card-header")}>
                            <h2 className={cl("card-title")}>
                                {meta.isForumLike
                                    ? t("Forum Guidelines / Description", "Forum Kuralları / Açıklama", lang)
                                    : t("Channel Topic", "Kanal Konusu", lang)}
                            </h2>
                        </div>
                        <div className={cl("topic-body")}>
                            {Parser.parseTopic(channel.topic, false, { channelId })}
                        </div>
                    </section>
                )}

                {meta.isVoiceLike && showHiddenVoiceMembers && (
                    <section className={cl("card")}>
                        <div className={cl("card-header")}>
                            <h2 className={cl("card-title")}>{t("Live Voice Members", "Canlı Sesteki Kullanıcılar", lang)}</h2>
                            <span className={classes(cl("count-badge"), voiceMembers.length > 0 && cl("count-badge-live"))}>
                                {voiceMembers.length > 0
                                    ? t(`${voiceMembers.length} active`, `${voiceMembers.length} kişi aktif`, lang)
                                    : t("Empty", "Boş", lang)}
                            </span>
                        </div>

                        {voiceMembers.length > 0 ? (
                            <div className={cl("voice-grid")}>
                                {voiceMembers.map(member => (
                                    <button
                                        key={member.userId}
                                        type="button"
                                        className={cl("voice-member")}
                                        onClick={() => void openUserProfile(member.userId)}
                                        title={t(`Open ${member.displayName} (@${member.username}) profile`, `${member.displayName} (@${member.username}) profilini aç`, lang)}
                                    >
                                        <img className={cl("voice-avatar")} src={member.avatarUrl} alt="" />
                                        <div className={cl("voice-info")}>
                                            <span className={cl("voice-name")}>{member.displayName}</span>
                                            <span className={cl("voice-sub")}>@{member.username}</span>
                                        </div>
                                        <div className={cl("voice-flags")}>
                                            {member.selfStream && <span className={classes(cl("vflag"), cl("vflag-live"))}>{t("Live", "Yayın", lang)}</span>}
                                            {member.selfVideo && <span className={classes(cl("vflag"), cl("vflag-cam"))}>{t("Camera", "Kamera", lang)}</span>}
                                            {(member.selfDeaf || member.deaf) && (
                                                <span className={classes(cl("vflag"), cl("vflag-warn"))}>
                                                    {member.deaf
                                                        ? t("Server Deaf", "Sunucu Sağır", lang)
                                                        : t("Deafened", "Sağır", lang)}
                                                </span>
                                            )}
                                            {(member.selfMute || member.mute) && (
                                                <span className={classes(cl("vflag"), cl("vflag-muted"))}>
                                                    {member.mute
                                                        ? t("Server Muted", "Sunucu Susturdu", lang)
                                                        : t("Muted", "Susturulu", lang)}
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <p className={cl("empty-note")}>{t("No one is currently in this hidden voice channel.", "Şu anda bu gizli ses kanalında kimse yok.", lang)}</p>
                        )}
                    </section>
                )}

                <section className={cl("stats-grid")}>
                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>{t("Created", "Oluşturulma Tarihi", lang)}</span>
                        <strong className={cl("stat-value")}>{formatExactDate(createdTs, lang)}</strong>
                        <span className={cl("stat-sub")}>{formatRelativeDate(createdTs, lang)}</span>
                    </div>

                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {meta.isForumLike
                                ? t("Last Post", "Son Gönderi", lang)
                                : t("Last Message / Activity", "Son Mesaj / Aktivite", lang)}
                        </span>
                        <strong className={cl("stat-value")}>{formatRelativeDate(lastMsgTs, lang)}</strong>
                        <span className={cl("stat-sub")}>
                            {lastMsgTs ? formatExactDate(lastMsgTs, lang) : t("No recorded messages", "Kayıtlı mesaj yok", lang)}
                        </span>
                    </div>

                    {lastPinTs && Number.isFinite(lastPinTs) && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>{t("Last Pinned Message", "Son Sabitlenen Mesaj", lang)}</span>
                            <strong className={cl("stat-value")}>{formatRelativeDate(lastPinTs, lang)}</strong>
                            <span className={cl("stat-sub")}>{formatExactDate(lastPinTs, lang)}</span>
                        </div>
                    )}

                    {channel.rateLimitPerUser > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>{t("Slowmode", "Yavaş Mod", lang)}</span>
                            <strong className={cl("stat-value")}>{formatDurationSec(channel.rateLimitPerUser, lang)}</strong>
                            <span className={cl("stat-sub")}>{t("Message cooldown", "Mesaj aralığı", lang)}</span>
                        </div>
                    )}

                    {threadRateLimit > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>{t("Thread Slowmode", "Alt Başlık Yavaş Modu", lang)}</span>
                            <strong className={cl("stat-value")}>{formatDurationSec(threadRateLimit, lang)}</strong>
                            <span className={cl("stat-sub")}>{t("New threads", "Yeni alt başlıklar", lang)}</span>
                        </div>
                    )}

                    {autoArchiveDuration > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>{t("Auto Archive", "Otomatik Arşivleme", lang)}</span>
                            <strong className={cl("stat-value")}>{formatAutoArchive(autoArchiveDuration, lang)}</strong>
                            <span className={cl("stat-sub")}>{t("Inactivity duration", "Hareketsizlik süresi", lang)}</span>
                        </div>
                    )}

                    {meta.isVoiceLike && (
                        <>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>{t("Audio Bitrate", "Ses Bit Hızı", lang)}</span>
                                <strong className={cl("stat-value")}>{Math.round((channel.bitrate || 64000) / 1000)} kbps</strong>
                                <span className={cl("stat-sub")}>
                                    {t("Region", "Bölge", lang)}: {channel.rtcRegion || t("Automatic", "Otomatik", lang)}
                                </span>
                            </div>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>{t("User Limit", "Kullanıcı Limiti", lang)}</span>
                                <strong className={cl("stat-value")}>
                                    {channel.userLimit && channel.userLimit > 0
                                        ? t(`${channel.userLimit} users`, `${channel.userLimit} kişi`, lang)
                                        : t("Unlimited", "Sınırsız", lang)}
                                </strong>
                                <span className={cl("stat-sub")}>
                                    {t("Video", "Video", lang)}: {getVideoQualityLabel(channel.videoQualityMode, lang)}
                                </span>
                            </div>
                        </>
                    )}

                    {meta.isForumLike && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>{t("Forum Layout", "Forum Düzeni", lang)}</span>
                            <strong className={cl("stat-value")}>{getForumLayoutLabel(channel.defaultForumLayout, lang)}</strong>
                            <span className={cl("stat-sub")}>
                                {t("Sort", "Sıralama", lang)}: {getSortOrderLabel(channel.defaultSortOrder, lang)}
                            </span>
                        </div>
                    )}
                </section>

                {meta.isForumLike && channel.availableTags && channel.availableTags.length > 0 && (
                    <section className={cl("card")}>
                        <div className={cl("card-header")}>
                            <h2 className={cl("card-title")}>{t("Forum Tags", "Forum Etiketleri", lang)}</h2>
                            <span className={cl("count-badge")}>
                                {t(`${channel.availableTags.length} tags`, `${channel.availableTags.length} etiket`, lang)}
                            </span>
                        </div>
                        <div className={cl("chip-wrap")}>
                            {channel.availableTags.map(tag => (
                                <span key={tag.id} className={cl("forum-tag")}>
                                    {tag.emojiName && <span>{tag.emojiName}</span>}
                                    <span>{tag.name}</span>
                                    {tag.moderated && <span className={cl("tag-mod")}>Mod</span>}
                                </span>
                            ))}
                        </div>
                    </section>
                )}

                <section className={cl("card")}>
                    <button
                        type="button"
                        className={cl("accordion-btn")}
                        onClick={() => setPermsOpen(prev => !prev)}
                        aria-expanded={permsOpen}
                    >
                        <div className={cl("accordion-left")}>
                            <h2 className={cl("card-title")}>{t("Access and Permissions", "Erişim ve İzin Dökümü", lang)}</h2>
                            <span className={cl("count-badge")}>
                                {t(`${totalPermissionEntities} entries`, `${totalPermissionEntities} kayıt`, lang)}
                            </span>
                        </div>
                        <span className={cl("chevron")}>
                            {permsOpen ? t("Hide ▴", "Gizle ▴", lang) : t("Show ▾", "Göster ▾", lang)}
                        </span>
                    </button>

                    {permsOpen && (
                        <div className={cl("perms-body")}>
                            <div className={cl("perm-group")}>
                                <h3 className={cl("perm-group-title")}>
                                    {t(`Allowed Roles (${access.allowedRoles.length})`, `Erişebilen Roller (${access.allowedRoles.length})`, lang)}
                                </h3>
                                {access.allowedRoles.length > 0 ? (
                                    <div className={cl("chip-wrap")}>
                                        {access.allowedRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="allowed" lang={lang} />
                                        ))}
                                    </div>
                                ) : (
                                    <p className={cl("empty-note")}>
                                        {t("No regular roles have explicit access.", "Özel izin verilmiş normal rol bulunmuyor.", lang)}
                                    </p>
                                )}
                            </div>

                            {access.adminRoles.length > 0 && (
                                <div className={cl("perm-group")}>
                                    <h3 className={cl("perm-group-title")}>
                                        {t(
                                            `Administrator Roles · Access to All Channels (${access.adminRoles.length})`,
                                            `Yönetici Rolleri · Tüm Kanallara Erişir (${access.adminRoles.length})`,
                                            lang
                                        )}
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.adminRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="admin" lang={lang} />
                                        ))}
                                    </div>
                                </div>
                            )}

                            {(access.allowedUserIds.length > 0 || access.guildOwnerId) && (
                                <div className={cl("perm-group")}>
                                    <h3 className={cl("perm-group-title")}>
                                        {t(
                                            `Allowed Users (${access.allowedUserIds.length + (access.guildOwnerId ? 1 : 0)})`,
                                            `Erişebilen Kullanıcılar (${access.allowedUserIds.length + (access.guildOwnerId ? 1 : 0)})`,
                                            lang
                                        )}
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.guildOwnerId && (
                                            <UserChip
                                                guildId={guildId}
                                                userId={access.guildOwnerId}
                                                badge={t("Owner", "Sahip", lang)}
                                                variant="owner"
                                                lang={lang}
                                            />
                                        )}
                                        {access.allowedUserIds
                                            .filter(id => id !== access.guildOwnerId)
                                            .map(userId => (
                                                <UserChip
                                                    key={userId}
                                                    guildId={guildId}
                                                    userId={userId}
                                                    variant="allowed"
                                                    lang={lang}
                                                />
                                            ))}
                                    </div>
                                </div>
                            )}

                            {showDeniedOverrides && (access.deniedRoles.length > 0 || access.deniedUserIds.length > 0) && (
                                <div className={cl("perm-group")}>
                                    <h3 className={classes(cl("perm-group-title"), cl("perm-group-denied"))}>
                                        {t(
                                            `Explicitly Denied · DENY (${access.deniedRoles.length + access.deniedUserIds.length})`,
                                            `Açıkça Engellenenler · DENY (${access.deniedRoles.length + access.deniedUserIds.length})`,
                                            lang
                                        )}
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.deniedRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="denied" lang={lang} />
                                        ))}
                                        {access.deniedUserIds.map(userId => (
                                            <UserChip
                                                key={userId}
                                                guildId={guildId}
                                                userId={userId}
                                                badge={t("Denied", "Engelli", lang)}
                                                variant="denied"
                                                lang={lang}
                                            />
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

export const HiddenChannelScreen = ErrorBoundary.wrap(HiddenChannelScreenInner, {
    message: "An error occurred while loading the hidden channel screen."
});
