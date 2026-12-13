import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { updateMessage } from "@api/MessageUpdater";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, CloudUpload, Message, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { cleanUpload } from "@userplugins/metadataGuard";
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
const Native = EwogNative.pluginHelpers.EndToEndEncryption as PluginNative<typeof import("./native")>;
const AUTO_LOAD_BYTES = 8 * 1024 * 1024;
const logger = new Logger("EndToEndEncryption");

const settings = definePluginSettings({
    off: {
        type: OptionType.CUSTOM,
        description: "Direct messages where encryption is disabled.",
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
        if (!encrypted) throw new Error(t("Could not generate encrypted text.", "Şifreli metin oluşturulamadı."));
        if (encrypted.length > MAX_LENGTH) {
            showToast({
                text: t(
                    "Encrypted message exceeds Discord's character limit. Shorten the message and try again.",
                    "Şifrelenmiş mesaj Discord'un sınırını aşıyor. Mesajı kısaltıp tekrar dene."
                ),
                variant: "critical"
            });
            return { cancel: true };
        }
        message.content = encrypted;
    } catch (error) {
        logger.warn("Failed to encrypt message.", error);
        showToast({
            text: t("Failed to encrypt message. Send canceled.", "Mesaj şifrelenemedi. İşlem iptal edildi."),
            variant: "critical"
        });
        return { cancel: true };
    }
}

async function startSession(channelId: string) {
    const key = await myPublicKey();
    await sendMessage(channelId, { content: keyMessage(key) });
    showToast({
        text: t(
            "Encrypted chat request sent. Messages will be encrypted once accepted.",
            "Şifreli sohbet isteği gönderildi. Karşı taraf kabul edince mesajlar şifrelenir."
        ),
        variant: "success"
    });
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
        if (m.content?.startsWith(MSG_PREFIX)) void reveal(m).catch(e => logger.warn("Failed to decrypt message.", e));
    }
};

function KeyCard({ message }: { message: Message; }) {
    const lang = useEwogLanguage();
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
                🔑 {t("You sent an encrypted chat request.", "Şifreli sohbet isteği gönderdin.", lang)}{" "}
                {peer
                    ? <>{t("Encryption is active. Safety code:", "Şifreleme etkin. Güvenlik kodu:", lang)} <b>{code}</b></>
                    : t("Messages will be encrypted once accepted.", "Karşı taraf kabul edince mesajlar şifrelenmeye başlar.", lang)}
            </div>
        );
    }

    if (peer?.publicKey === key) {
        return (
            <div className={cl("card", "ok")}>
                ✅ {t("Encrypted chat active. Safety code:", "Şifreli sohbet etkin. Güvenlik kodu:", lang)} <b>{code}</b> ·{" "}
                {t(
                    "Compare this code with the other person over another channel to verify your connection.",
                    "Bu kodu karşı tarafla başka bir yoldan karşılaştırırsan araya kimsenin girmediğinden emin olursun.",
                    lang
                )}
            </div>
        );
    }

    const accept = async () => {
        if (!peerId) return;
        await acceptPeer(peerId, key);
        await startSession(message.channel_id);
    };

    return (
        <div className={cl("card", "pending")}>
            <div>
                🔑 <b>{message.author.globalName ?? message.author.username}</b>{" "}
                {t("wants to start an end-to-end encrypted chat with you.", "seninle uçtan uca şifreli sohbet etmek istiyor.", lang)}
                {peer ? t(" This key differs from the one you previously accepted.", " Daha önce kabul ettiğin anahtardan farklı, değişmiş olabilir.", lang) : ""}
            </div>
            <div className={cl("code")}>{t("Safety code:", "Güvenlik kodu:", lang)} <b>{code}</b></div>
            <div className={cl("buttons")}>
                <Button size="small" onClick={() => void accept()}>{t("Accept and send my key", "Kabul et ve anahtarımı gönder", lang)}</Button>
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
    const lang = useEwogLanguage();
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
                🔒 {t("Encrypted attachment", "Şifreli ek", lang)}
                {state === "loading"
                    ? t(" decrypting...", " çözülüyor…", lang)
                    : state === "error"
                        ? t(" could not be decrypted.", " çözülemedi.", lang)
                        : <Button size="small" variant="secondary" onClick={() => void load()}>{t("Decrypt & view", "Çöz ve göster", lang)}</Button>}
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
                <Button size="small" variant="secondary" onClick={() => saveFile(file.file)}>{t("Save", "Kaydet", lang)}</Button>
            </div>
        </div>
    );
}

const Accessory = ErrorBoundary.wrap(({ message }: { message: Message; }) => {
    const lang = useEwogLanguage();
    const peerId = peerOf(message.channel_id);
    const hasPeer = useE2E(s => Boolean(peerId && s.peers[peerId]));
    const encryptedFiles = hasPeer && message.attachments.length ? message.attachments.filter(a => a.filename.endsWith(ENCRYPTED_FILE_EXT)) : undefined;

    const text = message.content.startsWith(KEY_PREFIX)
        ? <KeyCard message={message} />
        : decrypted.has(message.id)
            ? <div className={cl("badge")}>🔒 {t("End-to-end encrypted", "Uçtan uca şifreli", lang)}</div>
            : message.content.startsWith(MSG_PREFIX)
                ? <div className={cl("badge", "locked")}>🔒 {t("This message is encrypted. Exchange EndToEndEncryption keys with this user to read it.", "Bu mesaj şifreli. Okumak için bu kişiyle EndToEndEncryption anahtarı değiştirmen gerekiyor.", lang)}</div>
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
    const lang = useEwogLanguage();
    const peers = useE2E(s => s.peers);
    const { off } = settings.use(OFF_KEY);
    const peer = peerOf(channel.id);
    if (!isMainChat || !peer) return null;

    const established = Boolean(peers[peer]);
    const on = established && !off.includes(channel.id);

    return (
        <ChatBarButton
            tooltip={!established
                ? t("Start encrypted chat", "Şifreli sohbet başlat", lang)
                : on
                    ? t("Encryption on (click to disable)", "Şifreleme açık (kapatmak için tıkla)", lang)
                    : t("Encryption off (click to enable)", "Şifreleme kapalı (açmak için tıkla)", lang)}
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
            label={established ? t("Reset encrypted chat", "Şifreli sohbeti sıfırla") : t("Start encrypted chat", "Şifreli sohbet başlat")}
            action={() => established
                ? Alerts.show({
                    title: t("Reset encrypted chat?", "Şifreli sohbet sıfırlansın mı?"),
                    body: t("This user's key will be deleted. Previously encrypted messages will no longer be readable.", "Bu kişinin anahtarı silinir. Eski şifreli mesajlar artık çözülemez."),
                    confirmText: t("Reset", "Sıfırla"),
                    cancelText: t("Cancel", "Vazgeç"),
                    onConfirm: () => forgetPeer(user.id)
                })
                : startSession(dmId)}
        />
    );
};

function notificationInterceptor(action: { type: string; body?: string; }) {
    if (action.type === "NOTIFICATION_CREATE" && action.body && isProtocolText(action.body)) {
        action.body = action.body.startsWith(MSG_PREFIX)
            ? t("🔒 Encrypted message", "🔒 Şifreli mesaj")
            : t("🔑 Encrypted chat request", "🔑 Şifreli sohbet isteği");
    }
    return false;
}

function SettingsPanel() {
    const lang = useEwogLanguage();
    return (
        <div className={cl("panel")}>
            <div>
                {t(
                    'EndToEndEncryption lets you exchange end-to-end encrypted DMs with other Ewog users. Right-click a user and choose "Start encrypted chat" or use the lock button in the DM bar. Once accepted, your messages are stored as ciphertext on Discord and only you two can read them.',
                    'EndToEndEncryption, Ewog kullanan biriyle DM\'de uçtan uca şifreli mesajlaşmanı sağlar. Kişiye sağ tıklayıp "Şifreli sohbet başlat" de ya da DM\'deki kilit düğmesini kullan. Karşı taraf kabul edince mesajlarınız Discord\'da şifreli metin olarak saklanır ve yalnızca siz okursunuz.',
                    lang
                )}
            </div>
            <div className={cl("muted")}>
                {t(
                    "Message text and file contents are encrypted. Reactions and metadata such as who messaged whom and when remain visible to Discord. Encrypted messages cannot be read on mobile or other devices. Your key is stored only on this device.",
                    "Metin ve dosya içeriği şifrelenir. Tepkiler ve kimin kime ne zaman yazdığı Discord’da görünür. Telefondan ya da başka bir cihazdan şifreli mesajları okuyamazsın. Anahtarın yalnızca bu cihazda saklanır.",
                    lang
                )}
            </div>
            <Button
                variant="dangerSecondary"
                size="small"
                onClick={() => Alerts.show({
                    title: t("Reset your identity key?", "Anahtarın sıfırlansın mı?", lang),
                    body: t(
                        "Your own key and all accepted peer keys will be deleted. Previously encrypted messages will no longer be readable.",
                        "Kendi anahtarın ve kabul ettiğin bütün anahtarlar silinir. Eski şifreli mesajlar artık çözülemez.",
                        lang
                    ),
                    confirmText: t("Reset", "Sıfırla", lang),
                    cancelText: t("Cancel", "Vazgeç", lang),
                    onConfirm: resetIdentity
                })}
            >
                {t("Reset my key", "Anahtarımı sıfırla", lang)}
            </Button>
        </div>
    );
}

export default definePlugin({
    name: "EndToEndEncryption",
    description: "Provides local end-to-end encrypted messaging and attachments in DMs with other Ewog users.",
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
                if (isPluginEnabled("MetadataGuard")) await cleanUpload(upload);
                const source = upload.item.file;
                if (encryptedUploads.get(upload) === source) continue;
                const file = await encryptFileFor(peer, source);
                if (!file) throw new Error(t("Could not create encrypted attachment.", "Şifreli ek oluşturulamadı."));
                staged.push({ upload, source, file });
            }
            if (staged.some(({ upload, source }) => upload.item.file !== source && encryptedUploads.get(upload) !== upload.item.file)) {
                throw new Error(t("The file in the upload queue changed.", "Yüklemedeki dosya değişti."));
            }
        } catch (error) {
            logger.warn("Failed to encrypt attachment.", error);
            showToast({ text: t("Failed to encrypt attachment. Upload canceled.", "Ek şifrelenemedi. Dosya yükleme iptal edildi."), variant: "critical" });
            throw new Error("Ewog: encrypted attachment upload canceled.");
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
        await ensureKeys().catch(error => logger.warn("Failed to load keys.", error));
        FluxDispatcher.addInterceptor(notificationInterceptor);
    },

    stop() {
        const interceptors = FluxDispatcher._interceptors ?? [];
        const index = interceptors.indexOf(notificationInterceptor);
        if (index !== -1) interceptors.splice(index, 1);
        decrypted.clear();
    }
});
