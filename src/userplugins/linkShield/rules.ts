import { type EwogLanguage, t } from "@api/EwogI18n";

export type RiskLevel = "danger" | "warn";

export interface Risk {
    target: string;
    level: RiskLevel;
    reason: string;
}

const IP_LOGGERS = new Set([
    "grabify.link", "grabify.org", "iplogger.org", "iplogger.com", "iplogger.ru", "iplogger.co", "iplogger.info", "iplogger.cn",
    "2no.co", "yip.su", "iplis.ru", "ipgrabber.ru", "ipgraber.ru", "iplog.co", "ezstat.ru", "blasze.com", "blasze.tk",
    "ps3cfw.com", "urlz.fr", "bmwforum.co", "leancoding.co", "quickmessage.us", "spottyfly.com", "stopify.co",
    "curiouscat.club", "catsnthings.fun", "catsnthing.com", "gyazos.com", "wiredgeeks.com", "partpicker.shop",
    "sportshub.bar", "locations.quest", "lovebird.guru", "trulove.guru", "dateing.club", "otherhalf.life", "shrekis.life",
    "datasig.io", "datauth.io", "headshot.monster", "gaming-at-my.best", "progaming.monster", "yourmy.monster",
    "screenshare.host", "imageshare.best", "screenshot.best", "gamingfun.me", "mypic.icu", "joinmy.site",
    "fortnitechat.site", "fortnight.space", "freegiftcards.co", "youshouldclick.us", "xn--yutube-iqc.com", "iplogger.de",
    "canarytokens.com", "webresolver.nl", "ip-tracker.org", "whatstheirip.com", "ipgrab.org"
]);

const SHORTENERS = new Set([
    "bit.ly", "tinyurl.com", "cutt.ly", "is.gd", "goo.su", "rb.gy", "shorturl.at", "tiny.cc", "rebrand.ly", "t.ly", "v.gd",
    "ow.ly", "buff.ly", "s.id", "shorturl.asia", "clck.ru", "bitly.ws", "lnk.bio", "u.to", "qps.ru", "linktr.ee", "adf.ly", "shorte.st"
]);

const BRANDS: Record<string, string[]> = {
    discord: ["discord.com", "discord.gg", "discordapp.com", "discordapp.net", "discord.media", "discord.gift", "discord.new", "dis.gd", "discordstatus.com", "discord.dev", "discord.co", "discord.design", "discord.store"],
    discordapp: ["discordapp.com", "discordapp.net"],
    steamcommunity: ["steamcommunity.com"],
    steampowered: ["steampowered.com"],
    steam: ["steamcommunity.com", "steampowered.com", "steamstatic.com", "steam.tv", "steamdeck.com", "steamgames.com"],
    roblox: ["roblox.com", "rbxcdn.com"],
    epicgames: ["epicgames.com"],
    instagram: ["instagram.com"],
    paypal: ["paypal.com", "paypal.me"],
    spotify: ["spotify.com", "spotify.link"],
    twitch: ["twitch.tv"],
    youtube: ["youtube.com", "youtu.be"],
    riotgames: ["riotgames.com"],
    valorant: ["playvalorant.com"],
    faceit: ["faceit.com"],
    binance: ["binance.com"],
    microsoft: ["microsoft.com", "live.com", "office.com"],
    google: ["google.com", "goo.gl", "g.co"]
};

const KNOWN_THIRD_PARTY = new Set(["discord.js.org", "discordjs.guide", "discordbotlist.com", "discord.bots.gg", "discordpy.readthedocs.io", "discord-api-types.dev", "discordlookup.com", "steamdb.info", "steamladder.com", "steamid.io", "steamrep.com"]);

const COMMON_WORDS = new Set(["stream", "streams", "switch", "stitch", "finance", "facet", "goggle", "goggles", "discard", "spotted", "robots", "youtuber", "twitcher"]);

const BAIT_WORDS = ["nitro", "gift", "free", "airdrop", "claim", "promo", "verify", "verification", "login", "giveaway", "hediye", "bedava", "odul", "drop", "bonus", "trade", "skins", "case", "reward"];

export const DANGEROUS_EXTENSIONS = new Set(["exe", "scr", "bat", "cmd", "com", "msi", "jar", "vbs", "vbe", "js", "jse", "wsf", "ps1", "lnk", "hta", "reg", "dll", "cpl", "pif", "apk", "sh", "appimage", "desktop", "run", "bin", "iso", "img", "vhd"]);

const HOMOGLYPHS: [RegExp, string][] = [[/rn/g, "m"], [/vv/g, "w"], [/0/g, "o"], [/[1l|!]/g, "i"], [/3/g, "e"], [/4/g, "a"], [/5|\$/g, "s"], [/7/g, "t"], [/8/g, "b"], [/[ıíìï]/g, "i"], [/[üúù]/g, "u"], [/[öóò]/g, "o"], [/[çć]/g, "c"], [/[şś]/g, "s"], [/[ğ]/g, "g"], [/-/g, ""]];

const skeleton = (text: string) => HOMOGLYPHS.reduce((s, [from, to]) => s.replace(from, to), text.toLowerCase());

function distance(a: string, b: string) {
    if (Math.abs(a.length - b.length) > 2) return 3;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = row;
    }
    return prev[b.length];
}

const endsWithDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function brandRisk(host: string, lang?: EwogLanguage): Risk | undefined {
    if (KNOWN_THIRD_PARTY.has(host)) return;
    const labels = host.split(".").slice(0, -1);
    const officials = Object.values(BRANDS).flat();
    if (officials.some(d => endsWithDomain(host, d))) return;

    const disguised = officials.find(d => host.startsWith(`${d}.`) || host.includes(`.${d}.`));
    if (disguised) {
        const actualRoot = host.split(".").slice(-2).join(".");
        return {
            target: host,
            level: "danger",
            reason: t(
                `Starts with ${disguised}, but the real domain is ${actualRoot}`,
                `Başında ${disguised} yazıyor ama asıl adres ${actualRoot}`,
                lang
            )
        };
    }

    for (const [brand, domains] of Object.entries(BRANDS)) {
        const brandSkeleton = skeleton(brand);
        for (const label of labels) {
            const skel = skeleton(label);
            const parts = label.split(/[-_]/);
            if (skel === brandSkeleton && label !== brand) {
                return {
                    target: host,
                    level: "danger",
                    reason: t(
                        `Impersonates ${domains[0]} using lookalike characters`,
                        `${domains[0]} adresini taklit ediyor (benzer görünen harflerle yazılmış)`,
                        lang
                    )
                };
            }
            if (brand.length >= 6 && !COMMON_WORDS.has(label) && skel !== brandSkeleton && distance(skel, brandSkeleton) <= (brand.length > 7 ? 2 : 1)) {
                return {
                    target: host,
                    level: "danger",
                    reason: t(
                        `Very similar to ${domains[0]} and may be a typosquatting phishing domain`,
                        `${domains[0]} adresine çok benziyor, harf hatasıyla yazılmış sahte bir adres olabilir`,
                        lang
                    )
                };
            }
            if (skel.includes(brandSkeleton) && (parts.length > 1 || label !== brand) && BAIT_WORDS.some(w => host.includes(w))) {
                return {
                    target: host,
                    level: "danger",
                    reason: t(
                        `Unofficial domain combining ${brand} with bait words such as gift, free, or login`,
                        `${brand} adını ve "hediye, bedava, giriş" gibi tuzak kelimeleri kullanan resmi olmayan bir adres`,
                        lang
                    )
                };
            }
        }
    }
}

export function linkRisks(rawUrl: string, lang?: EwogLanguage): Risk[] {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return [];
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return [];

    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const risks: Risk[] = [];

    if ([...IP_LOGGERS].some(d => endsWithDomain(host, d))) {
        risks.push({
            target: host,
            level: "danger",
            reason: t(
                "Known IP logger service that records your IP address and location",
                "IP adresini ve konumunu kaydeden bir servis (IP logger)",
                lang
            )
        });
    }
    const brand = brandRisk(host, lang);
    if (brand) risks.push(brand);
    if (host.split(".").some(l => l.startsWith("xn--"))) {
        risks.push({
            target: host,
            level: "warn",
            reason: t(
                "Uses internationalized Punycode characters that can mimic another domain",
                "Farklı bir alfabeyle yazılmış adres, gerçek adrese benzer görünebilir",
                lang
            )
        });
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[")) {
        risks.push({
            target: host,
            level: "warn",
            reason: t(
                "Points directly to an IP address instead of a domain name",
                "Alan adı yerine doğrudan IP adresine gidiyor",
                lang
            )
        });
    }
    if ([...SHORTENERS].some(d => endsWithDomain(host, d))) {
        risks.push({
            target: host,
            level: "warn",
            reason: t(
                "Shortened link hiding the real destination",
                "Kısaltılmış link, gerçek hedef görünmüyor",
                lang
            )
        });
    }

    const ext = url.pathname.split(".").at(-1)?.toLowerCase();
    if (ext && url.pathname.includes(".") && DANGEROUS_EXTENSIONS.has(ext)) {
        risks.push({
            target: url.pathname.split("/").at(-1) ?? host,
            level: "warn",
            reason: t(
                `Executable file (.${ext}) that could harm your computer`,
                `Çalıştırılabilir dosya (.${ext}), bilgisayarına zarar verebilir`,
                lang
            )
        });
    }

    return risks;
}

const URL_RE = /https?:\/\/[^\s<>()"'`]+/gi;
const MASKED_RE = /\[([^\]]{1,200})\]\(<?(https?:\/\/[^\s)>]+)>?\)/gi;

export function messageRisks(content: string, attachments: { filename: string; }[], lang?: EwogLanguage) {
    const risks: Risk[] = [];
    const seen = new Set<string>();
    const add = (list: Risk[]) => {
        for (const r of list) {
            const key = `${r.target}:${r.reason}`;
            if (!seen.has(key)) {
                seen.add(key);
                risks.push(r);
            }
        }
    };

    for (const match of content.matchAll(MASKED_RE)) {
        const shown = /([a-z0-9-]+\.)+[a-z]{2,}/i.exec(match[1])?.[0]?.toLowerCase().replace(/^www\./, "");
        const real = (() => {
            try {
                return new URL(match[2]).hostname.toLowerCase().replace(/^www\./, "");
            } catch {
                return undefined;
            }
        })();
        if (shown && real && !endsWithDomain(real, shown)) {
            const brandShown = Object.values(BRANDS).flat().some(d => endsWithDomain(shown, d));
            add([{
                target: real,
                level: brandShown ? "danger" : "warn",
                reason: t(
                    `Displays ${shown} but actually leads to ${real}`,
                    `Linkte ${shown} yazıyor ama ${real} adresine gidiyor`,
                    lang
                )
            }]);
        }
    }
    for (const match of content.matchAll(URL_RE)) add(linkRisks(match[0].replace(/[.,!?;:]+$/, ""), lang));
    for (const { filename } of attachments) {
        const ext = filename.split(".").at(-1)?.toLowerCase();
        if (ext && filename.includes(".") && DANGEROUS_EXTENSIONS.has(ext)) {
            add([{
                target: filename,
                level: "warn",
                reason: t(
                    `Executable file (.${ext}), verify before opening`,
                    `Çalıştırılabilir dosya (.${ext}), açmadan önce emin ol`,
                    lang
                )
            }]);
        }
    }
    return risks;
}
