import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { updateMessage } from "@api/MessageUpdater";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, CloudUpload, Message, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { cleanUpload } from "@userplugins/eMetadata";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { sendMessage } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { useAwaiter } from "@utils/react";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";
import { saveFile } from "@utils/web";
import { Alerts, ChannelStore, FluxDispatcher, Menu, showToast, useEffect, UserStore, useState } from "@webpack/common";

import { acceptPeer, decryptFileFrom, decryptFrom, ENCRYPTED_FILE_EXT, encryptFileFor, encryptFor, forgetPeer, isProtocolText, KEY_PREFIX, keyMessage, loadKeys, markRevealedMessage, MSG_PREFIX, myPublicKey, parseKeyMessage, resetIdentity, safetyCode, useE2E } from "./crypto";

const cl = classNameFactory("vc-eencrypt-");
const Native = EwogNative.pluginHelpers.EEncrypt as PluginNative<typeof import("./native")>;
const AUTO_LOAD_BYTES = 8 * 1024 * 1024;
const logger = new Logger("EEncrypt");

const settings = definePluginSettings({
    off: {
        type: OptionType.CUSTOM,
        description: "Şifrelemenin kapatıldığı DM'ler.",
        default: [] as string[]
    }
});

const MAX_LENGTH = 2000;
const MAX_DECRYPTED_CACHE = 2000;
const OFF_KEY: ["off"] = ["off"];
const decrypted = new Map<string, string>();
const encryptedUploads = new WeakMap<CloudUpload, File>();
let loadingKeys: Promise<void> | undefined;

function rememberDecrypted(id: string, plain: string) {
    if (decrypted.size >= MAX_DECRYPTED_CACHE && !decrypted.has(id)) {
        const oldest = decrypted.keys().next().value;
        if (oldest !== undefined) decrypted.delete(oldest);
    }
    decrypted.set(id, plain);
}

function ensureKeys() {
    return loadingKeys ??= loadKeys().catch(error => {
        loadingKeys = undefined;
        throw error;
    });
}

function peerOf(channelId: string | undefined) {
    const channel = channelId ? ChannelStore.getChannel(channelId) : undefined;
    return channel?.type === ChannelType.DM ? channel.getRecipientId() : undefined;
}

async function encryptMessage(channelId: string, message: { content: string; }) {
    const peer = peerOf(channelId);
    if (!peer || settings.store.off.includes(channelId) || !message.content.trim()) return;

    try {
        await ensureKeys();
        if (!useE2E.getState().peers[peer]) return;
        const encrypted = await encryptFor(peer, message.content);
        if (!encrypted) throw new Error("Şifreli metin oluşturulamadı.");
        if (encrypted.length > MAX_LENGTH) {
            showToast({ text: "Şifrelenmiş mesaj Discord'un sınırını aşıyor. Mesajı kısaltıp tekrar dene.", variant: "critical" });
            return { cancel: true };
        }
        message.content = encrypted;
    } catch (error) {
        logger.warn("Mesaj şifrelenemedi.", error);
        showToast({ text: "Mesaj şifrelenemedi. İşlem iptal edildi.", variant: "critical" });
        return { cancel: true };
    }
}

async function startSession(channelId: string) {
    const key = await myPublicKey();
    await sendMessage(channelId, { content: keyMessage(key) });
    showToast({ text: "Şifreli sohbet isteği gönderildi. Karşı taraf kabul edince mesajlar şifrelenir.", variant: "success" });
}

interface RawMessage {
    id: string;
    channel_id: string;
    content?: string;
    author?: { id: string; };
}

async function reveal(message: RawMessage) {
    const { content, id, channel_id } = message;
    if (!content?.startsWith(MSG_PREFIX)) return;
    const peer = peerOf(channel_id);
    if (!peer) return;

    const cached = decrypted.get(id);
    const plain = cached ?? await decryptFrom(peer, content);
    if (plain === undefined) return;
    rememberDecrypted(id, plain);
    markRevealedMessage(id);
    updateMessage(channel_id, id, { content: plain });
}

const revealAll = (messages: RawMessage[]) => {
    for (const m of messages) {
        if (m.content?.startsWith(MSG_PREFIX)) void reveal(m).catch(e => logger.warn("Mesaj çözülemedi.", e));
    }
};

function KeyCard({ message }: { message: Message; }) {
    const peers = useE2E(s => s.peers);
    const key = parseKeyMessage(message.content) ?? "";
    const me = UserStore.getCurrentUser().id;
    const peerId = message.author.id === me ? peerOf(message.channel_id) : message.author.id;
    const peer = peerId ? peers[peerId] : undefined;
    const theirKey = message.author.id === me ? peer?.publicKey : key;
    const [code] = useAwaiter(() => theirKey ? safetyCode(theirKey) : Promise.resolve(""), { fallbackValue: "", deps: [theirKey] });

    if (message.author.id === me) {
        return (
            <div className={cl("card")}>
                🔑 Şifreli sohbet isteği gönderdin. {peer ? <>Şifreleme etkin. Güvenlik kodu: <b>{code}</b></> : "Karşı taraf kabul edince mesajlar şifrelenmeye başlar."}
            </div>
        );
    }

    if (peer?.publicKey === key) {
        return <div className={cl("card", "ok")}>✅ Şifreli sohbet etkin. Güvenlik kodu: <b>{code}</b> · Bu kodu karşı tarafla başka bir yoldan karşılaştırırsan araya kimsenin girmediğinden emin olursun.</div>;
    }

    const accept = async () => {
        if (!peerId) return;
        await acceptPeer(peerId, key);
        await startSession(message.channel_id);
    };

    return (
        <div className={cl("card", "pending")}>
            <div>🔑 <b>{message.author.globalName ?? message.author.username}</b> seninle uçtan uca şifreli sohbet etmek istiyor.{peer ? " Daha önce kabul ettiğin anahtardan farklı, değişmiş olabilir." : ""}</div>
            <div className={cl("code")}>Güvenlik kodu: <b>{code}</b></div>
            <div className={cl("buttons")}>
                <Button size="small" onClick={() => void accept()}>Kabul et ve anahtarımı gönder</Button>
            </div>
        </div>
    );
}

interface AttachmentLike {
    id: string;
    filename: string;
    size: number;
    url: string;
}

function EncryptedAttachment({ attachment, peerId }: { attachment: AttachmentLike; peerId: string; }) {
    const [file, setFile] = useState<{ file: File; url: string; }>();
    const [state, setState] = useState<"idle" | "loading" | "error">("idle");

    const load = async () => {
        setState("loading");
        const res = await Native.fetchAttachment(attachment.url);
        const decryptedFile = res.success && res.data ? await decryptFileFrom(peerId, new Uint8Array(res.data)) : undefined;
        if (!decryptedFile) return setState("error");
        setFile({ file: decryptedFile, url: URL.createObjectURL(decryptedFile) });
        setState("idle");
    };

    useEffect(() => {
        if (attachment.size <= AUTO_LOAD_BYTES) void load();
    }, [attachment.id]);
    useEffect(() => () => {
        if (file) URL.revokeObjectURL(file.url);
    }, [file]);

    if (!file) {
        return (
            <div className={cl("file")}>
                🔒 Şifreli ek
                {state === "loading" ? " çözülüyor…" : state === "error" ? " çözülemedi." : <Button size="small" variant="secondary" onClick={() => void load()}>Çöz ve göster</Button>}
            </div>
        );
    }

    const { type, name } = file.file;
    return (
        <div className={cl("file")}>
            {type.startsWith("image/") ? <img className={cl("media")} src={file.url} alt={name} /> : null}
            {type.startsWith("video/") ? <video className={cl("media")} src={file.url} controls /> : null}
            {type.startsWith("audio/") ? <audio src={file.url} controls /> : null}
            <div className={cl("file-row")}>
                <span>🔒 {name}</span>
                <Button size="small" variant="secondary" onClick={() => saveFile(file.file)}>Kaydet</Button>
            </div>
        </div>
    );
}

const Accessory = ErrorBoundary.wrap(({ message }: { message: Message; }) => {
    const peerId = peerOf(message.channel_id);
    const hasPeer = useE2E(s => Boolean(peerId && s.peers[peerId]));
    const encryptedFiles = hasPeer && message.attachments.length ? message.attachments.filter(a => a.filename.endsWith(ENCRYPTED_FILE_EXT)) : undefined;

    const text = message.content.startsWith(KEY_PREFIX)
        ? <KeyCard message={message} />
        : decrypted.has(message.id)
            ? <div className={cl("badge")}>🔒 Uçtan uca şifreli</div>
            : message.content.startsWith(MSG_PREFIX)
                ? <div className={cl("badge", "locked")}>🔒 Bu mesaj şifreli. Okumak için bu kişiyle EEncrypt anahtarı değiştirmen gerekiyor.</div>
                : null;

    if (!text && !encryptedFiles?.length) return null;
    return (
        <>
            {text}
            {peerId && encryptedFiles ? encryptedFiles.map(a => <EncryptedAttachment key={a.id} attachment={a} peerId={peerId} />) : null}
        </>
    );
}, { noop: true });

const LockButton: ChatBarButtonFactory = ({ channel, isMainChat }) => {
    const peers = useE2E(s => s.peers);
    const { off } = settings.use(OFF_KEY);
    const peer = peerOf(channel.id);
    if (!isMainChat || !peer) return null;

    const established = Boolean(peers[peer]);
    const on = established && !off.includes(channel.id);

    return (
        <ChatBarButton
            tooltip={!established ? "Şifreli sohbet başlat" : on ? "Şifreleme açık (kapatmak için tıkla)" : "Şifreleme kapalı (açmak için tıkla)"}
            onClick={() => {
                if (!established) void startSession(channel.id);
                else settings.store.off = on ? [...off, channel.id] : off.filter(id => id !== channel.id);
            }}
        >
            <span className={cl("icon", { on })}>{on ? "🔒" : "🔓"}</span>
        </ChatBarButton>
    );
};

const userMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dmId = channel?.isDM() ? channel.id : user && ChannelStore.getDMFromUserId(user.id);
    if (!dmId || !user) return;
    const established = Boolean(useE2E.getState().peers[user.id]);
    children.push(
        <Menu.MenuItem
            id="vc-eencrypt"
            label={established ? "Şifreli sohbeti sıfırla" : "Şifreli sohbet başlat"}
            action={() => established
                ? Alerts.show({
                    title: "Şifreli sohbet sıfırlansın mı?",
                    body: "Bu kişinin anahtarı silinir. Eski şifreli mesajlar artık çözülemez.",
                    confirmText: "Sıfırla",
                    cancelText: "Vazgeç",
                    onConfirm: () => forgetPeer(user.id)
                })
                : startSession(dmId)}
        />
    );
};

function notificationInterceptor(action: { type: string; body?: string; }) {
    if (action.type === "NOTIFICATION_CREATE" && action.body && isProtocolText(action.body)) {
        action.body = action.body.startsWith(MSG_PREFIX) ? "🔒 Şifreli mesaj" : "🔑 Şifreli sohbet isteği";
    }
    return false;
}

function SettingsPanel() {
    return (
        <div className={cl("panel")}>
            <div>EEncrypt, Ewog kullanan biriyle DM'de uçtan uca şifreli mesajlaşmanı sağlar. Kişiye sağ tıklayıp "Şifreli sohbet başlat" de ya da DM'deki kilit düğmesini kullan. Karşı taraf kabul edince mesajlarınız Discord'da şifreli metin olarak saklanır ve yalnızca siz okursunuz.</div>
            <div className={cl("muted")}>Metin ve dosya içeriği şifrelenir. Tepkiler ve kimin kime ne zaman yazdığı Discord’da görünür. Telefondan ya da başka bir cihazdan şifreli mesajları okuyamazsın. Anahtarın yalnızca bu cihazda saklanır.</div>
            <Button
                variant="dangerSecondary"
                size="small"
                onClick={() => Alerts.show({
                    title: "Anahtarın sıfırlansın mı?",
                    body: "Kendi anahtarın ve kabul ettiğin bütün anahtarlar silinir. Eski şifreli mesajlar artık çözülemez.",
                    confirmText: "Sıfırla",
                    cancelText: "Vazgeç",
                    onConfirm: resetIdentity
                })}
            >
                Anahtarımı sıfırla
            </Button>
        </div>
    );
}

export default definePlugin({
    name: "EEncrypt",
    description: "Ewog kullanan biriyle DM'de uçtan uca şifreli mesajlaşma. Mesajlar Discord'da şifreli metin olarak durur, yalnızca ikiniz okursunuz.",
    tags: ["Privacy", "Chat"],
    authors: [EwogDevs.OWog],
    settings,
    settingsAboutComponent: SettingsPanel,

    contextMenus: {
        "user-context": userMenu
    },

    chatBarButton: {
        icon: () => <span>🔒</span>,
        render: LockButton
    },

    renderMessageAccessory: props => <Accessory message={props.message} />,

    patches: [
        {
            find: "async uploadFiles(",
            replacement: {
                match: /async uploadFiles\((\i)\){/,
                replace: "$&await $self.encryptUploads($1);"
            }
        }
    ],

    async encryptUploads(uploads: CloudUpload[]) {
        const staged: { upload: CloudUpload; source: File; file: File; }[] = [];
        try {
            for (const upload of uploads) {
                const peer = peerOf(upload.channelId);
                if (!peer || settings.store.off.includes(upload.channelId)) continue;
                await ensureKeys();
                if (!useE2E.getState().peers[peer] || encryptedUploads.get(upload) === upload.item.file) continue;
                if (isPluginEnabled("EMetadata")) await cleanUpload(upload);
                const source = upload.item.file;
                if (encryptedUploads.get(upload) === source) continue;
                const file = await encryptFileFor(peer, source);
                if (!file) throw new Error("Şifreli ek oluşturulamadı.");
                staged.push({ upload, source, file });
            }
            if (staged.some(({ upload, source }) => upload.item.file !== source && encryptedUploads.get(upload) !== upload.item.file)) {
                throw new Error("Yüklemedeki dosya değişti.");
            }
        } catch (error) {
            logger.warn("Ek şifrelenemedi.", error);
            showToast({ text: "Ek şifrelenemedi. Dosya yükleme iptal edildi.", variant: "critical" });
            throw new Error("Ewog: şifreli ek yüklemesi iptal edildi.");
        }

        for (const { upload, source, file } of staged) {
            if (upload.item.file !== source) continue;
            upload.item.file = file;
            upload.filename = file.name;
            upload.mimeType = file.type;
            upload.currentSize = file.size;
            upload.isImage = false;
            upload.isVideo = false;
            encryptedUploads.set(upload, file);
        }
    },

    onBeforeMessageSend: encryptMessage,

    onBeforeMessageEdit(channelId, _, message) {
        return encryptMessage(channelId, message);
    },

    flux: {
        MESSAGE_CREATE({ message }: { message: RawMessage; }) {
            revealAll([message]);
        },
        MESSAGE_UPDATE({ message }: { message: RawMessage; }) {
            decrypted.delete(message.id);
            revealAll([message]);
        },
        LOAD_MESSAGES_SUCCESS({ messages }: { messages: RawMessage[]; }) {
            revealAll(messages);
        }
    },

    async start() {
        await ensureKeys().catch(error => logger.warn("Anahtarlar yüklenemedi.", error));
        FluxDispatcher.addInterceptor(notificationInterceptor);
    },

    stop() {
        const interceptors = FluxDispatcher._interceptors ?? [];
        const index = interceptors.indexOf(notificationInterceptor);
        if (index !== -1) interceptors.splice(index, 1);
        decrypted.clear();
    }
});
