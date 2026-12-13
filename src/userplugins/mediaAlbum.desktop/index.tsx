import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { Alerts, showToast, TextInput, useEffect, useRef, useState, zustandCreate } from "@webpack/common";

import { type Album, hoveredMedia, type MediaItem, SAVED_ALBUM } from "./media";

const native = () => EwogNative.pluginHelpers.MediaAlbum as PluginNative<typeof import("./native")>;

const settings = definePluginSettings({
    activeAlbum: { type: OptionType.STRING, default: SAVED_ALBUM, description: "Target album for newly saved media.", hidden: true }
});

const useGallery = proxyLazy(() => zustandCreate(() => ({ revision: 0 })));
const refresh = () => useGallery.setState(state => ({ revision: state.revision + 1 }));

function failure(text: string) {
    showToast({ text, variant: "critical" });
}

function displayAlbumName(album: Album, lang: "en" | "tr") {
    if (album.id === SAVED_ALBUM && (album.name === "Kaydedilenler" || album.name === "Saved")) {
        return t("Saved", "Kaydedilenler", lang);
    }
    return album.name;
}

function showInFolder(albumId: string, itemId?: string) {
    void native().revealMedia(albumId, itemId).then(result => {
        if (!result.success) failure(result.error);
    }).catch(() => failure(t("Could not show file in folder.", "Dosya klasörde gösterilemedi.")));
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
        showToast({ text: t(`Saved to ${result.data}.`, `${result.data} albümüne kaydedildi.`), variant: "success" });
        return true;
    } catch {
        failure(t("Could not save media.", "Medya kaydedilemedi."));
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
        showToast({ text: t(`Saved to ${result.data}.`, `${result.data} albümüne kaydedildi.`), variant: "success" });
    }).catch(() => failure(t("Could not save media.", "Medya kaydedilemedi."))).finally(() => { saving = false; });
}

function MoveFile({ album, albums, item, onClose }: { album: Album; albums: Album[]; item: MediaItem; onClose(): void; }) {
    const lang = useEwogLanguage();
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
                showToast({ text: t(`Moved to ${result.data}.`, `${result.data} albümüne taşındı.`, lang), variant: "success" });
                onClose();
            } catch {
                setError(t("Could not move file.", "Dosya taşınamadı.", lang));
            } finally {
                setPending(false);
            }
        }}>
            <label>
                {t("Destination album", "Hedef albüm", lang)}
                <select value={targetId} disabled={pending} onChange={event => {
                    setTargetId(event.target.value);
                    setPassword("");
                    setError("");
                }}>
                    {targets.map(entry => <option key={entry.id} value={entry.id}>{displayAlbumName(entry, lang)}{entry.locked ? " 🔒" : ""}</option>)}
                </select>
            </label>
            {target?.locked && (
                <TextInput
                    type="password"
                    value={password}
                    onChange={setPassword}
                    maxLength={128}
                    placeholder={t("Destination album password", "Hedef albümün şifresi", lang)}
                    aria-label={t("Destination album password", "Hedef albümün şifresi", lang)}
                />
            )}
            {album.protected && target && !target.protected && (
                <small>{t("The file will be stored unencrypted in the destination album.", "Dosya hedef albümde şifresiz saklanacak.", lang)}</small>
            )}
            <div className="vc-emedya-bar">
                <Button type="submit" size="small" disabled={!target || pending || Boolean(target.locked && password.length < 8)}>
                    {pending ? t("Moving…", "Taşınıyor…", lang) : t("Move", "Taşı", lang)}
                </Button>
                <Button type="button" variant="secondary" size="small" disabled={pending} onClick={onClose}>
                    {t("Cancel", "Vazgeç", lang)}
                </Button>
            </div>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

function MediaPreview({ album, albums, item }: { album: Album; albums: Album[]; item: MediaItem; }) {
    const lang = useEwogLanguage();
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
            if (active) setError(t("Could not open file.", "Dosya açılamadı."));
        });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [albumId, item.id, item.type]);

    function previewError() {
        setError(t("This file could not be previewed inside Ewog.", "Bu dosya Ewog içinde açılamadı.", lang));
    }

    return (
        <div className="vc-emedya-preview">
            <div className="vc-emedya-stage" ref={stage}>
                {error ? <p role="status">{error}</p> : !url ? <p role="status">{t("Opening file…", "Dosya açılıyor…", lang)}</p> : video
                    ? <video src={url} controls playsInline preload="metadata" aria-label={item.name} onError={previewError} />
                    : <img src={url} alt={item.name} onError={previewError} />}
            </div>
            <div className="vc-emedya-bar">
                <span>{item.name}</span>
                {url && !error && <Button size="small" variant="secondary" onClick={() => {
                    void stage.current?.requestFullscreen().catch(() => failure(t("Could not enter fullscreen.", "Tam ekran açılamadı.", lang)));
                }}>{t("Fullscreen", "Tam ekran", lang)}</Button>}
                <Button size="small" variant="secondary" onClick={() => showInFolder(albumId, item.id)}>{t("Show in folder", "Klasörde göster", lang)}</Button>
                <Button size="small" variant="secondary" disabled={moving || albums.length < 2} onClick={() => setMoving(true)}>{t("Move to album", "Albüm değiştir", lang)}</Button>
                <Button size="small" variant="dangerSecondary" disabled={moving} onClick={() => Alerts.show({
                    title: t("Delete file from album?", "Dosya albümden silinsin mi?", lang),
                    body: t(`${item.name} will be permanently deleted from the local album.`, `${item.name} yerel albümden kalıcı olarak silinecek.`, lang),
                    confirmText: t("Delete", "Sil", lang),
                    cancelText: t("Cancel", "Vazgeç", lang),
                    onConfirm: async () => {
                        try {
                            const result = await native().deleteMedia(albumId, item.id);
                            refresh();
                            if (!result.success) return failure(result.error);
                            showToast({ text: t("File deleted from album.", "Dosya albümden silindi.", lang), variant: "success" });
                        } catch {
                            failure(t("Could not delete file.", "Dosya silinemedi.", lang));
                        }
                    }
                })}>{t("Delete file", "Dosyayı sil", lang)}</Button>
            </div>
            {moving && <MoveFile album={album} albums={albums} item={item} onClose={() => setMoving(false)} />}
        </div>
    );
}

function AlbumContents({ album, albums, revision }: { album: Album; albums: Album[]; revision: number; }) {
    const lang = useEwogLanguage();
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
            if (active) setError(t("Could not open album.", "Albüm açılamadı."));
        });
        return () => { active = false; };
    }, [album.id, revision]);

    const item = items?.find(entry => entry.id === selected) ?? items?.[0];
    if (error) return <p className="vc-emedya-empty" role="status">{error}</p>;
    if (!item) {
        return (
            <p className="vc-emedya-empty" role="status">
                {items
                    ? t("This album is empty. Hover over media and press Ctrl+X to save.", "Bu albüm boş. Medyanın üzerindeyken Ctrl+X ile kaydet.", lang)
                    : t("Opening album…", "Albüm açılıyor…", lang)}
            </p>
        );
    }
    return (
        <div className="vc-emedya-content">
            <nav className="vc-emedya-list" aria-label={t("Files in album", "Albümdeki dosyalar", lang)}>
                {items?.map(entry => (
                    <Button key={entry.id} variant="secondary" size="small" aria-pressed={entry.id === item.id} onClick={() => setSelected(entry.id)}>
                        <span className="vc-emedya-type">{entry.type.startsWith("video/") ? t("Video", "Video", lang) : t("Photo", "Fotoğraf", lang)}</span>
                        {entry.name}
                    </Button>
                ))}
            </nav>
            <MediaPreview key={item.id} album={album} albums={albums} item={item} />
        </div>
    );
}

function AlbumPassword({ album }: { album: Album; }) {
    const lang = useEwogLanguage();
    const [password, setPassword] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const albumName = displayAlbumName(album, lang);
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
                setError(t("Could not unlock album.", "Albüm açılamadı.", lang));
            } finally {
                setPending(false);
            }
        }}>
            <strong>{t(`${albumName} is locked`, `${albumName} kilitli`, lang)}</strong>
            <TextInput type="password" value={password} onChange={setPassword} placeholder={t("Album password", "Albüm şifresi", lang)} aria-label={t("Album password", "Albüm şifresi", lang)} />
            <Button type="submit" size="small" disabled={password.length < 8 || pending}>{t("Unlock", "Kilidi aç", lang)}</Button>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

function AlbumEditor({ album, onCancel }: { album?: Album; onCancel(): void; }) {
    const lang = useEwogLanguage();
    const [name, setName] = useState("");
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const albumName = album ? displayAlbumName(album, lang) : "";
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
                    showToast({ text: t("Album encrypted and locked.", "Albüm şifrelendi ve kilitlendi.", lang), variant: "success" });
                } else {
                    const result = await native().createAlbum(name, password);
                    if (!result.success) return setError(result.error);
                    settings.store.activeAlbum = result.data;
                }
                refresh();
                onCancel();
            } catch {
                setError(album ? t("Could not encrypt album.", "Albüm şifrelenemedi.", lang) : t("Could not create album.", "Albüm oluşturulamadı.", lang));
            } finally {
                setPending(false);
            }
        }}>
            <strong>{album ? t(`Encrypt ${albumName}`, `${albumName} albümünü şifrele`, lang) : t("New album", "Yeni albüm", lang)}</strong>
            {!album && <TextInput value={name} onChange={setName} maxLength={80} placeholder={t("Album name", "Albüm adı", lang)} aria-label={t("Album name", "Albüm adı", lang)} />}
            <TextInput
                type="password"
                value={password}
                onChange={setPassword}
                maxLength={128}
                placeholder={album ? t("Password (min 8 characters)", "Şifre (en az 8 karakter)", lang) : t("Password (optional, min 8 characters)", "Şifre (isteğe bağlı, en az 8 karakter)", lang)}
                aria-label={t("Album password", "Albüm şifresi", lang)}
            />
            {password && (
                <TextInput
                    type="password"
                    value={confirmation}
                    onChange={setConfirmation}
                    maxLength={128}
                    placeholder={t("Confirm password", "Şifreyi doğrula", lang)}
                    aria-label={t("Confirm password", "Şifreyi doğrula", lang)}
                />
            )}
            <div className="vc-emedya-bar">
                <Button type="submit" size="small" disabled={(album ? password.length < 8 : !name.trim()) || !!password && (password.length < 8 || password !== confirmation) || pending}>
                    {pending
                        ? t("Working…", "İşleniyor…", lang)
                        : album
                            ? t("Encrypt & lock", "Şifrele ve kilitle", lang)
                            : t("Create", "Oluştur", lang)}
                </Button>
                <Button type="button" variant="secondary" size="small" disabled={pending} onClick={onCancel}>{t("Cancel", "Vazgeç", lang)}</Button>
            </div>
            {error && <span role="alert">{error}</span>}
        </form>
    );
}

export function MediaAlbumView() {
    const lang = useEwogLanguage();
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
            if (active) setError(t("Could not read album folder.", "Albüm klasörü okunamadı."));
        });
        return () => { active = false; };
    }, [revision]);
    const album = albums.find(entry => entry.id === activeAlbum);
    const editingProtection = protecting === album?.id && album && !album.protected;

    return (
        <div className="vc-emedya">
            <PaneHeader
                title={t("Media Albums", "Medya albümleri", lang)}
                icon="▧"
                color="#7064b2"
                subtitle={t("Hover over any photo or video and press Ctrl+X to save", "Fotoğraf veya videonun üzerindeyken Ctrl+X ile kaydet", lang)}
            >
                <Button size="small" onClick={() => { setProtecting(undefined); setCreating(true); }} disabled={creating || Boolean(editingProtection)}>
                    {t("New album", "Yeni albüm", lang)}
                </Button>
            </PaneHeader>
            {creating && <AlbumEditor onCancel={() => setCreating(false)} />}
            <div className="vc-emedya-bar">
                <label>
                    {t("Active album", "Kayıt albümü", lang)}
                    <select value={activeAlbum} disabled={Boolean(editingProtection)} onChange={event => {
                        setProtecting(undefined);
                        settings.store.activeAlbum = event.target.value;
                    }}>
                        {albums.map(entry => <option key={entry.id} value={entry.id}>{displayAlbumName(entry, lang)}{entry.locked ? " 🔒" : ""}</option>)}
                    </select>
                </label>
                {album && !album.locked && <>
                    <Button size="small" variant="secondary" disabled={Boolean(editingProtection)} onClick={() => showInFolder(album.id)}>{t("Open folder", "Klasörü aç", lang)}</Button>
                    {!album.protected && <Button size="small" variant="secondary" disabled={creating || Boolean(editingProtection)} onClick={() => setProtecting(album.id)}>{t("Encrypt album", "Albümü şifrele", lang)}</Button>}
                    {album.protected && <Button size="small" variant="secondary" onClick={() => {
                        setAlbums(items => items.map(entry => entry.id === album.id ? { ...entry, locked: true } : entry));
                        void native().setUnlocked(album.id, null).then(result => {
                            if (!result.success) failure(result.error);
                        }).catch(() => failure(t("Could not lock album.", "Albüm kilitlenemedi.", lang))).finally(refresh);
                    }}>{t("Lock album", "Albümü kilitle", lang)}</Button>}
                </>}
            </div>
            {editingProtection ? <AlbumEditor key={album.id} album={album} onCancel={() => setProtecting(undefined)} /> :
            error ? <p className="vc-emedya-empty" role="status">{error}</p> : album ? album.locked
                ? <AlbumPassword key={album.id} album={album} />
                : <AlbumContents key={album.id} album={album} albums={albums} revision={revision} />
                : <p className="vc-emedya-empty" role="status">{albums.length ? t("Select a destination album.", "Kayıt albümünü seç.", lang) : t("Loading albums…", "Albümler açılıyor…", lang)}</p>}
        </div>
    );
}

export default definePlugin({
    name: "MediaAlbum",
    description: "Saves photos and videos to local albums with Ctrl+X, with password-encrypted albums and media previews in ReportsHub.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Privacy"],
    dependencies: ["ReportsHub"],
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
        void native().lockAll().catch(() => failure(t("Could not lock albums.", "Albümler kilitlenemedi.")));
    }
});

function leaveWindow(event: PointerEvent) {
    if (!event.relatedTarget) clearPointer();
}
