import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Channel, RenderModalProps } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { isHiddenChannel } from "@userplugins/privacyLock/state";
import { WorkSearch } from "@userplugins/reportsHub/WorkPane";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, GuildMemberStore, GuildRoleStore, GuildStore, Menu, Modal, openModal, PermissionsBits, PermissionStore, UserStore, useState, useStateFromStores } from "@webpack/common";

import { channelPermissions, overridePermission } from "./permissions";

type Choice = "inherit" | "allow" | "deny";
const CHOICE_KEYS: readonly Choice[] = ["inherit", "allow", "deny"];

function Preview({ channel, guildId, ...props }: RenderModalProps & { channel: Channel; guildId: string; }) {
    const lang = useEwogLanguage();
    const [roleId, setRoleId] = useState(guildId);
    const [draft, setDraft] = useState<Record<string, Choice>>({});
    const [changedOnly, setChangedOnly] = useState(false);
    const [query, setQuery] = useState("");
    const [limit, setLimit] = useState(100);
    const liveChannel = useStateFromStores([ChannelStore], () => ChannelStore.getChannel(channel.id) ?? channel, [channel.id]);
    const roles = useStateFromStores([GuildRoleStore], () => GuildRoleStore.getRolesSnapshot(guildId), [guildId]);
    const memberVersion = useStateFromStores([GuildMemberStore], () => GuildMemberStore.getMemberVersion());
    const guild = GuildStore.getGuild(guildId);
    const choices: Record<Choice, string> = {
        inherit: t("Inherit", "Devral", lang),
        allow: t("Allow", "İzin ver", lang),
        deny: t("Deny", "Engelle", lang)
    };
    const bits = [
        { key: "view", label: t("View", "Görür", lang), bit: PermissionsBits.VIEW_CHANNEL },
        ...(liveChannel.isVocal()
            ? [{ key: "connect", label: t("Connect", "Sese katılır", lang), bit: PermissionsBits.CONNECT }]
            : [{ key: "send", label: t("Send", "Yazar", lang), bit: PermissionsBits.SEND_MESSAGES }])
    ];
    const inspected = bits.reduce((all, entry) => all | entry.bit, 0n);
    const current = liveChannel.permissionOverwrites ?? {};
    const original = current[roleId] ?? { allow: 0n, deny: 0n };
    const proposed = bits.reduce<{ allow: bigint; deny: bigint; }>((overwrite, { key, bit }) => draft[key] ? overridePermission(overwrite, bit, draft[key]) : overwrite, original);
    const after = { ...current, [roleId]: proposed };
    const access = (permissions: bigint, bit: bigint) => Boolean(permissions & PermissionsBits.VIEW_CHANNEL) && Boolean(permissions & bit);
    const roleChoices = Object.values(roles ?? {}).filter(role => role.id !== guildId).sort((a, b) => b.position - a.position);
    const locale = lang === "tr" ? "tr" : "en";
    const search = query.trim().toLocaleLowerCase(locale);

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
    const visible = rows.filter(row => (!changedOnly || row.changed) && (!search || `${row.name} ${row.id}`.toLocaleLowerCase(locale).includes(search)));
    const affected = rows.filter(row => row.changed).length;
    const yes = t("Yes", "Evet", lang);
    const no = t("No", "Hayır", lang);

    return (
        <Modal {...props} title={t("Preview channel permissions", "Kanal izinlerini önizle", lang)} subtitle={`#${liveChannel.name}`} size="lg" actions={[
            { text: t("Close", "Kapat", lang), variant: "secondary", onClick: props.onClose }
        ]}>
            <div className="vc-eizin-controls">
                <label>{t("Role", "Rol", lang)}
                    <select value={roleId} onChange={event => { setRoleId(event.target.value); setDraft({}); }}>
                        <option value={guildId}>@everyone</option>
                        {roleChoices.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                    </select>
                </label>
                {bits.map(({ key, bit, label }) => (
                    <label key={key}>{label}
                        <select value={draft[key] ?? (original.allow & bit ? "allow" : original.deny & bit ? "deny" : "inherit")}
                            onChange={event => setDraft({ ...draft, [key]: event.target.value as Choice })}>
                            {CHOICE_KEYS.map(choice => <option key={choice} value={choice}>{choices[choice]}</option>)}
                        </select>
                    </label>
                ))}
            </div>
            <p>{t(
                `${rows.length} loaded members · ${affected} members affected. This preview does not modify server settings.`,
                `${rows.length} yüklü üye · ${affected} üyenin erişimi değişir. Bu ekran sunucu ayarlarını değiştirmez.`,
                lang
            )}</p>
            <div className="vc-eizin-controls">
                <WorkSearch value={query} onChange={value => { setQuery(value); setLimit(100); }} placeholder={t("Member name or ID", "Üye adı veya kimliği", lang)} />
                <label><input type="checkbox" checked={changedOnly} onChange={event => setChangedOnly(event.target.checked)} /> {t("Changed only", "Yalnızca değişenler", lang)}</label>
            </div>
            {visible.length ? <table className="vc-eizin-table">
                <thead><tr><th>{t("Member", "Üye", lang)}</th>{bits.map(bit => <th key={bit.key}>{bit.label}</th>)}</tr></thead>
                <tbody>{visible.slice(0, limit).map(row => <tr key={row.id}>
                    <th scope="row">{row.name}</th>
                    {bits.map(({ key, bit }) => {
                        const before = access(row.before, bit);
                        const next = access(row.next, bit);
                        return <td key={key}>{before === next ? next ? yes : no : before ? `${yes} → ${no}` : `${no} → ${yes}`}</td>;
                    })}
                </tr>)}</tbody>
            </table> : <p>{t("No members match this filter.", "Bu filtrede üye yok.", lang)}</p>}
            {visible.length > limit ? <Button size="small" variant="secondary" onClick={() => setLimit(limit + 100)}>{t("Show more members", "Daha fazla üye göster", lang)}</Button> : null}
        </Modal>
    );
}

export default definePlugin({
    name: "PermissionPreview",
    description: "Preview how channel role permission changes affect loaded server members before saving.",
    authors: [EwogDevs.OWog],
    tags: ["Utility"],
    contextMenus: {
        "channel-context"(children, { channel }: { channel?: Channel; }) {
            const guild = channel?.guild_id;
            if (!channel || !guild || isHiddenChannel(channel.id) || channel.isThread() || channel.type === ChannelType.GUILD_CATEGORY ||
                !PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel) ||
                !(PermissionStore.can(PermissionsBits.MANAGE_ROLES, channel) || PermissionStore.can(PermissionsBits.MANAGE_CHANNELS, channel))) return;
            children.push(<Menu.MenuItem id="vc-eizin-preview" label={t("Preview permission changes", "İzin değişikliğini önizle")} action={() => openModal(props => <Preview {...props} channel={channel} guildId={guild} />)} />);
        }
    }
});
