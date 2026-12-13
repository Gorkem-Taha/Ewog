import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import {
    GuildMemberStore,
    GuildStore,
    moment,
    RelationshipStore,
    SnowflakeUtils,
    UserStore,
    useStateFromStores
} from "@webpack/common";

const cl = classNameFactory("vc-friendssince-");

const DISCORD_EPOCH_MS = 1420070400000;

const settings = definePluginSettings({
    showFriendsSince: {
        type: OptionType.BOOLEAN,
        description: "Show friendship start date and duration on friends' profiles.",
        default: true
    },
    showMutualServers: {
        type: OptionType.BOOLEAN,
        description: "Show mutual server count computed from locally cached servers.",
        default: true
    },
    showAccountAge: {
        type: OptionType.BOOLEAN,
        description: "Show account creation date and account age on profiles.",
        default: true
    }
});

const SETTING_KEYS: ["showFriendsSince", "showMutualServers", "showAccountAge"] = [
    "showFriendsSince",
    "showMutualServers",
    "showAccountAge"
];

function parseValidTimestamp(raw: string): number | null {
    if (!raw) return null;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || ms < DISCORD_EPOCH_MS) return null;
    return ms;
}

function formatDate(ms: number, lang: EwogLanguage): string {
    return moment(ms).locale(lang === "tr" ? "tr" : "en").format("D MMM YYYY");
}

function formatElapsed(fromMs: number, lang: EwogLanguage): string {
    const now = moment();
    const start = moment(fromMs);
    if (start.isAfter(now)) return t("Today", "Bugün", lang);

    const years = now.diff(start, "years");
    const afterYears = start.clone().add(years, "years");
    const months = now.diff(afterYears, "months");
    const afterMonths = afterYears.clone().add(months, "months");
    const days = now.diff(afterMonths, "days");

    if (years > 0 && months > 0) return t(`${years}y ${months}m`, `${years} yıl ${months} ay`, lang);
    if (years > 0) return t(`${years}y`, `${years} yıl`, lang);
    if (months > 0 && days > 0) return t(`${months}m ${days}d`, `${months} ay ${days} gün`, lang);
    if (months > 0) return t(`${months}m`, `${months} ay`, lang);
    if (days > 0) return t(`${days}d`, `${days} gün`, lang);
    return t("Today", "Bugün", lang);
}

function formatServerCount(count: number, lang: EwogLanguage): string {
    if (lang === "tr") return `${count} sunucu`;
    return count === 1 ? "1 server" : `${count} servers`;
}

function FriendsSinceSectionInner({ userId, isSideBar }: { userId: string; isSideBar: boolean; }) {
    const lang = useEwogLanguage();
    const { showFriendsSince, showMutualServers, showAccountAge } = settings.use(SETTING_KEYS);

    const isSelf = useStateFromStores(
        [UserStore],
        () => UserStore.getCurrentUser()?.id === userId,
        [userId]
    );

    const friendSinceRaw = useStateFromStores(
        [RelationshipStore],
        () => (showFriendsSince && RelationshipStore.isFriend(userId) ? RelationshipStore.getSince(userId) : ""),
        [userId, showFriendsSince]
    );

    const mutualServerCount = useStateFromStores(
        [GuildStore, GuildMemberStore],
        () => {
            if (!showMutualServers || isSelf) return -1;
            let count = 0;
            for (const guildId of GuildStore.getGuildIds()) {
                if (GuildMemberStore.isMember(guildId, userId)) count += 1;
            }
            return count;
        },
        [userId, showMutualServers, isSelf]
    );

    const friendSinceMs = showFriendsSince ? parseValidTimestamp(friendSinceRaw) : null;
    const rawCreatedMs = showAccountAge ? SnowflakeUtils.extractTimestamp(userId) : 0;
    const accountCreatedMs = Number.isFinite(rawCreatedMs) && rawCreatedMs >= DISCORD_EPOCH_MS ? rawCreatedMs : null;
    const hasMutualRow = showMutualServers && !isSelf && mutualServerCount >= 0;

    if (friendSinceMs === null && !hasMutualRow && accountCreatedMs === null) {
        return null;
    }

    return (
        <div className={cl("section", { sidebar: isSideBar })}>
            {friendSinceMs !== null ? (
                <div className={cl("row")}>
                    <span className={cl("label")}>{t("Friends Since", "Arkadaşlık Tarihi", lang)}</span>
                    <span className={cl("value")}>
                        <span>{formatDate(friendSinceMs, lang)}</span>
                        <span className={cl("duration")}>({formatElapsed(friendSinceMs, lang)})</span>
                    </span>
                </div>
            ) : null}

            {hasMutualRow ? (
                <div className={cl("row")}>
                    <span className={cl("label")}>{t("Mutual Servers", "Ortak Sunucular", lang)}</span>
                    <span className={cl("value")}>{formatServerCount(mutualServerCount, lang)}</span>
                </div>
            ) : null}

            {accountCreatedMs !== null ? (
                <div className={cl("row")}>
                    <span className={cl("label")}>{t("Account Created", "Hesap Oluşturma", lang)}</span>
                    <span className={cl("value")}>
                        <span>{formatDate(accountCreatedMs, lang)}</span>
                        <span className={cl("duration")}>({formatElapsed(accountCreatedMs, lang)})</span>
                    </span>
                </div>
            ) : null}
        </div>
    );
}

const FriendsSinceSection = ErrorBoundary.wrap(FriendsSinceSectionInner, { noop: true });

export default definePlugin({
    name: "FriendsSince",
    description: "Shows friendship duration, cached mutual server count, and account creation date directly on user profiles.",
    authors: [EwogDevs.OWog],
    tags: ["Friends", "Utility"],
    dependencies: ["ProfileSectionsAPI"],
    enabledByDefault: true,
    settings,

    renderProfileSection: {
        render: FriendsSinceSection,
        priority: 1
    }
});
