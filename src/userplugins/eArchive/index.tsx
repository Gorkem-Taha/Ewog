import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Channel, RenderModalProps, User } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { sleep } from "@utils/misc";
import definePlugin, { type PluginNative } from "@utils/types";
import { ChannelStore, Clickable, Constants, GuildStore, IconUtils, Menu, Modal, openModal, RestAPI, useRef, UserStore, useState } from "@webpack/common";

import { buildHtml, type RawMessage } from "./html";

const Native = EwogNative.pluginHelpers.EArchive as PluginNative<typeof import("./native")>;
const logger = new Logger("EArchive");
const cl = classNameFactory("vc-earchive-");

const LIMITS = [
    { label: "Son 500", value: 500 },
    { label: "Son 2.000", value: 2000 },
    { label: "Son 10.000", value: 10000 },
    { label: "Tümü", value: Infinity }
];
const REQUEST_GAP_MS = 1200;

type Phase = "idle" | "fetching" | "downloading" | "writing" | "done" | "error";

function titleOf(channel: Channel) {
    if (channel.guild_id) return `${GuildStore.getGuild(channel.guild_id)?.name ?? "Sunucu"} - #${channel.name}`;
    const recipientId = channel.getRecipientId();
    const user = recipientId ? UserStore.getUser(recipientId) : undefined;
    return user ? `DM - ${user.username}` : channel.name || "Grup sohbeti";
}

function avatarOf(author: RawMessage["author"] & { avatar?: string | null; }) {
    const url = UserStore.getUser(author.id)?.getAvatarURL(undefined, 64, false) ?? IconUtils.getDefaultAvatarURL(author.id);
    return url.startsWith("/") ? `https://discord.com${url}` : url;
}

function ArchiveModal({ channel, ...props }: RenderModalProps & { channel: Channel; }) {
    const [limit, setLimit] = useState(2000);
    const [withFiles, setWithFiles] = useState(true);
    const [phase, setPhase] = useState<Phase>("idle");
    const [status, setStatus] = useState("");
    const [dir, setDir] = useState<string>();
    const cancelled = useRef(false);

    const close = () => {
        cancelled.current = true;
        props.onClose();
    };

    async function run() {
        cancelled.current = false;
        setPhase("fetching");
        try {
            const messages: RawMessage[] = [];
            let before: string | undefined;
            while (messages.length < limit && !cancelled.current) {
                const { body } = await RestAPI.get({
                    url: Constants.Endpoints.MESSAGES(channel.id),
                    query: { limit: Math.min(100, limit - messages.length), ...(before ? { before } : {}) },
                    retries: 3
                });
                const batch = body as RawMessage[];
                if (!batch.length) break;
                messages.push(...batch);
                before = batch.at(-1)?.id;
                setStatus(`${messages.length} mesaj alındı…`);
                await sleep(REQUEST_GAP_MS);
            }
            if (cancelled.current) return;
            messages.reverse();

            const title = titleOf(channel);
            const created = await Native.createArchive(title);
            if (!created.success || !created.dir) throw new Error(created.error);

            const files = new Map<string, string>();
            if (withFiles) {
                setPhase("downloading");
                const attachments = messages.flatMap(m => m.attachments);
                for (const [i, a] of attachments.entries()) {
                    if (cancelled.current) return;
                    setStatus(`Ekler indiriliyor: ${i + 1}/${attachments.length}`);
                    const saved = await Native.saveAttachment(created.dir, `${a.id}-${a.filename}`, a.url);
                    if (saved.success && saved.path) files.set(a.id, saved.path);
                    else logger.warn(`Ek indirilemedi: ${saved.error}`);
                }
            }

            setPhase("writing");
            setStatus("Arşiv dosyası yazılıyor…");
            const avatars = new Map(messages.map(m => [m.author.id, avatarOf(m.author)]));
            const html = buildHtml({
                title,
                subtitle: `${messages.length} mesaj · ${files.size} ek · ${new Date().toLocaleString("tr-TR")} tarihinde Ewog ile arşivlendi`,
                messages,
                avatars,
                files,
                channelName: id => ChannelStore.getChannel(id)?.name ?? "kanal"
            });
            const written = await Native.writeIndex(created.dir, html);
            if (!written.success) throw new Error(written.error);

            setDir(created.dir);
            setPhase("done");
            setStatus(`${messages.length} mesaj ve ${files.size} ek kaydedildi: ${created.dir}`);
        } catch (e) {
            logger.error("Arşivleme başarısız oldu.", e);
            setPhase("error");
            setStatus(e instanceof Error && e.message ? e.message : "Arşivleme sırasında bir hata oluştu.");
        }
    }

    const busy = phase === "fetching" || phase === "downloading" || phase === "writing";
    const estimate = Number.isFinite(limit) ? `yaklaşık ${Math.ceil(limit / 100 * REQUEST_GAP_MS / 60000)} dakika` : "mesaj sayısına göre uzun sürebilir";

    return (
        <Modal
            {...props}
            onClose={close}
            title="Sohbeti arşivle"
            subtitle={titleOf(channel)}
            size="md"
            notice={phase === "error" ? { message: status, type: "critical" } : undefined}
            actions={phase === "done"
                ? [
                    { text: "Kapat", variant: "secondary", onClick: close },
                    { text: "Arşivi aç", variant: "primary", onClick: () => dir && void Native.openArchive(dir) }
                ]
                : [
                    { text: busy ? "İptal" : "Vazgeç", variant: "secondary", onClick: close },
                    { text: "Arşivle", variant: "primary", onClick: run, loading: busy, disabled: busy }
                ]}
        >
            <div className={cl("body")}>
                <div className={cl("label")}>Kaç mesaj alınsın?</div>
                <div className={cl("chips")}>
                    {LIMITS.map(l => (
                        <Clickable key={l.label} className={cl("chip", { selected: limit === l.value })} onClick={() => !busy && setLimit(l.value)}>{l.label}</Clickable>
                    ))}
                </div>
                <Clickable className={cl("chip", { selected: withFiles })} onClick={() => !busy && setWithFiles(!withFiles)}>
                    {withFiles ? "✓ Ekleri de indir" : "Ekleri indirme"}
                </Clickable>
                <div className={cl("hint")}>
                    Arşiv İndirilenler/Ewog Arşiv klasörüne HTML olarak kaydedilir ve tarayıcıda açılır. Mesajlar Discord'u yormamak için yavaşça alınır ({estimate}). Discord, mesaj geçmişinin toplu alınmasını kurallarına aykırı sayabilir; bunu kendi sorumluluğunda kullan.
                </div>
                {status && phase !== "error" ? <div className={cl("status")}>{status}</div> : null}
            </div>
        </Modal>
    );
}

const SafeArchiveModal = ErrorBoundary.wrap(ArchiveModal);
const open = (channel: Channel) => openModal(props => <SafeArchiveModal {...props} channel={channel} />);

const menuItem = (channel: Channel) => <Menu.MenuItem id="vc-earchive" label="Sohbeti arşivle" action={() => open(channel)} />;

const channelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (channel && channel.type !== ChannelType.GUILD_CATEGORY) children.push(menuItem(channel));
};

const userMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dm = channel?.isDM() ? channel : user && ChannelStore.getChannel(ChannelStore.getDMFromUserId(user.id) ?? "");
    if (dm) children.push(menuItem(dm));
};

export default definePlugin({
    name: "EArchive",
    description: "Bir DM'i, grubu ya da kanalı mesajları ve ekleriyle birlikte bilgisayarına HTML olarak arşivler.",
    tags: ["Utility", "Privacy"],
    authors: [EwogDevs.OWog],

    contextMenus: {
        "channel-context": channelMenu,
        "gdm-context": channelMenu,
        "user-context": userMenu
    }

});
