import "./style.css";

import { t } from "@api/EwogI18n";
import { showNotification } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import type { CloudUpload } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { EwogDevs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { Alerts, ChannelStore, GuildStore, UserStore } from "@webpack/common";

import { cleanFile, type Finding } from "./metadata";
import { importArchive, kindOf, loadArchive, type SentFile } from "./store";

const logger = new Logger("MetadataGuard");

const settings = definePluginSettings({
    mode: {
        type: OptionType.SELECT,
        description: "Choose what happens when hidden metadata is detected in photos or videos you send.",
        options: [
            { label: "Clean and notify", value: "clean", default: true },
            { label: "Ask before sending", value: "ask" },
            { label: "Warn only, do not clean", value: "warn" }
        ]
    },
    archive: {
        type: OptionType.BOOLEAN,
        description: "Archive files you send in ReportsHub.",
        default: true
    },
    thumbnails: {
        type: OptionType.BOOLEAN,
        description: "Store small photo thumbnails in the sent files archive.",
        default: true
    }
});

interface Pending {
    channelId: string;
    name: string;
    time: number;
    removed?: Finding[];
    note?: string;
    thumb?: string;
}

const pending: Pending[] = [];
const PENDING_TTL = 10 * 60_000;

async function makeThumb(file: Blob) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 });
    return new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
    });
}

function ask(name: string, findings: Finding[]) {
    return new Promise<boolean>(resolve => Alerts.show({
        title: t("Hidden metadata found in file", "Dosyada gizli bilgiler var"),
        body: (
            <div className="vc-emetadata-ask">
                <p>{t(`Found in ${name}:`, `${name} dosyasında şunlar bulundu:`)}</p>
                <ul>{findings.map((f, i) => <li key={i}><b>{f.label}:</b> {f.value}</li>)}</ul>
                <p>{t("Do you want to strip this metadata before sending?", "Temizleyip mi göndermek istersin?")}</p>
            </div>
        ),
        confirmText: t("Clean and send", "Temizle ve gönder"),
        cancelText: t("Send as is", "Olduğu gibi gönder"),
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false)
    }));
}

const processed = new WeakSet<CloudUpload>();

export async function cleanUpload(upload: CloudUpload) {
    if (processed.has(upload)) return;
    processed.add(upload);
    await processUpload(upload).catch(e => logger.error("Could not inspect file.", e));
}

async function processUpload(upload: CloudUpload) {
    const { file } = upload.item;
    const result = await cleanFile(file);
    const { mode } = settings.store;
    let removed: Finding[] | undefined;

    if (result.findings.length) {
        const shouldClean = result.cleaned && (mode === "clean" || (mode === "ask" && await ask(file.name, result.findings)));
        if (shouldClean && result.blob) {
            const cleaned = new File([result.blob], file.name, { type: file.type });
            upload.item.file = cleaned;
            upload.currentSize = cleaned.size;
            removed = result.findings;
        }
        showNotification({
            title: removed
                ? t("Hidden metadata stripped", "Gizli bilgiler silindi")
                : t("Hidden metadata detected", "Dosyada gizli bilgiler var"),
            body: `${file.name}: ${result.findings.map(f => `${f.label} (${f.value})`).join(", ")}`,
            color: removed ? "var(--status-positive)" : "var(--status-warning)"
        });
    } else if (result.note) {
        showNotification({
            title: t("Metadata check", "Gizli bilgi kontrolü"),
            body: `${file.name}: ${result.note}`,
            color: "var(--status-warning)"
        });
    }

    const thumb = settings.store.archive && settings.store.thumbnails && upload.isImage && !result.note
        ? await makeThumb(upload.item.file).catch(() => undefined)
        : undefined;
    pending.push({ channelId: upload.channelId, name: upload.filename, time: Date.now(), removed, note: result.note, thumb });
}

function takePending(channelId: string, name: string) {
    const now = Date.now();
    for (let i = pending.length - 1; i >= 0; i--) if (now - pending[i].time > PENDING_TTL) pending.splice(i, 1);
    let index = pending.findIndex(p => p.channelId === channelId && p.name === name);
    if (index === -1) index = pending.findIndex(p => p.channelId === channelId);
    return index === -1 ? undefined : pending.splice(index, 1)[0];
}

function placeOf(channelId: string, guildId: string | undefined) {
    const channel = ChannelStore.getChannel(channelId);
    if (guildId) return { place: `${GuildStore.getGuild(guildId)?.name ?? t("Server", "Sunucu")} › #${channel?.name ?? t("channel", "kanal")}` };
    if (channel?.type === ChannelType.DM) {
        const recipientId = channel.getRecipientId();
        const user = recipientId ? UserStore.getUser(recipientId) : undefined;
        return { place: user ? `@${user.username}` : t("Direct message", "Özel mesaj"), recipientId };
    }
    return { place: channel?.name || channel?.rawRecipients.map(r => r.username).join(", ") || t("Group chat", "Grup sohbeti") };
}

interface RawAttachment {
    id: string;
    filename: string;
    content_type?: string;
    size: number;
    url: string;
    proxy_url?: string;
    width?: number;
    height?: number;
}

interface RawMessage {
    id: string;
    channel_id: string;
    guild_id?: string;
    author: { id: string; };
    attachments?: RawAttachment[];
}

export default definePlugin({
    name: "MetadataGuard",
    description: "Detects and strips hidden EXIF, GPS, device, and timestamp metadata from photos and videos before upload, and archives sent files in ReportsHub.",
    tags: ["Privacy", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    settings,

    patches: [
        {
            find: "async uploadFiles(",
            replacement: {
                match: /async uploadFiles\((\i)\){/,
                replace: "$&await $self.cleanUploads($1);"
            }
        }
    ],

    async cleanUploads(uploads: CloudUpload[]) {
        for (const upload of uploads) await cleanUpload(upload);
    },

    flux: {
        MESSAGE_CREATE({ message, optimistic }: { message: RawMessage; optimistic: boolean; }) {
            if (optimistic || !settings.store.archive || !message.attachments?.length || message.author.id !== UserStore.getCurrentUser().id) return;

            const { place, recipientId } = placeOf(message.channel_id, message.guild_id);
            const added: SentFile[] = message.attachments.map(a => {
                const info = takePending(message.channel_id, a.filename);
                return {
                    id: a.id,
                    messageId: message.id,
                    channelId: message.channel_id,
                    guildId: message.guild_id,
                    recipientId,
                    place,
                    time: Date.now(),
                    name: a.filename,
                    kind: kindOf(a.content_type, a.filename),
                    size: a.size,
                    url: a.url,
                    width: a.width,
                    height: a.height,
                    thumb: info?.thumb,
                    removed: info?.removed,
                    note: info?.note
                };
            });
            return importArchive(added);
        }
    },

    start: loadArchive
});
