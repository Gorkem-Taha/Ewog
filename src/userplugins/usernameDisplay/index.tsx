import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import {
    GuildMemberStore,
    RelationshipStore,
    SelectedGuildStore,
    useLayoutEffect,
    useRef,
    UserStore,
    useStateFromStores
} from "@webpack/common";

const cl = classNameFactory("vc-ekullaniciadi-");

export type RelationKind = "friend" | "blocked" | "normal";
export type ColorPriority = "role-first" | "relationship-always";

export const RELATION_COLORS: Record<RelationKind, string> = {
    friend: "#c084fc",
    blocked: "#b91c1c",
    normal: "#2dd4bf"
};

const HOST_SELECTOR = '[class*="voiceUser_"], [class*="nameAndDecorators_"], [class*="headerText_"]';

const settings = definePluginSettings({
    inChat: {
        type: OptionType.BOOLEAN,
        description: "Show the @username next to display names in chat messages.",
        default: true
    },
    relationshipColors: {
        type: OptionType.BOOLEAN,
        description: "Color friends purple, blocked users dark red, and other users teal.",
        default: true
    },
    colorPriority: {
        type: OptionType.SELECT,
        description: "Choose priority between server role colors and relationship colors.",
        options: [
            {
                label: "Server role color first (relationship color when no role)",
                value: "role-first",
                default: true
            },
            {
                label: "Always relationship color (Friend Purple / Blocked Red / Other Teal)",
                value: "relationship-always"
            }
        ] as const
    },
    parentheses: {
        type: OptionType.BOOLEAN,
        description: "Wrap usernames in parentheses: (@username).",
        default: true
    }
});

const CHAT_SETTING_KEYS: ["inChat", "relationshipColors", "colorPriority", "parentheses"] = [
    "inChat", "relationshipColors", "colorPriority", "parentheses"
];

const MEMBER_SETTING_KEYS: ["relationshipColors", "colorPriority"] = [
    "relationshipColors", "colorPriority"
];

const PRIORITY_SETTING_KEYS: ["colorPriority"] = ["colorPriority"];

function sameName(a?: string | null, b?: string | null) {
    return Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
}

function formatTag(username: string, parentheses: boolean) {
    return parentheses ? `(@${username})` : `@${username}`;
}

function hasGuildRoleColor(guildId?: string | null, userId?: string, fallbackColor?: string | null): boolean {
    if (!guildId || !userId) return false;
    const member = GuildMemberStore.getMember(guildId, userId);
    if (member?.colorString || member?.colorStrings?.primaryColor) return true;
    return Boolean(fallbackColor);
}

export function relationOf(userId: string): RelationKind | undefined {
    const me = UserStore.getCurrentUser()?.id;
    if (!userId || userId === me) return undefined;
    const user = UserStore.getUser(userId);
    if (user?.bot || user?.system) return undefined;
    if (RelationshipStore.isBlocked(userId)) return "blocked";
    if (RelationshipStore.isFriend(userId)) return "friend";
    return "normal";
}

export function relationshipColorsEnabled() {
    return settings.store.relationshipColors;
}

/**
 * Stamps `data-ewog-rel` directly on the nearest name container so CSS never needs expensive `:has()` selectors.
 */
export function useRelationHostRef(rel: RelationKind | undefined) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const { colorPriority } = settings.use(PRIORITY_SETTING_KEYS);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const host = el.closest<HTMLElement>(HOST_SELECTOR) ?? el.parentElement?.parentElement;
        if (!host) return;

        let effectiveRel = rel;
        if (
            effectiveRel &&
            effectiveRel !== "blocked" &&
            (colorPriority ?? "role-first") === "role-first" &&
            host.matches('[class*="voiceUser_"]')
        ) {
            const voiceName = host.querySelector<HTMLElement>('[class*="username_"]');
            if (voiceName?.style.color || voiceName?.style.backgroundImage) {
                effectiveRel = undefined;
            }
        }

        if (effectiveRel) {
            if (host.dataset.ewogRel !== effectiveRel) host.dataset.ewogRel = effectiveRel;
        } else if ("ewogRel" in host.dataset) {
            delete host.dataset.ewogRel;
        }

        return () => {
            if (effectiveRel && host.dataset.ewogRel === effectiveRel) {
                delete host.dataset.ewogRel;
            }
        };
    }, [rel, colorPriority]);

    return ref;
}

const ChatUsernameTag = ErrorBoundary.wrap(({ author, channel, message }: MessageDecorationProps) => {
    const lang = useEwogLanguage();
    const { inChat, relationshipColors, colorPriority, parentheses } = settings.use(CHAT_SETTING_KEYS);
    const user = message?.author;
    const guildId = channel?.guild_id;

    const rel = useStateFromStores(
        [RelationshipStore, UserStore],
        () => (relationshipColors && user && !user.bot && !user.system ? relationOf(user.id) : undefined),
        [relationshipColors, user?.id, user?.bot, user?.system]
    );
    const priority = colorPriority ?? "role-first";
    const hasRoleColor = useStateFromStores(
        [GuildMemberStore],
        () => (priority === "role-first" ? hasGuildRoleColor(guildId, user?.id, author?.colorString) : false),
        [priority, guildId, user?.id, author?.colorString]
    );
    const hostRel = rel && (priority === "relationship-always" || rel === "blocked" || !hasRoleColor)
        ? rel
        : undefined;
    const markerRef = useRelationHostRef(hostRel);

    if (!user || user.system || !user.username) return null;

    const shown = author?.nick || user.globalName || user.username;
    const showTag = inChat && !sameName(shown, user.username);

    if (!showTag) {
        return hostRel ? <span ref={markerRef} className={cl("marker")} aria-hidden="true" /> : null;
    }

    const fallbackColor = !rel && document.documentElement.dataset.elitemodNoRoles !== "true"
        ? (author?.colorString || undefined)
        : undefined;

    const titleText = rel === "friend"
        ? t(`@${user.username} · Friend`, `@${user.username} · Arkadaş`, lang)
        : rel === "blocked"
            ? t(`@${user.username} · Blocked`, `@${user.username} · Engellenen`, lang)
            : `@${user.username}`;

    return (
        <span
            ref={markerRef}
            className={cl("tag")}
            data-ekullaniciadi-rel={rel}
            style={fallbackColor ? { color: fallbackColor } : undefined}
            title={titleText}
        >
            {formatTag(user.username, parentheses)}
        </span>
    );
}, { noop: true });

const MemberRelationMarker = ErrorBoundary.wrap(({ type, user }: DecoratorProps) => {
    const { relationshipColors, colorPriority } = settings.use(MEMBER_SETTING_KEYS);
    const rel = useStateFromStores(
        [RelationshipStore, UserStore],
        () => (relationshipColors && user && !user.bot && !user.system ? relationOf(user.id) : undefined),
        [relationshipColors, user?.id, user?.bot, user?.system]
    );
    const priority = colorPriority ?? "role-first";
    const hasRoleColor = useStateFromStores(
        [SelectedGuildStore, GuildMemberStore],
        () => {
            if (priority !== "role-first" || type !== "guild" || !user?.id) return false;
            return hasGuildRoleColor(SelectedGuildStore.getGuildId(), user.id);
        },
        [priority, type, user?.id]
    );
    const hostRel = rel && (priority === "relationship-always" || rel === "blocked" || !hasRoleColor)
        ? rel
        : undefined;
    const markerRef = useRelationHostRef(hostRel);

    if (!hostRel) return null;

    return <span ref={markerRef} className={cl("marker")} aria-hidden="true" />;
}, { noop: true });

export default definePlugin({
    name: "UsernameDisplay",
    description: "Displays (@username) beside display names in chat and color-codes friends, blocked users, and other members.",
    tags: ["Appearance", "Chat", "Friends"],
    authors: [EwogDevs.OWog],
    dependencies: ["MessageDecorationsAPI", "MemberListDecoratorsAPI"],
    enabledByDefault: true,
    settings,

    renderMessageDecoration(props) {
        return <ChatUsernameTag {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberRelationMarker {...props} />;
    }
});
