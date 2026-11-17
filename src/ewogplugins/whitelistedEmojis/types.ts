export interface ContextMenuEmoji {
    type: string;
    id: string;
    name: string;
    surrogates?: string;
}

export interface Target {
    dataset: ContextMenuEmoji;
}

export interface SavedEmoji {
    type: string;
    id: string;
    name: string;
    guildId?: string;
    surrogates?: string;
    url?: string;
    animated?: boolean;
}
