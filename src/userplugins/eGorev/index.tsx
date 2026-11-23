import { Button } from "@components/Button";
import type { Channel, Message, RenderModalProps } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { snippet } from "@userplugins/eMention";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import { useFixedTimer } from "@utils/react";
import definePlugin from "@utils/types";
import { Alerts, Menu, Modal, moment, openModal, showToast, TextInput, useState } from "@webpack/common";

interface Task {
    messageId: string;
    jump: string;
    title: string;
    due: string;
    done: boolean;
}

export const tasks = createLocalList<Task>("EGorev");
const logger = new Logger("EGorev");
const FILTERS = { all: "Açık işler", today: "Bugün", overdue: "Gecikenler", done: "Tamamlananlar" } as const;
type Filter = keyof typeof FILTERS;

function TaskEditor({ task, ...props }: RenderModalProps & { task: Task; }) {
    const [title, setTitle] = useState(task.title);
    const [due, setDue] = useState(task.due);
    const [saving, setSaving] = useState(false);
    const valid = title.trim() && (!due || moment(due, "YYYY-MM-DD", true).isValid());

    async function save() {
        if (!valid || saving) return;
        setSaving(true);
        try {
            await tasks.update(items => [{ ...task, title: title.trim(), due }, ...items.filter(item => item.messageId !== task.messageId)]);
            props.onClose();
        } catch (error) {
            logger.warn("Görev kaydedilemedi.", error);
            setSaving(false);
            showToast({ text: "Görev kaydedilemedi.", variant: "critical" });
        }
    }

    return (
        <Modal {...props} title="Görev" actions={[
            { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
            { text: "Kaydet", variant: "primary", onClick: save, disabled: !valid || saving }
        ]}>
            <form className="vc-einbox-work-row" onSubmit={event => { event.preventDefault(); void save(); }}>
                <label htmlFor="vc-egorev-title">Başlık</label>
                <TextInput id="vc-egorev-title" autoFocus value={title} maxLength={160} onChange={setTitle} />
                <label htmlFor="vc-egorev-due">Son tarih (isteğe bağlı)</label>
                <TextInput id="vc-egorev-due" value={due} onChange={setDue} placeholder="Örneğin 2026-12-01" maxLength={10} />
            </form>
        </Modal>
    );
}

function edit(task: Task) {
    openModal(props => <TaskEditor {...props} task={task} />);
}

export function TasksView() {
    const items = tasks.useList(s => s.items);
    const [filter, setFilter] = useState<Filter>("all");
    useConcealKey();
    useFixedTimer({ interval: 60_000 });
    const today = moment().format("YYYY-MM-DD");
    const visible = items.filter(task => {
        if (isHiddenTarget(task)) return false;
        if (filter === "done") return task.done;
        if (task.done) return false;
        if (filter === "today") return task.due === today;
        return filter === "all" || Boolean(task.due && task.due < today);
    }).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));

    return (
        <WorkPane title="Görevler" icon="✓" color="#278369" count={visible.length} empty="Bu görünümde görev yok. Bir mesaja sağ tıklayarak görev ekleyebilirsin."
            controls={(Object.keys(FILTERS) as Filter[]).map(key => (
                <Button key={key} size="small" variant={key === filter ? "primary" : "secondary"} aria-pressed={key === filter} onClick={() => setFilter(key)}>{FILTERS[key]}</Button>
            ))}>
            {visible.map(task => (
                <WorkRow key={task.messageId} title={task.title} meta={task.due ? `Son tarih: ${moment(task.due).format("D MMM YYYY")}` : undefined} actions={<>
                    <Button size="small" onClick={() => jumpTo(task.jump)}>Mesaja git</Button>
                    <Button size="small" variant="secondary" onClick={() => edit(task)}>Düzenle</Button>
                    <Button size="small" variant="secondary" onClick={() => tasks.update(list => list.map(item => item.messageId === task.messageId ? { ...item, done: !item.done } : item))}>{task.done ? "Yeniden aç" : "Tamamla"}</Button>
                    <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                        title: "Görev silinsin mi?",
                        body: task.title,
                        confirmText: "Sil",
                        cancelText: "Vazgeç",
                        onConfirm: () => tasks.update(list => list.filter(item => item.messageId !== task.messageId))
                    })}>Sil</Button>
                </>} />
            ))}
        </WorkPane>
    );
}

export default definePlugin({
    name: "EGorev",
    description: "Mesajları son tarihli görevlere dönüştürür ve EInbox'ta açık, geciken ve tamamlanan işleri gösterir.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Chat"],
    dependencies: ["EInbox"],
    contextMenus: {
        message(children, { message, channel }: { message: Message; channel: Channel; }) {
            children.push(<Menu.MenuItem id="vc-egorev" label="Yapılacak işe dönüştür" action={async () => {
                await tasks.load();
                const existing = tasks.useList.getState().items.find(task => task.messageId === message.id);
                edit(existing ?? {
                    messageId: message.id,
                    jump: `/channels/${channel.guild_id ?? "@me"}/${channel.id}/${message.id}`,
                    title: message.content ? snippet(message.content) : "Mesajı incele",
                    due: "",
                    done: false
                });
            }} />);
        }
    },
    start: () => tasks.load().catch(error => logger.warn("Görevler yüklenemedi.", error))
});
