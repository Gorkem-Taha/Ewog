import type { CaptionDefinition } from "../types";
import { captionCaption } from "./caption";
import { noneCaption } from "./none";
import { speechbubbleCaption } from "./speechbubble";

export const CAPTIONS: CaptionDefinition[] = [
    noneCaption,
    captionCaption,
    speechbubbleCaption,
];
