import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Message } from "@ewog/discord-types";
import { addReport } from "@userplugins/reportsHub";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { parseUrl } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import { Alerts, showToast } from "@webpack/common";

import {
    loadSecurityLog,
    recordSecurityEvent,
    type SecurityThreatKind
} from "./store";

export {
    clearSecurityLog,
    loadSecurityLog,
    type NewSecurityThreatEvent,
    recordSecurityEvent,
    SECURITY_LOG_KEY,
    type SecurityThreatEvent,
    type SecurityThreatKind,
    useSecurityLog
} from "./store";

const cl = classNameFactory("vc-aguard-");
const logger = new Logger("AccountGuard");

const settings = definePluginSettings({
    blockDangerousDownloads: {
        type: OptionType.BOOLEAN,
        description: "Block clicks on dangerous executables, disguised double-extension files, and external SVG links, and warn beneath suspicious attachments.",
        default: true
    },
    blockIpGrabbersAndPhishing: {
        type: OptionType.BOOLEAN,
        description: "Block clicks on known IP grabber domains and Discord or Steam phishing lookalike domains.",
        default: true
    },
    guardOAuthLinks: {
        type: OptionType.BOOLEAN,
        description: "Pause Discord OAuth2 authorization links with high-risk scopes and list the requested permissions first.",
        default: true
    },
    blockTokenLeak: {
        type: OptionType.BOOLEAN,
        description: "Block outgoing messages that contain a Discord account token before they are sent.",
        default: true
    }
});

const ACCESSORY_KEYS: ["blockDangerousDownloads"] = ["blockDangerousDownloads"];

const DANGEROUS_EXTENSIONS = new Set([
    "exe", "scr", "bat", "cmd", "ps1", "vbs", "vbe", "js", "jse", "wsf",
    "msi", "msp", "jar", "hta", "lnk", "com", "pif", "cpl", "reg",
    "appimage", "sh", "dmg", "pkg"
]);

const DECOY_MEDIA_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico",
    "mp4", "mov", "avi", "mkv", "webm", "mp3", "wav", "ogg",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt"
]);

const DISGUISED_PAYLOAD_EXTENSIONS = new Set([
    "zip", "rar", "7z", "iso", "img", "cab", "tar", "gz", "tgz", "xz", "bz2",
    "apk", "dll", "sys", "html", "htm", "mht", "mhtml", "xhtml", "svg"
]);

const IP_GRABBER_DOMAINS = new Set([
    "grabify.link",
    "iplogger.org",
    "iplogger.com",
    "iplogger.ru",
    "iplogger.co",
    "iplogger.info",
    "iplogger.de",
    "ipgrabber.ru",
    "ezstat.ru",
    "canarytokens.com",
    "2no.co",
    "blasze.tk",
    "blasze.com",
    "yip.su",
    "bmwforum.co",
    "leancoding.co",
    "spottyfly.com",
    "stopify.co",
    "yoütu.be",
    "xn--yotu-1ra.be",
    "ps3cfw.com",
    "lovebird.guru",
    "trulove.guru",
    "dateing.club",
    "otherhalf.life",
    "shrekis.life",
    "headshot.monster",
    "gaming-at-my.best"
]);

const OFFICIAL_DOMAINS = [
    "discord.com",
    "discord.gg",
    "discordapp.com",
    "discordapp.net",
    "discord.media",
    "discord.gift",
    "discord.new",
    "dis.gd",
    "discordstatus.com",
    "discord.dev",
    "discord.co",
    "discord.design",
    "discord.store",
    "steamcommunity.com",
    "steampowered.com",
    "steamstatic.com",
    "steamgames.com",
    "steam.tv",
    "steamdeck.com"
] as const;

const SAFE_THIRD_PARTY_DOMAINS = new Set([
    "discord.js.org",
    "discordjs.guide",
    "discordbotlist.com",
    "discord.bots.gg",
    "discordpy.readthedocs.io",
    "discord-api-types.dev",
    "discordlookup.com",
    "steamdb.info",
    "steamladder.com",
    "steamid.io",
    "steamrep.com"
]);

const PHISHING_PATTERNS = [
    "disc0rd",
    "dlscord",
    "discorcl",
    "discrod",
    "dicsord",
    "disocrd",
    "discoord",
    "d1scord",
    "dlsc0rd",
    "discord-nitro",
    "discordnitro",
    "discordgift",
    "discord-gift",
    "discord-drop",
    "discord-promo",
    "discord-qr",
    "discord-verify",
    "free-nitro",
    "freenitro",
    "nitro-gift",
    "nitrogift",
    "steamcornmunity",
    "stearncornmunity",
    "steamcommunnity",
    "steamcommunitv",
    "steamcommunitiy",
    "steancommunity",
    "stearncommunity",
    "steamcommunlty",
    "steam-gift",
    "steamgift"
] as const;

const PHISHING_BAIT_WORDS = [
    "nitro", "gift", "free", "airdrop", "promo", "claim", "qr", "verify", "login", "giveaway"
] as const;

const HIGH_RISK_OAUTH_SCOPES: Record<string, readonly [string, string]> = {
    "guilds.join": [
        "Automatically add your account to servers without asking",
        "Hesabını sormadan otomatik olarak sunuculara ekleyebilir"
    ],
    "gdm.join": [
        "Add your account to group DMs",
        "Hesabını grup DM sohbetlerine ekleyebilir"
    ],
    email: [
        "Access your account email address",
        "Hesabının e-posta adresini görebilir"
    ],
    connections: [
        "Read your connected third-party accounts",
        "Bağlı üçüncü taraf hesaplarını okuyabilir"
    ],
    rpc: [
        "Control your local Discord client via RPC",
        "Yerel Discord istemcini RPC üzerinden kontrol edebilir"
    ],
    "messages.read": [
        "Read messages from channels and DMs",
        "Kanallardaki ve DM'lerdeki mesajlarını okuyabilir"
    ]
};

const DISCORD_TOKEN_RE = /(?:[MN][A-Za-z\d]{23,28}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}|mfa\.[A-Za-z\d_-]{84})/;

interface FileFinding {
    kind: "dangerous-file" | "svg-trap";
    filename: string;
    title: string;
    detail: string;
}

interface ClickThreat {
    kind: SecurityThreatKind;
    severity: "high" | "critical";
    title: string;
    detail: string;
    url: string;
    scopes?: string[];
}

function endsWithDomain(host: string, domain: string): boolean {
    return host === domain || host.endsWith(`.${domain}`);
}

function normalizeHost(hostname: string): string {
    return hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
}

function decodeSafe(value: string): string {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function openExternalUrl(url: string) {
    if (!IS_WEB && typeof EwogNative !== "undefined" && EwogNative.native?.openExternal) {
        void EwogNative.native.openExternal(url);
    } else {
        window.open(url, "_blank", "noopener,noreferrer");
    }
}

function inspectFilename(rawName: string, lang?: EwogLanguage): FileFinding | null {
    const trimmed = rawName.trim();
    if (!trimmed) return null;

    if (trimmed.includes("\u202E")) {
        return {
            kind: "dangerous-file",
            filename: trimmed,
            title: t("Disguised filename blocked", "Gizlenmiş dosya adı engellendi", lang),
            detail: t(
                `The filename "${trimmed}" contains a right-to-left override character commonly used to disguise executable files as images or documents.`,
                `"${trimmed}" dosya adı, çalıştırılabilir dosyaları resim veya belge gibi gizlemek için kullanılan ters yön karakteri içeriyor.`,
                lang
            )
        };
    }

    const cleaned = trimmed.replace(/[\s.]+$/, "");
    const parts = cleaned.split(".").map(part => part.toLowerCase()).filter(Boolean);
    if (parts.length < 2) return null;

    const lastExt = parts[parts.length - 1];
    const prevExt = parts.length >= 3 ? parts[parts.length - 2] : undefined;

    if (prevExt && DECOY_MEDIA_EXTENSIONS.has(prevExt) && (DANGEROUS_EXTENSIONS.has(lastExt) || DISGUISED_PAYLOAD_EXTENSIONS.has(lastExt))) {
        return {
            kind: lastExt === "svg" ? "svg-trap" : "dangerous-file",
            filename: trimmed,
            title: t("Disguised double-extension file blocked", "Çift uzantılı sahte dosya engellendi", lang),
            detail: t(
                `"${trimmed}" looks like a .${prevExt} file but actually ends in .${lastExt}. Attackers use double extensions to trick users into running malware.`,
                `"${trimmed}" dosyası .${prevExt} gibi görünüyor ancak gerçek uzantısı .${lastExt}. Saldırganlar zararlı yazılım çalıştırmak için çift uzantı kullanır.`,
                lang
            )
        };
    }

    if (lastExt === "svg") {
        return {
            kind: "svg-trap",
            filename: trimmed,
            title: t("External SVG link blocked (XSS risk)", "Harici SVG bağlantısı engellendi (XSS riski)", lang),
            detail: t(
                `"${trimmed}" is an SVG file. Raw SVG files can contain embedded JavaScript and phishing payloads when opened in a browser.`,
                `"${trimmed}" bir SVG dosyası. Ham SVG dosyaları tarayıcıda açıldığında gömülü JavaScript ve oltalama kodu çalıştırabilir.`,
                lang
            )
        };
    }

    if (DANGEROUS_EXTENSIONS.has(lastExt)) {
        return {
            kind: "dangerous-file",
            filename: trimmed,
            title: t("Dangerous executable download blocked", "Tehlikeli çalıştırılabilir dosya engellendi", lang),
            detail: t(
                `"${trimmed}" has a dangerous executable or script extension (.${lastExt}) that can compromise your device or steal your Discord account.`,
                `"${trimmed}" dosyası cihazına zarar verebilecek veya Discord hesabını çalabilecek tehlikeli bir uzantıya (.${lastExt}) sahip.`,
                lang
            )
        };
    }

    return null;
}

function checkOAuthThreat(url: URL): ClickThreat | null {
    const host = normalizeHost(url.hostname);
    if (!endsWithDomain(host, "discord.com") && !endsWithDomain(host, "discordapp.com")) return null;
    const normalizedPath = url.pathname.replace(/\/+$/, "").toLowerCase();
    if (!normalizedPath.endsWith("/oauth2/authorize")) return null;

    const rawScope = url.searchParams.get("scope");
    if (!rawScope) return null;

    const requested = rawScope.toLowerCase().split(/[\s,]+/).filter(Boolean);
    const risky = [...new Set(requested.filter(scope => Object.hasOwn(HIGH_RISK_OAUTH_SCOPES, scope)))];
    if (!risky.length) return null;

    return {
        kind: "oauth-trap",
        severity: "high",
        title: t("High-risk Discord OAuth2 permissions requested", "Yüksek riskli Discord OAuth2 izinleri isteniyor"),
        detail: t(
            `This authorization link requests sensitive account permissions: ${risky.join(", ")}.`,
            `Bu yetkilendirme bağlantısı hassas hesap izinleri istiyor: ${risky.join(", ")}.`
        ),
        url: url.href,
        scopes: risky
    };
}

function checkDomainThreat(url: URL): ClickThreat | null {
    const host = normalizeHost(url.hostname);

    for (const grabber of IP_GRABBER_DOMAINS) {
        if (endsWithDomain(host, grabber)) {
            return {
                kind: "ip-grabber",
                severity: "critical",
                title: t("IP grabber link blocked", "IP yakalayıcı bağlantı engellendi"),
                detail: t(
                    `${host} is a known IP grabber domain that can log your IP address, location, and device fingerprint.`,
                    `${host}, IP adresini, konumunu ve cihaz bilgilerini kaydedebilen bilinen bir IP yakalayıcı alan adıdır.`
                ),
                url: url.href
            };
        }
    }

    if (OFFICIAL_DOMAINS.some(domain => endsWithDomain(host, domain)) || SAFE_THIRD_PARTY_DOMAINS.has(host)) {
        return null;
    }

    const impersonatedOfficial = OFFICIAL_DOMAINS.find(
        domain => host.startsWith(`${domain}.`) || host.includes(`.${domain}.`)
    );
    if (impersonatedOfficial) {
        return {
            kind: "phishing-domain",
            severity: "critical",
            title: t("Phishing domain blocked", "Oltalama (phishing) alan adı engellendi"),
            detail: t(
                `${host} impersonates ${impersonatedOfficial} using a deceptive subdomain to steal accounts or credentials.`,
                `${host}, hesap veya şifre çalmak için sahte alt alan adı kullanarak ${impersonatedOfficial} adresini taklit ediyor.`
            ),
            url: url.href
        };
    }

    const matchedPattern = PHISHING_PATTERNS.find(pattern => host.includes(pattern));
    if (matchedPattern) {
        return {
            kind: "phishing-domain",
            severity: "critical",
            title: t("Phishing or fake Nitro link blocked", "Oltalama veya sahte Nitro bağlantısı engellendi"),
            detail: t(
                `${host} matches a known Discord or Steam phishing lookalike pattern and is likely an account theft scam.`,
                `${host}, bilinen bir Discord veya Steam oltalama kalıbıyla eşleşiyor ve büyük olasılıkla hesap çalma tuzağı.`
            ),
            url: url.href
        };
    }

    if ((host.includes("discord") || host.includes("steam")) && PHISHING_BAIT_WORDS.some(word => host.includes(word))) {
        return {
            kind: "phishing-domain",
            severity: "critical",
            title: t("Suspicious scam domain blocked", "Şüpheli dolandırıcılık alan adı engellendi"),
            detail: t(
                `${host} is an unofficial domain combining a brand name with scam bait keywords such as Nitro, gift, QR, or verify.`,
                `${host}, marka adını Nitro, hediye, QR veya doğrulama gibi tuzak kelimelerle birleştiren resmi olmayan bir alan adı.`
            ),
            url: url.href
        };
    }

    return null;
}

function checkFileThreat(url: URL, downloadAttr: string | null): ClickThreat | null {
    const candidates: string[] = [];
    if (downloadAttr) candidates.push(downloadAttr);

    const lastSegment = url.pathname.split("/").at(-1);
    if (lastSegment) candidates.push(decodeSafe(lastSegment));

    for (const candidate of candidates) {
        const finding = inspectFilename(candidate);
        if (finding) {
            return {
                kind: finding.kind,
                severity: "critical",
                title: finding.title,
                detail: finding.detail,
                url: url.href
            };
        }
    }

    return null;
}

function logThreat(threat: Omit<ClickThreat, "scopes">) {
    void recordSecurityEvent({
        kind: threat.kind,
        severity: threat.severity,
        title: threat.title,
        detail: threat.detail,
        url: threat.url,
        blocked: true
    }).catch(error => logger.error("Failed to record security event", error));

    void addReport({
        category: "other",
        tone: threat.severity === "critical" ? "danger" : "warning",
        title: threat.title,
        text: threat.detail,
        lines: threat.url ? [threat.url] : undefined
    }, { silent: true }).catch(error => logger.error("Failed to add report to ReportsHub", error));
}

function showThreatAlert(threat: ClickThreat) {
    const isOAuth = threat.kind === "oauth-trap";
    Alerts.show({
        title: threat.title,
        body: (
            <div className={cl("alert")}>
                <div className={cl("alert-box", isOAuth ? "warn" : "danger")}>
                    {threat.detail}
                </div>
                {threat.scopes && threat.scopes.length > 0 ? (
                    <ul className={cl("scopes")}>
                        {threat.scopes.map(scope => {
                            const desc = HIGH_RISK_OAUTH_SCOPES[scope];
                            return (
                                <li key={scope}>
                                    <span className={cl("scope-code")}>{scope}</span>
                                    {desc ? `: ${t(desc[0], desc[1])}` : ""}
                                </li>
                            );
                        })}
                    </ul>
                ) : null}
                <div className={cl("url")}>{threat.url}</div>
                <p className={cl("note")}>
                    {t(
                        "AccountGuard stopped this navigation to protect your account. Only continue if you completely trust the source.",
                        "AccountGuard hesabını korumak için bu yönlendirmeyi durdurdu. Yalnızca kaynağa tamamen güveniyorsan devam et."
                    )}
                </p>
            </div>
        ),
        confirmText: t("Cancel (Safe)", "İptal Et (Güvenli)"),
        secondaryConfirmText: t("Open Anyway", "Yine de Aç"),
        onConfirmSecondary: () => openExternalUrl(threat.url)
    });
}

function handleDocumentClick(event: MouseEvent) {
    if (event.defaultPrevented) return;
    if (!(event.target instanceof Element)) return;

    const anchor = event.target.closest("a[href]");
    if (!(anchor instanceof HTMLAnchorElement)) return;

    const url = parseUrl(anchor.href);
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return;

    const { blockDangerousDownloads, blockIpGrabbersAndPhishing, guardOAuthLinks } = settings.plain;

    const threat =
        (guardOAuthLinks ? checkOAuthThreat(url) : null)
        ?? (blockIpGrabbersAndPhishing ? checkDomainThreat(url) : null)
        ?? (blockDangerousDownloads ? checkFileThreat(url, anchor.getAttribute("download")) : null);

    if (!threat) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    logThreat(threat);
    showThreatAlert(threat);
}

function blockTokenIfPresent(content: string): { cancel: true; } | undefined {
    if (!settings.plain.blockTokenLeak) return;
    if (!DISCORD_TOKEN_RE.test(content)) return;

    const title = t("Discord token leak blocked", "Discord token sızıntısı engellendi");
    const detail = t(
        "An outgoing message containing a Discord account token was blocked before sending.",
        "Discord hesap token'ı içeren giden bir mesaj gönderilmeden önce engellendi."
    );

    void recordSecurityEvent({
        kind: "token-leak",
        severity: "critical",
        title,
        detail,
        blocked: true
    }).catch(error => logger.error("Failed to record token leak event", error));

    void addReport({
        category: "other",
        tone: "danger",
        title,
        text: detail
    }, { silent: true }).catch(error => logger.error("Failed to report token leak to ReportsHub", error));

    showToast({
        text: t(
            "Blocked! Your message contained a Discord account token.",
            "Engellendi! Mesajında Discord hesap token'ı tespit edildi."
        ),
        variant: "critical"
    });

    return { cancel: true };
}

interface AccessoryProps {
    message?: Message;
}

const AttachmentWarningBanner = ErrorBoundary.wrap(({ message }: AccessoryProps) => {
    const lang = useEwogLanguage();
    const { blockDangerousDownloads } = settings.use(ACCESSORY_KEYS);
    if (!blockDangerousDownloads || !message?.attachments?.length) return null;

    const findings: { id: string; finding: FileFinding; }[] = [];
    for (const attachment of message.attachments) {
        const finding = inspectFilename(attachment.filename, lang);
        if (finding) findings.push({ id: attachment.id, finding });
    }

    if (!findings.length) return null;

    return (
        <div className={cl("banner")}>
            <div className={cl("banner-title")}>
                {t(
                    "AccountGuard Warning: Suspicious attachment detected",
                    "AccountGuard Uyarısı: Şüpheli ek dosya tespit edildi",
                    lang
                )}
            </div>
            <ul className={cl("banner-list")}>
                {findings.map(({ id, finding }) => (
                    <li key={id}>
                        <b>{finding.filename}</b>: {finding.detail}
                    </li>
                ))}
            </ul>
        </div>
    );
}, { noop: true });

export default definePlugin({
    name: "AccountGuard",
    description: "Protects your Discord account by blocking dangerous downloads, disguised files, SVG traps, IP grabbers, phishing domains, high-risk OAuth2 links, and outgoing token leaks.",
    tags: ["Utility", "Chat"],
    authors: [EwogDevs.OWog],
    dependencies: ["MessageEventsAPI", "ReportsHub"],
    enabledByDefault: true,
    settings,

    start() {
        document.addEventListener("click", handleDocumentClick, true);
        void loadSecurityLog().catch(error => logger.error("Failed to load security log", error));
    },

    stop() {
        document.removeEventListener("click", handleDocumentClick, true);
    },

    onBeforeMessageSend(_channelId, msg) {
        return blockTokenIfPresent(msg.content);
    },

    onBeforeMessageEdit(_channelId, _messageId, msg) {
        return blockTokenIfPresent(msg.content);
    },

    renderMessageAccessory(props) {
        return <AttachmentWarningBanner message={props.message} />;
    }
});
