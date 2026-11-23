import { Button } from "@components/Button";
import type { RenderModalProps } from "@ewog/discord-types";
import { createLocalList } from "@userplugins/eInbox/localList";
import { jumpTo } from "@userplugins/eInbox/store";
import { WorkPane, WorkRow, WorkSearch } from "@userplugins/eInbox/WorkPane";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { type SentFile, useArchive } from "@userplugins/eMetadata/store";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Alerts, Modal, moment, openModal, showToast, TextInput, useState } from "@webpack/common";

interface VersionEntry {
    fileId: string;
    group: string;
    version: number;
}

export const versions = createLocalList<VersionEntry>("EDosyaTakip");
const logger = new Logger("EDosyaTakip");

const normalizeGroup = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("tr");
const hidden = (file: SentFile) => isHiddenTarget({ ...file, userId: file.recipientId });

function VersionEditor({ file, entry, ...props }: RenderModalProps & { file: SentFile; entry?: VersionEntry; }) {
    const [group, setGroup] = useState(entry?.group ?? "");
    const [versionText, setVersion] = useState(entry?.version.toString() ?? "1");
    const [saving, setSaving] = useState(false);
    const all = versions.useList(s => s.items);
    const archive = useArchive(s => s.files);
    useConcealKey();
    const version = Number(versionText);
    const valid = group.trim() && /^\d+$/.test(versionText) && version > 0 && Number.isSafeInteger(version);
    const visibleIds = new Set(archive.filter(item => !hidden(item)).map(item => item.id));
    const names = [...new Map(all.filter(item => visibleIds.has(item.fileId))
        .map(item => [normalizeGroup(item.group), item.group])).values()].sort((a, b) => a.localeCompare(b, "tr"));

    async function save() {
        if (!valid || saving || hidden(file)) return;
        setSaving(true);
        try {
            await versions.update(items => [
                { fileId: file.id, group: group.trim().replace(/\s+/g, " "), version },
                ...items.filter(item => item.fileId !== file.id)
            ]);
            props.onClose();
        } catch (error) {
            logger.warn("Dosya sürümü kaydedilemedi.", error);
            showToast({ text: "Dosya sürümü kaydedilemedi.", variant: "critical" });
            setSaving(false);
        }
    }

    return (
        <Modal {...props} title="Dosya sürümünü kaydet" subtitle={file.name} actions={[
            { text: "Vazgeç", variant: "secondary", onClick: props.onClose },
            { text: "Kaydet", variant: "primary", disabled: !valid || saving, onClick: save }
        ]}>
            <form className="vc-einbox-work-row" onSubmit={event => { event.preventDefault(); void save(); }}>
                <label htmlFor="vc-edosyatakip-group">Dosya grubu</label>
                <TextInput id="vc-edosyatakip-group" autoFocus value={group} onChange={setGroup} placeholder="Örneğin teklif dosyası" maxLength={100} />
                {names.length ? <div className="vc-einbox-work-actions">
                    {names.map(name => <Button key={name} type="button" size="small" variant="secondary" onClick={() => setGroup(name)}>{name}</Button>)}
                </div> : null}
                <label htmlFor="vc-edosyatakip-version">Sürüm numarası</label>
                <TextInput id="vc-edosyatakip-version" value={versionText} onChange={setVersion} inputMode="numeric" maxLength={9} />
            </form>
        </Modal>
    );
}

export async function editFileVersion(file: SentFile) {
    await versions.load();
    if (hidden(file)) return;
    const entry = versions.useList.getState().items.find(item => item.fileId === file.id);
    openModal(props => <VersionEditor {...props} file={file} entry={entry} />);
}

export function FileVersionsView() {
    const all = versions.useList(s => s.items);
    const archive = useArchive(s => s.files);
    const [query, setQuery] = useState("");
    useConcealKey();
    const files = new Map(archive.filter(file => !hidden(file)).map(file => [file.id, file]));
    const matching = (data: string) => data.toLocaleLowerCase("tr").includes(query.trim().toLocaleLowerCase("tr"));
    const groups = new Map<string, { file: SentFile; entry: VersionEntry; }[]>();
    for (const entry of all) {
        const file = files.get(entry.fileId);
        if (!file) continue;
        const key = normalizeGroup(entry.group);
        const group = groups.get(key) ?? [];
        group.push({ entry, file });
        groups.set(key, group);
    }
    const visible = [...groups].map(([key, entries]) => ({
        key,
        entries: entries.sort((a, b) => b.entry.version - a.entry.version || b.file.time - a.file.time)
    })).filter(({ entries }) => entries.some(({ file, entry }) => matching(`${entry.group} ${file.name} ${file.place}`)))
        .sort((a, b) => a.key.localeCompare(b.key, "tr"));

    return (
        <WorkPane title="Dosya sürümleri" icon="▤" color="#b06b2d" count={visible.length}
            controls={<WorkSearch value={query} onChange={setQuery} placeholder="Grup, dosya veya alıcı ara" />}
            empty="Dosya grubu bulunamadı. Gönderilen Dosyalar görünümünden bir dosyaya sürüm ekleyebilirsin.">
            {visible.map(({ key, entries }) => (
                <section key={key} aria-label={entries[0].entry.group}>
                    <h3>{entries[0].entry.group} · Son sürüm {entries[0].entry.version}</h3>
                    {entries.map(({ file, entry }) => (
                        <WorkRow key={file.id} title={`Sürüm ${entry.version} · ${file.name}`}
                            meta={`${file.place} · ${moment(file.time).format("D MMM YYYY HH:mm")}`}
                            actions={<>
                                <Button size="small" onClick={() => jumpTo(`/channels/${file.guildId ?? "@me"}/${file.channelId}/${file.messageId}`)}>Mesaja git</Button>
                                <Button size="small" variant="secondary" onClick={() => editFileVersion(file)}>Düzenle</Button>
                                <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                                    title: "Sürüm kaydı kaldırılsın mı?",
                                    body: file.name,
                                    confirmText: "Kaldır",
                                    cancelText: "Vazgeç",
                                    onConfirm: () => versions.update(items => items.filter(item => item.fileId !== file.id))
                                })}>Kaldır</Button>
                            </>} />
                    ))}
                </section>
            ))}
        </WorkPane>
    );
}

export default definePlugin({
    name: "EDosyaTakip",
    description: "Gönderdiğin dosyaları sürümlere ayırır ve her sürümün kime gönderildiğini EInbox'ta gösterir.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["EInbox", "EMetadata"],
    start: () => versions.load().catch(error => logger.warn("Dosya sürümleri yüklenemedi.", error))
});
