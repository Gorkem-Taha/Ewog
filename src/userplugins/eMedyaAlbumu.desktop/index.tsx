import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { Alerts, showToast, TextInput, useEffect, useRef, useState, zustandCreate } from "@webpack/common";

import { type Album, hoveredMedia, type MediaItem, SAVED_ALBUM } from "./media";

const native = () => EwogNative.pluginHelpers.EMedyaAlbumu as PluginNative<typeof import("./native")>;

const settings = definePluginSettings({
    activeAlbum: { type: OptionType.STRING, default: SAVED_ALBUM, description: "Yeni medyanın kaydedileceği albüm.", hidden: true }
});

const useGallery = proxyLazy(() => zustandCreate(() => ({ revision: 0 })));
const refresh = () => useGallery.setState(state => ({ revision: state.revision + 1 }));

function failure(text: string) {
    showToast({ text, variant: "critical" });
}

function showInFolder(albumId: string, itemId?: string) {
    void native().revealMedia(albumId, itemId).then(result => {
        if (!result.success) failure(result.error);
    }).catch(() => failure("Dosya klasörde gösterilemedi."));
}

let hasPointer = false;
let pointerX = 0;
let pointerY = 0;
let saving = false;

function updatePointer(event: PointerEvent) {
    hasPointer = true;
    pointerX = event.clientX;
    pointerY = event.clientY;
}

function clearPointer() {
    hasPointer = false;
}

export async function saveUrlToAlbum(url: string, albumId?: string): Promise<boolean> {
    if (saving) return false;
    saving = true;
    try {
        const result = await native().saveMedia(albumId ?? settings.store.activeAlbum, url);
        if (!result.success) {
            failure(result.error);
            return false;
        }
        refresh();
        showToast({ text: `${result.data} albümüne kaydedildi.`, variant: "success" });
        return true;
    } catch {
        failure("Medya kaydedilemedi.");
        return false;
    } finally {
        saving = false;
    }
}

function saveShortcut(event: KeyboardEvent) {
    if (!hasPointer || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.code !== "KeyX" || event.isComposing) return;
    const active = document.activeElement;
    if (window.getSelection()?.type === "Range" ||
        ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.selectionStart !== active.selectionEnd)) return;
    const url = hoveredMedia(document.elementFromPoint(pointerX, pointerY));
    if (!url) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || saving) return;
    saving = true;
    void native().saveMedia(settings.store.activeAlbum, url.href).then(result => {
        if (!result.success) return failure(result.error);
        refresh();
        showToast({ text: `${result.data} albümüne kaydedildi.`, variant: "success" });
    }).catch(() => failure("Medya kaydedilemedi.")).finally(() => { saving = false; });
}

function MoveFile({ album, albums, item, onClose }: { album: Album; albums: Album[]; item: MediaItem; onClose(): void; }) {
    const targets = albums.filter(entry => entry.id !== album.id);
    const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
    const [password, setPassword] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const target = targets.find(entry => entry.id === targetId);
    return (
        <form className="vc-emedya-form" onSubmit={async event => {
            event.preventDefault();
            if (!target || pending) return;
            setPending(true);
            try {
                const result = await native().moveMedia(album.id, target.id, item.id, password);
                refresh();
                if (!result.success) return setError(result.error);
                showToast({ text: `${result.data} albümüne taşındı.`, variant: "success" });
                onClose();
            } catch {
                setError("Dosya taşınamadı.");
            } finally {
                setPending(false);
            }
        }}>
            <label>
                Hedef albüm
                <select value={targetId} disabled={pending} onChange={event => {
                    setTargetId(event.target.value);
                    setPassword("");
                    setError("");
                }}>
                    {targets.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{entry.locked ? " 🔒" : ""}</option>)}
                </select>
            </label>
            {target?.locked && <TextInput type="password" value={password} onChange={setPassword} maxLength={128} placeholder="Hedef albümün şifresi" aria-label="Hedef albümün şifresi" />}
            {album.protected && target && !target.protected && <small>Dosya hedef albümde şifresiz saklanacak.</small>}
            <div className="vc-emedya-bar">
                <Button type="submit" size="small" disabled={!target || pending || Boolean(target.locked && password.length < 8)}>{pending ? "Taşınıyor…" : "Taşı"}</Button>
                <Button type="button" variant="secondary" size="small" disabled={pending} onClick={onClose}>Vazgeç</Button>
            </div>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

function MediaPreview({ album, albums, item }: { album: Album; albums: Album[]; item: MediaItem; }) {
    const albumId = album.id;
    const [url, setUrl] = useState("");
    const [error, setError] = useState("");
    const [moving, setMoving] = useState(false);
    const stage = useRef<HTMLDivElement>(null);
    const video = item.type.startsWith("video/");
    useEffect(() => {
        let active = true;
        let objectUrl = "";
        void native().readMedia(albumId, item.id).then(result => {
            if (!active) return;
            if (!result.success) return setError(result.error);
            objectUrl = URL.createObjectURL(new Blob([new Uint8Array(result.data)], { type: item.type }));
            setUrl(objectUrl);
        }).catch(() => {
            if (active) setError("Dosya açılamadı.");
        });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [albumId, item.id, item.type]);

    function previewError() {
        setError("Bu dosya Ewog içinde açılamadı.");
    }

    return (
        <div className="vc-emedya-preview">
            <div className="vc-emedya-stage" ref={stage}>
                {error ? <p role="status">{error}</p> : !url ? <p role="status">Dosya açılıyor…</p> : video
                    ? <video src={url} controls playsInline preload="metadata" aria-label={item.name} onError={previewError} />
                    : <img src={url} alt={item.name} onError={previewError} />}
            </div>
            <div className="vc-emedya-bar">
                <span>{item.name}</span>
                {url && !error && <Button size="small" variant="secondary" onClick={() => {
                    void stage.current?.requestFullscreen().catch(() => failure("Tam ekran açılamadı."));
                }}>Tam ekran</Button>}
                <Button size="small" variant="secondary" onClick={() => showInFolder(albumId, item.id)}>Klasörde göster</Button>
                <Button size="small" variant="secondary" disabled={moving || albums.length < 2} onClick={() => setMoving(true)}>Albüm değiştir</Button>
                <Button size="small" variant="dangerSecondary" disabled={moving} onClick={() => Alerts.show({
                    title: "Dosya albümden silinsin mi?",
                    body: `${item.name} yerel albümden kalıcı olarak silinecek.`,
                    confirmText: "Sil",
                    cancelText: "Vazgeç",
                    onConfirm: async () => {
                        try {
                            const result = await native().deleteMedia(albumId, item.id);
                            refresh();
                            if (!result.success) return failure(result.error);
                            showToast({ text: "Dosya albümden silindi.", variant: "success" });
                        } catch {
                            failure("Dosya silinemedi.");
                        }
                    }
                })}>Dosyayı sil</Button>
            </div>
            {moving && <MoveFile album={album} albums={albums} item={item} onClose={() => setMoving(false)} />}
        </div>
    );
}

function AlbumContents({ album, albums, revision }: { album: Album; albums: Album[]; revision: number; }) {
    const [items, setItems] = useState<MediaItem[]>();
    const [selected, setSelected] = useState<string>();
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        void native().listMedia(album.id).then(result => {
            if (!active) return;
            if (result.success) {
                setItems(result.data);
                setError("");
            } else setError(result.error);
        }).catch(() => {
            if (active) setError("Albüm açılamadı.");
        });
        return () => { active = false; };
    }, [album.id, revision]);

    const item = items?.find(entry => entry.id === selected) ?? items?.[0];
    if (error) return <p className="vc-emedya-empty" role="status">{error}</p>;
    if (!item) return <p className="vc-emedya-empty" role="status">{items ? "Bu albüm boş. Medyanın üzerindeyken Ctrl+X ile kaydet." : "Albüm açılıyor…"}</p>;
    return (
        <div className="vc-emedya-content">
            <nav className="vc-emedya-list" aria-label="Albümdeki dosyalar">
                {items?.map(entry => (
                    <Button key={entry.id} variant="secondary" size="small" aria-pressed={entry.id === item.id} onClick={() => setSelected(entry.id)}>
                        <span className="vc-emedya-type">{entry.type.startsWith("video/") ? "Video" : "Fotoğraf"}</span>
                        {entry.name}
                    </Button>
                ))}
            </nav>
            <MediaPreview key={item.id} album={album} albums={albums} item={item} />
        </div>
    );
}

function AlbumPassword({ album }: { album: Album; }) {
    const [password, setPassword] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    return (
        <form className="vc-emedya-form" onSubmit={async event => {
            event.preventDefault();
            if (pending) return;
            setPending(true);
            try {
                const result = await native().setUnlocked(album.id, password);
                if (result.success) refresh();
                else setError(result.error);
            } catch {
                setError("Albüm açılamadı.");
            } finally {
                setPending(false);
            }
        }}>
            <strong>{album.name} kilitli</strong>
            <TextInput type="password" value={password} onChange={setPassword} placeholder="Albüm şifresi" aria-label="Albüm şifresi" />
            <Button type="submit" size="small" disabled={password.length < 8 || pending}>Kilidi aç</Button>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

function AlbumEditor({ album, onCancel }: { album?: Album; onCancel(): void; }) {
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    return (
        <form className="vc-emedya-form" onSubmit={async event => {
            event.preventDefault();
            if (pending || (album ? password.length < 8 : !name.trim()) || (password && (password.length < 8 || password !== confirmation))) return;
            setPending(true);
            try {
                if (album) {
                    const result = await native().protectAlbum(album.id, password);
                    if (!result.success) {
                        refresh();
                        failure(result.error);
                        setError(result.error);
                        return;
                    }
                    showToast({ text: "Albüm şifrelendi ve kilitlendi.", variant: "success" });
                } else {
                    const result = await native().createAlbum(name, password);
                    if (!result.success) return setError(result.error);
                    settings.store.activeAlbum = result.data;
                }
                refresh();
                onCancel();
            } catch {
                setError(album ? "Albüm şifrelenemedi." : "Albüm oluşturulamadı.");
            } finally {
                setPending(false);
            }
        }}>
            <strong>{album ? `${album.name} albümünü şifrele` : "Yeni albüm"}</strong>
            {!album && <TextInput value={name} onChange={setName} maxLength={80} placeholder="Albüm adı" aria-label="Albüm adı" />}
            <TextInput type="password" value={password} onChange={setPassword} maxLength={128} placeholder={album ? "Şifre (en az 8 karakter)" : "Şifre (isteğe bağlı, en az 8 karakter)"} aria-label="Albüm şifresi" />
            {password && <TextInput type="password" value={confirmation} onChange={setConfirmation} maxLength={128} placeholder="Şifreyi doğrula" aria-label="Şifreyi doğrula" />}
            <div className="vc-emedya-bar">
                <Button type="submit" size="small" disabled={(album ? password.length < 8 : !name.trim()) || !!password && (password.length < 8 || password !== confirmation) || pending}>{pending ? "İşleniyor…" : album ? "Şifrele ve kilitle" : "Oluştur"}</Button>
                <Button type="button" variant="secondary" size="small" disabled={pending} onClick={onCancel}>Vazgeç</Button>
            </div>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

export function MediaAlbumView() {
    const revision = useGallery(state => state.revision);
    const { activeAlbum } = settings.use(["activeAlbum"]);
    const [albums, setAlbums] = useState<Album[]>([]);
    const [creating, setCreating] = useState(false);
    const [protecting, setProtecting] = useState<string>();
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        void native().listAlbums().then(result => {
            if (!active) return;
            if (result.success) {
                setAlbums(result.data);
                setError("");
            } else setError(result.error);
        }).catch(() => {
            if (active) setError("Albüm klasörü okunamadı.");
        });
        return () => { active = false; };
    }, [revision]);
    const album = albums.find(entry => entry.id === activeAlbum);
    const editingProtection = protecting === album?.id && album && !album.protected;

    return (
        <div className="vc-emedya">
            <PaneHeader title="Medya albümleri" icon="▧" color="#7064b2" subtitle="Fotoğraf veya videonun üzerindeyken Ctrl+X ile kaydet">
                <Button size="small" onClick={() => { setProtecting(undefined); setCreating(true); }} disabled={creating || Boolean(editingProtection)}>Yeni albüm</Button>
            </PaneHeader>
            {creating && <AlbumEditor onCancel={() => setCreating(false)} />}
            <div className="vc-emedya-bar">
                <label>
                    Kayıt albümü
                    <select value={activeAlbum} disabled={Boolean(editingProtection)} onChange={event => {
                        setProtecting(undefined);
                        settings.store.activeAlbum = event.target.value;
                    }}>
                        {albums.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{entry.locked ? " 🔒" : ""}</option>)}
                    </select>
                </label>
                {album && !album.locked && <>
                    <Button size="small" variant="secondary" disabled={Boolean(editingProtection)} onClick={() => showInFolder(album.id)}>Klasörü aç</Button>
                    {!album.protected && <Button size="small" variant="secondary" disabled={creating || Boolean(editingProtection)} onClick={() => setProtecting(album.id)}>Albümü şifrele</Button>}
                    {album.protected && <Button size="small" variant="secondary" onClick={() => {
                        setAlbums(items => items.map(entry => entry.id === album.id ? { ...entry, locked: true } : entry));
                        void native().setUnlocked(album.id, null).then(result => {
                            if (!result.success) failure(result.error);
                        }).catch(() => failure("Albüm kilitlenemedi.")).finally(refresh);
                    }}>Albümü kilitle</Button>}
                </>}
            </div>
            {editingProtection ? <AlbumEditor key={album.id} album={album} onCancel={() => setProtecting(undefined)} /> :
            error ? <p className="vc-emedya-empty" role="status">{error}</p> : album ? album.locked
                ? <AlbumPassword key={album.id} album={album} />
                : <AlbumContents key={album.id} album={album} albums={albums} revision={revision} />
                : <p className="vc-emedya-empty" role="status">{albums.length ? "Kayıt albümünü seç." : "Albümler açılıyor…"}</p>}
        </div>
    );
}

export default definePlugin({
    name: "EMedyaAlbumu",
    description: "Ctrl+X ile fotoğraf ve videoları yerel albümlere kaydeder. Şifreli albümleri ve medya önizlemesini Ewog Raporları’na ekler.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Privacy"],
    dependencies: ["EInbox"],
    enabledByDefault: true,
    settings,
    start() {
        document.addEventListener("pointermove", updatePointer, { passive: true });
        document.addEventListener("pointerout", leaveWindow);
        window.addEventListener("blur", clearPointer);
        window.addEventListener("keydown", saveShortcut, true);
    },
    stop() {
        document.removeEventListener("pointermove", updatePointer);
        document.removeEventListener("pointerout", leaveWindow);
        window.removeEventListener("blur", clearPointer);
        window.removeEventListener("keydown", saveShortcut, true);
        clearPointer();
        void native().lockAll().catch(() => failure("Albümler kilitlenemedi."));
    }
});

function leaveWindow(event: PointerEvent) {
    if (!event.relatedTarget) clearPointer();
}
