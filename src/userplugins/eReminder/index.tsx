import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import * as DataStore from "@api/DataStore";
import { Button } from "@components/Button";
import type { Channel, Message, RenderModalProps } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { addReport } from "@userplugins/eInbox";
import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import definePlugin from "@utils/types";
import { GuildStore, Menu, Modal, moment, openModal, showToast, TextInput, useState, zustandCreate } from "@webpack/common";

const cl = classNameFactory("vc-ereminder-");

export interface Reminder {
    id: string;
    due: number;
    messageId: string;
    authorId: string;
    author: string;
    avatarUrl: string;
    place: string;
    snippet: string;
    jump: string;
}

interface ReminderState {
    list: Reminder[];
}

interface ReminderHook {
    <T>(selector: (state: ReminderState) => T): T;
    getState(): ReminderState;
    setState(partial: ReminderState): void;
}

const LIST_KEY = "EReminder_list";
const MAX_TIMEOUT = 3_600_000;
const LATE_AFTER = 120_000;

export const useReminders: ReminderHook = proxyLazy(() => zustandCreate(() => ({ list: [] })));

let timer: ReturnType<typeof setTimeout> | undefined;

export async function loadReminders() {
    useReminders.setState({ list: await DataStore.get<Reminder[]>(LIST_KEY) ?? [] });
}

function schedule() {
    clearTimeout(timer);
    const { list } = useReminders.getState();
    if (!list.length) return;
    const next = Math.min(...list.map(r => r.due));
    timer = setTimeout(fireDue, Math.min(Math.max(next - Date.now(), 0), MAX_TIMEOUT));
}

async function save(list: Reminder[]) {
    useReminders.setState({ list });
    schedule();
    await DataStore.set(LIST_KEY, list);
}

async function fireDue() {
    const now = Date.now();
    const { list } = useReminders.getState();
    await save(list.filter(r => r.due > now));

    for (const r of list.filter(r => r.due <= now)) {
        await addReport({
            title: `Hatırlatma: ${r.author} kişisinin mesajı`,
            tone: "info",
            text: r.place.replace(/ kanalındaki$/, "").replace(/ grubundaki$/, " grubu").replace(/^özel mesajdaki$/, "Özel mesaj"),
            lines: [`“${r.snippet}”`, ...now - r.due > LATE_AFTER ? ["Zamanı Discord kapalıyken geldi."] : []],
            category: "reminder",
            userId: r.authorId,
            avatarUrl: r.avatarUrl,
            jump: r.jump
        });
    }
}

function placeOf(channel: Channel) {
    if (channel.guild_id) return `**${GuildStore.getGuild(channel.guild_id)?.name ?? "bir sunucu"}** › **#${channel.name}**`;
    if (channel.type === ChannelType.GROUP_DM) return `**${channel.name || "grup"}** grubu`;
    return "Özel mesaj";
}

export async function remind(data: Omit<Reminder, "id" | "due">, due: number) {
    await save([...useReminders.getState().list, { ...data, id: `${Date.now()}-${data.messageId}`, due }]);
    showToast({ text: `Hatırlatıcı kuruldu: ${moment(due).format("D MMMM HH:mm")}`, variant: "success" });
}

function addReminder(message: Message, channel: Channel, due: number) {
    const { author } = message;
    return remind({
        messageId: message.id,
        authorId: author.id,
        author: author.globalName ?? author.username,
        avatarUrl: author.getAvatarURL(undefined, 64, false),
        place: placeOf(channel),
        snippet: snippet(message.content),
        jump: `/channels/${channel.guild_id || "@me"}/${channel.id}/${message.id}`
    }, due);
}

function cancelReminder(id: string) {
    return save(useReminders.getState().list.filter(r => r.id !== id));
}

function parseWhen(input: string) {
    const text = input.trim().toLocaleLowerCase("tr");
    const clock = /^(\d{1,2})[:.](\d{2})$/.exec(text);
    if (clock) {
        const [hour, minute] = [Number(clock[1]), Number(clock[2])];
        if (hour > 23 || minute > 59) return null;
        const time = moment().hour(hour).minute(minute).second(0).millisecond(0);
        if (time.isBefore(moment())) time.add(1, "day");
        return time.valueOf();
    }
    const amount = /^(\d+)\s*(dk|dakika|sa|saat|g|gün)?$/.exec(text);
    if (!amount || !Number(amount[1])) return null;
    const unit = amount[2]?.[0] === "s" ? 3_600_000 : amount[2]?.[0] === "g" ? 86_400_000 : 60_000;
    return Date.now() + Number(amount[1]) * unit;
}

function CustomModal({ message, channel, ...props }: RenderModalProps & { message: Message; channel: Channel; }) {
    const [value, setValue] = useState("");
    const due = parseWhen(value);

    const submit = () => {
        if (due === null) return;
        props.onClose();
        void addReminder(message, channel, due);
    };

    return (
        <Modal
            {...props}
            title="Özel hatırlatıcı"
            size="sm"
            actions={[
                { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
                { text: "Kur", variant: "primary", onClick: submit, disabled: due === null }
            ]}
        >
            <form onSubmit={e => { e.preventDefault(); submit(); }}>
                <TextInput autoFocus value={value} onChange={setValue} placeholder="45, 2 saat, 3 gün ya da 21:30" />
            </form>
            <div className={cl("hint")}>
                {due === null ? "Dakika sayısı, \"2 saat\", \"3 gün\" ya da saat yaz." : `Hatırlatma zamanı: ${moment(due).format("D MMMM dddd HH:mm")}`}
            </div>
        </Modal>
    );
}

export const PRESETS = [
    { id: "15m", label: "15 dakika sonra", due: () => Date.now() + 15 * 60_000 },
    { id: "1h", label: "1 saat sonra", due: () => Date.now() + 3_600_000 },
    { id: "3h", label: "3 saat sonra", due: () => Date.now() + 3 * 3_600_000 },
    { id: "evening", label: "Bu akşam 20:00", due: () => moment().hour(20).startOf("hour").valueOf(), show: () => moment().hour() < 20 },
    { id: "tomorrow", label: "Yarın 09:00", due: () => moment().add(1, "day").hour(9).startOf("hour").valueOf() }
];

const messageMenu: NavContextMenuPatchCallback = (children, { message, channel }: { message: Message; channel: Channel; }) => {
    const existing = useReminders.getState().list.find(r => r.messageId === message.id);
    const group = findGroupChildrenByChildId("mark-unread", children) ?? children;

    group.push(existing
        ? <Menu.MenuItem id="vc-ereminder-cancel" label={`Hatırlatıcıyı iptal et (${moment(existing.due).format("D MMM HH:mm")})`} action={() => cancelReminder(existing.id)} />
        : (
            <Menu.MenuItem id="vc-ereminder" label="Sonra hatırlat">
                {PRESETS.filter(p => p.show?.() ?? true).map(p => (
                    <Menu.MenuItem key={p.id} id={`vc-ereminder-${p.id}`} label={p.label} action={() => addReminder(message, channel, p.due())} />
                ))}
                <Menu.MenuItem id="vc-ereminder-custom" label="Özel…" action={() => openModal(props => <CustomModal {...props} message={message} channel={channel} />)} />
            </Menu.MenuItem>
        ));
};

function PendingList() {
    const list = useReminders(s => s.list);

    if (!list.length) return <div className={cl("hint")}>Bekleyen hatırlatıcı yok. Bir mesaja sağ tıklayıp "Sonra hatırlat" seçeneğini kullan.</div>;

    return (
        <div className={cl("list")}>
            {list.toSorted((a, b) => a.due - b.due).map(r => (
                <div key={r.id} className={cl("item")}>
                    <div className={cl("item-text")}>
                        <b>{moment(r.due).format("D MMMM HH:mm")}</b>
                        <span>{r.author}: {r.snippet}</span>
                    </div>
                    <Button variant="dangerSecondary" size="small" onClick={() => cancelReminder(r.id)}>İptal</Button>
                </div>
            ))}
        </div>
    );
}

export default definePlugin({
    name: "EReminder",
    description: "Mesajlara sağ tıklayıp hatırlatıcı kurmanı sağlar. Zamanı gelince bildirim gelir ve rapor EInbox'a düşer.",
    tags: ["Chat", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settingsAboutComponent: PendingList,

    contextMenus: {
        "message": messageMenu
    },

    async start() {
        await loadReminders();
        schedule();
    },

    stop() {
        clearTimeout(timer);
    }
});
