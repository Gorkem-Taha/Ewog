import { getEwogLanguage } from "@api/EwogI18n";

import { parseChannelPath } from "./actions";
import { CATEGORIES, categoryOf, type Report } from "./store";

const lower = (value: string) => value.toLocaleLowerCase(getEwogLanguage() === "tr" ? "tr" : "en");
const linkPrefix = /^https?:\/\/(?:(?:www|ptb|canary)\.)?discord(?:app)?\.com(?=\/channels\/)/i;

export function reportSearch(query: string): (report: Report) => boolean {
    const terms = query.match(/id:\s*\S+|\S+/gi) ?? [];
    if (!terms.length) return () => true;

    const criteria = terms.map(term => {
        const explicit = /^id:/i.test(term);
        const token = explicit ? term.slice(3).trim() : term;
        const mention = /^<[@#][!&]?(\d+)>$/.exec(token);
        const path = parseChannelPath(token.replace(linkPrefix, "").split(/[?#]/, 1)[0]);
        if (path) return { path };
        if (mention || explicit || /^\d{15,}$/.test(token)) return { id: lower(mention?.[1] ?? token), searchText: !mention && !explicit };
        return { text: lower(token) };
    });

    return report => {
        const path = parseChannelPath(report.jump);
        const place = {
            guildId: report.guildId ?? path?.guildId,
            channelId: report.channelId ?? path?.channelId,
            messageId: report.messageId ?? path?.messageId
        };
        const ids = [report.id, report.userId, place.guildId, place.channelId, place.messageId,
            ...report.roleIds ?? [], ...report.members?.map(member => member.id) ?? []];
        let text: string | undefined;
        const getText = () => text ??= lower([
            report.title,
            report.text,
            report.category && CATEGORIES[categoryOf(report)].name,
            report.category && CATEGORIES[categoryOf(report)].nameTr,
            ...report.lines ?? [],
            ...report.members?.flatMap(member => [member.name, member.detail]) ?? []
        ].join(" ").replaceAll("**", ""));
        const hasId = (queryId: string) => ids.some(id => id && lower(id) === queryId);

        return criteria.every(criterion => {
            if (criterion.path) {
                const { guildId, channelId, messageId } = criterion.path;
                return place.guildId === guildId && place.channelId === channelId && (!messageId || place.messageId === messageId);
            }
            if (criterion.id) return hasId(criterion.id) || Boolean(criterion.searchText && getText().match(/\d{15,}/g)?.includes(criterion.id));
            return criterion.text !== undefined && (getText().includes(criterion.text) || hasId(criterion.text));
        });
    };
}
