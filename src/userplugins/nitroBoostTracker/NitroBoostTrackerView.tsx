import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { isHiddenGuild, useConcealKey } from "@userplugins/privacyLock/state";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { classNameFactory } from "@utils/css";
import { copyWithToast, getGuildAcronym } from "@utils/discord";
import {
    Clickable,
    GuildMemberStore,
    GuildStore,
    IconUtils,
    moment,
    NavigationRouter,
    React,
    RestAPI,
    showToast,
    SnowflakeUtils,
    Tooltip,
    useCallback,
    useEffect,
    useMemo,
    UserStore,
    useState,
    useStateFromStores
} from "@webpack/common";

const cl = classNameFactory("vc-nbt-");

const BOOST_MILESTONES = [1, 2, 3, 6, 9, 12, 15, 18, 24] as const;

const SUB_STATUS = {
    ACTIVE: 1,
    PAST_DUE: 2,
    CANCELED: 3,
    UNPAID: 4,
    ENDED: 5,
    INACTIVE: 6,
    ACCOUNT_HOLD: 7
} as const;

const PAYMENT_STATUS = {
    PENDING: 0,
    COMPLETED: 1,
    FAILED: 2,
    REVERSED: 3,
    REFUNDED: 4,
    CANCELED: 5
} as const;

const ZERO_DECIMAL_CURRENCIES = new Set([
    "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw",
    "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"
]);

type ViewTab = "boosts" | "gifts" | "payments";

interface SubscriptionItem {
    id: string;
    status: number;
    type: number;
    planId: string | null;
    currency: string;
    currentPeriodStartMs: number | null;
    currentPeriodEndMs: number | null;
    canceledAtMs: number | null;
    trialId: string | null;
    trialEndsAtMs: number | null;
    boostQuantity: number;
}

interface ServerBoost {
    id: string;
    guildId: string;
    startedAtMs: number;
    ended: boolean;
    pauseEndsAtMs: number | null;
}

interface BoostSlot {
    id: string;
    subscriptionId: string;
    boostId: string | null;
    guildId: string | null;
    boost: ServerBoost | null;
    canceled: boolean;
    cooldownEndsAtMs: number | null;
}

interface GiftItem {
    id: string;
    skuId: string;
    name: string;
    giftCode: string | null;
    consumed: boolean;
    endsAtMs: number | null;
}

interface PaymentItem {
    id: string;
    createdAtMs: number;
    currency: string;
    amount: number;
    amountRefunded: number;
    status: number;
    description: string;
}

interface EndpointAvailability {
    subscriptions: boolean;
    boosts: boolean;
    slots: boolean;
    gifts: boolean;
    payments: boolean;
}

interface MilestoneProgress {
    elapsedMonths: number;
    elapsedDays: number;
    currentTierMonths: number;
    nextMilestoneMonths: number | null;
    daysRemaining: number;
    progressPct: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function readString(rec: Record<string, unknown>, key: string): string | null {
    const val = rec[key];
    return typeof val === "string" && val.length > 0 ? val : null;
}

function readNumber(rec: Record<string, unknown>, key: string): number | null {
    const val = rec[key];
    return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function readTimestamp(rec: Record<string, unknown>, key: string): number | null {
    const raw = readString(rec, key);
    if (!raw) return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
}

function parseSubscriptions(raw: unknown): SubscriptionItem[] {
    if (!Array.isArray(raw)) return [];
    const list: SubscriptionItem[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const id = readString(entry, "id");
        if (!id) continue;
        const status = readNumber(entry, "status") ?? 0;
        const type = readNumber(entry, "type") ?? 1;
        const planId = readString(entry, "plan_id");
        const currency = (readString(entry, "currency") ?? "usd").toUpperCase();
        let boostQuantity = 0;
        if (Array.isArray(entry.items)) {
            for (const subItem of entry.items) {
                if (!isRecord(subItem)) continue;
                const qty = readNumber(subItem, "quantity") ?? 0;
                const itemPlan = readString(subItem, "plan_id") ?? "";
                if (itemPlan === "511651880837840896" || itemPlan === "511651885459963904" || type === 2) {
                    boostQuantity += qty;
                }
            }
        }
        list.push({
            id,
            status,
            type,
            planId,
            currency,
            currentPeriodStartMs: readTimestamp(entry, "current_period_start"),
            currentPeriodEndMs: readTimestamp(entry, "current_period_end"),
            canceledAtMs: readTimestamp(entry, "canceled_at"),
            trialId: readString(entry, "trial_id"),
            trialEndsAtMs: readTimestamp(entry, "trial_ends_at"),
            boostQuantity
        });
    }
    return list;
}

function extractSnowflakeMs(id: string): number | null {
    try {
        const ms = SnowflakeUtils?.extractTimestamp?.(id);
        return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : null;
    } catch {
        return null;
    }
}

function parseBoostEntry(entry: Record<string, unknown>, fallbackId?: string): ServerBoost | null {
    const id = readString(entry, "id") ?? fallbackId ?? null;
    const guildId = readString(entry, "guild_id");
    if (!id || !guildId) return null;
    const startedAtMs = readTimestamp(entry, "started_at")
        ?? readTimestamp(entry, "premium_since")
        ?? extractSnowflakeMs(id)
        ?? Date.now();
    return {
        id,
        guildId,
        startedAtMs,
        ended: Boolean(entry.ended),
        pauseEndsAtMs: readTimestamp(entry, "pause_ends_at")
    };
}

function parseBoosts(raw: unknown): ServerBoost[] {
    if (!Array.isArray(raw)) return [];
    const list: ServerBoost[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const parsed = parseBoostEntry(entry);
        if (!parsed) continue;
        list.push(parsed);
    }
    list.sort((a, b) => a.startedAtMs - b.startedAtMs);
    return list;
}

function parseSlots(raw: unknown): BoostSlot[] {
    if (!Array.isArray(raw)) return [];
    const list: BoostSlot[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const id = readString(entry, "id");
        if (!id) continue;
        const subObj = isRecord(entry.premium_guild_subscription) ? entry.premium_guild_subscription : null;
        const boost = subObj ? parseBoostEntry(subObj, `slot-${id}`) : null;
        list.push({
            id,
            subscriptionId: readString(entry, "subscription_id") ?? "",
            boostId: boost?.id ?? (subObj ? readString(subObj, "id") : null),
            guildId: boost?.guildId ?? (subObj ? readString(subObj, "guild_id") : null),
            boost,
            canceled: Boolean(entry.canceled),
            cooldownEndsAtMs: readTimestamp(entry, "cooldown_ends_at")
        });
    }
    return list;
}

function parseGifts(raw: unknown): GiftItem[] {
    if (!Array.isArray(raw)) return [];
    const list: GiftItem[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const id = readString(entry, "id");
        if (!id) continue;
        const skuObj = isRecord(entry.sku) ? entry.sku : null;
        const planObj = isRecord(entry.subscription_plan) ? entry.subscription_plan : null;
        const name = (planObj ? readString(planObj, "name") : null)
            ?? (skuObj ? readString(skuObj, "name") : null)
            ?? readString(entry, "subscription_plan_id")
            ?? readString(entry, "sku_id")
            ?? "Discord Gift";
        list.push({
            id,
            skuId: readString(entry, "sku_id") ?? "",
            name,
            giftCode: readString(entry, "gift_code"),
            consumed: Boolean(entry.consumed),
            endsAtMs: readTimestamp(entry, "ends_at")
        });
    }
    return list;
}

function parsePayments(raw: unknown): PaymentItem[] {
    if (!Array.isArray(raw)) return [];
    const list: PaymentItem[] = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const id = readString(entry, "id");
        const createdAtMs = readTimestamp(entry, "created_at");
        if (!id || createdAtMs === null) continue;
        list.push({
            id,
            createdAtMs,
            currency: (readString(entry, "currency") ?? "usd").toUpperCase(),
            amount: readNumber(entry, "amount") ?? 0,
            amountRefunded: readNumber(entry, "amount_refunded") ?? 0,
            status: readNumber(entry, "status") ?? 0,
            description: readString(entry, "description") ?? "Discord Billing"
        });
    }
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
}

function addCalendarMonths(startMs: number, months: number): number {
    const start = new Date(startMs);
    const targetYear = start.getFullYear();
    const targetMonth = start.getMonth() + months;
    const candidate = new Date(
        targetYear,
        targetMonth,
        1,
        start.getHours(),
        start.getMinutes(),
        start.getSeconds(),
        start.getMilliseconds()
    );
    const maxDay = new Date(candidate.getFullYear(), candidate.getMonth() + 1, 0).getDate();
    candidate.setDate(Math.min(start.getDate(), maxDay));
    return candidate.getTime();
}

function computeCalendarMonthsElapsed(startMs: number, nowMs: number): number {
    if (nowMs <= startMs) return 0;
    const s = new Date(startMs);
    const n = new Date(nowMs);
    let months = (n.getFullYear() - s.getFullYear()) * 12 + (n.getMonth() - s.getMonth());
    if (addCalendarMonths(startMs, months) > nowMs) {
        months -= 1;
    }
    return Math.max(0, months);
}

function computeBoostMilestone(startedAtMs: number, nowMs: number): MilestoneProgress {
    const elapsedMs = Math.max(0, nowMs - startedAtMs);
    const elapsedDays = Math.floor(elapsedMs / 86_400_000);
    const elapsedMonths = computeCalendarMonthsElapsed(startedAtMs, nowMs);

    let currentTierMonths = 0;
    let nextMilestoneMonths: number | null = null;
    for (const tier of BOOST_MILESTONES) {
        const tierMs = addCalendarMonths(startedAtMs, tier);
        if (nowMs >= tierMs) {
            currentTierMonths = tier;
        } else {
            nextMilestoneMonths = tier;
            break;
        }
    }

    if (nextMilestoneMonths === null) {
        return {
            elapsedMonths,
            elapsedDays,
            currentTierMonths: 24,
            nextMilestoneMonths: null,
            daysRemaining: 0,
            progressPct: 100
        };
    }

    const prevBoundaryMs = currentTierMonths === 0 ? startedAtMs : addCalendarMonths(startedAtMs, currentTierMonths);
    const nextBoundaryMs = addCalendarMonths(startedAtMs, nextMilestoneMonths);
    const spanMs = Math.max(1, nextBoundaryMs - prevBoundaryMs);
    const doneMs = Math.max(0, nowMs - prevBoundaryMs);
    const progressPct = Math.min(100, Math.max(2, Math.round((doneMs / spanMs) * 100)));
    const daysRemaining = Math.max(1, Math.ceil((nextBoundaryMs - nowMs) / 86_400_000));

    return {
        elapsedMonths,
        elapsedDays,
        currentTierMonths,
        nextMilestoneMonths,
        daysRemaining,
        progressPct
    };
}

function formatDurationShort(ms: number, lang: EwogLanguage): string {
    const safe = Math.max(0, ms);
    const totalMinutes = Math.ceil(safe / 60_000);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;
    if (days > 0) {
        return hours > 0
            ? t(`${days}d ${hours}h`, `${days}g ${hours}s`, lang)
            : t(`${days}d`, `${days} gün`, lang);
    }
    if (hours > 0) {
        return mins > 0
            ? t(`${hours}h ${mins}m`, `${hours}s ${mins}dk`, lang)
            : t(`${hours}h`, `${hours} saat`, lang);
    }
    return t(`${Math.max(1, mins)}m`, `${Math.max(1, mins)} dk`, lang);
}

function formatStreak(elapsedMonths: number, elapsedDays: number, lang: EwogLanguage): string {
    if (elapsedMonths >= 12) {
        const years = Math.floor(elapsedMonths / 12);
        const remMonths = elapsedMonths % 12;
        if (remMonths > 0) {
            return t(`${years}y ${remMonths}mo`, `${years} yıl ${remMonths} ay`, lang);
        }
        return t(`${years}y`, `${years} yıl`, lang);
    }
    if (elapsedMonths >= 1) {
        return t(`${elapsedMonths} mo`, `${elapsedMonths} ay`, lang);
    }
    return t(`${elapsedDays}d`, `${elapsedDays} gün`, lang);
}

function formatCurrency(minorAmount: number, currencyCode: string, lang: EwogLanguage): string {
    const code = currencyCode.toUpperCase();
    const divisor = ZERO_DECIMAL_CURRENCIES.has(code.toLowerCase()) ? 1 : 100;
    const major = minorAmount / divisor;
    try {
        return new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US", {
            style: "currency",
            currency: code,
            maximumFractionDigits: divisor === 1 ? 0 : 2
        }).format(major);
    } catch {
        return `${major.toFixed(divisor === 1 ? 0 : 2)} ${code}`;
    }
}

function subscriptionPlanLabel(sub: SubscriptionItem, lang: EwogLanguage): string {
    switch (sub.planId) {
        case "511651880837840896":
        case "511651885459963904":
            return t("Server Boost", "Sunucu Takviyesi", lang);
        case "511651871736201216":
        case "511651876987469824":
            return "Nitro Classic";
        case "978380684370378762":
        case "978380692553465866":
            return "Nitro Basic";
        case "511651860671627264":
        case "511651865486688256":
            return "Nitro";
        default:
            if (sub.type === 2) return t("Server Boost Plan", "Sunucu Takviyesi Planı", lang);
            return "Discord Nitro";
    }
}

function subscriptionStatusMeta(status: number, lang: EwogLanguage): { label: string; tone: "good" | "warn" | "danger" | "neutral"; } {
    switch (status) {
        case SUB_STATUS.ACTIVE:
            return { label: t("Active", "Aktif", lang), tone: "good" };
        case SUB_STATUS.PAST_DUE:
            return { label: t("Past Due", "Ödeme Gecikmiş", lang), tone: "warn" };
        case SUB_STATUS.CANCELED:
            return { label: t("Canceled", "İptal Edildi", lang), tone: "warn" };
        case SUB_STATUS.UNPAID:
        case SUB_STATUS.ACCOUNT_HOLD:
            return { label: t("Payment Hold", "Ödeme Bekliyor", lang), tone: "danger" };
        case SUB_STATUS.ENDED:
            return { label: t("Ended", "Sona Erdi", lang), tone: "neutral" };
        default:
            return { label: t("Inactive", "Pasif", lang), tone: "neutral" };
    }
}

function paymentStatusMeta(status: number, lang: EwogLanguage): { label: string; tone: "good" | "warn" | "danger" | "neutral"; } {
    switch (status) {
        case PAYMENT_STATUS.COMPLETED:
            return { label: t("Completed", "Tamamlandı", lang), tone: "good" };
        case PAYMENT_STATUS.PENDING:
            return { label: t("Pending", "Beklemede", lang), tone: "warn" };
        case PAYMENT_STATUS.REFUNDED:
            return { label: t("Refunded", "İade Edildi", lang), tone: "warn" };
        case PAYMENT_STATUS.FAILED:
        case PAYMENT_STATUS.REVERSED:
            return { label: t("Failed", "Başarısız", lang), tone: "danger" };
        case PAYMENT_STATUS.CANCELED:
            return { label: t("Canceled", "İptal", lang), tone: "neutral" };
        default:
            return { label: t("Unknown", "Bilinmiyor", lang), tone: "neutral" };
    }
}

function computeStoreFingerprint(): number {
    const guilds = GuildStore?.getGuildsArray?.() ?? [];
    const me = UserStore?.getCurrentUser?.();
    let hash = 2166136261;
    hash = Math.imul(hash ^ guilds.length, 16777619);
    hash = Math.imul(hash ^ (me?.premiumType ?? 0), 16777619);
    hash = Math.imul(hash ^ (GuildMemberStore?.getMemberVersion?.() ?? 0), 16777619);
    for (const g of guilds) {
        const premiumSince = me ? GuildMemberStore?.getMember?.(g.id, me.id)?.premiumSince : null;
        hash = Math.imul(hash ^ (g.premiumTier ?? 0) ^ (g.premiumSubscriberCount ?? 0) ^ (premiumSince ? 1 : 0), 16777619);
    }
    return hash >>> 0;
}

function NitroBoostTrackerInner() {
    const lang = useEwogLanguage();
    const concealKey = useConcealKey();
    const [tab, setTab] = useState<ViewTab>("boosts");
    const [hideAmounts, setHideAmounts] = useState(true);
    const [loading, setLoading] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);

    const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>([]);
    const [boosts, setBoosts] = useState<ServerBoost[]>([]);
    const [slots, setSlots] = useState<BoostSlot[]>([]);
    const [gifts, setGifts] = useState<GiftItem[]>([]);
    const [payments, setPayments] = useState<PaymentItem[]>([]);
    const [availability, setAvailability] = useState<EndpointAvailability>({
        subscriptions: true,
        boosts: true,
        slots: true,
        gifts: true,
        payments: true
    });

    const stores = useMemo(() => [GuildStore, GuildMemberStore, UserStore].filter(Boolean), []);
    const storeFingerprint = useStateFromStores(stores, computeStoreFingerprint, []);

    const fetchBillingData = useCallback(async (showFeedback = false) => {
        setLoading(true);
        try {
            const [subsRes, boostsRes, slotsRes, giftsRes, paymentsRes] = await Promise.allSettled([
                RestAPI.get({ url: "/users/@me/billing/subscriptions" }),
                RestAPI.get({ url: "/users/@me/guilds/premium/subscriptions" }),
                RestAPI.get({ url: "/users/@me/guilds/premium/subscription-slots" }),
                RestAPI.get({ url: "/users/@me/entitlements/gifts" }),
                RestAPI.get({ url: "/users/@me/billing/payments", query: { limit: 50 } })
            ]);

            const nextAvail: EndpointAvailability = {
                subscriptions: subsRes.status === "fulfilled",
                boosts: boostsRes.status === "fulfilled",
                slots: slotsRes.status === "fulfilled",
                gifts: giftsRes.status === "fulfilled",
                payments: paymentsRes.status === "fulfilled"
            };
            setAvailability(nextAvail);

            if (subsRes.status === "fulfilled") {
                setSubscriptions(parseSubscriptions(subsRes.value?.body));
            }
            if (boostsRes.status === "fulfilled") {
                setBoosts(parseBoosts(boostsRes.value?.body));
            }
            if (slotsRes.status === "fulfilled") {
                setSlots(parseSlots(slotsRes.value?.body));
            }
            if (giftsRes.status === "fulfilled") {
                setGifts(parseGifts(giftsRes.value?.body));
            }
            if (paymentsRes.status === "fulfilled") {
                setPayments(parsePayments(paymentsRes.value?.body));
            }

            setLoaded(true);
            setLastFetchedAt(Date.now());

            if (showFeedback) {
                showToast({
                    text: t("Nitro & Boost data refreshed.", "Nitro ve Takviye verileri yenilendi.", lang),
                    variant: "success"
                });
            }
        } catch {
            if (showFeedback) {
                showToast({
                    text: t("Could not refresh billing information.", "Fatura bilgileri yenilenemedi.", lang),
                    variant: "critical"
                });
            }
        } finally {
            setLoading(false);
        }
    }, [lang]);

    useEffect(() => {
        void fetchBillingData(false);
    }, [fetchBillingData]);

    const nowMs = lastFetchedAt ?? Date.now();
    const localeCode = lang === "tr" ? "tr" : "en";

    const visibleSlots = useMemo(() => {
        void concealKey;
        return slots.filter(s => !s.guildId || !isHiddenGuild(s.guildId));
    }, [slots, concealKey]);

    const activeBoosts = useMemo(() => {
        void storeFingerprint;
        void concealKey;

        const merged: ServerBoost[] = [];
        const seenBoostIds = new Set<string>();
        const seenSubGuildIds = new Set<string>();
        const seenAllGuildIds = new Set<string>();

        for (const boost of boosts) {
            if (boost.ended || isHiddenGuild(boost.guildId)) continue;
            if (seenBoostIds.has(boost.id)) continue;
            merged.push(boost);
            seenBoostIds.add(boost.id);
            seenSubGuildIds.add(boost.guildId);
            seenAllGuildIds.add(boost.guildId);
        }

        for (const slot of visibleSlots) {
            const slotBoost = slot.boost;
            if (!slotBoost || slotBoost.ended || isHiddenGuild(slotBoost.guildId)) continue;
            if (seenBoostIds.has(slotBoost.id) || seenSubGuildIds.has(slotBoost.guildId)) continue;
            merged.push(slotBoost);
            seenBoostIds.add(slotBoost.id);
            seenAllGuildIds.add(slotBoost.guildId);
        }

        const me = UserStore?.getCurrentUser?.();
        if (me) {
            const guilds = GuildStore?.getGuildsArray?.() ?? [];
            for (const guild of guilds) {
                if (seenAllGuildIds.has(guild.id) || isHiddenGuild(guild.id)) continue;
                const premiumSince = GuildMemberStore?.getMember?.(guild.id, me.id)?.premiumSince;
                if (typeof premiumSince !== "string" || premiumSince.length === 0) continue;
                const parsedMs = Date.parse(premiumSince);
                merged.push({
                    id: `local-${guild.id}`,
                    guildId: guild.id,
                    startedAtMs: Number.isFinite(parsedMs) ? parsedMs : nowMs,
                    ended: false,
                    pauseEndsAtMs: null
                });
                seenAllGuildIds.add(guild.id);
            }
        }

        merged.sort((a, b) => a.startedAtMs - b.startedAtMs);
        return merged;
    }, [boosts, visibleSlots, storeFingerprint, concealKey, nowMs]);

    const slotByBoostId = useMemo(() => {
        const map = new Map<string, BoostSlot>();
        for (const slot of visibleSlots) {
            if (slot.boostId) map.set(slot.boostId, slot);
        }
        return map;
    }, [visibleSlots]);

    const slotByGuildId = useMemo(() => {
        const map = new Map<string, BoostSlot>();
        for (const slot of visibleSlots) {
            if (slot.guildId && !map.has(slot.guildId)) map.set(slot.guildId, slot);
        }
        return map;
    }, [visibleSlots]);

    const freeSlots = useMemo(
        () => visibleSlots.filter(s => !s.boostId && !s.guildId && !s.canceled),
        [visibleSlots]
    );

    const cooldownSlotsCount = useMemo(
        () => visibleSlots.filter(s => s.cooldownEndsAtMs !== null && s.cooldownEndsAtMs > nowMs).length,
        [visibleSlots, nowMs]
    );

    const primaryNitroSub = useMemo(() => {
        const active = subscriptions.filter(s => s.status === SUB_STATUS.ACTIVE || s.status === SUB_STATUS.CANCELED || s.status === SUB_STATUS.PAST_DUE);
        const nitroOnly = active.find(s => s.type === 1);
        return nitroOnly ?? active[0] ?? subscriptions[0] ?? null;
    }, [subscriptions]);

    const longestMilestone = useMemo(() => {
        if (activeBoosts.length === 0) return null;
        let earliest = activeBoosts[0].startedAtMs;
        for (const boost of activeBoosts) {
            if (boost.startedAtMs < earliest) earliest = boost.startedAtMs;
        }
        return computeBoostMilestone(earliest, nowMs);
    }, [activeBoosts, nowMs]);

    const spendByCurrency = useMemo(() => {
        const totals = new Map<string, number>();
        for (const p of payments) {
            if (p.status !== PAYMENT_STATUS.COMPLETED && p.status !== PAYMENT_STATUS.REFUNDED) continue;
            const net = Math.max(0, p.amount - p.amountRefunded);
            if (net <= 0) continue;
            totals.set(p.currency, (totals.get(p.currency) ?? 0) + net);
        }
        return Array.from(totals.entries())
            .map(([currency, amount]) => ({ currency, amount }))
            .sort((a, b) => b.amount - a.amount);
    }, [payments]);

    const guildRows = useMemo(() => {
        void storeFingerprint;
        return activeBoosts.map(boost => {
            const guild = GuildStore?.getGuild?.(boost.guildId);
            const iconUrl = guild?.icon
                ? (IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 96, canAnimate: true }) ?? null)
                : null;
            const slot = slotByBoostId.get(boost.id) ?? slotByGuildId.get(boost.guildId) ?? null;
            const milestone = computeBoostMilestone(boost.startedAtMs, nowMs);
            const cooldownLeftMs = slot?.cooldownEndsAtMs && slot.cooldownEndsAtMs > nowMs
                ? slot.cooldownEndsAtMs - nowMs
                : 0;
            return {
                boost,
                guildName: guild?.name ?? t(`Unknown Server (${boost.guildId})`, `Bilinmeyen Sunucu (${boost.guildId})`, lang),
                guildAcronym: guild ? getGuildAcronym(guild) : "?",
                iconUrl,
                premiumTier: guild?.premiumTier ?? null,
                premiumSubscriberCount: guild?.premiumSubscriberCount ?? null,
                canJump: Boolean(guild),
                milestone,
                cooldownLeftMs,
                cooldownEndsAtMs: slot?.cooldownEndsAtMs ?? null
            };
        });
    }, [activeBoosts, slotByBoostId, slotByGuildId, nowMs, lang, storeFingerprint]);

    const unavailableCount = [
        availability.subscriptions,
        availability.boosts,
        availability.slots,
        availability.gifts,
        availability.payments
    ].filter(ok => !ok).length;

    const currentUser = UserStore?.getCurrentUser?.();
    const fallbackNitroLabel = currentUser?.premiumType === 2
        ? "Nitro"
        : currentUser?.premiumType === 1
            ? "Nitro Classic"
            : currentUser?.premiumType === 3
                ? "Nitro Basic"
                : t("No Active Nitro", "Aktif Nitro Yok", lang);

    const nitroKpiTitle = primaryNitroSub
        ? subscriptionPlanLabel(primaryNitroSub, lang)
        : fallbackNitroLabel;

    const nitroKpiSub = (() => {
        if (!primaryNitroSub) {
            return t("No active subscription record", "Aktif abonelik kaydı yok", lang);
        }
        const statusInfo = subscriptionStatusMeta(primaryNitroSub.status, lang);
        const parts: string[] = [statusInfo.label];
        if (primaryNitroSub.trialId || primaryNitroSub.trialEndsAtMs) {
            parts.push(t("Trial", "Deneme", lang));
        }
        if (primaryNitroSub.currentPeriodEndMs) {
            const formatted = moment(primaryNitroSub.currentPeriodEndMs).locale(localeCode).format("D MMM YYYY");
            parts.push(
                primaryNitroSub.status === SUB_STATUS.CANCELED || primaryNitroSub.canceledAtMs
                    ? t(`Ends ${formatted}`, `Bitiş: ${formatted}`, lang)
                    : t(`Renews ${formatted}`, `Yenileme: ${formatted}`, lang)
            );
        }
        return parts.join(" · ");
    })();

    const spendKpiValue = (() => {
        if (hideAmounts) return "••••••";
        if (spendByCurrency.length === 0) return t("No charges", "Harcama yok", lang);
        return formatCurrency(spendByCurrency[0].amount, spendByCurrency[0].currency, lang);
    })();

    const spendKpiSub = (() => {
        if (hideAmounts) {
            return t("Hidden for stream privacy", "Yayın gizliliği için gizli", lang);
        }
        if (spendByCurrency.length > 1) {
            const extra = spendByCurrency
                .slice(1)
                .map(c => formatCurrency(c.amount, c.currency, lang))
                .join(" · ");
            return t(`Also: ${extra}`, `Ayrıca: ${extra}`, lang);
        }
        return t(
            `Based on last ${payments.length} payments`,
            `Son ${payments.length} ödemeye göre`,
            lang
        );
    })();

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="💎"
                color="#f47fff"
                title={t("Nitro & Boost Tracker", "Nitro ve Takviye Takibi", lang)}
                subtitle={t(
                    "Read-only overview of your Nitro plan, server boost streaks, transfer cooldowns, gifts, and billing history",
                    "Nitro aboneliğin, sunucu takviye serilerin, transfer bekleme sürelerin, hediyelerin ve ödeme geçmişin",
                    lang
                )}
            >
                <div className={cl("header-actions")}>
                    <Button
                        size="small"
                        variant="secondary"
                        onClick={() => setHideAmounts(v => !v)}
                    >
                        {hideAmounts
                            ? t("👁️ Show Amounts", "👁️ Tutarları Göster", lang)
                            : t("🙈 Hide Amounts", "🙈 Tutarları Gizle", lang)}
                    </Button>
                    <Button
                        size="small"
                        variant="primary"
                        disabled={loading}
                        onClick={() => void fetchBillingData(true)}
                    >
                        {loading
                            ? t("Refreshing...", "Yenileniyor...", lang)
                            : t("↻ Refresh", "↻ Yenile", lang)}
                    </Button>
                </div>
            </PaneHeader>

            <div className={cl("scroll")}>
                {loaded && unavailableCount > 0 ? (
                    <div className={cl("notice")}>
                        <span>⚠️</span>
                        <span>
                            {t(
                                `Some Discord billing endpoints (${unavailableCount}/5) were unavailable or restricted for this account. Showing all available data.`,
                                `Bazı Discord fatura uç noktalarına (${unavailableCount}/5) bu hesap için erişilemedi. Kullanılabilir veriler gösteriliyor.`,
                                lang
                            )}
                        </span>
                    </div>
                ) : null}

                <div className={cl("kpi-grid")}>
                    <div className={cl("kpi", "kpi-nitro")}>
                        <span className={cl("kpi-label")}>{t("Active Nitro & Renewal", "Aktif Nitro ve Yenileme", lang)}</span>
                        <span className={cl("kpi-value")}>{nitroKpiTitle}</span>
                        <span className={cl("kpi-sub")}>{nitroKpiSub}</span>
                    </div>

                    <div className={cl("kpi")}>
                        <span className={cl("kpi-label")}>{t("Active Boosts & Free Slots", "Aktif Takviye ve Boş Slot", lang)}</span>
                        <span className={cl("kpi-value")}>
                            {activeBoosts.length} {t("boosts", "takviye", lang)} · {freeSlots.length} {t("free", "boş", lang)}
                        </span>
                        <span className={cl("kpi-sub")}>
                            {cooldownSlotsCount > 0
                                ? t(
                                    `${cooldownSlotsCount} slot(s) currently on transfer cooldown`,
                                    `${cooldownSlotsCount} slot şu anda transfer beklemesinde`,
                                    lang
                                )
                                : t("All boost slots ready for transfer", "Tüm takviye slotları transfere hazır", lang)}
                        </span>
                    </div>

                    <div className={cl("kpi")}>
                        <span className={cl("kpi-label")}>{t("Longest Boost Streak", "En Uzun Takviye Serisi", lang)}</span>
                        <span className={cl("kpi-value")}>
                            {longestMilestone
                                ? formatStreak(longestMilestone.elapsedMonths, longestMilestone.elapsedDays, lang)
                                : t("None yet", "Henüz yok", lang)}
                        </span>
                        <span className={cl("kpi-sub")}>
                            {longestMilestone
                                ? longestMilestone.nextMilestoneMonths !== null
                                    ? t(
                                        `Next badge (${longestMilestone.nextMilestoneMonths}m) in ${longestMilestone.daysRemaining}d`,
                                        `Sonraki rozet (${longestMilestone.nextMilestoneMonths} ay) ${longestMilestone.daysRemaining} gün sonra`,
                                        lang
                                    )
                                    : t("Max 24-month boost badge reached", "Maksimum 24 aylık rozete ulaşıldı", lang)
                                : t("Boost a server to start a streak", "Seri başlatmak için bir sunucuya takviye yap", lang)}
                        </span>
                    </div>

                    <div className={cl("kpi")}>
                        <span className={cl("kpi-label")}>{t("Total Recorded Spend", "Kayıtlı Toplam Harcama", lang)}</span>
                        <span className={cl("kpi-value")}>{spendKpiValue}</span>
                        <span className={cl("kpi-sub")}>{spendKpiSub}</span>
                    </div>
                </div>

                <div className={cl("tabs")}>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "boosts" })}
                        onClick={() => setTab("boosts")}
                    >
                        <span>🚀 {t("Boosted Servers & Slots", "Takviyeli Sunucular ve Slotlar", lang)}</span>
                        <span className={cl("tab-count")}>{activeBoosts.length}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "gifts" })}
                        onClick={() => setTab("gifts")}
                    >
                        <span>🎁 {t("Gift Inventory", "Hediye Envanteri", lang)}</span>
                        <span className={cl("tab-count")}>{gifts.length}</span>
                    </Clickable>
                    <Clickable
                        className={cl("tab", { "tab-active": tab === "payments" })}
                        onClick={() => setTab("payments")}
                    >
                        <span>💳 {t("Recent Payments", "Son Ödemeler", lang)}</span>
                        <span className={cl("tab-count")}>{payments.length}</span>
                    </Clickable>
                </div>

                {!loaded && loading ? (
                    <div className={cl("loading")}>
                        {t("Loading Nitro and boost details...", "Nitro ve takviye bilgileri yükleniyor...", lang)}
                    </div>
                ) : null}

                {loaded && tab === "boosts" ? (
                    <>
                        <section className={cl("section")}>
                            <div className={cl("section-head")}>
                                <span className={cl("section-title")}>
                                    {t("Active Server Boosts", "Aktif Sunucu Takviyeleri", lang)} ({guildRows.length})
                                </span>
                            </div>

                            {guildRows.length === 0 ? (
                                <div className={cl("empty")}>
                                    {t(
                                        "You do not have any active server boosts right now.",
                                        "Şu anda aktif bir sunucu takviyen bulunmuyor.",
                                        lang
                                    )}
                                </div>
                            ) : (
                                <div className={cl("list")}>
                                    {guildRows.map(row => {
                                        const startedLabel = moment(row.boost.startedAtMs).locale(localeCode).format("D MMM YYYY");
                                        const streakLabel = formatStreak(row.milestone.elapsedMonths, row.milestone.elapsedDays, lang);
                                        return (
                                            <div key={row.boost.id} className={cl("boost-card")}>
                                                <div className={cl("boost-top")}>
                                                    <Clickable
                                                        className={cl("guild-ident")}
                                                        onClick={() => {
                                                            if (row.canJump) {
                                                                NavigationRouter.transitionTo(`/channels/${row.boost.guildId}`);
                                                            }
                                                        }}
                                                    >
                                                        {row.iconUrl ? (
                                                            <img className={cl("guild-icon")} src={row.iconUrl} alt="" loading="lazy" />
                                                        ) : (
                                                            <div className={cl("guild-acronym")}>{row.guildAcronym}</div>
                                                        )}
                                                        <div className={cl("guild-meta")}>
                                                            <span className={cl("guild-name")}>{row.guildName}</span>
                                                            <span className={cl("guild-sub")}>
                                                                <span>{t(`Boosting since ${startedLabel}`, `Başlangıç: ${startedLabel}`, lang)}</span>
                                                                <span>·</span>
                                                                <span>{t(`${row.milestone.elapsedDays} days`, `${row.milestone.elapsedDays} gün`, lang)}</span>
                                                                {row.premiumTier !== null ? (
                                                                    <>
                                                                        <span>·</span>
                                                                        <span>
                                                                            {t(`Level ${row.premiumTier}`, `Seviye ${row.premiumTier}`, lang)}
                                                                            {row.premiumSubscriberCount !== null
                                                                                ? ` (${row.premiumSubscriberCount} ${t("boosts", "takviye", lang)})`
                                                                                : ""}
                                                                        </span>
                                                                    </>
                                                                ) : null}
                                                            </span>
                                                        </div>
                                                    </Clickable>

                                                    <div className={cl("badges")}>
                                                        <span className={cl("pill", "pill-boost")}>
                                                            💎 {streakLabel}
                                                        </span>
                                                        {row.cooldownLeftMs > 0 && row.cooldownEndsAtMs ? (
                                                            <Tooltip
                                                                text={t(
                                                                    `Transfer unlocks ${moment(row.cooldownEndsAtMs).locale(localeCode).format("D MMM YYYY HH:mm")}`,
                                                                    `Transfer kilidi açılır: ${moment(row.cooldownEndsAtMs).locale(localeCode).format("D MMM YYYY HH:mm")}`,
                                                                    lang
                                                                )}
                                                            >
                                                                {tooltipProps => (
                                                                    <span {...tooltipProps} className={cl("pill", "pill-warn")}>
                                                                        ⏳ {t("Cooldown", "Bekleme", lang)}: {formatDurationShort(row.cooldownLeftMs, lang)}
                                                                    </span>
                                                                )}
                                                            </Tooltip>
                                                        ) : (
                                                            <span className={cl("pill", "pill-good")}>
                                                                ✓ {t("Transfer Ready", "Transfere Hazır", lang)}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className={cl("progress-wrap")}>
                                                    <div className={cl("progress-labels")}>
                                                        <span>
                                                            {row.milestone.currentTierMonths > 0
                                                                ? t(
                                                                    `Current Badge: ${row.milestone.currentTierMonths}m`,
                                                                    `Mevcut Rozet: ${row.milestone.currentTierMonths} ay`,
                                                                    lang
                                                                )
                                                                : t("Current Badge: Starter", "Mevcut Rozet: Başlangıç", lang)}
                                                        </span>
                                                        <strong>
                                                            {row.milestone.nextMilestoneMonths !== null
                                                                ? t(
                                                                    `Next: ${row.milestone.nextMilestoneMonths}m badge in ${row.milestone.daysRemaining}d (${row.milestone.progressPct}%)`,
                                                                    `Sonraki: ${row.milestone.nextMilestoneMonths} ay rozeti · ${row.milestone.daysRemaining} gün kaldı (${row.milestone.progressPct}%)`,
                                                                    lang
                                                                )
                                                                : t("Max Badge Reached (24m)", "Maksimum Rozete Ulaşıldı (24 ay)", lang)}
                                                        </strong>
                                                    </div>
                                                    <div className={cl("progress-track")}>
                                                        <div
                                                            className={cl("progress-fill")}
                                                            style={{ width: `${row.milestone.progressPct}%` }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        {freeSlots.length > 0 ? (
                            <section className={cl("section")}>
                                <div className={cl("section-head")}>
                                    <span className={cl("section-title")}>
                                        {t("Unused Boost Slots", "Kullanılmayan Takviye Slotları", lang)} ({freeSlots.length})
                                    </span>
                                </div>
                                <div className={cl("list")}>
                                    {freeSlots.map((slot, idx) => {
                                        const onCooldown = slot.cooldownEndsAtMs !== null && slot.cooldownEndsAtMs > nowMs;
                                        return (
                                            <div key={slot.id} className={cl("row-card")}>
                                                <div className={cl("row-main")}>
                                                    <span className={cl("row-title")}>
                                                        {t(`Available Boost Slot #${idx + 1}`, `Boş Takviye Slotu #${idx + 1}`, lang)}
                                                    </span>
                                                    <span className={cl("row-sub")}>
                                                        {onCooldown && slot.cooldownEndsAtMs
                                                            ? t(
                                                                `Unlocks in ${formatDurationShort(slot.cooldownEndsAtMs - nowMs, lang)}`,
                                                                `${formatDurationShort(slot.cooldownEndsAtMs - nowMs, lang)} sonra kullanılabilir`,
                                                                lang
                                                            )
                                                            : t("Ready to assign to any server", "Herhangi bir sunucuya atanmaya hazır", lang)}
                                                    </span>
                                                </div>
                                                <div className={cl("row-right")}>
                                                    <span className={cl("pill", onCooldown ? "pill-warn" : "pill-good")}>
                                                        {onCooldown
                                                            ? t("On Cooldown", "Beklemede", lang)
                                                            : t("Available", "Müsait", lang)}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>
                        ) : null}

                        {subscriptions.length > 0 ? (
                            <section className={cl("section")}>
                                <div className={cl("section-head")}>
                                    <span className={cl("section-title")}>
                                        {t("Subscriptions", "Abonelikler", lang)} ({subscriptions.length})
                                    </span>
                                </div>
                                <div className={cl("list")}>
                                    {subscriptions.map(sub => {
                                        const st = subscriptionStatusMeta(sub.status, lang);
                                        const periodEnd = sub.currentPeriodEndMs
                                            ? moment(sub.currentPeriodEndMs).locale(localeCode).format("D MMM YYYY")
                                            : null;
                                        const trialEnd = sub.trialEndsAtMs
                                            ? moment(sub.trialEndsAtMs).locale(localeCode).format("D MMM YYYY")
                                            : null;
                                        return (
                                            <div key={sub.id} className={cl("row-card")}>
                                                <div className={cl("row-main")}>
                                                    <span className={cl("row-title")}>
                                                        {subscriptionPlanLabel(sub, lang)}
                                                        {sub.boostQuantity > 0
                                                            ? ` (×${sub.boostQuantity})`
                                                            : ""}
                                                    </span>
                                                    <span className={cl("row-sub")}>
                                                        {periodEnd
                                                            ? (sub.canceledAtMs || sub.status === SUB_STATUS.CANCELED
                                                                ? t(`Period ends ${periodEnd}`, `Dönem sonu: ${periodEnd}`, lang)
                                                                : t(`Next renewal ${periodEnd}`, `Sonraki yenileme: ${periodEnd}`, lang))
                                                            : t("No renewal date", "Yenileme tarihi yok", lang)}
                                                        {trialEnd
                                                            ? ` · ${t(`Trial ends ${trialEnd}`, `Deneme bitişi: ${trialEnd}`, lang)}`
                                                            : ""}
                                                    </span>
                                                </div>
                                                <div className={cl("row-right")}>
                                                    {sub.trialId ? (
                                                        <span className={cl("pill", "pill-boost")}>
                                                            {t("Trial", "Deneme", lang)}
                                                        </span>
                                                    ) : null}
                                                    <span className={cl("pill", st.tone !== "neutral" ? `pill-${st.tone}` : undefined)}>
                                                        {st.label}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>
                        ) : null}
                    </>
                ) : null}

                {loaded && tab === "gifts" ? (
                    <section className={cl("section")}>
                        <div className={cl("section-head")}>
                            <span className={cl("section-title")}>
                                {t("Gift Inventory", "Hediye Envanteri", lang)} ({gifts.length})
                            </span>
                        </div>
                        {gifts.length === 0 ? (
                            <div className={cl("empty")}>
                                {t(
                                    "Your Discord gift inventory is empty.",
                                    "Discord hediye envanterin şu anda boş.",
                                    lang
                                )}
                            </div>
                        ) : (
                            <div className={cl("list")}>
                                {gifts.map(gift => {
                                    const expText = gift.endsAtMs
                                        ? moment(gift.endsAtMs).locale(localeCode).format("D MMM YYYY")
                                        : null;
                                    return (
                                        <div key={gift.id} className={cl("row-card")}>
                                            <div className={cl("row-main")}>
                                                <span className={cl("row-title")}>🎁 {gift.name}</span>
                                                <span className={cl("row-sub")}>
                                                    {expText
                                                        ? t(`Expires ${expText}`, `Son kullanma: ${expText}`, lang)
                                                        : t("No expiration date", "Son kullanma tarihi yok", lang)}
                                                </span>
                                            </div>
                                            <div className={cl("row-right")}>
                                                <span className={cl("pill", gift.consumed ? undefined : "pill-good")}>
                                                    {gift.consumed
                                                        ? t("Claimed", "Kullanıldı", lang)
                                                        : t("Unclaimed", "Kullanılabilir", lang)}
                                                </span>
                                                {gift.giftCode && !gift.consumed ? (
                                                    <Button
                                                        size="xs"
                                                        variant="secondary"
                                                        disabled={hideAmounts}
                                                        onClick={() => {
                                                            if (gift.giftCode) {
                                                                void copyWithToast(
                                                                    `https://discord.gift/${gift.giftCode}`,
                                                                    t("Gift link copied.", "Hediye bağlantısı kopyalandı.", lang)
                                                                );
                                                            }
                                                        }}
                                                    >
                                                        {hideAmounts
                                                            ? t("Hidden", "Gizli", lang)
                                                            : t("Copy Link", "Bağlantıyı Kopyala", lang)}
                                                    </Button>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                ) : null}

                {loaded && tab === "payments" ? (
                    <section className={cl("section")}>
                        {spendByCurrency.length > 0 ? (
                            <div className={cl("currency-strip")}>
                                {spendByCurrency.map(item => (
                                    <div key={item.currency} className={cl("currency-chip")}>
                                        <span className={cl("currency-code")}>{item.currency}</span>
                                        <span className={cl("currency-val")}>
                                            {hideAmounts ? "••••" : formatCurrency(item.amount, item.currency, lang)}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        <div className={cl("section-head")}>
                            <span className={cl("section-title")}>
                                {t("Recent Payments", "Son Ödemeler", lang)} ({payments.length})
                            </span>
                        </div>

                        {payments.length === 0 ? (
                            <div className={cl("empty")}>
                                {t(
                                    "No recent billing payments were returned.",
                                    "Son fatura ödemesi bulunamadı.",
                                    lang
                                )}
                            </div>
                        ) : (
                            <div className={cl("list")}>
                                {payments.map(payment => {
                                    const st = paymentStatusMeta(payment.status, lang);
                                    const dateText = moment(payment.createdAtMs).locale(localeCode).format("D MMM YYYY · HH:mm");
                                    return (
                                        <div key={payment.id} className={cl("row-card")}>
                                            <div className={cl("row-main")}>
                                                <span className={cl("row-title")}>{payment.description}</span>
                                                <span className={cl("row-sub")}>
                                                    {dateText}
                                                    {payment.amountRefunded > 0
                                                        ? ` · ${t("Refunded", "İade", lang)}: ${hideAmounts ? "••••" : formatCurrency(payment.amountRefunded, payment.currency, lang)}`
                                                        : ""}
                                                </span>
                                            </div>
                                            <div className={cl("row-right")}>
                                                <span className={cl("pill", st.tone !== "neutral" ? `pill-${st.tone}` : undefined)}>
                                                    {st.label}
                                                </span>
                                                <span className={cl("amount")}>
                                                    {hideAmounts ? "••••" : formatCurrency(payment.amount, payment.currency, lang)}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                ) : null}
            </div>
        </div>
    );
}

export const NitroBoostTrackerView = ErrorBoundary.wrap(NitroBoostTrackerInner);
