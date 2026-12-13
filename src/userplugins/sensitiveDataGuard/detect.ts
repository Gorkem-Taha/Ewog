import { t } from "@api/EwogI18n";

export interface SensitiveHit {
    label: string;
    sample: string;
    critical: boolean;
}

const digits = (text: string) => text.replace(/\D/g, "");
const mask = (text: string, start = 2, end = 2) => text.length <= start + end ? "*".repeat(text.length) : `${text.slice(0, start)}${"*".repeat(Math.min(text.length - start - end, 8))}${end ? text.slice(-end) : ""}`;

function validTc(id: string) {
    const d = [...id].map(Number);
    const tenth = ((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10;
    return (tenth + 10) % 10 === d[9] && d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

function validLuhn(number: string) {
    let sum = 0;
    for (let i = 0; i < number.length; i++) {
        let n = Number(number[number.length - 1 - i]);
        if (i % 2) n = n * 2 > 9 ? n * 2 - 9 : n * 2;
        sum += n;
    }
    return sum % 10 === 0;
}

function validIban(raw: string) {
    const iban = raw.replace(/\s/g, "").toUpperCase();
    if (iban.length < 15 || iban.length > 34) return false;
    const moved = iban.slice(4) + iban.slice(0, 4);
    let rest = 0;
    for (const ch of moved) {
        const value = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
        for (const d of value) rest = (rest * 10 + Number(d)) % 97;
    }
    return rest === 1;
}

const PATTERNS: { labelEn: string; labelTr: string; re: RegExp; critical: boolean; contact?: boolean; check?(match: string): boolean; show(match: string): string; }[] = [
    { labelEn: "Discord token", labelTr: "Discord token'ı", re: /[MNO][\w-]{23,27}\.[\w-]{6}\.[\w-]{25,40}/g, critical: true, show: m => mask(m, 6, 0) },
    { labelEn: "Private key", labelTr: "Özel anahtar", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, critical: true, show: () => "-----BEGIN PRIVATE KEY-----" },
    { labelEn: "API key", labelTr: "API anahtarı", re: /\b(?:sk-[\w-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[\w-]{10,}|AIza[\w-]{35})\b/g, critical: true, show: m => mask(m, 4, 0) },
    { labelEn: "Password", labelTr: "Şifre", re: /(?:şifre|sifre|parola|password|passwd|pass|pw)(?:m|niz|n)?\s*[:=]\s*\S{3,}/gi, critical: true, show: m => `${m.split(/[:=]/)[0].trim()}: ••••` },
    { labelEn: "IBAN", labelTr: "IBAN", re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/gi, critical: true, check: validIban, show: m => mask(m.replace(/\s/g, ""), 4, 2) },
    { labelEn: "Card number", labelTr: "Kart numarası", re: /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g, critical: true, check: m => digits(m).length >= 13 && validLuhn(digits(m)), show: m => `**** ${digits(m).slice(-4)}` },
    { labelEn: "National ID number", labelTr: "TC kimlik numarası", re: /(?<![\d.])[1-9]\d{10}(?![\d.])/g, critical: true, check: validTc, show: m => mask(m, 3, 2) },
    { labelEn: "Phone number", labelTr: "Telefon numarası", re: /(?<!\d)(?:\+90[ -]?|0)?5\d{2}[ -]?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)/g, critical: false, contact: true, show: m => mask(digits(m), 3, 2) },
    { labelEn: "Email address", labelTr: "E-posta adresi", re: /[\w.+-]+@[\w-]+\.[\w.-]+/g, critical: false, contact: true, show: m => mask(m, 2, m.length - m.indexOf("@")) }
];

export function findSensitive(text: string, contacts: boolean): SensitiveHit[] {
    const hits: SensitiveHit[] = [];
    const used: [number, number][] = [];
    for (const p of PATTERNS) {
        if (p.contact && !contacts) continue;
        for (const match of text.matchAll(p.re)) {
            const start = match.index;
            const end = start + match[0].length;
            if (used.some(([a, b]) => start < b && end > a)) continue;
            if (p.check && !p.check(match[0])) continue;
            used.push([start, end]);
            hits.push({ label: t(p.labelEn, p.labelTr), sample: p.show(match[0]), critical: p.critical });
        }
    }
    return hits;
}
