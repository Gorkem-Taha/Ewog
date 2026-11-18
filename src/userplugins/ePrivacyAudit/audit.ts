import * as DataStore from "@api/DataStore";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import { isObject } from "@utils/misc";
import { Constants, GuildStore, RestAPI, UserSettingsProtoStore, UserStore, zustandCreate } from "@webpack/common";

const logger = new Logger("EPrivacyAudit");

export type Level = "risk" | "warn" | "info";

export interface AuditFinding {
    level: Level;
    title: string;
    detail: string;
}

export interface AuditSession {
    id: string;
    os: string;
    platform: string;
    location: string;
    lastUsed?: string;
}

export interface AuditApp {
    tokenId: string;
    id: string;
    name: string;
    scopes: string[];
}

export interface AuditConnection {
    type: string;
    name: string;
    visible: boolean;
    verified: boolean;
}

export interface Audit {
    time: number;
    score: number;
    findings: AuditFinding[];
    sessions: AuditSession[];
    apps: AuditApp[];
    connections: AuditConnection[];
    settings: [string, string][];
    failed: string[];
}

interface AuditState {
    history: Audit[];
    running: boolean;
    error?: string;
}

interface AuditHook {
    <T>(selector: (state: AuditState) => T): T;
    getState(): AuditState;
    setState(partial: Partial<AuditState>): void;
}

const HISTORY_KEY = "EPrivacyAudit_history";
const KEEP = 60;

export const useAudit: AuditHook = proxyLazy(() => zustandCreate(() => ({ history: [], running: false })));

export async function loadHistory() {
    useAudit.setState({ history: await DataStore.get<Audit[]>(HISTORY_KEY) ?? [] });
}

export const SCOPE_NAMES: Record<string, string> = {
    "guilds.join": "seni sunuculara ekleyebilir",
    "gdm.join": "seni grup sohbetlerine ekleyebilir",
    "messages.read": "mesajlarını okuyabilir",
    "dm_channels.read": "DM'lerini görebilir",
    "dm_channels.messages.read": "DM mesajlarını okuyabilir",
    "rpc": "Discord istemcini kontrol edebilir",
    "rpc.notifications.read": "bildirimlerini okuyabilir",
    "rpc.voice.read": "ses ayarlarını okuyabilir",
    "rpc.voice.write": "ses ayarlarını değiştirebilir",
    "email": "e-posta adresini görebilir",
    "connections": "bağlı hesaplarını görebilir",
    "relationships.read": "arkadaş listeni görebilir",
    "guilds.members.read": "sunuculardaki üyelik bilgilerini görebilir",
    "activities.write": "durumunu değiştirebilir",
    "bot": "bot olarak sunucuya eklendi"
};

const SEVERE_SCOPES = new Set(["guilds.join", "gdm.join", "messages.read", "dm_channels.read", "dm_channels.messages.read", "rpc", "rpc.notifications.read", "rpc.voice.write", "relationships.read", "activities.write"]);

interface RawSession {
    id_hash: string;
    approx_last_used_time?: string;
    client_info?: { os?: string; platform?: string; location?: string; };
}

interface RawToken {
    id: string;
    scopes: string[];
    application: { id: string; name: string; };
}

interface RawConnection {
    type: string;
    name: string;
    visibility: number;
    verified: boolean;
}

interface RawConsent {
    usage_statistics?: { consented: boolean; };
    personalization?: { consented: boolean; };
}

async function fetchJson<T>(url: string, label: string, failed: string[]): Promise<T | undefined> {
    try {
        return (await RestAPI.get({ url })).body as T;
    } catch (e) {
        logger.warn(`${label} alınamadı.`, e);
        failed.push(label);
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> => isObject(value);

function protoSetting(group: string, key: string): unknown {
    const root: unknown = UserSettingsProtoStore.settings;
    const section = isRecord(root) ? root[group] : undefined;
    const raw = isRecord(section) ? section[key] : undefined;
    return isRecord(raw) && "value" in raw ? raw.value : raw;
}

const boolSetting = (group: string, key: string) => {
    const value = protoSetting(group, key);
    return typeof value === "boolean" ? value : undefined;
};

const numberSetting = (group: string, key: string) => {
    const value = protoSetting(group, key);
    return typeof value === "number" ? value : undefined;
};

const FILTER_NAMES = ["Kapalı", "Arkadaş olmayanlar için açık", "Herkes için açık"];

async function collect(previous: Audit | undefined): Promise<Audit> {
    const failed: string[] = [];
    const findings: AuditFinding[] = [];
    const user = UserStore.getCurrentUser();

    const [rawSessions, rawTokens, rawConnections, consent] = await Promise.all([
        fetchJson<{ user_sessions: RawSession[]; }>(Constants.Endpoints.AUTH_SESSIONS, "Oturumlar", failed),
        fetchJson<RawToken[]>(Constants.Endpoints.OAUTH2_TOKENS, "Yetkili uygulamalar", failed),
        fetchJson<RawConnection[]>(Constants.Endpoints.CONNECTIONS, "Bağlı hesaplar", failed),
        fetchJson<RawConsent>(Constants.Endpoints.SETTINGS_CONSENT, "Veri kullanımı izinleri", failed)
    ]);

    const sessions: AuditSession[] = (rawSessions?.user_sessions ?? []).map(s => ({
        id: s.id_hash,
        os: s.client_info?.os ?? "Bilinmeyen sistem",
        platform: s.client_info?.platform ?? "Bilinmeyen uygulama",
        location: s.client_info?.location ?? "Bilinmeyen konum",
        lastUsed: s.approx_last_used_time
    }));
    const apps: AuditApp[] = (rawTokens ?? []).map(t => ({ tokenId: t.id, id: t.application.id, name: t.application.name, scopes: t.scopes }));
    const connections: AuditConnection[] = (rawConnections ?? []).map(c => ({ type: c.type, name: c.name, visible: c.visibility === 1, verified: c.verified }));

    if (!user.mfaEnabled) findings.push({ level: "risk", title: "İki adımlı doğrulama kapalı", detail: "Şifren ele geçirilirse hesabına doğrudan girilebilir. Ayarlar > Hesabım bölümünden açabilirsin." });
    if (!user.verified) findings.push({ level: "warn", title: "E-posta doğrulanmamış", detail: "Hesabını kurtarman zorlaşabilir." });

    if (previous && rawSessions) {
        const known = new Set(previous.sessions.map(s => s.id));
        for (const s of sessions.filter(s => !known.has(s.id))) {
            findings.push({ level: "warn", title: "Yeni oturum açılmış", detail: `${s.os} · ${s.platform} · ${s.location}. Sen değilsen şifreni hemen değiştir.` });
        }
    }
    if (sessions.length > 5) findings.push({ level: "info", title: `${sessions.length} cihazda oturum açık`, detail: "Kullanmadığın cihazlardaki oturumları Ayarlar > Cihazlar bölümünden kapatabilirsin." });

    if (previous && rawTokens) {
        const known = new Set(previous.apps.map(a => a.tokenId));
        for (const a of apps.filter(a => !known.has(a.tokenId))) {
            findings.push({ level: "warn", title: "Yeni uygulamaya erişim verilmiş", detail: `${a.name}: ${a.scopes.join(", ")}` });
        }
    }
    for (const a of apps) {
        const known = a.scopes.filter(s => SCOPE_NAMES[s]);
        if (!known.length) continue;
        const severe = known.some(s => SEVERE_SCOPES.has(s));
        findings.push({ level: severe ? "warn" : "info", title: `${a.name} ${severe ? "geniş izinlere sahip" : "hesabına erişebiliyor"}`, detail: known.map(s => SCOPE_NAMES[s]).join(", ") });
    }

    const visible = connections.filter(c => c.visible);
    if (visible.length) findings.push({ level: "info", title: "Bağlı hesapların profilinde görünüyor", detail: visible.map(c => `${c.type}: ${c.name}`).join(", ") });

    const guildCount = Object.keys(GuildStore.getGuilds()).length;
    const dmRestrictedDefault = boolSetting("privacy", "defaultGuildsRestrictedV2") ?? boolSetting("privacy", "defaultGuildsRestricted") ?? false;
    const restrictedRaw = protoSetting("privacy", "restrictedGuildIds");
    const restrictedGuilds = Array.isArray(restrictedRaw) ? restrictedRaw : [];
    const openDmGuilds = dmRestrictedDefault ? 0 : Math.max(guildCount - restrictedGuilds.length, 0);
    if (openDmGuilds) findings.push({ level: "warn", title: `${openDmGuilds} sunucudaki herkes sana DM atabilir`, detail: "Yabancılardan gelen dolandırıcılık ve spam DM'leri genelde buradan gelir. Gizlilik ayarlarından sunucu üyelerinden gelen DM'leri kapatabilirsin." });

    const friendSource = numberSetting("privacy", "friendSourceFlags") ?? 14;
    if (friendSource & 8) findings.push({ level: "info", title: "Herkes sana arkadaşlık isteği gönderebilir", detail: "Sadece ortak arkadaşlar ve ortak sunucular olarak sınırlayabilirsin." });

    const explicit = numberSetting("textAndImages", "explicitContentFilter") ?? 1;
    if (explicit === 0) findings.push({ level: "warn", title: "Hassas içerik filtresi kapalı", detail: "DM'lerde gelen uygunsuz görseller filtrelenmiyor." });
    const spam = numberSetting("textAndImages", "dmSpamFilter") ?? 1;
    if (spam === 0) findings.push({ level: "warn", title: "DM spam filtresi kapalı", detail: "Şüpheli DM'ler ayrı bir kutuya ayrılmıyor." });

    const showGame = boolSetting("status", "showCurrentGame") ?? true;
    if (showGame) findings.push({ level: "info", title: "Oynadığın oyunlar görünüyor", detail: "Ne zaman ne oynadığını arkadaşların ve ortak sunuculardakiler görebilir." });
    if (boolSetting("privacy", "contactSyncEnabled")) findings.push({ level: "info", title: "Rehber eşitleme açık", detail: "Telefon rehberindeki kişiler seni bulabilir." });
    if (consent?.usage_statistics?.consented) findings.push({ level: "info", title: "Kullanım verilerin toplanıyor", detail: "Discord uygulamayı nasıl kullandığını kaydediyor. Gizlilik ayarlarından kapatabilirsin." });
    if (consent?.personalization?.consented) findings.push({ level: "info", title: "Kişiselleştirme açık", detail: "Discord verilerini sana özel öneriler için kullanıyor." });

    const yesNo = (value: boolean | undefined) => value === undefined ? "Bilinmiyor" : value ? "Açık" : "Kapalı";
    const settings: [string, string][] = [
        ["İki adımlı doğrulama", user.mfaEnabled ? "Açık" : "Kapalı"],
        ["Sunucu üyelerinden DM", dmRestrictedDefault ? "Varsayılan olarak kapalı" : `${openDmGuilds} sunucuda açık`],
        ["Arkadaşlık isteği", friendSource & 8 ? "Herkesten" : [friendSource & 2 && "ortak arkadaşlardan", friendSource & 4 && "ortak sunuculardan"].filter(Boolean).join(" ve ") || "Kimseden"],
        ["Hassas içerik filtresi", FILTER_NAMES[explicit] ?? String(explicit)],
        ["DM spam filtresi", FILTER_NAMES[spam] ?? String(spam)],
        ["Oyun etkinliğini göster", yesNo(showGame)],
        ["Kullanım verileri", yesNo(consent?.usage_statistics?.consented)],
        ["Kişiselleştirme", yesNo(consent?.personalization?.consented)],
        ["Açık oturumlar", rawSessions ? String(sessions.length) : "Alınamadı"],
        ["Yetkili uygulamalar", rawTokens ? String(apps.length) : "Alınamadı"],
        ["Bağlı hesaplar", rawConnections ? `${connections.length} (${visible.length} tanesi profilde görünüyor)` : "Alınamadı"]
    ];

    const weight = { risk: 25, warn: 8, info: 2 };
    const score = Math.max(0, 100 - findings.reduce((n, f) => n + weight[f.level], 0));

    return { time: Date.now(), score, findings, sessions, apps, connections, settings, failed };
}

let running: Promise<Audit> | undefined;

export function runAudit() {
    return running ??= (async () => {
        useAudit.setState({ running: true, error: undefined });
        try {
            const { history } = useAudit.getState();
            const audit = await collect(history.at(-1));
            const next = [...history, audit].slice(-KEEP);
            useAudit.setState({ history: next });
            await DataStore.set(HISTORY_KEY, next);
            return audit;
        } catch (e) {
            logger.error("Denetim başarısız oldu.", e);
            useAudit.setState({ error: e instanceof Error ? e.message : String(e) });
            throw e;
        } finally {
            useAudit.setState({ running: false });
            running = undefined;
        }
    })();
}

export async function revokeApp(app: AuditApp) {
    await RestAPI.del({ url: Constants.Endpoints.OAUTH2_TOKEN(app.tokenId) });
    return runAudit();
}
