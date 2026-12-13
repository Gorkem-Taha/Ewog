import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RenderModalProps } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/reportsHub/localList";
import { WorkRow, WorkSearch } from "@userplugins/reportsHub/WorkPane";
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
const logger = new Logger("MessageTemplates");
const FIELDS = /\{\{\s*([^{}\n]+?)\s*\}\}/g;

function TemplateEditor({ template, ...props }: RenderModalProps & { template?: Template; }) {
    const lang = useEwogLanguage();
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
            logger.warn("Could not save template.", error);
            showToast({ text: t("Could not save template.", "Şablon kaydedilemedi.", lang), variant: "critical" });
            setSaving(false);
        }
    }

    return (
        <Modal {...props} title={template ? t("Edit template", "Şablonu düzenle", lang) : t("New template", "Yeni şablon", lang)} actions={[
            { text: t("Cancel", "Vazgeç", lang), variant: "secondary", onClick: props.onClose },
            { text: t("Save", "Kaydet", lang), variant: "primary", disabled: !valid || saving, onClick: save }
        ]}>
            <div className="vc-einbox-work-row">
                <label htmlFor="vc-esablon-name">{t("Template name", "Şablon adı", lang)}</label>
                <TextInput id="vc-esablon-name" autoFocus value={title} maxLength={80} onChange={setTitle} />
                <label htmlFor="vc-esablon-body">{t("Message", "Mesaj", lang)}</label>
                <TextArea
                    id="vc-esablon-body"
                    value={body}
                    rows={6}
                    maxLength={4000}
                    onChange={setBody}
                    placeholder={t("Device: {{device}}", "Cihaz: {{cihaz}}", lang)}
                />
                <small>{t("Wrap fillable fields in double curly braces, such as {{version}}.", "Doldurulacak alanları çift süslü parantezle yaz. Örneğin {{sürüm}}.", lang)}</small>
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
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const items = templates.useList(s => s.items);
    const [query, setQuery] = useState("");
    const [template, setTemplate] = useState<Template | undefined>();
    const [values, setValues] = useState<Record<string, string>>({});
    const shown = items.filter(item => item.title.toLocaleLowerCase(locale).includes(query.toLocaleLowerCase(locale).trim()));
    const fields = [...new Set(Array.from(template?.body.matchAll(FIELDS) ?? [], match => match[1].trim()).filter(Boolean))];
    const preview = template && fill(template.body, values);

    function insert() {
        if (!preview?.trim()) return;
        if (SelectedChannelStore.getChannelId() !== channelId) {
            showToast({
                text: t("Chat changed. Reopen the template picker in the target channel.", "Sohbet değişti. Şablonu kullanmak istediğin sohbetten tekrar aç.", lang),
                variant: "critical"
            });
            props.onClose();
            return;
        }
        props.onClose();
        requestAnimationFrame(() => {
            if (SelectedChannelStore.getChannelId() === channelId) insertTextIntoChatInputBox(preview);
        });
    }

    return (
        <Modal {...props} title={template?.title ?? t("Message templates", "Mesaj şablonları", lang)} actions={template ? [
            { text: t("Back", "Geri", lang), variant: "secondary", onClick: () => setTemplate(undefined) },
            { text: t("Insert into draft", "Taslağa ekle", lang), variant: "primary", disabled: fields.some(key => !Object.hasOwn(values, key) || !values[key].trim()) || !preview?.trim(), onClick: insert }
        ] : [
            { text: t("Close", "Kapat", lang), variant: "secondary", onClick: props.onClose },
            { text: t("New template", "Yeni şablon", lang), variant: "primary", onClick: () => { props.onClose(); edit(); } }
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
                <WorkSearch value={query} onChange={setQuery} placeholder={t("Search templates", "Şablon ara", lang)} />
                <div className="vc-einbox-work-list">
                    {shown.length ? shown.map(item => (
                        <Button key={item.id} variant="secondary" onClick={() => { setValues({}); setTemplate(item); }}>{item.title}</Button>
                    )) : <p>{items.length ? t("No templates match your search.", "Aramana uyan şablon yok.", lang) : t("You have not added any templates yet.", "Henüz şablon eklemedin.", lang)}</p>}
                </div>
            </>}
        </Modal>
    );
}

function SettingsPanel() {
    const lang = useEwogLanguage();
    const items = templates.useList(s => s.items);
    return (
        <div className="vc-einbox-work-list">
            <Button onClick={() => edit()}>{t("New template", "Yeni şablon", lang)}</Button>
            {items.map(template => (
                <WorkRow key={template.id} title={template.title} actions={<>
                    <Button size="small" variant="secondary" onClick={() => edit(template)}>{t("Edit", "Düzenle", lang)}</Button>
                    <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                        title: t("Delete template?", "Şablon silinsin mi?", lang),
                        body: template.title,
                        confirmText: t("Delete", "Sil", lang),
                        cancelText: t("Cancel", "Vazgeç", lang),
                        onConfirm: () => templates.update(entries => entries.filter(entry => entry.id !== template.id))
                    })}>{t("Delete", "Sil", lang)}</Button>
                </>} />
            ))}
        </div>
    );
}

function Icon() {
    return <span aria-hidden>{"{ }"}</span>;
}

const TemplateButton = ErrorBoundary.wrap(({ channel }: Parameters<ChatBarButtonFactory>[0]) => {
    const lang = useEwogLanguage();
    return (
        <ChatBarButton tooltip={t("Message templates", "Mesaj şablonları", lang)} onClick={() => openModal(props => <Picker {...props} channelId={channel.id} />)}>
            <Icon />
        </ChatBarButton>
    );
}, { noop: true });

export default definePlugin({
    name: "MessageTemplates",
    description: "Stores reusable message templates with fillable placeholders and inserts them into the chat draft.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    chatBarButton: { icon: Icon, render: props => props.isMainChat ? <TemplateButton {...props} /> : null },
    settingsAboutComponent: SettingsPanel,
    start: () => templates.load().catch(error => logger.warn("Could not load templates.", error))
});
