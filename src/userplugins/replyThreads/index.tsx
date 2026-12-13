import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Channel, Message, RenderModalProps } from "@ewog/discord-types";
import { isHiddenTarget, isLocked, useConcealKey, useLock } from "@userplugins/privacyLock/state";
import { isBroadcastActive, useBroadcastActive } from "@userplugins/streamPrivacy";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { ChannelStore, Constants, FluxDispatcher, Menu, MessageStore, Modal, moment, NavigationRouter, openModal, PermissionsBits, PermissionStore, RelationshipStore, RestAPI, SnowflakeUtils, useEffect, useMemo, useRef, useState, useStateFromStores } from "@webpack/common";

import { compareIds, historyPage, type ReplyNode, replyNode, replyTree } from "./tree";

const HISTORY_PAGE = 100;
const ROW_PAGE = 50;
const NO_MESSAGES: readonly Message[] = [];

function canRead(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    return Boolean(channel && (!channel.guild_id || PermissionStore.can(PermissionsBits.VIEW_CHANNEL, channel)));
}

function canOpen(channel: Channel) {
    return canRead(channel.id) && !isLocked() && !isBroadcastActive() && !isHiddenTarget({ channelId: channel.id, guildId: channel.guild_id });
}

interface NodeActions {
    jump(id: string): void;
    focus(id: string): void;
    collapse(id: string): void;
}

function ReplyCard({ node, childCount, collapsed, actions, root }: {
    node: ReplyNode;
    childCount: number;
    collapsed: boolean;
    actions: NodeActions;
    root?: boolean;
}) {
    const lang = useEwogLanguage();
    const blocked = useStateFromStores([RelationshipStore], () => RelationshipStore.isBlocked(node.authorId), [node.authorId]);
    const date = moment(SnowflakeUtils.extractTimestamp(node.id)).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm");
    const attachmentLabel = node.attachments === 1
        ? t("1 attachment", "1 ek", lang)
        : t(`${node.attachments} attachments`, `${node.attachments} ek`, lang);
    return (
        <article className="vc-esohbet-card">
            <div className="vc-esohbet-card-header">
                <strong>{blocked ? t("Blocked user", "Engellenen kullanıcı", lang) : node.author}</strong>
                <small>{date}{!blocked && node.attachments ? ` · ${attachmentLabel}` : ""}</small>
            </div>
            {!blocked && <p>{node.text || (node.attachments ? t("Message with attachments", "Ekli mesaj", lang) : t("No message text.", "Mesaj metni yok.", lang))}</p>}
            <div className="vc-esohbet-controls">
                {!blocked && <Button size="small" variant="secondary" onClick={() => actions.jump(node.id)}>{t("Jump to message", "Mesaja git", lang)}</Button>}
                {childCount > 0 && !root && <>
                    <Button size="small" variant="secondary" aria-expanded={!collapsed} onClick={() => actions.collapse(node.id)}>
                        {collapsed
                            ? t(`Show ${childCount} replies`, `${childCount} yanıtı göster`, lang)
                            : t(`Collapse ${childCount} replies`, `${childCount} yanıtı daralt`, lang)}
                    </Button>
                    <Button size="small" variant="secondary" onClick={() => actions.focus(node.id)}>{t("Focus branch", "Takip et", lang)}</Button>
                </>}
            </div>
        </article>
    );
}

function ConversationTree({ channel, message, ...props }: RenderModalProps & { channel: Channel; message: Message; }) {
    const lang = useEwogLanguage();
    const { id: channelId, guild_id: guildId } = channel;
    const [remote, setRemote] = useState<ReplyNode[]>([]);
    const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());
    const [branch, setBranch] = useState<string[]>([]);
    const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
    const [limit, setLimit] = useState(ROW_PAGE);
    const [cursor, setCursor] = useState<string>();
    const [scanned, setScanned] = useState(0);
    const [finished, setFinished] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const alive = useRef(false);
    const inFlight = useRef(false);
    const visible = useStateFromStores([ChannelStore, PermissionStore], () => canRead(channelId), [channelId]);
    useLock(state => state.locked);
    const broadcast = useBroadcastActive();
    useConcealKey();
    const allowed = visible && !isLocked() && !broadcast && !isHiddenTarget({ channelId, guildId });
    const loaded = useStateFromStores([MessageStore], () => {
        const rows: readonly Message[] = MessageStore.getMessages(channelId)?._array ?? NO_MESSAGES;
        return rows.slice();
    }, [channelId], (old, next) => old.length === next.length && old.every((entry, i) => entry === next[i]));

    useEffect(() => {
        alive.current = true;
        function onDelete({ id, channelId: source }: { id: string; channelId: string; }) {
            if (source === channelId) setDeleted(old => new Set([...old, id]));
        }
        function onBulkDelete({ ids, channelId: source }: { ids: string[]; channelId: string; }) {
            if (source === channelId) setDeleted(old => new Set([...old, ...ids]));
        }
        FluxDispatcher.subscribe("MESSAGE_DELETE", onDelete);
        FluxDispatcher.subscribe("MESSAGE_DELETE_BULK", onBulkDelete);
        return () => {
            alive.current = false;
            FluxDispatcher.unsubscribe("MESSAGE_DELETE", onDelete);
            FluxDispatcher.unsubscribe("MESSAGE_DELETE_BULK", onBulkDelete);
        };
    }, [channelId]);

    const index = useMemo(() => {
        const nodes = new Map(remote.map(node => [node.id, node]));
        const original = replyNode(message, channelId);
        if (original) nodes.set(original.id, original);
        for (const entry of loaded) {
            const node = replyNode(entry, channelId);
            if (node) nodes.set(node.id, node);
            else if (entry.deleted) nodes.delete(entry.id);
        }
        for (const id of deleted) nodes.delete(id);
        return nodes;
    }, [remote, message, channelId, loaded, deleted]);

    const focusedId = branch.at(-1) ?? message.id;
    const root = index.get(focusedId) ?? index.get(message.id);
    const rows = useMemo(() => root ? replyTree(root.id, index, collapsed) : [], [root, index, collapsed]);
    const visibleRows = rows.filter(row => row.shown);

    const actions: NodeActions = {
        jump(id) {
            if (!canOpen(channel)) return;
            props.onClose();
            NavigationRouter.transitionTo(`/channels/${guildId ?? "@me"}/${channelId}/${id}`);
        },
        focus(id) {
            setBranch(previous => [...previous, id]);
            setLimit(ROW_PAGE);
        },
        collapse(id) {
            setCollapsed(previous => {
                const next = new Set(previous);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
            });
        }
    };

    async function scan() {
        if (!canOpen(channel) || inFlight.current || finished) return;
        inFlight.current = true;
        setLoading(true);
        setError("");
        try {
            const { body } = await RestAPI.get({
                url: Constants.Endpoints.MESSAGES(channelId),
                query: { limit: HISTORY_PAGE, ...(cursor ? { before: cursor } : {}) }
            });
            if (!alive.current || !canOpen(channel)) return;
            const page = historyPage(body, channelId);
            if (page.oldest && cursor && compareIds(page.oldest, cursor) >= 0) {
                setFinished(true);
                return;
            }
            setRemote(previous => {
                const nodes = new Map(previous.map(node => [node.id, node]));
                for (const node of page.nodes) nodes.set(node.id, node);
                return [...nodes.values()];
            });
            setScanned(count => count + page.count);
            setCursor(page.oldest);
            setFinished(page.count < HISTORY_PAGE || !page.oldest ||
                SnowflakeUtils.extractTimestamp(page.oldest) < SnowflakeUtils.extractTimestamp(message.id));
        } catch {
            if (alive.current && canOpen(channel)) {
                setError(t("Failed to load channel history. Please try again.", "Kanal geçmişi yüklenemedi. Tekrar deneyebilirsin.", lang));
            }
        } finally {
            inFlight.current = false;
            if (alive.current) setLoading(false);
        }
    }

    return (
        <Modal {...props} size="lg" title={t("Reply threads", "Sohbet dalları", lang)} actions={[{ text: t("Close", "Kapat", lang), variant: "secondary", onClick: props.onClose }]}>
            {!allowed ? <p>{t("Reply threads for this conversation are currently hidden.", "Bu sohbetin dalları şu anda gizli.", lang)}</p> : (
                <section className="vc-esohbet">
                    <div className="vc-esohbet-controls">
                        {!!branch.length && <Button size="small" variant="secondary" onClick={() => {
                            setBranch(previous => previous.slice(0, -1));
                            setLimit(ROW_PAGE);
                        }}>{t("Back to parent branch", "Üst dala dön", lang)}</Button>}
                        {branch.length > 1 && <Button size="small" variant="secondary" onClick={() => {
                            setBranch([]);
                            setLimit(ROW_PAGE);
                        }}>{t("All branches", "Tüm dallar", lang)}</Button>}
                        <strong>{rows.length === 1 ? t("1 reply", "1 yanıt", lang) : t(`${rows.length} replies`, `${rows.length} yanıt`, lang)}</strong>
                    </div>
                    {root ? <>
                        <ReplyCard node={root} childCount={rows.length} collapsed={false} actions={actions} root />
                        {rows.length ? <ol className="vc-esohbet-tree" aria-label={t("Reply tree", "Yanıt ağacı", lang)}>
                            {visibleRows.slice(0, limit).map(row => (
                                <li key={row.node.id} style={{ marginInlineStart: `${Math.min(row.depth - 1, 7) * 14}px` }}>
                                    <ReplyCard node={row.node} childCount={row.childCount} collapsed={collapsed.has(row.node.id)} actions={actions} />
                                </li>
                            ))}
                        </ol> : <p>{finished
                            ? t("No replies found for this message.", "Bu mesaja bağlı yanıt bulunamadı.", lang)
                            : t("No replies found in currently loaded messages.", "Yüklü mesajlarda bu dala bağlı yanıt yok.", lang)}</p>}
                        {visibleRows.length > limit && <Button size="small" variant="secondary" onClick={() => setLimit(limit + ROW_PAGE)}>{t("Show more replies", "Daha fazla yanıt göster", lang)}</Button>}
                        <div className="vc-esohbet-controls">
                            {!finished && <Button size="small" variant="secondary" disabled={loading} onClick={() => void scan()}>
                                {loading
                                    ? t("Scanning channel history…", "Kanal geçmişi taranıyor…", lang)
                                    : scanned
                                        ? t("Scan 100 older messages", "100 eski mesaj daha tara", lang)
                                        : t("Scan 100 messages from history", "Kanal geçmişinden 100 mesaj tara", lang)}
                            </Button>}
                            {!!scanned && <small role="status">{t(`${scanned} messages scanned`, `${scanned} mesaj tarandı`, lang)}</small>}
                            {!scanned && !finished && <small>{t("Initial view is built from messages already loaded in Ewog.", "İlk görünüm Ewog’da açık olan kanal geçmişinden oluşturulur.", lang)}</small>}
                        </div>
                        {error && <p role="alert">{error}</p>}
                    </> : <p>{t("The starting message is no longer accessible.", "Başlangıç mesajı artık erişilebilir değil.", lang)}</p>}
                </section>
            )}
        </Modal>
    );
}

export default definePlugin({
    name: "ReplyThreads",
    description: "Display direct and nested message replies as an interactive conversation tree.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    enabledByDefault: true,
    contextMenus: {
        message(children, { message, channel }: { message?: Message; channel?: Channel; }) {
            if (!message || !channel || !canOpen(channel) || !replyNode(message, channel.id)) return;
            children.push(<Menu.MenuItem id="vc-ewog-sohbet-dallari" label={t("Open reply threads", "Sohbet dallarını aç")} action={() => {
                if (canOpen(channel)) openModal(props => <ConversationTree {...props} channel={channel} message={message} />);
            }} />);
        }
    }
});
