import { type EwogLanguage, t } from "@api/EwogI18n";

export interface RawUser {
    id: string;
    username: string;
    global_name?: string | null;
}

export interface RawAttachment {
    id: string;
    filename: string;
    size: number;
    url: string;
    content_type?: string;
}

export interface RawEmbed {
    title?: string;
    description?: string;
    url?: string;
    author?: { name?: string; };
    image?: { url?: string; };
    thumbnail?: { url?: string; };
}

export interface RawMessage {
    id: string;
    type: number;
    content: string;
    timestamp: string;
    edited_timestamp?: string | null;
    author: RawUser;
    attachments: RawAttachment[];
    embeds: RawEmbed[];
    mentions: RawUser[];
    sticker_items?: { name: string; }[];
    reactions?: { emoji: { name: string | null; }; count: number; }[];
    referenced_message?: RawMessage | null;
}

export interface ArchiveInput {
    title: string;
    subtitle: string;
    lang?: EwogLanguage;
    messages: RawMessage[];
    avatars: Map<string, string>;
    files: Map<string, string>;
    channelName(id: string): string;
}

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c] ?? c);
const nameOf = (user: RawUser) => user.global_name || user.username;
const dateLocale = (lang?: EwogLanguage) => (lang === "tr" ? "tr-TR" : "en-US");
const formatTime = (iso: string, lang?: EwogLanguage) => new Date(iso).toLocaleString(dateLocale(lang), { dateStyle: "medium", timeStyle: "short" });
const formatSize = (bytes: number) => bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

function markdown(text: string, message: RawMessage, input: ArchiveInput) {
    const blocks: string[] = [];
    let html = escape(text).replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, code: string) => {
        blocks.push(`<pre>${code}</pre>`);
        return `\u0000${blocks.length - 1}\u0000`;
    });
    html = html
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
        .replace(/__(.+?)__/g, "<u>$1</u>")
        .replace(/(?<![\w*])\*(?!\s)(.+?)\*(?!\w)/g, "<i>$1</i>")
        .replace(/~~(.+?)~~/g, "<s>$1</s>")
        .replace(/\|\|(.+?)\|\|/g, "<span class=\"spoiler\">$1</span>")
        .replace(/&lt;@!?(\d+)&gt;/g, (_, id: string) => {
            const user = message.mentions.find(u => u.id === id);
            return `<span class="mention">@${escape(user ? nameOf(user) : t("user", "kullanıcı", input.lang))}</span>`;
        })
        .replace(/&lt;#(\d+)&gt;/g, (_, id: string) => `<span class="mention">#${escape(input.channelName(id))}</span>`)
        .replace(/&lt;@&amp;\d+&gt;/g, `<span class="mention">@${t("role", "rol", input.lang)}</span>`)
        .replace(/&lt;a?:(\w+):\d+&gt;/g, ":$1:")
        .replace(/&lt;t:(\d+)(?::\w)?&gt;/g, (_, s: string) => new Date(Number(s) * 1000).toLocaleString(dateLocale(input.lang)))
        .replace(/(https?:\/\/[^\s<]+)/g, "<a href=\"$1\" target=\"_blank\" rel=\"noreferrer\">$1</a>")
        .replace(/\n/g, "<br>");
    return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => blocks[Number(i)]);
}

function attachmentHtml(a: RawAttachment, input: ArchiveInput) {
    const local = input.files.get(a.id);
    const href = escape(local ?? a.url);
    if (local && (a.content_type?.startsWith("image/") ?? /\.(png|jpe?g|gif|webp)$/i.test(a.filename))) {
        return `<a href="${href}" target="_blank"><img class="image" src="${href}" alt="${escape(a.filename)}" loading="lazy"></a>`;
    }
    if (local && a.content_type?.startsWith("video/")) return `<video class="image" src="${href}" controls preload="metadata"></video>`;
    return `<a class="file" href="${href}" target="_blank">📎 ${escape(a.filename)} <small>${formatSize(a.size)}${local ? "" : ` · ${t("no local copy", "yerel kopya yok", input.lang)}`}</small></a>`;
}

function messageHtml(m: RawMessage, grouped: boolean, input: ArchiveInput) {
    const reply = m.referenced_message
        ? `<div class="reply">↪ <b>${escape(nameOf(m.referenced_message.author))}</b> ${escape(m.referenced_message.content.slice(0, 120)) || `<i>${t("attachment", "ek", input.lang)}</i>`}</div>`
        : "";
    const head = grouped
        ? ""
        : `<img class="avatar" src="${escape(input.avatars.get(m.author.id) ?? "")}" alt=""><div class="head"><b>${escape(nameOf(m.author))}</b> <span class="time">${formatTime(m.timestamp, input.lang)}</span></div>`;
    const content = m.content ? `<div class="content">${markdown(m.content, m, input)}${m.edited_timestamp ? ` <small>(${t("edited", "düzenlendi", input.lang)})</small>` : ""}</div>` : "";
    const embeds = m.embeds.filter(e => e.title || e.description).map(e => `<div class="embed">${e.author?.name ? `<small>${escape(e.author.name)}</small>` : ""}${e.title ? `<b>${e.url ? `<a href="${escape(e.url)}" target="_blank">${escape(e.title)}</a>` : escape(e.title)}</b>` : ""}${e.description ? `<p>${markdown(e.description, m, input)}</p>` : ""}</div>`).join("");
    const stickers = m.sticker_items?.map(s => `<div class="file">🏷️ ${t("Sticker", "Çıkartma", input.lang)}: ${escape(s.name)}</div>`).join("") ?? "";
    const reactions = m.reactions?.length ? `<div class="reactions">${m.reactions.map(r => `<span>${escape(r.emoji.name ?? "?")} ${r.count}</span>`).join("")}</div>` : "";

    return `<div class="message${grouped ? " grouped" : ""}" id="m${m.id}">${reply}${head}<div class="body">${content}${m.attachments.map(a => attachmentHtml(a, input)).join("")}${embeds}${stickers}${reactions}</div></div>`;
}

export function buildHtml(input: ArchiveInput) {
    let previous: RawMessage | undefined;
    let lastDay = "";
    const rows: string[] = [];

    for (const m of input.messages) {
        const day = new Date(m.timestamp).toLocaleDateString(dateLocale(input.lang), { dateStyle: "long" });
        if (day !== lastDay) {
            rows.push(`<div class="day"><span>${day}</span></div>`);
            lastDay = day;
            previous = undefined;
        }
        const grouped = Boolean(previous && previous.author.id === m.author.id && !m.referenced_message && Date.parse(m.timestamp) - Date.parse(previous.timestamp) < 7 * 60_000);
        rows.push(messageHtml(m, grouped, input));
        previous = m;
    }

    return `<!doctype html>
<html lang="${input.lang === "tr" ? "tr" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(input.title)}</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; font: 15px/1.45 "gg sans", "Noto Sans", system-ui, sans-serif; color: #dbdee1; background: #1e1f22; }
header { position: sticky; top: 0; z-index: 1; padding: 14px 24px; background: #2b2d31; border-bottom: 1px solid #111214; }
header h1 { margin: 0; font-size: 18px; } header p { margin: 2px 0 0; color: #949ba4; font-size: 13px; }
main { max-width: 980px; margin: 0 auto; padding: 12px 16px 40px; }
.day { display: flex; align-items: center; margin: 18px 0 8px; color: #949ba4; font-size: 12px; font-weight: 600; }
.day::before, .day::after { content: ""; flex: 1; height: 1px; background: #3f4147; } .day span { padding: 0 10px; }
.message { position: relative; padding: 4px 8px 4px 64px; min-height: 44px; } .message.grouped { min-height: 0; padding-top: 1px; }
.message:hover { background: #2e3035; }
.avatar { position: absolute; left: 8px; top: 6px; width: 40px; height: 40px; border-radius: 50%; }
.head b { color: #f2f3f5; } .time { margin-left: 6px; color: #949ba4; font-size: 12px; }
.reply { margin: 0 0 2px; color: #949ba4; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.content { white-space: normal; overflow-wrap: anywhere; } small { color: #949ba4; }
a { color: #00a8fc; } code { padding: 1px 4px; border-radius: 4px; background: #2b2d31; font-size: 13px; }
pre { padding: 10px; border-radius: 6px; background: #2b2d31; white-space: pre-wrap; font-size: 13px; }
.mention { padding: 0 3px; border-radius: 4px; color: #c9cdfb; background: rgb(88 101 242 / 30%); }
.spoiler { color: transparent; background: #111214; border-radius: 3px; } .spoiler:hover { color: inherit; background: transparent; }
.image { display: block; max-width: min(420px, 100%); max-height: 360px; margin-top: 6px; border-radius: 8px; }
.file { display: inline-block; margin-top: 6px; padding: 8px 12px; border-radius: 8px; background: #2b2d31; color: #dbdee1; text-decoration: none; }
.embed { max-width: 520px; margin-top: 6px; padding: 8px 12px; border-left: 4px solid #4e5058; border-radius: 4px; background: #2b2d31; }
.embed p { margin: 4px 0 0; } .reactions { display: flex; gap: 6px; margin-top: 4px; }
.reactions span { padding: 1px 8px; border-radius: 8px; background: #2b2d31; font-size: 13px; }
</style>
</head>
<body>
<header><h1>${escape(input.title)}</h1><p>${escape(input.subtitle)}</p></header>
<main>${rows.join("\n")}</main>
</body>
</html>`;
}
