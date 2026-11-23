import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { showToast, TextInput, useEffect, useRef, useState, zustandCreate } from "@webpack/common";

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

let pointer: { x: number; y: number; } | undefined;
let saving = false;

function updatePointer(event: PointerEvent) {
    pointer = { x: event.clientX, y: event.clientY };
}

function clearPointer() {
    pointer = undefined;
}

function saveShortcut(event: KeyboardEvent) {
    if (!pointer || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.code !== "KeyX" || event.isComposing) return;
    const active = document.activeElement;
    if (window.getSelection()?.type === "Range" ||
        ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.selectionStart !== active.selectionEnd)) return;
    const url = hoveredMedia(document.elementFromPoint(pointer.x, pointer.y));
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

function MediaPreview({ albumId, item }: { albumId: string; item: MediaItem; }) {
    const [url, setUrl] = useState("");
    const [error, setError] = useState("");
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
            </div>
        </div>
    );
}

function AlbumContents({ album, revision }: { album: Album; revision: number; }) {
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
            <MediaPreview key={item.id} albumId={album.id} item={item} />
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

function NewAlbum({ onCancel }: { onCancel(): void; }) {
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    return (
        <form className="vc-emedya-form" onSubmit={async event => {
            event.preventDefault();
            if (pending || !name.trim() || (password && (password.length < 8 || password !== confirmation))) return;
            setPending(true);
            try {
                const result = await native().createAlbum(name, password);
                if (!result.success) return setError(result.error);
                settings.store.activeAlbum = result.data;
                refresh();
                onCancel();
            } catch {
                setError("Albüm oluşturulamadı.");
            } finally {
                setPending(false);
            }
        }}>
            <strong>Yeni albüm</strong>
            <TextInput value={name} onChange={setName} maxLength={80} placeholder="Albüm adı" aria-label="Albüm adı" />
            <TextInput type="password" value={password} onChange={setPassword} maxLength={128} placeholder="Şifre (isteğe bağlı, en az 8 karakter)" aria-label="Albüm şifresi (isteğe bağlı)" />
            {password && <TextInput type="password" value={confirmation} onChange={setConfirmation} maxLength={128} placeholder="Şifreyi doğrula" aria-label="Şifreyi doğrula" />}
            <div className="vc-emedya-bar">
                <Button type="submit" size="small" disabled={!name.trim() || !!password && (password.length < 8 || password !== confirmation) || pending}>Oluştur</Button>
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

    return (
        <div className="vc-emedya">
            <PaneHeader title="Medya albümleri" icon="▧" color="#7064b2" subtitle="Fotoğraf veya videonun üzerindeyken Ctrl+X ile kaydet">
                <Button size="small" onClick={() => setCreating(true)} disabled={creating}>Yeni albüm</Button>
            </PaneHeader>
            {creating && <NewAlbum onCancel={() => setCreating(false)} />}
            <div className="vc-emedya-bar">
                <label>
                    Kayıt albümü
                    <select value={activeAlbum} onChange={event => { settings.store.activeAlbum = event.target.value; }}>
                        {albums.map(entry => <option key={entry.id} value={entry.id}>{entry.name}{entry.locked ? " 🔒" : ""}</option>)}
                    </select>
                </label>
                {album && !album.locked && <>
                    <Button size="small" variant="secondary" onClick={() => showInFolder(album.id)}>Klasörü aç</Button>
                    {album.protected && <Button size="small" variant="secondary" onClick={() => {
                        setAlbums(items => items.map(entry => entry.id === album.id ? { ...entry, locked: true } : entry));
                        void native().setUnlocked(album.id, null).then(result => {
                            if (!result.success) failure(result.error);
                        }).catch(() => failure("Albüm kilitlenemedi.")).finally(refresh);
                    }}>Albümü kilitle</Button>}
                </>}
            </div>
            {error ? <p className="vc-emedya-empty" role="status">{error}</p> : album ? album.locked
                ? <AlbumPassword key={album.id} album={album} />
                : <AlbumContents key={album.id} album={album} revision={revision} />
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
