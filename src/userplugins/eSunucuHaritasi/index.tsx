import "./style.css";

import { HeaderBarButton } from "@api/HeaderBar";
import { Button } from "@components/Button";
import { ServerIcon } from "@components/Icons";
import type { Channel, Guild, RenderModalProps } from "@ewog/discord-types";
import { isHiddenChannel, isHiddenGuild, isLocked, useConcealKey, useLock } from "@userplugins/eLock/state";
import { isBroadcastActive, useBroadcastActive } from "@userplugins/eYayinGorunumu";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelRouter, ChannelStore, GuildStore, Menu, Modal, openModal, PermissionsBits, PermissionStore, SelectedChannelStore, SelectedGuildStore, TextInput, useState, useStateFromStores } from "@webpack/common";

import { FILTERS, filterSections, groupChannels, type MapFilter } from "./map";

function canBrowse() {
    return !isLocked() && !isBroadcastActive();
}

function canSeeChannel(channel: Channel, guildId: string) {
    return channel.guild_id === guildId && !isHiddenGuild(guildId) && !isHiddenChannel(channel.id) && !isHiddenChannel(channel.parent_id);
}

function ServerMap({ initialGuildId, ...props }: RenderModalProps & { initialGuildId?: string | null; }) {
    const [chosen, setChosen] = useState(initialGuildId);
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<MapFilter>("all");
    const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
    const allGuilds = useStateFromStores([GuildStore], () => Object.values(GuildStore.getGuilds()));
    const broadcast = useBroadcastActive();
    useLock(state => state.locked);
    useConcealKey();
    const blocked = isLocked() || broadcast;
    const guilds = blocked ? [] : allGuilds.filter(guild => !isHiddenGuild(guild.id)).sort((a, b) => a.name.localeCompare(b.name, "tr"));
    const guildId = guilds.find(guild => guild.id === chosen)?.id ?? guilds[0]?.id;
    const channelId = useStateFromStores([SelectedChannelStore], () => SelectedChannelStore.getChannelId(), []);
    const channels = useStateFromStores([ChannelStore, PermissionStore], () => guildId
        ? Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId) ?? {}).filter(channel => PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel))
        : [], [guildId], (old, next) => old.length === next.length && old.every((channel, i) => channel === next[i]));
    const groups = guildId ? groupChannels(channels.filter(channel => canSeeChannel(channel, guildId))) : [];
    const sections = filterSections(groups, query, filter);
    const filtering = Boolean(query.trim() || filter !== "all");
    const count = sections.reduce((sum, section) => sum + section.rows.length, 0);

    function openChannel(id: string) {
        const channel = ChannelStore.getChannel(id);
        if (!guildId || !channel || !canBrowse() || !canSeeChannel(channel, guildId) || !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)) return;
        props.onClose();
        ChannelRouter.transitionToChannel(id);
    }

    return (
        <Modal {...props} size="lg" title="Sunucu haritası" actions={[{ text: "Kapat", variant: "secondary", onClick: props.onClose }]}>
            {blocked ? <p>Sunucu haritası şu anda gizli.</p> : !guildId ? <p>Haritada gösterilebilecek sunucu yok.</p> : (
                <section className="vc-esunucu-haritasi">
                    <div className="vc-esunucu-controls">
                        <label>
                            Sunucu
                            <select value={guildId} onChange={event => {
                                setChosen(event.target.value);
                                setCollapsed(new Set());
                                setQuery("");
                                setFilter("all");
                            }}>
                                {guilds.map(guild => <option key={guild.id} value={guild.id}>{guild.name}</option>)}
                            </select>
                        </label>
                        <div className="vc-esunucu-search">
                            <TextInput value={query} onChange={setQuery} placeholder="Kanal, kategori veya ID ara" aria-label="Kanal, kategori veya ID ara" />
                        </div>
                    </div>
                    <div className="vc-esunucu-controls" role="group" aria-label="Kanal türü">
                        {(Object.keys(FILTERS) as MapFilter[]).map(key => (
                            <Button key={key} size="small" variant={filter === key ? "primary" : "secondary"} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                                {FILTERS[key]}
                            </Button>
                        ))}
                        <small aria-live="polite">{sections.length} bölüm · {count} kanal</small>
                    </div>
                    {sections.length ? sections.map(section => {
                        const category = section.category?.id ?? "uncategorized";
                        const name = section.category?.name ?? "Kategorisiz";
                        const open = filtering || !collapsed.has(category);
                        return (
                            <section key={category} className="vc-esunucu-section" aria-label={name}>
                                <Button size="small" variant="secondary" className="vc-esunucu-section-title" aria-expanded={open} disabled={filtering} onClick={() => setCollapsed(previous => {
                                    const next = new Set(previous);
                                    if (next.has(category)) next.delete(category);
                                    else next.add(category);
                                    return next;
                                })}>
                                    <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                                    <strong>{name}</strong>
                                    <small>{section.rows.length} kanal</small>
                                </Button>
                                {open && (section.rows.length ? <ul>
                                    {section.rows.map(({ channel, kind }) => <li key={channel.id}>
                                        <Button size="small" variant="none" className="vc-esunucu-channel" aria-current={channelId === channel.id ? "location" : undefined}
                                            onClick={() => openChannel(channel.id)}>
                                            <span>{channel.name}</span>
                                            <small>{kind.label}</small>
                                            {channelId === channel.id && <small>Açık</small>}
                                        </Button>
                                    </li>)}
                                </ul> : <p>Bu bölümde gösterilebilecek kanal yok.</p>)}
                            </section>
                        );
                    }) : <p>{filtering ? "Aramana uyan kanal veya kategori bulunamadı." : "Bu sunucuda gösterilebilecek kanal yok."}</p>}
                </section>
            )}
        </Modal>
    );
}

function openMap(guildId?: string | null) {
    if (!canBrowse() || isHiddenGuild(guildId)) return;
    openModal(props => <ServerMap {...props} initialGuildId={guildId} />);
}

export default definePlugin({
    name: "ESunucuHaritasi",
    description: "Sunucudaki erişilebilir kanalları Discord kategorilerine göre listeler, tür ve ad filtresiyle açmanı sağlar.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,

    headerBarButton: {
        icon: ServerIcon,
        render: () => <HeaderBarButton icon={ServerIcon} tooltip="Sunucu haritası" onClick={() => openMap(SelectedGuildStore.getGuildId())} />
    },
    contextMenus: {
        "guild-context"(children, { guild }: { guild?: Guild; }) {
            if (!guild || !canBrowse() || isHiddenGuild(guild.id)) return;
            children.push(<Menu.MenuItem id="vc-ewog-sunucu-haritasi" label="Sunucu haritasını aç" action={() => openMap(guild.id)} />);
        }
    }
});
