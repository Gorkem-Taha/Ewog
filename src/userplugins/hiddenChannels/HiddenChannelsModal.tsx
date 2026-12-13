import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Channel, RenderModalProps } from "@ewog/discord-types";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { classes } from "@utils/misc";
import {
    ChannelStore,
    GuildRoleStore,
    GuildStore,
    Modal,
    NavigationRouter,
    TextInput,
    useMemo,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

import {
    analyzeChannelAccess,
    extractSnowflakeTimestamp,
    formatRelativeDate,
    getChannelTypeMeta,
    GuildChannelKind,
    isHiddenChannelRecord
} from "./permissions";

const cl = classNameFactory("vc-egizli-");

type ModalFilter = "all" | "text" | "voice" | "forum" | "liveVoice" | "recent";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface HiddenChannelRow {
    channel: Channel;
    categoryId: string;
    categoryName: string;
    categoryPosition: number;
    typeLabel: string;
    bucket: "text" | "voice" | "forum";
    isVoiceLike: boolean;
    missingView: boolean;
    lastActivityTs: number | null;
    voiceMemberCount: number;
    allowedEntityCount: number;
    searchHaystack: string;
}

interface CategoryGroup {
    categoryId: string;
    categoryName: string;
    categoryPosition: number;
    items: HiddenChannelRow[];
}

export interface HiddenChannelsModalProps extends RenderModalProps {
    guildId: string;
}

export function HiddenChannelsModal({ guildId, ...modalProps }: HiddenChannelsModalProps) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr-TR" : "en-US";
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<ModalFilter>("all");

    const guild = useStateFromStores([GuildStore], () => GuildStore.getGuild(guildId), [guildId]);
    const rolesSnapshot = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getRolesSnapshot(guildId), [guildId]);
    const guildChannelsMap = useStateFromStores(
        [ChannelStore],
        () => ChannelStore.getMutableGuildChannelsForGuild(guildId),
        [guildId]
    );
    const guildVoiceStates = useStateFromStores(
        [VoiceStateStore],
        () => VoiceStateStore.getVoiceStates(guildId),
        [guildId]
    );

    const rows = useMemo<HiddenChannelRow[]>(() => {
        if (!guildChannelsMap) return [];
        const allChannels = Object.values(guildChannelsMap);
        const categoryById = new Map<string, Channel>();
        for (const ch of allChannels) {
            if (ch.type === GuildChannelKind.GUILD_CATEGORY) {
                categoryById.set(ch.id, ch);
            }
        }

        const voiceCounts = new Map<string, number>();
        if (guildVoiceStates) {
            for (const state of Object.values(guildVoiceStates)) {
                if (state.channelId) {
                    voiceCounts.set(state.channelId, (voiceCounts.get(state.channelId) ?? 0) + 1);
                }
            }
        }

        const list: HiddenChannelRow[] = [];
        for (const ch of allChannels) {
            if (!isHiddenChannelRecord(ch, true)) continue;
            const meta = getChannelTypeMeta(ch.type, lang);
            const parent = ch.parent_id ? categoryById.get(ch.parent_id) : undefined;
            const categoryId = parent?.id ?? "__uncategorized__";
            const categoryName = parent?.name ?? t("Uncategorized", "Kategorisiz", lang);
            const categoryPosition = parent ? parent.position : -1;
            const access = analyzeChannelAccess(ch, rolesSnapshot);
            const lastActivityTs = extractSnowflakeTimestamp(ch.lastMessageId);
            const voiceMemberCount = meta.isVoiceLike ? (voiceCounts.get(ch.id) ?? 0) : 0;

            list.push({
                channel: ch,
                categoryId,
                categoryName,
                categoryPosition,
                typeLabel: meta.shortLabel,
                bucket: meta.bucket,
                isVoiceLike: meta.isVoiceLike,
                missingView: access.missingView,
                lastActivityTs,
                voiceMemberCount,
                allowedEntityCount: access.allowedRoles.length + access.allowedUserIds.length,
                searchHaystack: `${ch.name} ${categoryName} ${ch.topic ?? ""}`.toLocaleLowerCase(locale)
            });
        }

        list.sort((a, b) => {
            if (a.categoryPosition !== b.categoryPosition) return a.categoryPosition - b.categoryPosition;
            return a.channel.position - b.channel.position;
        });

        return list;
    }, [guildChannelsMap, guildVoiceStates, rolesSnapshot, lang, locale]);

    const stats = useMemo(() => {
        let textCount = 0;
        let voiceCount = 0;
        let forumCount = 0;
        let liveVoiceChannels = 0;
        let liveVoiceMembers = 0;
        let recentCount = 0;
        const now = Date.now();

        for (const row of rows) {
            if (row.bucket === "text") textCount++;
            else if (row.bucket === "voice") voiceCount++;
            else forumCount++;

            if (row.voiceMemberCount > 0) {
                liveVoiceChannels++;
                liveVoiceMembers += row.voiceMemberCount;
            }
            if (row.lastActivityTs && now - row.lastActivityTs <= SEVEN_DAYS_MS) {
                recentCount++;
            }
        }

        return { total: rows.length, textCount, voiceCount, forumCount, liveVoiceChannels, liveVoiceMembers, recentCount };
    }, [rows]);

    const filteredGroups = useMemo<CategoryGroup[]>(() => {
        const needle = query.trim().toLocaleLowerCase(locale);
        const now = Date.now();
        const groups = new Map<string, CategoryGroup>();

        for (const row of rows) {
            if (filter === "text" && row.bucket !== "text") continue;
            if (filter === "voice" && row.bucket !== "voice") continue;
            if (filter === "forum" && row.bucket !== "forum") continue;
            if (filter === "liveVoice" && row.voiceMemberCount === 0) continue;
            if (filter === "recent" && (!row.lastActivityTs || now - row.lastActivityTs > SEVEN_DAYS_MS)) continue;
            if (needle && !row.searchHaystack.includes(needle)) continue;

            let group = groups.get(row.categoryId);
            if (!group) {
                group = {
                    categoryId: row.categoryId,
                    categoryName: row.categoryName,
                    categoryPosition: row.categoryPosition,
                    items: []
                };
                groups.set(row.categoryId, group);
            }
            group.items.push(row);
        }

        return Array.from(groups.values()).sort((a, b) => a.categoryPosition - b.categoryPosition);
    }, [rows, query, filter, locale]);

    const handleInspect = (channelId: string) => {
        modalProps.onClose();
        NavigationRouter.transitionTo(`/channels/${guildId}/${channelId}`);
    };

    const filterChips: Array<{ id: ModalFilter; label: string; count: number; }> = [
        { id: "all", label: t("All", "Tümü", lang), count: stats.total },
        { id: "text", label: t("Text", "Metin", lang), count: stats.textCount },
        { id: "voice", label: t("Voice", "Sesli", lang), count: stats.voiceCount },
        { id: "forum", label: t("Forum", "Forum", lang), count: stats.forumCount },
        { id: "liveVoice", label: t("Live Voice", "Canlı Ses", lang), count: stats.liveVoiceChannels },
        { id: "recent", label: t("Last 7 Days", "Son 7 Gün", lang), count: stats.recentCount }
    ];

    return (
        <Modal
            {...modalProps}
            size="lg"
            title={t("Hidden Channels in Server", "Sunucudaki Gizli Kanallar", lang)}
            subtitle={guild?.name ?? guildId}
            actions={[
                { text: t("Close", "Kapat", lang), variant: "secondary", onClick: modalProps.onClose }
            ]}
        >
            <section className={cl("modal")}>

                <div className={cl("modal-stats")}>
                    <div className={cl("mini-stat")}>
                        <span className={cl("mini-stat-label")}>{t("Total Hidden", "Toplam Gizli", lang)}</span>
                        <strong>{stats.total}</strong>
                    </div>
                    <div className={cl("mini-stat")}>
                        <span className={cl("mini-stat-label")}>{t("Text / Forum", "Metin / Forum", lang)}</span>
                        <strong>{stats.textCount + stats.forumCount}</strong>
                    </div>
                    <div className={cl("mini-stat")}>
                        <span className={cl("mini-stat-label")}>{t("Voice / Stage", "Sesli / Sahne", lang)}</span>
                        <strong>{stats.voiceCount}</strong>
                    </div>
                    <div className={classes(cl("mini-stat"), stats.liveVoiceMembers > 0 && cl("mini-stat-live"))}>
                        <span className={cl("mini-stat-label")}>{t("Active in Hidden Voice", "Gizli Seste Aktif", lang)}</span>
                        <strong>{t(`${stats.liveVoiceMembers} users`, `${stats.liveVoiceMembers} kişi`, lang)}</strong>
                    </div>
                </div>

                <div className={cl("modal-controls")}>
                    <TextInput
                        value={query}
                        onChange={setQuery}
                        placeholder={t("Search channel name, category, or topic...", "Kanal adı, kategori veya konu ara...", lang)}
                    />
                    <div className={cl("filter-row")}>
                        {filterChips.map(chip => (
                            <button
                                key={chip.id}
                                type="button"
                                className={classes(cl("filter-chip"), filter === chip.id && cl("filter-chip-active"))}
                                onClick={() => setFilter(chip.id)}
                            >
                                <span>{chip.label}</span>
                                <span className={cl("filter-count")}>{chip.count}</span>
                            </button>
                        ))}
                    </div>
                </div>

                <div className={cl("modal-list")}>
                    {filteredGroups.length > 0 ? (
                        filteredGroups.map(group => (
                            <div key={group.categoryId} className={cl("cat-group")}>
                                <div className={cl("cat-header")}>
                                    <span>{group.categoryName}</span>
                                    <span className={cl("cat-count")}>{group.items.length}</span>
                                </div>
                                <ul className={cl("row-list")}>
                                    {group.items.map(item => (
                                        <li key={item.channel.id} className={cl("channel-row")}>
                                            <div className={cl("row-main")}>
                                                <div className={cl("row-title-line")}>
                                                    <span className={cl("row-type")}>{item.typeLabel}</span>
                                                    <span className={cl("row-name")}>#{item.channel.name}</span>
                                                    {!item.missingView && (
                                                        <span className={classes(cl("row-tag"), cl("row-tag-locked"))}>{t("Locked", "Kilitli", lang)}</span>
                                                    )}
                                                    {item.channel.nsfw && (
                                                        <span className={classes(cl("row-tag"), cl("row-tag-nsfw"))}>+18</span>
                                                    )}
                                                    {item.voiceMemberCount > 0 && (
                                                        <span className={classes(cl("row-tag"), cl("row-tag-live"))}>
                                                            {t(`${item.voiceMemberCount} in voice`, `${item.voiceMemberCount} kişi seste`, lang)}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className={cl("row-meta")}>
                                                    <span>{t("Last activity", "Son aktivite", lang)}: {formatRelativeDate(item.lastActivityTs, lang)}</span>
                                                    <span>•</span>
                                                    <span>{t(`${item.allowedEntityCount} overrides`, `${item.allowedEntityCount} özel izin`, lang)}</span>
                                                </div>
                                            </div>

                                            <div className={cl("row-actions")}>
                                                <Button
                                                    size="small"
                                                    variant="secondary"
                                                    onClick={() => void copyWithToast(item.channel.id, t("Channel ID copied.", "Kanal ID kopyalandı.", lang))}
                                                >
                                                    ID
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="primary"
                                                    onClick={() => handleInspect(item.channel.id)}
                                                >
                                                    {t("Inspect", "İncele", lang)}
                                                </Button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))
                    ) : (
                        <div className={cl("modal-empty")}>
                            <p>
                                {rows.length === 0
                                    ? t(
                                        "No hidden or locked channels found in this server. You have access to every channel.",
                                        "Bu sunucuda gizli veya kilitli kanal bulunamadı; tüm kanallara erişimin var.",
                                        lang
                                    )
                                    : t(
                                        "No hidden channels match your search or filter criteria.",
                                        "Arama veya filtre kriterlerine uyan gizli kanal bulunamadı.",
                                        lang
                                    )}
                            </p>
                            {(query.trim() || filter !== "all") && (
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
                            )}
                        </div>
                    )}
                </div>
            </section>
        </Modal>
    );
}
