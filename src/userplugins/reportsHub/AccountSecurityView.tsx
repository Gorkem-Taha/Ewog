import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import {
    clearSecurityLog,
    loadSecurityLog,
    type SecurityThreatEvent,
    type SecurityThreatKind,
    useSecurityLog
} from "@userplugins/accountGuard/store";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import {
    Alerts,
    AuthorizedAppsStore,
    AuthSessionsStore,
    ChannelStore,
    Clickable,
    ConnectedAccountsStore,
    GuildStore,
    LocaleStore,
    moment,
    PermissionsBits,
    PermissionStore,
    PresenceStore,
    React,
    RelationshipStore,
    RestAPI,
    showToast,
    SnowflakeUtils,
    useCallback,
    useEffect,
    useMemo,
    UserProfileStore,
    UserStore,
    useState,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

import { openAvatarLightbox, toHighResAvatarUrl } from "./InboxPage";
import { PaneHeader } from "./PaneHeader";

const cl = classNameFactory("vc-einbox-");

const SECURITY_PLUGIN_PATHS: Parameters<typeof useSettings>[0] = [
    "plugins.AccountGuard.enabled",
    "plugins.LinkShield.enabled",
    "plugins.SensitiveDataGuard.enabled",
    "plugins.MetadataGuard.enabled",
    "plugins.PrivacyLock.enabled",
    "plugins.StreamPrivacy.enabled"
];

interface DecodedFlagBadge {
    bit: number;
    id: string;
    label: string;
    labelTr: string;
    icon: string;
}

const FLAG_BADGES: readonly DecodedFlagBadge[] = [
    { bit: 1 << 0, id: "staff", label: "Discord Staff", labelTr: "Discord Ekibi", icon: "🛡️" },
    { bit: 1 << 1, id: "partner", label: "Partnered Server Owner", labelTr: "Partner Sunucu Sahibi", icon: "♾️" },
    { bit: 1 << 2, id: "hypesquad", label: "HypeSquad Events", labelTr: "HypeSquad Etkinlikleri", icon: "🎉" },
    { bit: 1 << 3, id: "bug_hunter_1", label: "Bug Hunter Level 1", labelTr: "Hata Avcısı Seviye 1", icon: "🐛" },
    { bit: 1 << 6, id: "bravery", label: "HypeSquad Bravery", labelTr: "HypeSquad Bravery", icon: "💜" },
    { bit: 1 << 7, id: "brilliance", label: "HypeSquad Brilliance", labelTr: "HypeSquad Brilliance", icon: "🧡" },
    { bit: 1 << 8, id: "balance", label: "HypeSquad Balance", labelTr: "HypeSquad Balance", icon: "💚" },
    { bit: 1 << 9, id: "early_supporter", label: "Early Supporter", labelTr: "Erken Dönem Destekçisi", icon: "⭐" },
    { bit: 1 << 14, id: "bug_hunter_2", label: "Bug Hunter Level 2", labelTr: "Hata Avcısı Seviye 2", icon: "🐞" },
    { bit: 1 << 17, id: "verified_dev", label: "Early Verified Bot Developer", labelTr: "Erken Doğrulanmış Bot Geliştiricisi", icon: "⚙️" },
    { bit: 1 << 18, id: "certified_mod", label: "Moderator Programs Alumni", labelTr: "Moderatör Programları Mezunu", icon: "⚖️" },
    { bit: 1 << 22, id: "active_dev", label: "Active Developer", labelTr: "Aktif Geliştirici", icon: "💻" }
];

const THREAT_LABELS: Record<SecurityThreatKind, readonly [string, string, string]> = {
    "dangerous-file": ["Dangerous / Disguised File", "Tehlikeli / Sahte Dosya", "⛔"],
    "svg-trap": ["SVG Script Trap", "SVG Betik Tuzağı", "🖼️"],
    "ip-grabber": ["IP Grabber", "IP Yakalayıcı", "🌐"],
    "phishing-domain": ["Phishing / Scam Domain", "Oltalama / Dolandırıcılık", "🎣"],
    "oauth-trap": ["High-Risk OAuth2", "Yüksek Riskli OAuth2", "🔑"],
    "token-leak": ["Token Exfiltration", "Token Sızıntısı", "🚨"]
};

function premiumName(premiumType: number | undefined, lang: EwogLanguage): string {
    switch (premiumType) {
        case 1: return "Nitro Classic";
        case 2: return "Nitro";
        case 3: return "Nitro Basic";
        default: return t("None", "Yok", lang);
    }
}

function maskEmail(email: string | undefined): string {
    if (!email) return "—";
    const [local, domain] = email.split("@");
    if (!domain) return "••••";
    const shown = local.length > 2 ? `${local.slice(0, 2)}•••` : "•••";
    return `${shown}@${domain}`;
}

function maskPhone(phone: string | undefined): string {
    if (!phone) return "—";
    if (phone.length <= 4) return "••••";
    return `${"•".repeat(Math.max(4, phone.length - 4))}${phone.slice(-4)}`;
}

function formatAge(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const days = Math.floor(safe / 86_400_000);
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const remDays = days % 30;
    const parts: string[] = [];
    if (years > 0) parts.push(t(`${years}y`, `${years} yıl`, lang));
    if (months > 0) parts.push(t(`${months}mo`, `${months} ay`, lang));
    if (remDays > 0 || parts.length === 0) parts.push(t(`${remDays}d`, `${remDays} gün`, lang));
    return parts.join(" ");
}

function formatColorHex(color: number | null | undefined): string | null {
    if (typeof color !== "number" || !Number.isFinite(color)) return null;
    return `#${color.toString(16).padStart(6, "0").toUpperCase()}`;
}

const RISKY_OAUTH_SCOPES = new Set(["guilds.join", "gdm.join", "email", "connections", "rpc", "messages.read"]);

interface LiveAuthorizedApp {
    id: string;
    appId: string;
    appName: string;
    appIconUrl: string | null;
    scopes: string[];
}

interface LiveAuthSession {
    idHash: string;
    os: string;
    platform: string;
    location: string;
    lastUsedMs: number;
}

interface LiveConnection {
    type: string;
    id: string;
    name: string;
    verified: boolean;
}

interface LiveProfileBadge {
    id: string;
    description: string;
    icon: string;
    link?: string;
}

interface LiveProfileData {
    badges: LiveProfileBadge[];
    premiumSince: string | null;
    premiumGuildSince: string | null;
    legacyUsername: string | null;
    pronouns: string | null;
    accentColor: number | null;
}

function parseRawProfile(raw: unknown): LiveProfileData | null {
    if (typeof raw !== "object" || raw === null) return null;
    const rec = raw as Record<string, unknown>;
    const rawBadges = Array.isArray(rec.badges) ? rec.badges : [];
    const badges: LiveProfileBadge[] = [];
    for (const b of rawBadges) {
        if (typeof b !== "object" || b === null) continue;
        const br = b as Record<string, unknown>;
        const id = typeof br.id === "string" ? br.id : "";
        const description = typeof br.description === "string" ? br.description : "";
        const icon = typeof br.icon === "string" ? br.icon : "";
        const link = typeof br.link === "string" ? br.link : undefined;
        if (!id && !description) continue;
        badges.push({ id: id || description, description: description || id, icon, link });
    }
    const userProfile = typeof rec.user_profile === "object" && rec.user_profile !== null
        ? rec.user_profile as Record<string, unknown>
        : {};
    return {
        badges,
        premiumSince: typeof rec.premium_since === "string" ? rec.premium_since : null,
        premiumGuildSince: typeof rec.premium_guild_since === "string" ? rec.premium_guild_since : null,
        legacyUsername: typeof rec.legacy_username === "string" ? rec.legacy_username : null,
        pronouns: typeof userProfile.pronouns === "string" && userProfile.pronouns.trim() ? userProfile.pronouns.trim() : null,
        accentColor: typeof userProfile.accent_color === "number" ? userProfile.accent_color : null
    };
}

function parseRawAuthorizedApps(raw: unknown): LiveAuthorizedApp[] {
    if (!Array.isArray(raw)) return [];
    const list: LiveAuthorizedApp[] = [];
    for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id : "";
        if (!id) continue;
        const appObj = typeof rec.application === "object" && rec.application !== null
            ? rec.application as Record<string, unknown>
            : {};
        const appId = typeof appObj.id === "string" ? appObj.id : id;
        const appName = typeof appObj.name === "string" && appObj.name.trim()
            ? appObj.name.trim()
            : `App ${appId}`;
        const iconHash = typeof appObj.icon === "string" && appObj.icon ? appObj.icon : null;
        const appIconUrl = iconHash
            ? `https://cdn.discordapp.com/app-icons/${appId}/${iconHash}.webp?size=64`
            : null;
        const scopes = Array.isArray(rec.scopes)
            ? rec.scopes.filter((s): s is string => typeof s === "string")
            : [];
        list.push({ id, appId, appName, appIconUrl, scopes });
    }
    return list;
}

function parseRawSessions(raw: unknown): LiveAuthSession[] {
    const arr = Array.isArray(raw)
        ? raw
        : (typeof raw === "object" && raw !== null && Array.isArray((raw as Record<string, unknown>).user_sessions)
            ? (raw as Record<string, unknown>).user_sessions as unknown[]
            : []);
    const list: LiveAuthSession[] = [];
    for (const item of arr) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as Record<string, unknown>;
        const idHash = typeof rec.id_hash === "string" ? rec.id_hash : "";
        if (!idHash) continue;
        const info = typeof rec.client_info === "object" && rec.client_info !== null
            ? rec.client_info as Record<string, unknown>
            : {};
        const os = typeof info.os === "string" && info.os ? info.os : "Unknown OS";
        const platform = typeof info.platform === "string" && info.platform ? info.platform : "Discord";
        const location = typeof info.location === "string" ? info.location : "";
        const rawTime = rec.approx_last_used_time;
        const lastUsedMs = rawTime instanceof Date
            ? rawTime.getTime()
            : (typeof rawTime === "string" ? Date.parse(rawTime) : 0);
        list.push({
            idHash,
            os,
            platform,
            location,
            lastUsedMs: Number.isFinite(lastUsedMs) ? lastUsedMs : 0
        });
    }
    list.sort((a, b) => b.lastUsedMs - a.lastUsedMs);
    return list;
}

function parseRawConnections(raw: unknown): LiveConnection[] {
    if (!Array.isArray(raw)) return [];
    const list: LiveConnection[] = [];
    for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const rec = item as Record<string, unknown>;
        const type = typeof rec.type === "string" ? rec.type : "";
        const id = typeof rec.id === "string" ? rec.id : "";
        const name = typeof rec.name === "string" ? rec.name : "";
        if (!type || !name) continue;
        list.push({ type, id: id || name, name, verified: Boolean(rec.verified) });
    }
    return list;
}

function AccountSecurityInner() {
    const lang = useEwogLanguage();
    useSettings(SECURITY_PLUGIN_PATHS);
    const [revealPrivate, setRevealPrivate] = useState(false);
    const [loadingRemote, setLoadingRemote] = useState(false);
    const [remoteLoaded, setRemoteLoaded] = useState(false);
    const [remoteApps, setRemoteApps] = useState<LiveAuthorizedApp[] | null>(null);
    const [remoteSessions, setRemoteSessions] = useState<LiveAuthSession[] | null>(null);
    const [remoteConnections, setRemoteConnections] = useState<LiveConnection[] | null>(null);
    const [remoteProfile, setRemoteProfile] = useState<LiveProfileData | null>(null);
    const [revokingId, setRevokingId] = useState<string | null>(null);

    const threats = useSecurityLog(s => s.events);
    useEffect(() => {
        void loadSecurityLog();
    }, []);

    const fetchLiveSecurityData = useCallback(async (showFeedback = false) => {
        setLoadingRemote(true);
        try {
            const myId = UserStore?.getCurrentUser?.()?.id;
            const [appsRes, sessionsRes, connRes, profileRes] = await Promise.allSettled([
                RestAPI.get({ url: "/oauth2/tokens" }),
                RestAPI.get({ url: "/auth/sessions" }),
                RestAPI.get({ url: "/users/@me/connections" }),
                myId
                    ? RestAPI.get({
                        url: `/users/${myId}/profile`,
                        query: { with_mutual_guilds: false, with_mutual_friends_count: false }
                    })
                    : Promise.resolve(null)
            ]);

            if (appsRes.status === "fulfilled") {
                setRemoteApps(parseRawAuthorizedApps(appsRes.value?.body));
            }
            if (sessionsRes.status === "fulfilled") {
                setRemoteSessions(parseRawSessions(sessionsRes.value?.body));
            }
            if (connRes.status === "fulfilled") {
                setRemoteConnections(parseRawConnections(connRes.value?.body));
            }
            if (profileRes.status === "fulfilled" && profileRes.value) {
                const parsed = parseRawProfile(profileRes.value?.body);
                if (parsed) setRemoteProfile(parsed);
            }
            setRemoteLoaded(true);
            if (showFeedback) {
                showToast({
                    text: t("Profile badges, authorized apps, and sessions refreshed.", "Rozetler, yetkili uygulamalar ve aktif oturumlar yenilendi.", lang),
                    variant: "success"
                });
            }
        } catch {
            if (showFeedback) {
                showToast({
                    text: t("Could not refresh Discord security data.", "Discord güvenlik verileri yenilenemedi.", lang),
                    variant: "critical"
                });
            }
        } finally {
            setLoadingRemote(false);
        }
    }, [lang]);

    useEffect(() => {
        void fetchLiveSecurityData(false);
    }, [fetchLiveSecurityData]);

    function confirmRevokeApp(app: LiveAuthorizedApp) {
        Alerts.show({
            title: t(`Revoke ${app.appName}?`, `${app.appName} yetkisi kaldırılsın mı?`, lang),
            body: t(
                "This application will immediately lose its OAuth2 access to your Discord account.",
                "Bu uygulamanın Discord hesabına olan OAuth2 erişimi hemen kaldırılacak.",
                lang
            ),
            confirmText: t("Revoke Access", "Yetkiyi Kaldır", lang),
            cancelText: t("Cancel", "Vazgeç", lang),
            onConfirm: async () => {
                setRevokingId(app.id);
                try {
                    await RestAPI.del({ url: `/oauth2/tokens/${app.id}` });
                    setRemoteApps(prev => (prev ? prev.filter(item => item.id !== app.id) : prev));
                    showToast({
                        text: t(`Revoked access for ${app.appName}.`, `${app.appName} yetkisi kaldırıldı.`, lang),
                        variant: "success"
                    });
                } catch {
                    showToast({
                        text: t("Could not revoke application access.", "Uygulama yetkisi kaldırılamadı.", lang),
                        variant: "critical"
                    });
                } finally {
                    setRevokingId(null);
                }
            }
        });
    }

    const accountGuardOn = isPluginEnabled("AccountGuard");
    const linkShieldOn = isPluginEnabled("LinkShield");
    const sensitiveGuardOn = isPluginEnabled("SensitiveDataGuard");
    const metadataGuardOn = isPluginEnabled("MetadataGuard");
    const privacyLockOn = isPluginEnabled("PrivacyLock");
    const streamPrivacyOn = isPluginEnabled("StreamPrivacy");

    const accountStores = useMemo(() => [
        UserStore,
        UserProfileStore,
        RelationshipStore,
        GuildStore,
        PermissionStore,
        ChannelStore,
        ConnectedAccountsStore,
        AuthorizedAppsStore,
        AuthSessionsStore,
        VoiceStateStore,
        PresenceStore,
        LocaleStore
    ].filter(Boolean), []);

    const storeFingerprint = useStateFromStores(
        accountStores,
        () => {
            try {
                const me = UserStore?.getCurrentUser?.();
                if (!me) return "none";
                const profile = UserProfileStore?.getUserProfile?.(me.id);
                const voice = VoiceStateStore?.getVoiceStateForUser?.(me.id);
                return [
                    me.id,
                    me.username,
                    me.globalName ?? "",
                    me.avatar ?? "",
                    me.banner ?? "",
                    me.email ?? "",
                    me.phone ?? "",
                    me.verified ? "1" : "0",
                    me.mfaEnabled ? "1" : "0",
                    String(me.premiumType ?? 0),
                    String(me.publicFlags ?? 0),
                    String(me.flags ?? 0),
                    String(profile?.badges?.length ?? 0),
                    String(RelationshipStore?.getVersion?.() ?? 0),
                    String(GuildStore?.getGuildCount?.() ?? 0),
                    String(ConnectedAccountsStore?.getAccounts?.()?.length ?? 0),
                    String(AuthorizedAppsStore?.getNewestTokens?.()?.length ?? 0),
                    String(AuthSessionsStore?.getSessions?.()?.length ?? 0),
                    voice?.channelId ?? "",
                    PresenceStore?.getStatus?.(me.id) ?? "",
                    LocaleStore?.locale ?? ""
                ].join("|");
            } catch {
                return "err";
            }
        },
        []
    );

    const snapshot = useMemo(() => {
        try {
            const me = UserStore?.getCurrentUser?.();
            if (!me) return null;

            const profile = UserProfileStore?.getUserProfile?.(me.id);
            const guilds = GuildStore?.getGuildsArray?.() ?? [];
            let ownedGuilds = 0;
            let adminGuilds = 0;
            for (const g of guilds) {
                if (g.ownerId === me.id) ownedGuilds++;
                try {
                    if (PermissionsBits?.ADMINISTRATOR !== undefined && PermissionStore?.can?.(PermissionsBits.ADMINISTRATOR, g)) {
                        adminGuilds++;
                    }
                } catch { /* ignore */ }
            }

            let dmCount = 0;
            let groupDmCount = 0;
            try {
                const privateChannels = ChannelStore?.getSortedPrivateChannels?.() ?? [];
                for (const ch of privateChannels) {
                    if (ch.type === 3) groupDmCount++;
                    else dmCount++;
                }
            } catch { /* ignore */ }

            const voiceState = VoiceStateStore?.getVoiceStateForUser?.(me.id);
            const voiceChannel = voiceState?.channelId ? ChannelStore?.getChannel?.(voiceState.channelId) : undefined;
            const voiceGuild = voiceChannel?.guild_id ? GuildStore?.getGuild?.(voiceChannel.guild_id) : undefined;

            let connectedAccounts = profile?.connectedAccounts ?? [];
            try {
                const fromStore = ConnectedAccountsStore?.getAccounts?.();
                if (Array.isArray(fromStore) && fromStore.length > 0) connectedAccounts = fromStore;
            } catch { /* ignore */ }

            let authorizedApps: ReturnType<typeof AuthorizedAppsStore.getNewestTokens> = [];
            try {
                const fromStore = AuthorizedAppsStore?.getNewestTokens?.();
                if (Array.isArray(fromStore)) authorizedApps = fromStore;
            } catch { /* ignore */ }

            let activeSessions: ReturnType<typeof AuthSessionsStore.getSessions> = [];
            try {
                const fromStore = AuthSessionsStore?.getSessions?.();
                if (Array.isArray(fromStore)) activeSessions = fromStore;
            } catch { /* ignore */ }

            let createdAtMs = 0;
            try {
                createdAtMs = SnowflakeUtils.extractTimestamp(me.id);
            } catch {
                createdAtMs = me.createdAt?.getTime?.() ?? 0;
            }

            const bannerUrl = me.banner
                ? `https://cdn.discordapp.com/banners/${me.id}/${me.banner}.${me.banner.startsWith("a_") ? "gif" : "png"}?size=1024`
                : null;

            return {
                me,
                profile,
                createdAtMs,
                avatarUrl: me.getAvatarURL?.(undefined, 256, true) ?? "",
                bannerUrl,
                status: PresenceStore?.getStatus?.(me.id) ?? "online",
                locale: LocaleStore?.locale ?? "en-US",
                friendCount: RelationshipStore?.getFriendCount?.() ?? 0,
                pendingIncoming: RelationshipStore?.getPendingCount?.() ?? 0,
                pendingOutgoing: RelationshipStore?.getOutgoingCount?.() ?? 0,
                blockedCount: RelationshipStore?.getBlockedIDs?.()?.length ?? 0,
                ignoredCount: RelationshipStore?.getIgnoredIDs?.()?.length ?? 0,
                guildCount: guilds.length,
                ownedGuilds,
                adminGuilds,
                dmCount,
                groupDmCount,
                voiceLabel: voiceChannel
                    ? `${voiceGuild?.name ?? "DM"} › 🔊 ${voiceChannel.name}`
                    : null,
                connectedAccounts,
                authorizedApps,
                activeSessions
            };
        } catch {
            return null;
        }
    }, [storeFingerprint]);

    const decodedBadges = useMemo(() => {
        if (!snapshot) return [];
        const { me, profile } = snapshot;
        const list: { key: string; label: string; iconUrl?: string; emoji?: string; }[] = [];
        const seen = new Set<string>();

        const officialBadges = (remoteProfile?.badges && remoteProfile.badges.length > 0)
            ? remoteProfile.badges
            : (profile?.badges ?? []);

        for (const badge of officialBadges) {
            const key = badge.id || badge.description;
            if (seen.has(key)) continue;
            seen.add(key);
            list.push({
                key,
                label: badge.description || badge.id,
                iconUrl: badge.icon ? `https://cdn.discordapp.com/badge-icons/${badge.icon}.png` : undefined
            });
        }

        // Only use bitmask fallback if official profile badges have not loaded yet
        if (list.length === 0) {
            const combinedFlags = Number(me.publicFlags ?? 0) | Number(me.flags ?? 0);
            for (const fb of FLAG_BADGES) {
                if ((combinedFlags & fb.bit) !== 0) {
                    list.push({
                        key: `flag:${fb.id}`,
                        label: t(fb.label, fb.labelTr, lang),
                        emoji: fb.icon
                    });
                }
            }

            if (me.premiumType && me.premiumType > 0) {
                list.push({
                    key: "nitro",
                    label: premiumName(me.premiumType, lang),
                    emoji: "💎"
                });
            }
        }

        return list;
    }, [snapshot, remoteProfile, lang]);

    const securityChecklist = useMemo(() => {
        if (!snapshot) return { score: 0, items: [] as { id: string; label: string; ok: boolean; warn?: boolean; points: number; detail: string; }[] };
        const { me } = snapshot;
        const items = [
            {
                id: "mfa",
                label: t("Two-Factor Authentication (2FA)", "İki Aşamalı Doğrulama (2FA)", lang),
                ok: Boolean(me.mfaEnabled),
                points: 25,
                detail: me.mfaEnabled
                    ? t("Protected with 2FA", "2FA ile korunuyor", lang)
                    : t("Highly recommended — enable in Discord Settings", "Şiddetle önerilir — Discord Ayarları'ndan aç", lang)
            },
            {
                id: "email",
                label: t("Verified Email Address", "Doğrulanmış E-posta Adresi", lang),
                ok: Boolean(me.verified) && !me.hasBouncedEmail,
                points: 10,
                detail: me.verified
                    ? (me.hasBouncedEmail ? t("Email bounced", "E-posta reddedildi", lang) : t("Verified", "Doğrulanmış", lang))
                    : t("Not verified", "Doğrulanmamış", lang)
            },
            {
                id: "phone",
                label: t("Phone Number Linked", "Telefon Numarası Bağlı", lang),
                ok: Boolean(me.phone),
                warn: !me.phone,
                points: 10,
                detail: me.phone ? t("Linked", "Bağlı", lang) : t("Not linked", "Bağlı değil", lang)
            },
            {
                id: "accountGuard",
                label: t("AccountGuard Shield (Anti-RAT / Phishing / Token)", "Hesap Koruması (RAT / Oltalama / Token Kalkanı)", lang),
                ok: accountGuardOn,
                points: 20,
                detail: accountGuardOn ? t("Active & monitoring", "Aktif ve izliyor", lang) : t("Disabled", "Kapalı", lang)
            },
            {
                id: "linkShield",
                label: t("LinkShield (Tracking & Shortener Preview)", "Bağlantı Kalkanı (Takip & Kısa Link Önizleme)", lang),
                ok: linkShieldOn,
                points: 10,
                detail: linkShieldOn ? t("Active", "Aktif", lang) : t("Disabled", "Kapalı", lang)
            },
            {
                id: "sensitiveGuard",
                label: t("SensitiveDataGuard (Secret Leak Guard)", "Hassas Veri Koruması (Gizli Bilgi Engeli)", lang),
                ok: sensitiveGuardOn,
                points: 10,
                detail: sensitiveGuardOn ? t("Active", "Aktif", lang) : t("Disabled", "Kapalı", lang)
            },
            {
                id: "metadataGuard",
                label: t("MetadataGuard (EXIF Scrubber)", "Meta Veri Koruması (EXIF Temizleyici)", lang),
                ok: metadataGuardOn,
                points: 10,
                detail: metadataGuardOn ? t("Active", "Aktif", lang) : t("Disabled", "Kapalı", lang)
            },
            {
                id: "privacyLock",
                label: t("PrivacyLock / StreamPrivacy", "Gizlilik Kilidi / Yayın Gizliliği", lang),
                ok: privacyLockOn || streamPrivacyOn,
                warn: !(privacyLockOn || streamPrivacyOn),
                points: 5,
                detail: (privacyLockOn || streamPrivacyOn) ? t("Active", "Aktif", lang) : t("Optional", "İsteğe bağlı", lang)
            }
        ];

        const score = items.reduce((sum, item) => sum + (item.ok ? item.points : 0), 0);
        return { score, items };
    }, [snapshot, accountGuardOn, linkShieldOn, sensitiveGuardOn, metadataGuardOn, privacyLockOn, streamPrivacyOn, lang]);

    if (!snapshot) {
        return (
            <div className={cl("wl-page")}>
                <PaneHeader icon="🛡️" color="#22c55e" title={t("Account & Security", "Hesap ve Güvenlik", lang)} />
                <div className={cl("empty")}>{t("Loading Discord account details...", "Discord hesap bilgileri yükleniyor...", lang)}</div>
            </div>
        );
    }

    const { me, profile } = snapshot;
    const scoreColor = securityChecklist.score >= 80 ? "#22c55e" : securityChecklist.score >= 50 ? "#f59e0b" : "#ef4444";
    const accentHex = formatColorHex(profile?.accentColor ?? remoteProfile?.accentColor);
    const effectivePremiumSince = profile?.premiumSince ?? remoteProfile?.premiumSince ?? null;
    const effectivePremiumGuildSince = profile?.premiumGuildSince ?? remoteProfile?.premiumGuildSince ?? null;
    const effectivePronouns = profile?.pronouns || remoteProfile?.pronouns || null;
    const effectiveLegacyUsername = profile?.legacyUsername || remoteProfile?.legacyUsername || null;
    const createdStr = snapshot.createdAtMs > 0
        ? `${moment(snapshot.createdAtMs).locale(lang === "tr" ? "tr" : "en").format("D MMMM YYYY HH:mm")} (${formatAge(Date.now() - snapshot.createdAtMs, lang)})`
        : "—";

    const displayApps: LiveAuthorizedApp[] = remoteApps !== null
        ? remoteApps
        : parseRawAuthorizedApps(snapshot.authorizedApps);

    const displaySessions: LiveAuthSession[] = remoteSessions !== null
        ? remoteSessions
        : parseRawSessions(snapshot.activeSessions);

    const displayConnections: LiveConnection[] = remoteConnections !== null && remoteConnections.length > 0
        ? remoteConnections
        : parseRawConnections(snapshot.connectedAccounts);

    const riskyApps = displayApps.filter(app =>
        app.scopes.some(s => RISKY_OAUTH_SCOPES.has(s))
    );

    function renderThreatRow(ev: SecurityThreatEvent) {
        const meta = THREAT_LABELS[ev.kind];
        return (
            <div key={ev.id} className={cl("acct-threat-row")}>
                <div className={cl("wl-event-body")}>
                    <div className={cl("wl-event-title")}>
                        <span>{meta[2]}</span>
                        <strong>{t(meta[0], meta[1], lang)}</strong>
                        <span className={cl("wl-pill", "wl-pill-live")}>{ev.severity.toUpperCase()}</span>
                        {ev.blocked
                            ? <span className={cl("wl-pill", "wl-pill-voice")}>{t("Blocked", "Engellendi", lang)}</span>
                            : <span className={cl("wl-pill")}>{t("Warned", "Uyarıldı", lang)}</span>}
                    </div>
                    <div className={cl("wl-event-text")}>
                        <strong>{ev.title}</strong> — {ev.detail}
                    </div>
                    <div className={cl("wl-event-meta")}>
                        {ev.url ? <><span>{ev.url}</span><span>·</span></> : null}
                        <span>{moment(ev.timestamp).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm:ss")}</span>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className={cl("wl-page")}>
            <PaneHeader
                icon="🛡️"
                color="#22c55e"
                title={t("Account & Security", "Hesap ve Güvenlik", lang)}
                subtitle={t(`${decodedBadges.length} badges · Security score ${securityChecklist.score}/100`, `${decodedBadges.length} rozet · Güvenlik puanı ${securityChecklist.score}/100`, lang)}
            >
                <Button size="small" variant="secondary" onClick={() => setRevealPrivate(prev => !prev)}>
                    {revealPrivate ? t("Hide private info", "Gizli bilgileri sakla", lang) : t("Reveal email / phone", "E-posta / telefonu göster", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("wl-scroll")}>
                {/* Hero Header */}
                <section className={cl("acct-hero")}>
                    <Clickable
                        className={cl("wl-hero-avatar-wrap")}
                        onClick={() => openAvatarLightbox({
                            url: snapshot.avatarUrl,
                            title: me.globalName ?? me.username,
                            subtitle: `@${me.username}`,
                            filenameBase: `my-avatar-${me.id}`
                        })}
                    >
                        <img className={cl("wl-hero-avatar")} src={toHighResAvatarUrl(snapshot.avatarUrl, 256)} alt="" />
                    </Clickable>

                    <div className={cl("wl-hero-info")}>
                        <div className={cl("wl-hero-name-row")}>
                            <h2>{me.globalName ?? me.username}</h2>
                            <span className={cl("wl-pill")}>@{me.username}</span>
                            {me.premiumType ? <span className={cl("wl-pill", "wl-pill-voice")}>💎 {premiumName(me.premiumType, lang)}</span> : null}
                            {me.primaryGuild?.tag ? <span className={cl("wl-pill")}>🏷️ {me.primaryGuild.tag}</span> : null}
                        </div>
                        <div className={cl("wl-hero-sub")}>
                            <Clickable className={cl("id")} onClick={() => copyWithToast(me.id, t("User ID copied.", "Kullanıcı ID kopyalandı.", lang))}>
                                ID: {me.id}
                            </Clickable>
                            <span>·</span>
                            <span>{t("Created:", "Kuruluş:", lang)} {createdStr}</span>
                        </div>
                        <div className={cl("wl-action-bar")}>
                            {snapshot.bannerUrl ? (
                                <Button
                                    size="small"
                                    variant="secondary"
                                    onClick={() => openAvatarLightbox({
                                        url: snapshot.bannerUrl ?? "",
                                        title: t("Profile Banner", "Profil Afişi", lang),
                                        subtitle: `@${me.username}`,
                                        filenameBase: `my-banner-${me.id}`
                                    })}
                                >
                                    {t("View Banner", "Afişi Büyüt", lang)}
                                </Button>
                            ) : null}
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => copyWithToast(
                                    [
                                        `${me.globalName ?? me.username} (@${me.username})`,
                                        `ID: ${me.id}`,
                                        `Created: ${createdStr}`,
                                        `Badges (${decodedBadges.length}): ${decodedBadges.map(b => b.label).join(", ") || "None"}`,
                                        `Friends: ${snapshot.friendCount} | Servers: ${snapshot.guildCount} (Owned: ${snapshot.ownedGuilds}, Admin: ${snapshot.adminGuilds})`,
                                        `2FA: ${me.mfaEnabled ? "Enabled" : "Disabled"} | Security Score: ${securityChecklist.score}/100`
                                    ].join("\n"),
                                    t("Account summary copied.", "Hesap özeti kopyalandı.", lang)
                                )}
                            >
                                {t("Copy Account Summary", "Hesap Özetini Kopyala", lang)}
                            </Button>
                        </div>
                    </div>

                    <div className={cl("acct-score-box")} style={{ borderColor: scoreColor }}>
                        <span className={cl("acct-score-num")} style={{ color: scoreColor }}>{securityChecklist.score}</span>
                        <span className={cl("acct-score-lbl")}>{t("Security / 100", "Güvenlik / 100", lang)}</span>
                    </div>
                </section>

                {/* Live Counters Grid */}
                <section className={cl("wl-stats-grid")}>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Friends", "Arkadaşlar", lang)}</span>
                        <strong className={cl("wl-stat-val")}>
                            {snapshot.friendCount}
                            <span className={cl("wl-muted")} style={{ fontSize: 12, fontWeight: 500 }}>
                                {` (${snapshot.pendingIncoming} ↓ · ${snapshot.pendingOutgoing} ↑)`}
                            </span>
                        </strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Servers", "Sunucular", lang)}</span>
                        <strong className={cl("wl-stat-val")}>
                            {snapshot.guildCount}
                            <span className={cl("wl-muted")} style={{ fontSize: 12, fontWeight: 500 }}>
                                {t(` (${snapshot.ownedGuilds} owned · ${snapshot.adminGuilds} admin)`, ` (${snapshot.ownedGuilds} sahip · ${snapshot.adminGuilds} yönetici)`, lang)}
                            </span>
                        </strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("DMs & Groups", "DM & Gruplar", lang)}</span>
                        <strong className={cl("wl-stat-val")}>
                            {snapshot.dmCount} DM · {snapshot.groupDmCount} {t("Groups", "Grup", lang)}
                        </strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Blocked / Ignored", "Engelli / Yoksayılan", lang)}</span>
                        <strong className={cl("wl-stat-val")}>
                            {snapshot.blockedCount} / {snapshot.ignoredCount}
                        </strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Badges", "Rozetler", lang)}</span>
                        <strong className={cl("wl-stat-val")}>{decodedBadges.length}</strong>
                    </div>
                    <div className={cl("wl-stat-card")}>
                        <span className={cl("wl-stat-label")}>{t("Threats Blocked", "Engellenen Tehdit", lang)}</span>
                        <strong className={cl("wl-stat-val")} style={{ color: threats.length > 0 ? "#f59e0b" : "#22c55e" }}>
                            {threats.length}
                        </strong>
                    </div>
                </section>

                {/* Badges Gallery */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-header")}>
                        <span className={cl("wl-card-title")}>
                            {t("Discord Badges", "Discord Rozetleri", lang)} ({decodedBadges.length})
                        </span>
                        <Button size="small" variant="secondary" disabled={loadingRemote} onClick={() => void fetchLiveSecurityData(true)}>
                            {loadingRemote ? t("Loading...", "Yükleniyor...", lang) : t("Refresh", "Yenile", lang)}
                        </Button>
                    </div>
                    {decodedBadges.length > 0 ? (
                        <div className={cl("acct-badges")}>
                            {decodedBadges.map(badge => (
                                <div key={badge.key} className={cl("acct-badge")}>
                                    {badge.iconUrl ? <img src={badge.iconUrl} alt="" loading="lazy" /> : <span>{badge.emoji ?? "🏅"}</span>}
                                    <span>{badge.label}</span>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <span className={cl("wl-muted")}>
                            {loadingRemote
                                ? t("Fetching your profile badges from Discord...", "Profil rozetlerin Discord'dan çekiliyor...", lang)
                                : t("No badges found on your Discord profile.", "Discord profilinde rozet bulunamadı.", lang)}
                        </span>
                    )}
                </section>

                {/* Two-Column Details: Account Info & Security Checklist */}
                <section className={cl("acct-grid-2")}>
                    <div className={cl("wl-card")}>
                        <div className={cl("wl-card-title")}>{t("Account Details", "Hesap Detayları", lang)}</div>
                        <div className={cl("acct-kv-list")}>
                            <div className={cl("acct-kv")}>
                                <span>{t("Email", "E-posta", lang)}</span>
                                <strong>
                                    {revealPrivate ? (me.email ?? "—") : maskEmail(me.email)}
                                    {me.verified ? " ✅" : " ⚠️"}
                                </strong>
                            </div>
                            <div className={cl("acct-kv")}>
                                <span>{t("Phone", "Telefon", lang)}</span>
                                <strong>{me.phone ? (revealPrivate ? me.phone : maskPhone(me.phone)) : t("Not linked", "Bağlı değil", lang)}</strong>
                            </div>
                            <div className={cl("acct-kv")}>
                                <span>{t("Two-Factor Auth (2FA)", "İki Aşamalı Doğrulama (2FA)", lang)}</span>
                                <strong style={{ color: me.mfaEnabled ? "#22c55e" : "#ef4444" }}>
                                    {me.mfaEnabled ? t("Enabled", "Açık", lang) : t("Disabled", "Kapalı", lang)}
                                </strong>
                            </div>
                            <div className={cl("acct-kv")}>
                                <span>{t("Nitro Subscription", "Nitro Aboneliği", lang)}</span>
                                <strong>{premiumName(me.premiumType, lang)}</strong>
                            </div>
                            {effectivePremiumSince ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Nitro Since", "Nitro Başlangıcı", lang)}</span>
                                    <strong>{moment(effectivePremiumSince).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")}</strong>
                                </div>
                            ) : null}
                            {effectivePremiumGuildSince ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Boosting Since", "Sunucu Takviyesi Başlangıcı", lang)}</span>
                                    <strong>{moment(effectivePremiumGuildSince).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY")}</strong>
                                </div>
                            ) : null}
                            {effectiveLegacyUsername ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Legacy Username", "Eski Kullanıcı Adı", lang)}</span>
                                    <strong>{effectiveLegacyUsername}</strong>
                                </div>
                            ) : null}
                            <div className={cl("acct-kv")}>
                                <span>{t("Discord Locale", "Discord Dili", lang)}</span>
                                <strong>{snapshot.locale}</strong>
                            </div>
                            <div className={cl("acct-kv")}>
                                <span>{t("User Flags Bitmask", "Kullanıcı Bayrak Değeri", lang)}</span>
                                <strong>{Number(me.publicFlags ?? 0)} / {Number(me.flags ?? 0)}</strong>
                            </div>
                            {accentHex ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Profile Accent Color", "Profil Vurgu Rengi", lang)}</span>
                                    <strong style={{ color: accentHex }}>{accentHex}</strong>
                                </div>
                            ) : null}
                            {effectivePronouns ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Pronouns", "Zamirler", lang)}</span>
                                    <strong>{effectivePronouns}</strong>
                                </div>
                            ) : null}
                            {snapshot.voiceLabel ? (
                                <div className={cl("acct-kv")}>
                                    <span>{t("Current Voice", "Aktif Ses", lang)}</span>
                                    <strong>{snapshot.voiceLabel}</strong>
                                </div>
                            ) : null}
                        </div>
                    </div>

                    <div className={cl("wl-card")}>
                        <div className={cl("wl-card-title")}>{t("Security Checklist", "Güvenlik Kontrol Listesi", lang)}</div>
                        <div className={cl("wl-feed")}>
                            {securityChecklist.items.map(item => (
                                <div
                                    key={item.id}
                                    className={cl("acct-check-row", item.ok ? "acct-check-ok" : item.warn ? "acct-check-warn" : "acct-check-bad")}
                                >
                                    <div>
                                        <div style={{ fontWeight: 700 }}>{item.ok ? "✅" : item.warn ? "⚠️" : "❌"} {item.label}</div>
                                        <div className={cl("wl-event-detail")}>{item.detail}</div>
                                    </div>
                                    <strong>{item.ok ? `+${item.points}` : `0/${item.points}`}</strong>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Connected Accounts & Active Login Sessions */}
                <section className={cl("acct-grid-2")}>
                    <div className={cl("wl-card")}>
                        <div className={cl("wl-card-header")}>
                            <span className={cl("wl-card-title")}>
                                {t("Connected Accounts", "Bağlı Hesaplar", lang)} ({displayConnections.length})
                            </span>
                            <Button size="small" variant="secondary" disabled={loadingRemote} onClick={() => void fetchLiveSecurityData(true)}>
                                {loadingRemote ? t("Loading...", "Yükleniyor...", lang) : t("Refresh", "Yenile", lang)}
                            </Button>
                        </div>
                        {displayConnections.length > 0 ? (
                            <div className={cl("acct-badges")}>
                                {displayConnections.map(acc => (
                                    <div key={`${acc.type}:${acc.id}`} className={cl("acct-badge")}>
                                        <span>🔗</span>
                                        <span>{acc.type}: <strong>{acc.name}</strong>{acc.verified ? " ✓" : ""}</span>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <span className={cl("wl-muted")}>
                                {loadingRemote
                                    ? t("Fetching connected accounts...", "Bağlı hesaplar yükleniyor...", lang)
                                    : t("No connected accounts linked.", "Bağlı harici hesap bulunamadı.", lang)}
                            </span>
                        )}
                    </div>

                    <div className={cl("wl-card")}>
                        <div className={cl("wl-card-header")}>
                            <span className={cl("wl-card-title")}>
                                {t("Active Login Sessions", "Aktif Giriş Oturumları", lang)} ({displaySessions.length})
                            </span>
                            <Button size="small" variant="secondary" disabled={loadingRemote} onClick={() => void fetchLiveSecurityData(true)}>
                                {loadingRemote ? t("Loading...", "Yükleniyor...", lang) : t("Refresh", "Yenile", lang)}
                            </Button>
                        </div>
                        {displaySessions.length > 0 ? (
                            <div className={cl("wl-feed")}>
                                {displaySessions.slice(0, 12).map((sess, idx) => (
                                    <div key={sess.idHash} className={cl("acct-check-row", idx === 0 ? "acct-check-ok" : undefined)}>
                                        <div>
                                            <div style={{ fontWeight: 700 }}>
                                                💻 {sess.os} · {sess.platform}
                                                {idx === 0 ? ` (${t("Most recent", "En güncel", lang)})` : ""}
                                            </div>
                                            <div className={cl("wl-event-detail")}>
                                                {sess.location || t("Unknown location", "Konum bilinmiyor", lang)}
                                                {sess.lastUsedMs > 0
                                                    ? ` · ${moment(sess.lastUsedMs).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY HH:mm")}`
                                                    : ""}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <span className={cl("wl-muted")}>
                                {loadingRemote
                                    ? t("Fetching active sessions from Discord...", "Aktif oturumlar Discord'dan çekiliyor...", lang)
                                    : remoteLoaded
                                        ? t("No active sessions returned by Discord.", "Discord tarafından aktif oturum bilgisi dönmedi.", lang)
                                        : t("Click Refresh to load active sessions.", "Aktif oturumları yüklemek için Yenile'ye tıkla.", lang)}
                            </span>
                        )}
                    </div>
                </section>

                {/* Authorized OAuth2 Apps (Full Live List with Revoke) */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-header")}>
                        <span className={cl("wl-card-title")}>
                            {t("Authorized OAuth2 Applications", "Yetkili OAuth2 Uygulamaları", lang)} ({displayApps.length})
                            {riskyApps.length > 0 ? ` · ⚠️ ${riskyApps.length} ${t("high-risk", "yüksek yetkili", lang)}` : ""}
                        </span>
                        <Button size="small" variant="secondary" disabled={loadingRemote} onClick={() => void fetchLiveSecurityData(true)}>
                            {loadingRemote ? t("Loading...", "Yükleniyor...", lang) : t("Refresh", "Yenile", lang)}
                        </Button>
                    </div>
                    {displayApps.length > 0 ? (
                        <div className={cl("wl-feed")}>
                            {displayApps.map(app => {
                                const hasRisky = app.scopes.some(s => RISKY_OAUTH_SCOPES.has(s));
                                return (
                                    <div key={app.id} className={cl("notif-user-row")}>
                                        <div className={cl("notif-user-ident")}>
                                            {app.appIconUrl
                                                ? <img className={cl("notif-user-avatar")} src={app.appIconUrl} alt="" loading="lazy" />
                                                : <span className={cl("notif-user-avatar", "wl-hero-fallback")}>{app.appName[0]}</span>}
                                            <div>
                                                <div className={cl("wl-event-title")}>
                                                    <strong>{app.appName}</strong>
                                                    {hasRisky ? <span className={cl("wl-pill", "wl-pill-live")}>⚠️ {t("High-risk scope", "Yüksek yetki", lang)}</span> : null}
                                                </div>
                                                <div className={cl("wl-card-badges")} style={{ marginTop: 4 }}>
                                                    {app.scopes.map(sc => (
                                                        <span key={sc} className={cl("wl-pill", RISKY_OAUTH_SCOPES.has(sc) ? "wl-pill-live" : undefined)}>
                                                            {sc}
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>
                                        <Button
                                            size="small"
                                            variant="dangerSecondary"
                                            disabled={revokingId === app.id}
                                            onClick={() => confirmRevokeApp(app)}
                                        >
                                            {revokingId === app.id ? t("Revoking...", "Kaldırılıyor...", lang) : t("Revoke", "Yetkiyi Kaldır", lang)}
                                        </Button>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <span className={cl("wl-muted")}>
                            {loadingRemote
                                ? t("Fetching authorized apps from Discord...", "Yetkili uygulamalar Discord'dan çekiliyor...", lang)
                                : t("No authorized third-party OAuth2 applications found.", "Yetkilendirilmiş üçüncü parti OAuth2 uygulaması bulunamadı.", lang)}
                        </span>
                    )}
                </section>

                {/* Honest Security Protection Note + Live AccountGuard Feed */}
                <section className={cl("wl-card")}>
                    <div className={cl("wl-card-header")}>
                        <span className={cl("wl-card-title")}>
                            {t("AccountGuard — Blocked Threats & Protection Log", "Hesap Koruması — Engellenen Tehdit Günlüğü", lang)} ({threats.length})
                        </span>
                        {threats.length > 0 ? (
                            <Button size="small" variant="dangerSecondary" onClick={() => void clearSecurityLog()}>
                                {t("Clear log", "Günlüğü temizle", lang)}
                            </Button>
                        ) : null}
                    </div>

                    <div className={cl("acct-info-note")}>
                        {t(
                            "How AccountGuard protects you: Standard PNG/JPG image pixels cannot steal your Discord token inside Chromium's sandbox. Real Discord 'click image → account stolen / RAT' attacks rely on disguised double-extension downloads (.png.exe, .mp4.scr, .lnk), malicious .svg files, IP-grabber / fake-Nitro / QR-phishing links, abusive OAuth2 scopes, or accidental token leaks. AccountGuard actively intercepts and blocks all of these before they execute.",
                            "Hesap Koruması seni nasıl korur: Normal PNG/JPG görsel pikselleri Chromium korumalı alanında tek başına Discord token'ını çalamaz. Gerçek 'fotoğrafa tıklayınca hesap çalınması / RAT yeme' saldırıları çift uzantılı sahte indirmeler (.png.exe, .mp4.scr, .lnk), zararlı .svg dosyaları, IP yakalayıcı / sahte Nitro / QR oltalama linkleri, aşırı yetkili OAuth2 bağlantıları veya yanlışlıkla token paylaşımı üzerinden yapılır. Hesap Koruması bunların tamamını çalışmadan önce engeller.",
                            lang
                        )}
                    </div>

                    {threats.length === 0 ? (
                        <div className={cl("empty")}>
                            {accountGuardOn
                                ? t("No threats blocked yet. AccountGuard is actively guarding downloads, links, OAuth2 prompts, and outgoing messages.", "Henüz engellenen bir tehdit yok. Hesap Koruması indirmeleri, bağlantıları, OAuth2 izinlerini ve giden mesajları aktif olarak koruyor.", lang)
                                : t("AccountGuard is currently disabled. Enable it in Settings → Plugins for active protection.", "Hesap Koruması şu an kapalı. Aktif koruma için Ayarlar → Eklentiler kısmından etkinleştir.", lang)}
                        </div>
                    ) : (
                        <div className={cl("wl-feed")}>
                            {threats.slice(0, 60).map(renderThreatRow)}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

export const AccountSecurityView = ErrorBoundary.wrap(AccountSecurityInner);
