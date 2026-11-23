import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RenderModalProps, User } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { useWorkspace } from "@userplugins/eInbox/workspace";
import { isHiddenUser, useConcealKey } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Menu, Modal, openModal, showToast, TextArea, UserStore, useState } from "@webpack/common";

export interface PersonNote {
    ownerId: string;
    userId: string;
    note: string;
    links: { type: "task" | "decision"; messageId: string; }[];
}

const logger = new Logger("EKisiNotlari");
export const personNotes = createLocalList<PersonNote>("EKisiNotlari");
export const noteKey = (entry: PersonNote) => `${entry.ownerId}/${entry.userId}`;
const linkKey = (link: PersonNote["links"][number]) => `${link.type}/${link.messageId}`;

function NoteEditor({ entry, ...props }: RenderModalProps & { entry: PersonNote; }) {
    const [note, setNote] = useState(entry.note);
    const [links, setLinks] = useState(entry.links);
    const [query, setQuery] = useState("");
    const [saving, setSaving] = useState(false);
    const { tasks, decisions } = useWorkspace();
    const records = [
        ...tasks.map(task => ({ ...task, type: "task" as const, label: task.title })),
        ...decisions.map(decision => ({ ...decision, type: "decision" as const, label: decision.note }))
    ];
    const marked = new Set(links.map(linkKey));
    const needle = query.trim().toLocaleLowerCase("tr");
    const current = records.filter(record => marked.has(linkKey(record)));
    const matches = records.filter(record => !marked.has(linkKey(record)) && (!needle || record.label.toLocaleLowerCase("tr").includes(needle))).slice(0, 20);
    const name = UserStore.getUser(entry.userId)?.globalName ?? UserStore.getUser(entry.userId)?.username ?? "Discord kullanıcısı";

    async function save() {
        if (saving || UserStore.getCurrentUser()?.id !== entry.ownerId || isHiddenUser(entry.userId)) return;
        setSaving(true);
        try {
            await personNotes.update(items => {
                const others = items.filter(item => noteKey(item) !== noteKey(entry));
                return note.trim() || links.length ? [...others, { ...entry, note: note.trim(), links }] : others;
            });
            props.onClose();
        } catch (error) {
            logger.warn("Kişi notu kaydedilemedi.", error);
            showToast({ text: "Kişi notu kaydedilemedi.", variant: "critical" });
            setSaving(false);
        }
    }

    if (isHiddenUser(entry.userId) || UserStore.getCurrentUser()?.id !== entry.ownerId) return null;

    return (
        <Modal {...props} title="Yalnızca senin görebildiğin not" subtitle={name} actions={[
            { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
            { text: "Kaydet", variant: "primary", disabled: saving, onClick: save }
        ]}>
            <div className="vc-einbox-work-row">
                <label htmlFor="vc-ekisinotlari-content">Not</label>
                <TextArea id="vc-ekisinotlari-content" autoFocus value={note} onChange={setNote} rows={3} maxLength={1000} />
                <WorkSearch value={query} onChange={setQuery} placeholder="Bağlamak için görev veya karar ara" />
                {current.length ? <strong>Bağlı kayıtlar</strong> : null}
                {current.map(record => (
                    <WorkRow key={linkKey(record)} title={record.label} meta={record.type === "task" ? "Görev" : "Karar"} actions={<>
                        <Button size="small" onClick={() => { props.onClose(); jumpTo(record.jump); }}>Kaynağa git</Button>
                        <Button size="small" variant="secondary" onClick={() => setLinks(items => items.filter(link => linkKey(link) !== linkKey(record)))}>Bağı kaldır</Button>
                    </>} />
                ))}
                {matches.map(record => (
                    <Button key={linkKey(record)} size="small" variant="secondary" onClick={() => setLinks(items => [...items, { type: record.type, messageId: record.messageId }])}>
                        {record.type === "task" ? "Görev" : "Karar"} · {record.label.slice(0, 80)}
                    </Button>
                ))}
            </div>
        </Modal>
    );
}

async function openNote(userId: string) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId || isHiddenUser(userId)) return;
    try {
        await personNotes.load();
        const entry = personNotes.useList.getState().items.find(item => item.ownerId === ownerId && item.userId === userId) ?? { ownerId, userId, note: "", links: [] };
        openModal(props => <NoteEditor {...props} entry={entry} />);
    } catch (error) {
        logger.warn("Kişi notu yüklenemedi.", error);
        showToast({ text: "Kişi notu açılamadı.", variant: "critical" });
    }
}

const ProfileNote = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const own = UserStore.getCurrentUser()?.id;
    const entry = personNotes.useList(s => s.items.find(item => item.ownerId === own && item.userId === userId));
    useConcealKey();
    if (!own || isHiddenUser(userId)) return null;
    return <WorkRow title="Kişisel not" actions={<Button size="small" variant="secondary" onClick={() => openNote(userId)}>{entry ? "Notu aç" : "Not ekle"}</Button>}>
        {entry?.note ? <p>{entry.note.slice(0, 160)}{entry.note.length > 160 ? "…" : ""}</p> : null}
    </WorkRow>;
}, { noop: true });

export default definePlugin({
    name: "EKisiNotlari",
    description: "Kullanıcı profiline cihazda saklanan özel notlar ve görev veya karar bağlantıları ekler.",
    authors: [EwogDevs.OWog],
    tags: ["Friends", "Utility"],
    renderProfileSection: { render: ProfileNote, priority: 0 },
    contextMenus: {
        "user-context"(children, { user }: { user?: User; }) {
            if (user && !isHiddenUser(user.id)) children.push(<Menu.MenuItem id="vc-ekisinotlari-note" label="Kişisel not" action={() => openNote(user.id)} />);
        }
    },
    start: () => personNotes.load().catch(error => logger.warn("Kişi notları yüklenemedi.", error))
});
