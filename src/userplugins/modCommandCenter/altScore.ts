import { SnowflakeUtils } from "@webpack/common";

export interface AltScoreUser {
    id: string;
    username: string;
    globalName?: string | null;
    avatar?: string | null;
    publicFlags?: number | null;
    bot?: boolean;
}

export interface AltPeerUser {
    id: string;
    username: string;
    bot?: boolean;
}

export interface AltRiskReason {
    label: string;
    labelTr: string;
    points: number;
}

export type AltRiskLevel = "low" | "medium" | "high";

export interface AltRiskResult {
    score: number;
    level: AltRiskLevel;
    accountAgeDays: number;
    reasons: AltRiskReason[];
    similarTo?: string;
}

interface BaseBucketEntry {
    base: string;
    users: AltPeerUser[];
}

export interface UsernamePeerIndex {
    exactMap: Map<string, AltPeerUser[]>;
    byLength: Map<number, BaseBucketEntry[]>;
}

export interface EvaluateAltRiskOptions {
    user: AltScoreUser;
    joinedAtMs?: number | null;
    thresholdDays?: number;
    peers?: readonly AltPeerUser[];
    peerIndex?: UsernamePeerIndex;
    nowMs?: number;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MIN_SIMILARITY_BASE_LEN = 4;
const MAX_EDIT_DISTANCE = 2;
const MAX_CANDIDATES_PER_SCAN = 800;

export function normalizeUsernameBase(username: string): string {
    return username.toLowerCase().replace(/\d+/g, "").trim();
}

export function levenshteinWithin(a: string, b: string, maxDist = MAX_EDIT_DISTANCE): number {
    if (a === b) return 0;
    const lenA = a.length;
    const lenB = b.length;
    if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
    if (lenA === 0) return lenB;
    if (lenB === 0) return lenA;

    let prev = new Array<number>(lenB + 1);
    let curr = new Array<number>(lenB + 1);
    for (let j = 0; j <= lenB; j++) prev[j] = j;

    for (let i = 1; i <= lenA; i++) {
        curr[0] = i;
        let rowMin = i;
        const charA = a.charCodeAt(i - 1);
        for (let j = 1; j <= lenB; j++) {
            const cost = charA === b.charCodeAt(j - 1) ? 0 : 1;
            const deletion = prev[j] + 1;
            const insertion = curr[j - 1] + 1;
            const substitution = prev[j - 1] + cost;
            const best = deletion < insertion
                ? (deletion < substitution ? deletion : substitution)
                : (insertion < substitution ? insertion : substitution);
            curr[j] = best;
            if (best < rowMin) rowMin = best;
        }
        if (rowMin > maxDist) return maxDist + 1;
        const swap = prev;
        prev = curr;
        curr = swap;
    }

    return prev[lenB];
}

export function buildUsernamePeerIndex(peers: readonly AltPeerUser[]): UsernamePeerIndex {
    const exactMap = new Map<string, AltPeerUser[]>();
    for (const peer of peers) {
        if (peer.bot || !peer.username) continue;
        const base = normalizeUsernameBase(peer.username);
        if (base.length < MIN_SIMILARITY_BASE_LEN) continue;
        const list = exactMap.get(base);
        if (list) list.push(peer);
        else exactMap.set(base, [peer]);
    }

    const byLength = new Map<number, BaseBucketEntry[]>();
    for (const [base, users] of exactMap) {
        const bucket = byLength.get(base.length);
        const entry: BaseBucketEntry = { base, users };
        if (bucket) bucket.push(entry);
        else byLength.set(base.length, [entry]);
    }

    return { exactMap, byLength };
}

function findSimilarPeer(userId: string, username: string, index: UsernamePeerIndex): string | undefined {
    const base = normalizeUsernameBase(username);
    if (base.length < MIN_SIMILARITY_BASE_LEN) return undefined;

    const exact = index.exactMap.get(base);
    if (exact) {
        const match = exact.find(peer => peer.id !== userId);
        if (match) return match.username;
    }

    let bestDist = MAX_EDIT_DISTANCE + 1;
    let bestUsername: string | undefined;
    let checked = 0;

    for (let len = base.length - MAX_EDIT_DISTANCE; len <= base.length + MAX_EDIT_DISTANCE; len++) {
        if (len < MIN_SIMILARITY_BASE_LEN) continue;
        const bucket = index.byLength.get(len);
        if (!bucket) continue;

        for (const entry of bucket) {
            if (entry.base === base) continue;
            checked++;
            if (checked > MAX_CANDIDATES_PER_SCAN) return bestUsername;

            const dist = levenshteinWithin(base, entry.base, MAX_EDIT_DISTANCE);
            if (dist < bestDist) {
                const candidate = entry.users.find(peer => peer.id !== userId);
                if (candidate) {
                    bestDist = dist;
                    bestUsername = candidate.username;
                    if (bestDist === 1) return bestUsername;
                }
            }
        }
    }

    return bestUsername;
}

export function extractAccountCreatedMs(userId: string): number {
    try {
        const ts = SnowflakeUtils.extractTimestamp(userId);
        return Number.isFinite(ts) && ts > 0 ? ts : 0;
    } catch {
        return 0;
    }
}

export function evaluateAltRisk({
    user,
    joinedAtMs,
    thresholdDays = 14,
    peers,
    peerIndex,
    nowMs = Date.now()
}: EvaluateAltRiskOptions): AltRiskResult {
    const reasons: AltRiskReason[] = [];
    const createdAtMs = extractAccountCreatedMs(user.id);
    const accountAgeDays = createdAtMs > 0 ? Math.max(0, (nowMs - createdAtMs) / MS_PER_DAY) : 9999;
    const safeThreshold = Math.max(1, Math.round(thresholdDays));

    if (accountAgeDays < 1) {
        reasons.push({
            label: "Account under 24 hours old",
            labelTr: "Hesap 24 saatten yeni",
            points: 45
        });
    } else if (accountAgeDays < 7) {
        reasons.push({
            label: "Account under 7 days old",
            labelTr: "Hesap 7 günden yeni",
            points: 30
        });
    } else if (accountAgeDays < safeThreshold) {
        reasons.push({
            label: `Account under ${safeThreshold} days old`,
            labelTr: `Hesap ${safeThreshold} günden yeni`,
            points: 18
        });
    }

    if (createdAtMs > 0 && typeof joinedAtMs === "number" && Number.isFinite(joinedAtMs) && joinedAtMs > 0) {
        const joinGapHours = Math.max(0, (joinedAtMs - createdAtMs) / MS_PER_HOUR);
        if (joinGapHours < 24) {
            reasons.push({
                label: "Joined within 24h of account creation",
                labelTr: "Hesap açıldıktan 24 saat içinde katıldı",
                points: 25
            });
        } else if (joinGapHours < 72) {
            reasons.push({
                label: "Joined within 72h of account creation",
                labelTr: "Hesap açıldıktan 72 saat içinde katıldı",
                points: 12
            });
        }
    }

    if (!user.avatar) {
        reasons.push({
            label: "Default Discord avatar",
            labelTr: "Varsayılan Discord profil resmi",
            points: 15
        });
    }

    if ((user.publicFlags ?? 0) === 0) {
        reasons.push({
            label: "No public profile badges",
            labelTr: "Herkese açık profil rozeti yok",
            points: 8
        });
    }

    if (!user.globalName) {
        reasons.push({
            label: "No custom display name",
            labelTr: "Özel görünen ad yok",
            points: 6
        });
    }

    const effectiveIndex = peerIndex ?? (peers && peers.length > 0 ? buildUsernamePeerIndex(peers) : undefined);
    const similarTo = effectiveIndex ? findSimilarPeer(user.id, user.username, effectiveIndex) : undefined;
    if (similarTo) {
        reasons.push({
            label: `Similar username to @${similarTo}`,
            labelTr: `@${similarTo} ile benzer kullanıcı adı`,
            points: 15
        });
    }

    const rawScore = reasons.reduce((sum, item) => sum + item.points, 0);
    const score = Math.min(100, rawScore);
    const level: AltRiskLevel = score >= 60 ? "high" : score >= 35 ? "medium" : "low";

    return {
        score,
        level,
        accountAgeDays,
        reasons,
        similarTo
    };
}
