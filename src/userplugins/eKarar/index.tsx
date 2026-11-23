import { Button } from "@components/Button";
import type { Channel, Message, RenderModalProps } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Alerts, GuildStore, Menu, Modal, moment, openModal, showToast, TextArea, TextInput, useState } from "@webpack/common";

interface Decision {
    messageId: string;
    jump: string;
    place: string;
    project: string;
    note: string;
    date: number;
}

export const decisions = createLocalList<Decision>("EKarar");
const logger = new Logger("EKarar");

function DecisionEditor({ entry, ...props }: RenderModalProps & { entry: Decision; }) {
    const [note, setNote] = useState(entry.note);
    const [project, setProject] = useState(entry.project);
    const [saving, setSaving] = useState(false);

    async function save() {
        if (!note.trim() || saving) return;
        setSaving(true);
        try {
            await decisions.update(items => [{ ...entry, note: note.trim(), project: project.trim() }, ...items.filter(item => item.messageId !== entry.messageId)]);
            props.onClose();
        } catch (error) {
            logger.warn("Karar kaydedilemedi.", error);
            setSaving(false);
            showToast({ text: "Karar kaydedilemedi.", variant: "critical" });
        }
    }

    return (
        <Modal {...props} title="Kararı kaydet" actions={[
            { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
            { text: "Kaydet", variant: "primary", onClick: save, disabled: !note.trim() || saving }
        ]}>
            <form className="vc-einbox-work-row" onSubmit={event => { event.preventDefault(); void save(); }}>
                <label htmlFor="vc-ekarar-note">Ne kararlaştırıldı?</label>
                <TextArea id="vc-ekarar-note" autoFocus value={note} onChange={setNote} maxLength={500} rows={3} />
                <label htmlFor="vc-ekarar-project">Proje (isteğe bağlı)</label>
                <TextInput id="vc-ekarar-project" value={project} onChange={setProject} maxLength={80} />
            </form>
        </Modal>
    );
}

function edit(entry: Decision) {
    openModal(props => <DecisionEditor {...props} entry={entry} />);
}

export function DecisionsView() {
    const entries = decisions.useList(s => s.items);
    const [query, setQuery] = useState("");
    useConcealKey();
    const search = query.toLocaleLowerCase("tr").trim().split(/\s+/).filter(Boolean);
    const visible = entries.filter(entry => !isHiddenTarget(entry) && search.every(term =>
        `${entry.note} ${entry.place} ${entry.project} ${moment(entry.date).format("D MMMM YYYY YYYY-MM-DD")}`.toLocaleLowerCase("tr").includes(term)
    )).sort((a, b) => b.date - a.date);
    return (
        <WorkPane title="Karar defteri" icon="§" color="#5d6fc2" count={visible.length}
            empty="Karar bulunamadı. Bir mesaja sağ tıklayarak karar kaydedebilirsin."
            controls={<WorkSearch value={query} onChange={setQuery} placeholder="Karar, proje, sunucu veya tarih ara" />}>
            {visible.map(entry => (
                <WorkRow key={entry.messageId} title={entry.project || entry.place}
                    meta={[entry.project ? entry.place : "", moment(entry.date).format("D MMM YYYY")].filter(Boolean).join(" · ")}
                    actions={<>
                        <Button size="small" onClick={() => jumpTo(entry.jump)}>Mesaja git</Button>
                        <Button size="small" variant="secondary" onClick={() => edit(entry)}>Düzenle</Button>
                        <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                            title: "Karar silinsin mi?",
                            body: "Karar kaydı silinecek.",
                            confirmText: "Sil",
                            cancelText: "Vazgeç",
                            onConfirm: () => decisions.update(items => items.filter(item => item.messageId !== entry.messageId))
                        })}>Sil</Button>
                    </>}>
                    <p>{entry.note}</p>
                </WorkRow>
            ))}
        </WorkPane>
    );
}

export default definePlugin({
    name: "EKarar",
    description: "Mesajlardan alınan kararları proje ve tarih bilgisiyle EInbox'ta aranabilir bir defterde saklar.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Chat"],
    dependencies: ["EInbox"],
    contextMenus: {
        message(children, { message, channel }: { message: Message; channel: Channel; }) {
            children.push(<Menu.MenuItem id="vc-ekarar" label="Karar olarak kaydet" action={async () => {
                await decisions.load();
                const existing = decisions.useList.getState().items.find(entry => entry.messageId === message.id);
                edit(existing ?? {
                    messageId: message.id,
                    jump: `/channels/${channel.guild_id ?? "@me"}/${channel.id}/${message.id}`,
                    place: channel.guild_id ? `${GuildStore.getGuild(channel.guild_id)?.name ?? "Sunucu"} › #${channel.name}` : channel.name || channel.rawRecipients.map(user => user.username).join(", ") || "Özel mesaj",
                    project: "",
                    note: "",
                    date: Number(message.timestamp) || Date.now()
                });
            }} />);
        }
    },
    start: () => decisions.load().catch(error => logger.warn("Kararlar yüklenemedi.", error))
});
