import patternData from "./patterns.json";

const PATTERNS: Record<string, Record<string, number>> = patternData;
const CONTEXT_SIZE = 10;
const TURKISH: Record<string, string> = { c: "ç", C: "Ç", g: "ğ", G: "Ğ", i: "ı", I: "İ", o: "ö", O: "Ö", s: "ş", S: "Ş", u: "ü", U: "Ü" };

const asciify: Record<string, string> = {};
const downcaseAsciify: Record<string, string> = {};
const upcaseAccents: Record<string, string> = {};
const toggleAccent: Record<string, string> = {};

for (let code = 97; code <= 122; code++) {
    const ch = String.fromCharCode(code);
    downcaseAsciify[ch] = downcaseAsciify[ch.toUpperCase()] = ch;
    upcaseAccents[ch] = upcaseAccents[ch.toUpperCase()] = ch;
}
for (const [ascii, turkish] of Object.entries(TURKISH)) {
    asciify[turkish] = ascii;
    downcaseAsciify[turkish] = ascii.toLowerCase();
    upcaseAccents[turkish] = ascii.toUpperCase();
    toggleAccent[ascii] = turkish;
    toggleAccent[turkish] = ascii;
}
Object.assign(upcaseAccents, { i: "i", I: "I", "İ": "i", "ı": "I" });

function context(chars: string[], pos: number) {
    const s = Array<string>(2 * CONTEXT_SIZE + 1).fill(" ");
    s[CONTEXT_SIZE] = "X";

    let i = CONTEXT_SIZE + 1;
    let space = false;
    for (let index = pos + 1; i < s.length && !space && index < chars.length; i++, index++) {
        const x = downcaseAsciify[chars[index]];
        if (x) {
            s[i] = x;
            space = false;
        } else if (space) {
            i++;
        } else {
            space = true;
        }
    }
    s.length = Math.min(i, s.length);

    space = false;
    for (let j = CONTEXT_SIZE - 1, index = pos - 1; j >= 0 && index >= 0; j--, index--) {
        const x = upcaseAccents[chars[index]];
        if (x) {
            s[j] = x;
            space = false;
        } else if (space) {
            j--;
        } else {
            space = true;
        }
    }
    return s.join("");
}

function matchPattern(chars: string[], pos: number, decisions: Record<string, number>) {
    let rank = decisions.length * 2;
    const str = context(chars, pos);
    for (let start = 0; start <= CONTEXT_SIZE; start++) {
        for (let end = CONTEXT_SIZE + 1; end <= str.length; end++) {
            const r = decisions[str.substring(start, end)];
            if (r && Math.abs(r) < Math.abs(rank)) rank = r;
        }
    }
    return rank > 0;
}

function needsCorrection(chars: string[], pos: number) {
    const ch = chars[pos];
    const tr = asciify[ch] ?? ch;
    const decisions = PATTERNS[tr.toLowerCase()];
    const match = decisions !== undefined && matchPattern(chars, pos, decisions);
    if (tr === "I") return ch === tr ? !match : match;
    return ch === tr ? match : !match;
}

export function deasciify(text: string) {
    const chars = text.split("");
    for (let pos = 0; pos < chars.length; pos++) {
        if (needsCorrection(chars, pos)) chars[pos] = toggleAccent[chars[pos]] ?? chars[pos];
    }
    return chars.join("");
}
