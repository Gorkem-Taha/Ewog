import "./style.css";

import { Button } from "@components/Button";
import type { Channel, RenderModalProps } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { WorkSearch } from "@userplugins/eInbox/WorkPane";
import { isHiddenChannel } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, GuildMemberStore, GuildRoleStore, GuildStore, Menu, Modal, openModal, PermissionsBits, PermissionStore, UserStore, useState, useStateFromStores } from "@webpack/common";

import { channelPermissions, overridePermission } from "./permissions";

type Choice = "inherit" | "allow" | "deny";
const CHOICES = { inherit: "Devral", allow: "İzin ver", deny: "Engelle" } as const;

function Preview({ channel, guildId, ...props }: RenderModalProps & { channel: Channel; guildId: string; }) {
    const [roleId, setRoleId] = useState(guildId);
    const [draft, setDraft] = useState<Record<string, Choice>>({});
    const [changedOnly, setChangedOnly] = useState(false);
    const [query, setQuery] = useState("");
    const [limit, setLimit] = useState(100);
    const liveChannel = useStateFromStores([ChannelStore], () => ChannelStore.getChannel(channel.id) ?? channel, [channel.id]);
    const roles = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getRolesSnapshot(guildId), [guildId]);
    const memberVersion = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getMemberVersion());
    const guild = GuildStore.getGuild(guildId);
    const bits = [
        { key: "view", label: "Görür", bit: PermissionsBits.VIEW_CHANNEL },
        ...(liveChannel.isVocal()
            ? [{ key: "connect", label: "Sese katılır", bit: PermissionsBits.CONNECT }]
            : [{ key: "send", label: "Yazar", bit: PermissionsBits.SEND_MESSAGES }])
    ];
    const inspected = bits.reduce((all, entry) => all | entry.bit, 0n);
    const current = liveChannel.permissionOverwrites ?? {};
    const original = current[roleId] ?? { allow: 0n, deny: 0n };
    const proposed = bits.reduce<{ allow: bigint; deny: bigint; }>((overwrite, { key, bit }) => draft[key] ? overridePermission(overwrite, bit, draft[key]) : overwrite, original);
    const after = { ...current, [roleId]: proposed };
    const access = (permissions: bigint, bit: bigint) => Boolean(permissions & PermissionsBits.VIEW_CHANNEL) && Boolean(permissions & bit);
    const roleChoices = Object.values(roles ?? {}).filter(role => role.id !== guildId).sort((a, b) => b.position - a.position);
    const search = query.trim().toLocaleLowerCase("tr");

    const members = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getMembers(guildId), [guildId, memberVersion]);
    const rows = members.map(member => {
        const user = UserStore.getUser(member.userId);
        const name = member.nick || user?.globalName || user?.username || member.userId;
        const base = member.roles.reduce((all, id) => all | BigInt(roles?.[id]?.permissions ?? 0), BigInt(roles?.[guildId]?.permissions ?? 0));
        const admin = member.userId === guild?.ownerId || Boolean(base & PermissionsBits.ADMINISTRATOR);
        const timeout = !admin && Boolean(member.communicationDisabledUntil && Date.parse(member.communicationDisabledUntil) > Date.now());
        const available = timeout ? PermissionsBits.VIEW_CHANNEL : inspected;
        const before = channelPermissions(base, member.roles, current, guildId, member.userId, admin, inspected) & available;
        const next = channelPermissions(base, member.roles, after, guildId, member.userId, admin, inspected) & available;
        return { id: member.userId, name, before, next, changed: bits.some(({ bit }) => access(before, bit) !== access(next, bit)) };
    });
    const visible = rows.filter(row => (!changedOnly || row.changed) && (!search || `${row.name} ${row.id}`.toLocaleLowerCase("tr").includes(search)));
    const affected = rows.filter(row => row.changed).length;

    return (
        <Modal {...props} title="Kanal izinlerini önizle" subtitle={`#${liveChannel.name}`} size="lg" actions={[
            { text: "Kapat", variant: "secondary", onClick: props.onClose }
        ]}>
            <div className="vc-eizin-controls">
                <label>Rol
                    <select value={roleId} onChange={event => { setRoleId(event.target.value); setDraft({}); }}>
                        <option value={guildId}>@everyone</option>
                        {roleChoices.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                    </select>
                </label>
                {bits.map(({ key, bit, label }) => (
                    <label key={key}>{label}
                        <select value={draft[key] ?? (original.allow & bit ? "allow" : original.deny & bit ? "deny" : "inherit")}
                            onChange={event => setDraft({ ...draft, [key]: event.target.value as Choice })}>
                            {(Object.keys(CHOICES) as Choice[]).map(choice => <option key={choice} value={choice}>{CHOICES[choice]}</option>)}
                        </select>
                    </label>
                ))}
            </div>
            <p>{rows.length} yüklü üye · {affected} üyenin erişimi değişir. Bu ekran sunucu ayarlarını değiştirmez.</p>
            <div className="vc-eizin-controls">
                <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(100); }} placeholder="Üye adı veya kimliği" />
                <label><input type="checkbox" checked={changedOnly} onChange={event => setChangedOnly(event.target.checked)} /> Yalnızca değişenler</label>
            </div>
            {visible.length ? <table className="vc-eizin-table">
                <thead><tr><th>Üye</th>{bits.map(bit => <th key={bit.key}>{bit.label}</th>)}</tr></thead>
                <tbody>{visible.slice(0, limit).map(row => <tr key={row.id}>
                    <th scope="row">{row.name}</th>
                    {bits.map(({ key, bit }) => {
                        const before = access(row.before, bit);
                        const next = access(row.next, bit);
                        return <td key={key}>{before === next ? next ? "Evet" : "Hayır" : before ? "Evet → Hayır" : "Hayır → Evet"}</td>;
                    })}
                </tr>)}</tbody>
            </table> : <p>Bu filtrede üye yok.</p>}
            {visible.length > limit ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + 100)}>Daha fazla üye göster</Button> : null}
        </Modal>
    );
}

export default definePlugin({
    name: "EIzinOnizleme",
    description: "Kanal rol izinlerini kaydetmeden önce yüklü üyelerin erişimindeki farkı gösterir.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    contextMenus: {
        "channel-context"(children, { channel }: { channel?: Channel; }) {
            const guild = channel?.guild_id;
            if (!channel || !guild || isHiddenChannel(channel.id) || channel.isThread() || channel.type === ChannelType.GUILD_CATEGORY ||
                !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel) ||
                !(PermissionStore.can(PermissionsBits.MANAGE_ROLES, channel) || PermissionStore.can(PermissionsBits.MANAGE_CHANNELS, channel))) return;
            children.push(<Menu.MenuItem id="vc-eizin-preview" label="İzin değişikliğini önizle" action={() => openModal(props => <Preview {...props} channel={channel} guildId={guild} />)} />);
        }
    }
});
