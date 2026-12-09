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
    formatAutoArchiveTurkish,
    formatDurationTurkish,
    formatExactTurkish,
    formatRelativeTurkish,
    getChannelTypeMeta
} from "./permissions";

const cl = classNameFactory("vc-egizli-");
const ChatScrollClasses = findCssClassesLazy("auto", "managedReactiveScroller", "customTheme");

const SORT_ORDER_LABELS: Record<number, string> = {
    0: "Son aktivite",
    1: "Oluşturulma tarihi"
};

const FORUM_LAYOUT_LABELS: Record<number, string> = {
    0: "Varsayılan",
    1: "Liste görünümü",
    2: "Galeri görünümü"
};

const VIDEO_QUALITY_LABELS: Record<number, string> = {
    1: "Otomatik",
    2: "720p (Yüksek)"
};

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

function getMemberDisplay(guildId: string, userId: string) {
    const user = UserStore.getUser(userId);
    const member = GuildMemberStore.getMember(guildId, userId);
    const displayName = member?.nick || user?.globalName || user?.username || `Kullanıcı (${userId.slice(-4)})`;
    const username = user?.username ?? userId;
    const avatarUrl = user?.getAvatarURL?.(guildId, 40) ?? "/assets/1f0bfc0865d324c2587920a7d80c609b.png";
    return { displayName, username, avatarUrl, loaded: Boolean(user) };
}

function RoleChip({ role, variant }: { role: Role; variant: "allowed" | "admin" | "denied"; }) {
    const dotColor = role.colorString || (variant === "denied" ? "#f87171" : variant === "admin" ? "#fbbf24" : "#94a3b8");
    return (
        <button
            type="button"
            className={classes(cl("role-chip"), cl(`role-chip-${variant}`))}
            title={`Rol ID kopyala: ${role.id}`}
            onClick={() => void copyWithToast(role.id, `"${role.name}" rol ID kopyalandı.`)}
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
    variant
}: {
    guildId: string;
    userId: string;
    badge?: string;
    variant: "allowed" | "owner" | "denied";
}) {
    const info = getMemberDisplay(guildId, userId);
    return (
        <button
            type="button"
            className={classes(cl("user-chip"), cl(`user-chip-${variant}`))}
            title={`${info.displayName} (@${info.username}) profilini aç`}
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
    const [permsOpen, setPermsOpen] = useState(defaultDropdownOpen);
    const channelId = channel.id;
    const guildId = channel.guild_id;

    const meta = getChannelTypeMeta(channel.type);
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
                const info = getMemberDisplay(guildId, state.userId);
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
        [channelId, guildId, showHiddenVoiceMembers, meta.isVoiceLike]
    );

    const createdTs = extractSnowflakeTimestamp(channelId);
    const lastMsgTs = extractSnowflakeTimestamp(channel.lastMessageId);
    const lastPinTs = channel.lastPinTimestamp ? Date.parse(channel.lastPinTimestamp) : null;

    const statusBadge = access.missingView ? "Gizli Kanal" : "Kilitli Ses Kanalı";
    const statusDescription = access.missingView
        ? `Bu ${meta.label.toLowerCase()} üzerinde görüntüleme iznin yok. İçerik sunucu tarafından gizleniyor; aşağıdaki meta veriler, izinler ve canlı ses bilgileri incelenebilir.`
        : `Bu ${meta.label.toLowerCase()} görüntülenebiliyor ancak bağlanma iznin yok. Aşağıdaki kanal detayları ve bağlı kullanıcılar görüntülenebilir.`;

    const guildName = guild?.name ?? "Sunucu";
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
                            {categoryName && <span className={cl("pill")}>Kategori: {categoryName}</span>}
                            {channel.nsfw && <span className={classes(cl("pill"), cl("pill-nsfw"))}>+18 NSFW</span>}
                        </div>

                        <h1 className={cl("channel-title")}>#{channel.name}</h1>
                        <p className={cl("hero-desc")}>{statusDescription}</p>

                        <div className={cl("action-row")}>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(channelId, "Kanal ID kopyalandı.")}
                            >
                                Kanal ID Kopyala
                            </Button>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(channelUrl, "Kanal bağlantısı kopyalandı.")}
                            >
                                Bağlantı Kopyala
                            </Button>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => void copyWithToast(buildChannelSummaryText(channel, access, guildName, categoryName), "Kanal özeti panoya kopyalandı.")}
                            >
                                Özeti Kopyala
                            </Button>
                            <Button
                                size="small"
                                variant="primary"
                                onClick={() => onOpenServerModal(guildId)}
                            >
                                Tüm Gizli Kanallar
                            </Button>
                        </div>
                    </div>
                </header>

                {channel.topic && channel.topic.trim().length > 0 && (
                    <section className={cl("card")}>
                        <div className={cl("card-header")}>
                            <h2 className={cl("card-title")}>
                                {meta.isForumLike ? "Forum Kuralları / Açıklama" : "Kanal Konusu"}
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
                            <h2 className={cl("card-title")}>Canlı Sesteki Kullanıcılar</h2>
                            <span className={classes(cl("count-badge"), voiceMembers.length > 0 && cl("count-badge-live"))}>
                                {voiceMembers.length > 0 ? `${voiceMembers.length} kişi aktif` : "Boş"}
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
                                        title={`${member.displayName} (@${member.username}) profilini aç`}
                                    >
                                        <img className={cl("voice-avatar")} src={member.avatarUrl} alt="" />
                                        <div className={cl("voice-info")}>
                                            <span className={cl("voice-name")}>{member.displayName}</span>
                                            <span className={cl("voice-sub")}>@{member.username}</span>
                                        </div>
                                        <div className={cl("voice-flags")}>
                                            {member.selfStream && <span className={classes(cl("vflag"), cl("vflag-live"))}>Yayın</span>}
                                            {member.selfVideo && <span className={classes(cl("vflag"), cl("vflag-cam"))}>Kamera</span>}
                                            {(member.selfDeaf || member.deaf) && (
                                                <span className={classes(cl("vflag"), cl("vflag-warn"))}>
                                                    {member.deaf ? "Sunucu Sağır" : "Sağır"}
                                                </span>
                                            )}
                                            {(member.selfMute || member.mute) && (
                                                <span className={classes(cl("vflag"), cl("vflag-muted"))}>
                                                    {member.mute ? "Sunucu Susturdu" : "Susturulu"}
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <p className={cl("empty-note")}>Şu anda bu gizli ses kanalında kimse yok.</p>
                        )}
                    </section>
                )}

                <section className={cl("stats-grid")}>
                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>Oluşturulma Tarihi</span>
                        <strong className={cl("stat-value")}>{formatExactTurkish(createdTs)}</strong>
                        <span className={cl("stat-sub")}>{formatRelativeTurkish(createdTs)}</span>
                    </div>

                    <div className={cl("stat-card")}>
                        <span className={cl("stat-label")}>
                            {meta.isForumLike ? "Son Gönderi" : "Son Mesaj / Aktivite"}
                        </span>
                        <strong className={cl("stat-value")}>{formatRelativeTurkish(lastMsgTs)}</strong>
                        <span className={cl("stat-sub")}>
                            {lastMsgTs ? formatExactTurkish(lastMsgTs) : "Kayıtlı mesaj yok"}
                        </span>
                    </div>

                    {lastPinTs && Number.isFinite(lastPinTs) && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>Son Sabitlenen Mesaj</span>
                            <strong className={cl("stat-value")}>{formatRelativeTurkish(lastPinTs)}</strong>
                            <span className={cl("stat-sub")}>{formatExactTurkish(lastPinTs)}</span>
                        </div>
                    )}

                    {channel.rateLimitPerUser > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>Yavaş Mod</span>
                            <strong className={cl("stat-value")}>{formatDurationTurkish(channel.rateLimitPerUser)}</strong>
                            <span className={cl("stat-sub")}>Mesaj aralığı</span>
                        </div>
                    )}

                    {(channel.defaultThreadRateLimitPerUser ?? 0) > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>Alt Başlık Yavaş Modu</span>
                            <strong className={cl("stat-value")}>{formatDurationTurkish(channel.defaultThreadRateLimitPerUser!)}</strong>
                            <span className={cl("stat-sub")}>Yeni alt başlıklar</span>
                        </div>
                    )}

                    {(channel.defaultAutoArchiveDuration ?? 0) > 0 && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>Otomatik Arşivleme</span>
                            <strong className={cl("stat-value")}>{formatAutoArchiveTurkish(channel.defaultAutoArchiveDuration!)}</strong>
                            <span className={cl("stat-sub")}>Hareketsizlik süresi</span>
                        </div>
                    )}

                    {meta.isVoiceLike && (
                        <>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>Ses Bit Hızı</span>
                                <strong className={cl("stat-value")}>{Math.round((channel.bitrate || 64000) / 1000)} kbps</strong>
                                <span className={cl("stat-sub")}>
                                    Bölge: {channel.rtcRegion || "Otomatik"}
                                </span>
                            </div>
                            <div className={cl("stat-card")}>
                                <span className={cl("stat-label")}>Kullanıcı Limiti</span>
                                <strong className={cl("stat-value")}>
                                    {channel.userLimit && channel.userLimit > 0 ? `${channel.userLimit} kişi` : "Sınırsız"}
                                </strong>
                                <span className={cl("stat-sub")}>
                                    Video: {VIDEO_QUALITY_LABELS[channel.videoQualityMode ?? 1] ?? "Otomatik"}
                                </span>
                            </div>
                        </>
                    )}

                    {meta.isForumLike && (
                        <div className={cl("stat-card")}>
                            <span className={cl("stat-label")}>Forum Düzeni</span>
                            <strong className={cl("stat-value")}>{FORUM_LAYOUT_LABELS[channel.defaultForumLayout ?? 0] ?? "Varsayılan"}</strong>
                            <span className={cl("stat-sub")}>
                                Sıralama: {SORT_ORDER_LABELS[channel.defaultSortOrder ?? 0] ?? "Son aktivite"}
                            </span>
                        </div>
                    )}
                </section>

                {meta.isForumLike && channel.availableTags && channel.availableTags.length > 0 && (
                    <section className={cl("card")}>
                        <div className={cl("card-header")}>
                            <h2 className={cl("card-title")}>Forum Etiketleri</h2>
                            <span className={cl("count-badge")}>{channel.availableTags.length} etiket</span>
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
                            <h2 className={cl("card-title")}>Erişim ve İzin Dökümü</h2>
                            <span className={cl("count-badge")}>{totalPermissionEntities} kayıt</span>
                        </div>
                        <span className={cl("chevron")}>{permsOpen ? "Gizle ▴" : "Göster ▾"}</span>
                    </button>

                    {permsOpen && (
                        <div className={cl("perms-body")}>
                            <div className={cl("perm-group")}>
                                <h3 className={cl("perm-group-title")}>
                                    Erişebilen Roller ({access.allowedRoles.length})
                                </h3>
                                {access.allowedRoles.length > 0 ? (
                                    <div className={cl("chip-wrap")}>
                                        {access.allowedRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="allowed" />
                                        ))}
                                    </div>
                                ) : (
                                    <p className={cl("empty-note")}>Özel izin verilmiş normal rol bulunmuyor.</p>
                                )}
                            </div>

                            {access.adminRoles.length > 0 && (
                                <div className={cl("perm-group")}>
                                    <h3 className={cl("perm-group-title")}>
                                        Yönetici Rolleri — Tüm Kanallara Erişir ({access.adminRoles.length})
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.adminRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="admin" />
                                        ))}
                                    </div>
                                </div>
                            )}

                            {(access.allowedUserIds.length > 0 || access.guildOwnerId) && (
                                <div className={cl("perm-group")}>
                                    <h3 className={cl("perm-group-title")}>
                                        Erişebilen Kullanıcılar ({access.allowedUserIds.length + (access.guildOwnerId ? 1 : 0)})
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.guildOwnerId && (
                                            <UserChip
                                                guildId={guildId}
                                                userId={access.guildOwnerId}
                                                badge="Sahip"
                                                variant="owner"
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
                                                />
                                            ))}
                                    </div>
                                </div>
                            )}

                            {showDeniedOverrides && (access.deniedRoles.length > 0 || access.deniedUserIds.length > 0) && (
                                <div className={cl("perm-group")}>
                                    <h3 className={classes(cl("perm-group-title"), cl("perm-group-denied"))}>
                                        Açıkça Engellenenler — DENY ({access.deniedRoles.length + access.deniedUserIds.length})
                                    </h3>
                                    <div className={cl("chip-wrap")}>
                                        {access.deniedRoles.map(role => (
                                            <RoleChip key={role.id} role={role} variant="denied" />
                                        ))}
                                        {access.deniedUserIds.map(userId => (
                                            <UserChip
                                                key={userId}
                                                guildId={guildId}
                                                userId={userId}
                                                badge="Engelli"
                                                variant="denied"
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
    message: "Gizli kanal ekranı yüklenirken bir hata oluştu."
});
