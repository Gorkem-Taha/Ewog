import type { Channel } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";

const CHANNEL_TYPES = {
    [ChannelType.GUILD_TEXT]: { group: "text", label: "Metin" },
    [ChannelType.GUILD_ANNOUNCEMENT]: { group: "text", label: "Duyuru" },
    [ChannelType.GUILD_FORUM]: { group: "forum", label: "Forum" },
    [ChannelType.GUILD_MEDIA]: { group: "forum", label: "Medya" },
    [ChannelType.GUILD_VOICE]: { group: "voice", label: "Ses" },
    [ChannelType.GUILD_STAGE_VOICE]: { group: "voice", label: "Sahne" },
    [ChannelType.GUILD_DIRECTORY]: { group: "text", label: "Dizin" },
    [ChannelType.GUILD_STORE]: { group: "text", label: "Mağaza" }
} as const;

export const FILTERS = { all: "Tümü", text: "Metin ve duyuru", forum: "Forum ve medya", voice: "Ses ve sahne" } as const;
export type MapFilter = keyof typeof FILTERS;
type MapChannelType = keyof typeof CHANNEL_TYPES;
type MapChannelKind = typeof CHANNEL_TYPES[MapChannelType];

export interface ChannelRow {
    channel: Channel;
    kind: MapChannelKind;
}

export interface MapSection {
    category?: Channel;
    rows: ChannelRow[];
}

function channelKind(type: ChannelType): MapChannelKind | undefined {
    if (Object.hasOwn(CHANNEL_TYPES, type)) return CHANNEL_TYPES[type as MapChannelType];
}

const sorted = (a: Channel, b: Channel) => (a.position ?? 0) - (b.position ?? 0) ||
    a.id.length - b.id.length || a.id.localeCompare(b.id);

const fold = (text: string) => text.toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ı", "i");

export function groupChannels(channels: readonly Channel[]) {
    const uncategorized: MapSection = { rows: [] };
    const categories = new Map<string, MapSection>();
    for (const channel of channels.filter(channel => channel.type === ChannelType.GUILD_CATEGORY).sort(sorted)) {
        categories.set(channel.id, { category: channel, rows: [] });
    }

    for (const channel of channels) {
        const kind = channelKind(channel.type);
        if (!kind) continue;
        const parent = categories.get(channel.parent_id) ?? uncategorized;
        parent.rows.push({ channel, kind });
    }

    const sections = [...categories.values()];
    if (uncategorized.rows.length) sections.unshift(uncategorized);
    for (const section of sections) {
        section.rows.sort((a, b) => Number(a.kind.group === "voice") - Number(b.kind.group === "voice") || sorted(a.channel, b.channel));
    }
    return sections;
}

export function filterSections(sections: readonly MapSection[], query: string, filter: MapFilter) {
    const terms = fold(query.replace(/<#(\d+)>/g, "$1").replace(/(^|\s)#/g, "$1")).trim().split(/\s+/).filter(Boolean);
    if (!terms.length && filter === "all") return sections;
    return sections.flatMap(section => {
        const category = fold(section.category?.name ?? "Kategorisiz");
        const rows = section.rows.filter(({ channel, kind }) => {
            if (filter !== "all" && kind.group !== filter) return false;
            const text = `${category} ${fold(channel.name)} ${fold(kind.label)}`;
            return terms.every(term => /^\d{15,20}$/.test(term) ? channel.id === term || section.category?.id === term : text.includes(term));
        });
        const categoryMatches = filter === "all" && terms.every(term => /^\d{15,20}$/.test(term) ? section.category?.id === term : category.includes(term));
        return rows.length || categoryMatches ? [{ ...section, rows }] : [];
    });
}
