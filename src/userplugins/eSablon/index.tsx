import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RenderModalProps } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { EwogDevs } from "@utils/constants";
import { insertTextIntoChatInputBox } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Alerts, Modal, openModal, SelectedChannelStore, showToast, TextArea, TextInput, useState } from "@webpack/common";

interface Template {
    id: string;
    title: string;
    body: string;
}

export const templates = createLocalList<Template>("ESablon");
const logger = new Logger("ESablon");
const FIELDS = /\{\{\s*([^{}\n]+?)\s*\}\}/g;

function TemplateEditor({ template, ...props }: RenderModalProps & { template?: Template; }) {
    const [title, setTitle] = useState(template?.title ?? "");
    const [body, setBody] = useState(template?.body ?? "");
    const [saving, setSaving] = useState(false);
    const valid = Boolean(title.trim() && body.trim());

    async function save() {
        if (!valid || saving) return;
        setSaving(true);
        const id = template?.id ?? crypto.randomUUID();
        try {
            await templates.update(items => [{ id, title: title.trim(), body }, ...items.filter(item => item.id !== id)]);
            props.onClose();
        } catch (error) {
            logger.warn("Şablon kaydedilemedi.", error);
            showToast({ text: "Şablon kaydedilemedi.", variant: "critical" });
            setSaving(false);
        }
    }

    return (
        <Modal {...props} title={template ? "Şablonu düzenle" : "Yeni şablon"} actions={[
            { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
            { text: "Kaydet", variant: "primary", disabled: !valid || saving, onClick: save }
        ]}>
            <div className="vc-einbox-work-row">
                <label htmlFor="vc-esablon-name">Şablon adı</label>
                <TextInput id="vc-esablon-name" autoFocus value={title} maxLength={80} onChange={setTitle} />
                <label htmlFor="vc-esablon-body">Mesaj</label>
                <TextArea id="vc-esablon-body" value={body} rows={6} maxLength={4000} onChange={setBody} placeholder="Cihaz: {{cihaz}}" />
                <small>Doldurulacak alanları çift süslü parantezle yaz. Örneğin {"{{sürüm}}"}.</small>
            </div>
        </Modal>
    );
}

function edit(template?: Template) {
    openModal(props => <TemplateEditor {...props} template={template} />);
}

function fill(body: string, fields: Record<string, string>) {
    return body.replace(FIELDS, (token, key: string) => {
        const field = key.trim();
        return !field ? token : Object.hasOwn(fields, field) ? fields[field] : "";
    });
}

function Picker({ channelId, ...props }: RenderModalProps & { channelId: string; }) {
    const items = templates.useList(s => s.items);
    const [query, setQuery] = useState("");
    const [template, setTemplate] = useState<Template | undefined>();
    const [values, setValues] = useState<Record<string, string>>({});
    const shown = items.filter(item => item.title.toLocaleLowerCase("tr").includes(query.toLocaleLowerCase("tr").trim()));
    const fields = [...new Set(Array.from(template?.body.matchAll(FIELDS) ?? [], match => match[1].trim()).filter(Boolean))];
    const preview = template && fill(template.body, values);

    function insert() {
        if (!preview?.trim()) return;
        if (SelectedChannelStore.getChannelId() !== channelId) {
            showToast({ text: "Sohbet değişti. Şablonu kullanmak istediğin sohbetten tekrar aç.", variant: "critical" });
            props.onClose();
            return;
        }
        props.onClose();
        requestAnimationFrame(() => {
            if (SelectedChannelStore.getChannelId() === channelId) insertTextIntoChatInputBox(preview);
        });
    }

    return (
        <Modal {...props} title={template?.title ?? "Mesaj şablonları"} actions={template ? [
            { text: "Geri", variant: "secondary", onClick: () => setTemplate(undefined) },
            { text: "Taslağa ekle", variant: "primary", disabled: fields.some(key => !Object.hasOwn(values, key) || !values[key].trim()) || !preview?.trim(), onClick: insert }
        ] : [
            { text: "Kapat", variant: "secondary", onClick: props.onClose },
            { text: "Yeni şablon", variant: "primary", onClick: () => { props.onClose(); edit(); } }
        ]}>
            {template ? <div className="vc-einbox-work-row">
                {fields.map((key, i) => (
                    <div key={key}>
                        <label htmlFor={`vc-esablon-field-${i}`}>{key}</label>
                        <TextInput id={`vc-esablon-field-${i}`} value={Object.hasOwn(values, key) ? values[key] : ""} onChange={value => setValues({ ...values, [key]: value })} />
                    </div>
                ))}
                <p>{preview}</p>
            </div> : <>
                <WorkSearch value={query} onChange={setQuery} placeholder="Şablon ara" />
                <div className="vc-einbox-work-list">
                    {shown.length ? shown.map(item => (
                        <Button key={item.id} variant="secondary" onClick={() => { setValues({}); setTemplate(item); }}>{item.title}</Button>
                    )) : <p>{items.length ? "Aramana uyan şablon yok." : "Henüz şablon eklemedin."}</p>}
                </div>
            </>}
        </Modal>
    );
}

function SettingsPanel() {
    const items = templates.useList(s => s.items);
    return (
        <div className="vc-einbox-work-list">
            <Button onClick={() => edit()}>Yeni şablon</Button>
            {items.map(template => (
                <WorkRow key={template.id} title={template.title} actions={<>
                    <Button size="small" variant="secondary" onClick={() => edit(template)}>Düzenle</Button>
                    <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                        title: "Şablon silinsin mi?",
                        body: template.title,
                        confirmText: "Sil",
                        cancelText: "Vazgeç",
                        onConfirm: () => templates.update(entries => entries.filter(entry => entry.id !== template.id))
                    })}>Sil</Button>
                </>} />
            ))}
        </div>
    );
}

function Icon() {
    return <span aria-hidden>{"{ }"}</span>;
}

const TemplateButton = ErrorBoundary.wrap(({ channel }: Parameters<ChatBarButtonFactory>[0]) => (
    <ChatBarButton tooltip="Mesaj şablonları" onClick={() => openModal(props => <Picker {...props} channelId={channel.id} />)}>
        <Icon />
    </ChatBarButton>
), { noop: true });

export default definePlugin({
    name: "ESablon",
    description: "Doldurulabilir mesaj şablonlarını saklar ve seçtiğin şablonu sohbet taslağına ekler.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    chatBarButton: { icon: Icon, render: props => props.isMainChat ? <TemplateButton {...props} /> : null },
    settingsAboutComponent: SettingsPanel,
    start: () => templates.load().catch(error => logger.warn("Şablonlar yüklenemedi.", error))
});
