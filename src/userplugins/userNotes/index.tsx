import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RenderModalProps, User } from "@ewog/discord-types";
import { isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { createLocalList } from "@userplugins/reportsHub/localList";
import { WorkRow } from "@userplugins/reportsHub/WorkPane";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Menu, Modal, openModal, showToast, TextArea, UserStore, useState } from "@webpack/common";

export interface PersonNote {
    ownerId: string;
    userId: string;
    note: string;
    links?: { type: string; messageId: string; }[];
}

const logger = new Logger("UserNotes");
export const personNotes = createLocalList<PersonNote>("EKisiNotlari");
export const noteKey = (entry: PersonNote) => `${entry.ownerId}/${entry.userId}`;

function NoteEditor({ entry, ...props }: RenderModalProps & { entry: PersonNote; }) {
    const lang = useEwogLanguage();
    const [note, setNote] = useState(entry.note);
    const [saving, setSaving] = useState(false);
    const name = UserStore.getUser(entry.userId)?.globalName ?? UserStore.getUser(entry.userId)?.username ?? t("Discord user", "Discord kullanıcısı", lang);

    async function save() {
        if (saving || UserStore.getCurrentUser()?.id !== entry.ownerId || isHiddenUser(entry.userId)) return;
        setSaving(true);
        try {
            await personNotes.update(items => {
                const others = items.filter(item => noteKey(item) !== noteKey(entry));
                return note.trim() ? [...others, { ...entry, note: note.trim(), links: [] }] : others;
            });
            props.onClose();
        } catch (error) {
            logger.warn("Failed to save user note.", error);
            showToast({ text: t("Could not save user note.", "Kişi notu kaydedilemedi.", lang), variant: "critical" });
            setSaving(false);
        }
    }

    if (isHiddenUser(entry.userId) || UserStore.getCurrentUser()?.id !== entry.ownerId) return null;

    return (
        <Modal {...props} title={t("Private note only you can see", "Yalnızca senin görebildiğin not", lang)} subtitle={name} actions={[
            { text: t("Cancel", "Vazgeç", lang), variant: "secondary", onClick: props.onClose },
            { text: t("Save", "Kaydet", lang), variant: "primary", disabled: saving, onClick: save }
        ]}>
            <div className="vc-einbox-work-row">
                <label htmlFor="vc-ekisinotlari-content">{t("Note", "Not", lang)}</label>
                <TextArea id="vc-ekisinotlari-content" autoFocus value={note} onChange={setNote} rows={3} maxLength={1000} />
            </div>
        </Modal>
    );
}

export async function openNote(userId: string) {
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId || isHiddenUser(userId)) return;
    try {
        await personNotes.load();
        const entry = personNotes.useList.getState().items.find(item => item.ownerId === ownerId && item.userId === userId) ?? { ownerId, userId, note: "", links: [] };
        openModal(props => <NoteEditor {...props} entry={entry} />);
    } catch (error) {
        logger.warn("Failed to load user note.", error);
        showToast({ text: t("Could not open user note.", "Kişi notu açılamadı."), variant: "critical" });
    }
}

const ProfileNote = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const lang = useEwogLanguage();
    const own = UserStore.getCurrentUser()?.id;
    const entry = personNotes.useList(s => s.items.find(item => item.ownerId === own && item.userId === userId));
    useConcealKey();
    if (!own || isHiddenUser(userId)) return null;
    return <WorkRow title={t("Personal note", "Kişisel not", lang)} actions={<Button size="small" variant="secondary" onClick={() => openNote(userId)}>{entry ? t("Edit note", "Notu aç", lang) : t("Add note", "Not ekle", lang)}</Button>}>
        {entry?.note ? <p>{entry.note.slice(0, 160)}{entry.note.length > 160 ? "…" : ""}</p> : null}
    </WorkRow>;
}, { noop: true });

export default definePlugin({
    name: "UserNotes",
    description: "Adds private, locally stored personal notes to user profiles.",
    authors: [EwogDevs.OWog],
    tags: ["Friends", "Utility"],
    renderProfileSection: { render: ProfileNote, priority: 0 },
    contextMenus: {
        "user-context"(children, { user }: { user?: User; }) {
            if (user && !isHiddenUser(user.id)) children.push(<Menu.MenuItem id="vc-ekisinotlari-note" label={t("Personal note", "Kişisel not")} action={() => openNote(user.id)} />);
        }
    },
    start: () => personNotes.load().catch(error => logger.warn("Failed to load user notes.", error))
});
