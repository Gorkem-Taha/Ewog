import { type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { HeaderBarButton } from "@api/HeaderBar";
import { Button } from "@components/Button";
import { FolderIcon } from "@components/Icons";
import type { Channel, Guild, RenderModalProps, User } from "@ewog/discord-types";
import { setWorkspaceLayouts } from "@ewogplugins/channelTabs/util/tabs";
import { WorkPane, WorkRow } from "@userplugins/eInbox/WorkPane";
import { isLocked, useConcealKey } from "@userplugins/eLock/state";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { Alerts, ChannelStore, Menu, Modal, openModal, showToast, TextInput, UserStore, useState, useStateFromStores } from "@webpack/common";

import { activateSpace, activeSpace, belongsTo, loadWorkspaceLayout, logger, openPin, pinKey, pinLabel, saveWorkspaceLayout, spaces, toggleWorkspacePin, visiblePin, type Workspace, type WorkspacePin } from "./state";

function failed(error: unknown) {
    logger.warn("Çalışma alanı güncellenemedi.", error);
    showToast({ text: "Çalışma alanı güncellenemedi.", variant: "critical" });
}

function useAccountSpaces() {
    const ownerId = useStateFromStores([UserStore], () => UserStore.getCurrentUser()?.id);
    const records = spaces.useList(state => state.items);
    useConcealKey();
    return records.filter(space => space.ownerId === ownerId);
}

function WorkspaceEditor({ existing, ...props }: RenderModalProps & { existing?: Workspace; }) {
    const [name, setName] = useState(existing?.name ?? "");
    const [copyCurrent, setCopyCurrent] = useState(true);
    const [saving, setSaving] = useState(false);
    const title = name.trim();

    async function save() {
        const ownerId = UserStore.getCurrentUser()?.id;
        if (!ownerId || saving || !title || (existing && existing.ownerId !== ownerId)) return;
        setSaving(true);
        try {
            if (existing) {
                await spaces.update(items => items.map(item =>
                    item.id === existing.id && item.ownerId === ownerId ? { ...item, name: title } : item));
            } else if (!await activateSpace(ownerId, crypto.randomUUID(), { name: title, copyCurrent })) {
                showToast({ text: "Çalışma alanı şu anda değiştirilemiyor.", variant: "critical" });
                return;
            }
            props.onClose();
        } catch (error) {
            failed(error);
        } finally {
            setSaving(false);
        }
    }

    return (
        <Modal {...props} title={existing ? "Çalışma alanını yeniden adlandır" : "Yeni çalışma alanı"} actions={[
            { text: "Vazgeç", variant: "secondary", disabled: saving, onClick: props.onClose },
            { text: existing ? "Kaydet" : "Oluştur", variant: "primary", disabled: !title || saving, onClick: save }
        ]}>
            <form className="vc-einbox-work-row" onSubmit={event => { event.preventDefault(); void save(); }}>
                <TextInput autoFocus value={name} onChange={setName} maxLength={64} placeholder="Örneğin Oyun veya İş" aria-label="Çalışma alanı adı" />
                {!existing && <label>
                    <input type="checkbox" checked={copyCurrent} onChange={event => setCopyCurrent(event.target.checked)} />
                    Açık sekmeleri ve sabitleri kopyala
                </label>}
            </form>
        </Modal>
    );
}

function editSpace(existing?: Workspace) {
    openModal(props => <WorkspaceEditor {...props} existing={existing} />);
}

async function selectSpace(space: Workspace, onSelected?: () => void) {
    try {
        if (isLocked() || !await activateSpace(space.ownerId, space.id)) return;
        showToast({ text: `${space.name} çalışma alanı açıldı.`, variant: "success" });
        onSelected?.();
    } catch (error) {
        failed(error);
    }
}

function WorkspaceRow({ space, manage, onOpen }: { space: Workspace; manage?: boolean; onOpen?(): void; }) {
    const pins = space.pins.filter(visiblePin);
    const tabs = space.layout.tabs.filter(visiblePin).length;
    return (
        <WorkRow title={space.name} meta={`${space.active ? "Etkin · " : ""}${tabs} sekme · ${pins.length} sabit`} actions={<>
            {!space.active && <Button size="small" onClick={() => void selectSpace(space, onOpen)}>Geç</Button>}
            {manage && <Button size="small" variant="secondary" onClick={() => editSpace(space)}>Adını değiştir</Button>}
            {manage && !space.active && <Button size="small" variant="dangerSecondary" onClick={() => Alerts.show({
                title: "Çalışma alanı silinsin mi?",
                body: `${space.name} alanının sekme düzeni ve kısayolları silinecek.`,
                confirmText: "Sil",
                cancelText: "Vazgeç",
                onConfirm: () => void spaces.update(items => items.filter(item =>
                    item.id !== space.id || item.ownerId !== UserStore.getCurrentUser()?.id || item.active)).catch(failed)
            })}>Sil</Button>}
        </>}>
            {!!pins.length && <div className="vc-einbox-work-actions">
                {pins.map(pin => {
                    const label = pinLabel(pin);
                    return <div key={pinKey(pin)} className="vc-einbox-work-actions">
                        <Button size="small" variant="secondary" onClick={() => {
                            if (isLocked() || !visiblePin(pin)) return;
                            if (space.active) {
                                onOpen?.();
                                openPin(pin);
                            } else void selectSpace(space, () => {
                                onOpen?.();
                                openPin(pin);
                            });
                        }}>{label}</Button>
                        {manage && <Button size="small" variant="none" aria-label={`${label} sabitini kaldır`} onClick={() =>
                            void toggleWorkspacePin(space.ownerId, space.id, pin).catch(failed)}>×</Button>}
                    </div>;
                })}
            </div>}
        </WorkRow>
    );
}

export function WorkspacesView() {
    const records = useAccountSpaces();
    return (
        <WorkPane title="Çalışma alanları" icon="▣" color="#4d769e" count={records.length} empty="İlk çalışma alanını oluştur. Sekmelerini kopyalayabilir ya da boş bir alanla başlayabilirsin." controls={<>
            <Button size="small" onClick={() => editSpace()}>Yeni çalışma alanı</Button>
            <small>Bir DM’ye, kanala veya sunucuya sağ tıklayarak etkin alana sabitle. Sonraki alana geçmek için Alt+Shift+W.</small>
        </>}>
            {records.map(space => <WorkspaceRow key={space.id} space={space} manage />)}
        </WorkPane>
    );
}

function WorkspacePicker(props: RenderModalProps) {
    const records = useAccountSpaces();
    return (
        <Modal {...props} title="Çalışma alanları" actions={[
            { text: "Yeni çalışma alanı", variant: "primary", onClick: () => { props.onClose(); editSpace(); } },
            { text: "Kapat", variant: "secondary", onClick: props.onClose }
        ]}>
            {records.length
                ? records.map(space => <WorkspaceRow key={space.id} space={space} onOpen={props.onClose} />)
                : <p>Henüz çalışma alanı oluşturulmadı.</p>}
        </Modal>
    );
}

function openPicker() {
    if (!isLocked()) openModal(props => <WorkspacePicker {...props} />);
}

function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
        !event.altKey || !event.shiftKey || event.code !== "KeyW" || isLocked()) return;
    const ownerId = UserStore.getCurrentUser()?.id;
    if (!ownerId) return;
    event.preventDefault();
    void spaces.load().then(() => {
        const records = belongsTo(ownerId);
        if (records.length < 2) return openPicker();
        const current = records.findIndex(space => space.active);
        return selectSpace(records[(current + 1) % records.length]);
    }).catch(failed);
}

function pinMenu(children: Parameters<NavContextMenuPatchCallback>[0], pin: WorkspacePin) {
    const ownerId = UserStore.getCurrentUser()?.id;
    const active = ownerId && activeSpace(ownerId);
    if (!active || isLocked() || !visiblePin(pin)) return;
    const checked = active.pins.some(item => pinKey(item) === pinKey(pin));
    children.push(<Menu.MenuCheckboxItem id="vc-ewog-workspace-pin" checked={checked} label="Etkin çalışma alanına sabitle" action={() =>
        void toggleWorkspacePin(active.ownerId, active.id, pin).catch(failed)} />);
}

const channelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (channel) pinMenu(children, { channelId: channel.id, guildId: channel.guild_id ?? "@me" });
};

export default definePlugin({
    name: "ECalismaAlanlari",
    description: "DM, kanal ve sunucu kısayolları ile açık sohbet sekmelerini hesap bazında çalışma alanlarına ayırır.",
    authors: [EwogDevs.OWog],
    tags: ["Utility", "Chat"],
    enabledByDefault: true,
    dependencies: ["EInbox", "ChannelTabs", "HeaderBarAPI"],
    headerBarButton: {
        icon: FolderIcon,
        render: () => <HeaderBarButton icon={FolderIcon} tooltip="Çalışma alanları" onClick={openPicker} />
    },
    contextMenus: {
        "channel-context": channelMenu,
        "gdm-context": channelMenu,
        "user-context"(children, { user, channel }: { user?: User; channel?: Channel; }) {
            const channelId = channel?.isDM() ? channel.id : user && ChannelStore.getDMFromUserId(user.id);
            if (channelId) pinMenu(children, { guildId: "@me", channelId });
        },
        "guild-context"(children, { guild }: { guild?: Guild; }) {
            if (guild) pinMenu(children, { guildId: guild.id });
        }
    },
    start() {
        setWorkspaceLayouts({ load: loadWorkspaceLayout, save: saveWorkspaceLayout });
        window.addEventListener("keydown", shortcut);
        void spaces.load().catch(failed);
    },
    stop() {
        setWorkspaceLayouts(undefined);
        window.removeEventListener("keydown", shortcut);
    }
});
