import { t } from "@api/EwogI18n";
import { MessageReferenceType, MessageType } from "@ewog/discord-types/enums";
import { isProtocolText } from "@userplugins/endToEndEncryption/crypto";

export interface ReplyNode {
    id: string;
    parentId?: string;
    authorId: string;
    author: string;
    text: string;
    attachments: number;
}

interface ReplySource {
    id?: string;
    channel_id?: string;
    type?: number;
    content?: string;
    deleted?: boolean;
    nick?: string | null;
    author?: { id?: string; username?: string; globalName?: string | null; global_name?: string | null; };
    attachments?: unknown[];
    messageReference?: Reference;
    message_reference?: Reference;
}

interface Reference {
    channel_id?: string;
    message_id?: string;
    type?: number;
}

export const isId = (value: unknown): value is string => typeof value === "string" && /^[1-9]\d{0,19}$/.test(value);

export function compareIds(a: string, b: string) {
    return a.length - b.length || a.localeCompare(b);
}

export function replyNode(source: unknown, channelId: string): ReplyNode | undefined {
    if (!source || typeof source !== "object") return;
    const message = source as ReplySource;
    const { id, author, content } = message;
    if (!isId(id) || message.channel_id !== channelId || message.deleted || !isId(author?.id)) return;
    const reference = message.messageReference ?? message.message_reference;
    const parentId = message.type === MessageType.REPLY && reference?.type !== MessageReferenceType.FORWARD &&
        reference?.channel_id === channelId && isId(reference.message_id) && reference.message_id !== id ? reference.message_id : undefined;
    const name = [message.nick, author.globalName ?? author.global_name, author.username].find(value => typeof value === "string" && value);
    return {
        id, parentId, authorId: author.id, author: name ?? t("User", "Kullanıcı"),
        text: typeof content === "string" ? isProtocolText(content) ? t("Encrypted message", "Şifreli mesaj") : content : "",
        attachments: Array.isArray(message.attachments) ? message.attachments.length : 0
    };
}

export function historyPage(body: unknown, channelId: string) {
    if (!Array.isArray(body)) throw new Error("Invalid channel history");
    const nodes: ReplyNode[] = [];
    let oldest: string | undefined;
    for (const entry of body) {
        if (!entry || typeof entry !== "object") continue;
        const message = entry as ReplySource;
        if (message.channel_id !== channelId || !isId(message.id)) continue;
        if (!oldest || compareIds(message.id, oldest) < 0) oldest = message.id;
        const node = replyNode(message, channelId);
        if (node?.parentId) nodes.push(node);
    }
    return { nodes, oldest, count: body.length };
}

interface TreeRow {
    node: ReplyNode;
    depth: number;
    childCount: number;
    shown: boolean;
}

export function replyTree(rootId: string, index: ReadonlyMap<string, ReplyNode>, collapsed: ReadonlySet<string>) {
    const children = new Map<string, ReplyNode[]>();
    for (const node of index.values()) {
        if (!node.parentId) continue;
        const peers = children.get(node.parentId);
        if (peers) peers.push(node);
        else children.set(node.parentId, [node]);
    }
    for (const list of children.values()) list.sort((a, b) => compareIds(a.id, b.id));

    const rows: TreeRow[] = [];
    const visited = new Set([rootId]);
    const stack = (children.get(rootId) ?? []).map(node => ({ node, depth: 1, shown: true })).reverse();
    while (stack.length) {
        const current = stack.pop();
        if (!current || visited.has(current.node.id)) continue;
        visited.add(current.node.id);
        const next = (children.get(current.node.id) ?? []).filter(node => !visited.has(node.id));
        rows.push({ ...current, childCount: next.length });
        const shown = current.shown && !collapsed.has(current.node.id);
        for (let i = next.length - 1; i >= 0; i--) {
            stack.push({ node: next[i], depth: current.depth + 1, shown });
        }
    }
    return rows;
}
