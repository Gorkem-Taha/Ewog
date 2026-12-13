import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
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

const Native = EwogNative.pluginHelpers.ChatArchive as PluginNative<typeof import("./native")>;
const logger = new Logger("ChatArchive");
const cl = classNameFactory("vc-earchive-");

const LIMITS = [
    { labelEn: "Last 500", labelTr: "Son 500", value: 500 },
    { labelEn: "Last 2,000", labelTr: "Son 2.000", value: 2000 },
    { labelEn: "Last 10,000", labelTr: "Son 10.000", value: 10000 },
    { labelEn: "All", labelTr: "Tümü", value: Infinity }
];
const REQUEST_GAP_MS = 1200;

type Phase = "idle" | "fetching" | "downloading" | "writing" | "done" | "error";

function titleOf(channel: Channel, lang: EwogLanguage) {
    if (channel.guild_id) return `${GuildStore.getGuild(channel.guild_id)?.name ?? t("Server", "Sunucu", lang)} - #${channel.name}`;
    const recipientId = channel.getRecipientId();
    const user = recipientId ? UserStore.getUser(recipientId) : undefined;
    return user ? `DM - ${user.username}` : channel.name || t("Group chat", "Grup sohbeti", lang);
}

function avatarOf(author: RawMessage["author"] & { avatar?: string | null; }) {
    const url = UserStore.getUser(author.id)?.getAvatarURL(undefined, 64, false) ?? IconUtils.getDefaultAvatarURL(author.id);
    return url.startsWith("/") ? `https://discord.com${url}` : url;
}

function ArchiveModal({ channel, ...props }: RenderModalProps & { channel: Channel; }) {
    const lang = useEwogLanguage();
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
                setStatus(t(`Fetched ${messages.length} messages...`, `${messages.length} mesaj alındı…`, lang));
                await sleep(REQUEST_GAP_MS);
            }
            if (cancelled.current) return;
            messages.reverse();

            const title = titleOf(channel, lang);
            const created = await Native.createArchive(title);
            if (!created.success || !created.dir) throw new Error(created.error);

            const files = new Map<string, string>();
            if (withFiles) {
                setPhase("downloading");
                const attachments = messages.flatMap(m => m.attachments);
                for (const [i, a] of attachments.entries()) {
                    if (cancelled.current) return;
                    setStatus(t(`Downloading attachments: ${i + 1}/${attachments.length}`, `Ekler indiriliyor: ${i + 1}/${attachments.length}`, lang));
                    const saved = await Native.saveAttachment(created.dir, `${a.id}-${a.filename}`, a.url);
                    if (saved.success && saved.path) files.set(a.id, saved.path);
                    else logger.warn(`Failed to download attachment: ${saved.error}`);
                }
            }

            setPhase("writing");
            setStatus(t("Writing archive file...", "Arşiv dosyası yazılıyor…", lang));
            const avatars = new Map(messages.map(m => [m.author.id, avatarOf(m.author)]));
            const dateText = new Date().toLocaleString(lang === "tr" ? "tr-TR" : "en-US");
            const html = buildHtml({
                title,
                subtitle: t(
                    `${messages.length} messages · ${files.size} attachments · Archived with Ewog on ${dateText}`,
                    `${messages.length} mesaj · ${files.size} ek · ${dateText} tarihinde Ewog ile arşivlendi`,
                    lang
                ),
                lang,
                messages,
                avatars,
                files,
                channelName: id => ChannelStore.getChannel(id)?.name ?? t("channel", "kanal", lang)
            });
            const written = await Native.writeIndex(created.dir, html);
            if (!written.success) throw new Error(written.error);

            setDir(created.dir);
            setPhase("done");
            setStatus(t(
                `Saved ${messages.length} messages and ${files.size} attachments to: ${created.dir}`,
                `${messages.length} mesaj ve ${files.size} ek kaydedildi: ${created.dir}`,
                lang
            ));
        } catch (e) {
            logger.error("Archiving failed.", e);
            setPhase("error");
            setStatus(e instanceof Error && e.message ? e.message : t("An error occurred while archiving.", "Arşivleme sırasında bir hata oluştu.", lang));
        }
    }

    const busy = phase === "fetching" || phase === "downloading" || phase === "writing";
    const mins = Math.ceil(limit / 100 * REQUEST_GAP_MS / 60000);
    const estimate = Number.isFinite(limit)
        ? t(`about ${mins} ${mins === 1 ? "minute" : "minutes"}`, `yaklaşık ${mins} dakika`, lang)
        : t("may take a while depending on message count", "mesaj sayısına göre uzun sürebilir", lang);

    return (
        <Modal
            {...props}
            onClose={close}
            title={t("Archive chat", "Sohbeti arşivle", lang)}
            subtitle={titleOf(channel, lang)}
            size="md"
            notice={phase === "error" ? { message: status, type: "critical" } : undefined}
            actions={phase === "done"
                ? [
                    { text: t("Close", "Kapat", lang), variant: "secondary", onClick: close },
                    { text: t("Open archive", "Arşivi aç", lang), variant: "primary", onClick: () => dir && void Native.openArchive(dir) }
                ]
                : [
                    { text: busy ? t("Cancel", "İptal", lang) : t("Cancel", "Vazgeç", lang), variant: "secondary", onClick: close },
                    { text: t("Archive", "Arşivle", lang), variant: "primary", onClick: run, loading: busy, disabled: busy }
                ]}
        >
            <div className={cl("body")}>
                <div className={cl("label")}>{t("How many messages to include?", "Kaç mesaj alınsın?", lang)}</div>
                <div className={cl("chips")}>
                    {LIMITS.map(l => (
                        <Clickable key={l.labelEn} className={cl("chip", { selected: limit === l.value })} onClick={() => !busy && setLimit(l.value)}>
                            {t(l.labelEn, l.labelTr, lang)}
                        </Clickable>
                    ))}
                </div>
                <Clickable className={cl("chip", { selected: withFiles })} onClick={() => !busy && setWithFiles(!withFiles)}>
                    {withFiles ? t("✓ Download attachments too", "✓ Ekleri de indir", lang) : t("Skip attachments", "Ekleri indirme", lang)}
                </Clickable>
                <div className={cl("hint")}>
                    {t(
                        `The archive is saved as HTML in Downloads/Ewog Archive and opens in your browser. Messages are fetched slowly to avoid rate limits (${estimate}). Discord may consider bulk message history exporting against its terms; use at your own discretion.`,
                        `Arşiv İndirilenler/Ewog Archive klasörüne HTML olarak kaydedilir ve tarayıcıda açılır. Mesajlar Discord'u yormamak için yavaşça alınır (${estimate}). Discord, mesaj geçmişinin toplu alınmasını kurallarına aykırı sayabilir; bunu kendi sorumluluğunda kullan.`,
                        lang
                    )}
                </div>
                {status && phase !== "error" ? <div className={cl("status")}>{status}</div> : null}
            </div>
        </Modal>
    );
}

const SafeArchiveModal = ErrorBoundary.wrap(ArchiveModal);
const open = (channel: Channel) => openModal(props => <SafeArchiveModal {...props} channel={channel} />);

const menuItem = (channel: Channel) => <Menu.MenuItem id="vc-earchive" label={t("Archive chat", "Sohbeti arşivle")} action={() => open(channel)} />;

const channelMenu: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (channel && channel.type !== ChannelType.GUILD_CATEGORY) children.push(menuItem(channel));
};

const userMenu: NavContextMenuPatchCallback = (children, { user, channel }: { user?: User; channel?: Channel; }) => {
    const dm = channel?.isDM() ? channel : user && ChannelStore.getChannel(ChannelStore.getDMFromUserId(user.id) ?? "");
    if (dm) children.push(menuItem(dm));
};

export default definePlugin({
    name: "ChatArchive",
    description: "Exports any DM, group chat, or server channel with its messages and attachments as a standalone HTML archive.",
    tags: ["Utility", "Privacy"],
    authors: [EwogDevs.OWog],

    contextMenus: {
        "channel-context": channelMenu,
        "gdm-context": channelMenu,
        "user-context": userMenu
    }

});
