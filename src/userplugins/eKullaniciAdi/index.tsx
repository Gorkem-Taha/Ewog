import "./style.css";

import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { RelationshipStore, useLayoutEffect, useRef, UserStore, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-ekullaniciadi-");

export type RelationKind = "friend" | "blocked" | "normal";

export const RELATION_COLORS: Record<RelationKind, string> = {
    friend: "#c084fc",
    blocked: "#b91c1c",
    normal: "#2dd4bf"
};

const HOST_SELECTOR = '[class*="voiceUser_"], [class*="nameAndDecorators_"], [class*="headerText_"]';

const settings = definePluginSettings({
    inChat: {
        type: OptionType.BOOLEAN,
        description: "Sohbet mesajlarında görünen adın yanında kullanıcı adını göster.",
        default: true
    },
    relationshipColors: {
        type: OptionType.BOOLEAN,
        description: "Arkadaşları mor, engellenenleri koyu kırmızı, diğer kişileri turkuaz renklendir.",
        default: true
    },
    parentheses: {
        type: OptionType.BOOLEAN,
        description: "Kullanıcı adını parantez içinde göster: (@kullanici).",
        default: true
    }
});

const CHAT_SETTING_KEYS: ["inChat", "relationshipColors", "parentheses"] = [
    "inChat", "relationshipColors", "parentheses"
];

const COLOR_SETTING_KEYS: ["relationshipColors"] = ["relationshipColors"];

function sameName(a?: string | null, b?: string | null) {
    return Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
}

function formatTag(username: string, parentheses: boolean) {
    return parentheses ? `(@${username})` : `@${username}`;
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

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const host = el.closest<HTMLElement>(HOST_SELECTOR) ?? el.parentElement?.parentElement;
        if (!host) return;

        if (rel) {
            if (host.dataset.ewogRel !== rel) host.dataset.ewogRel = rel;
        } else if ("ewogRel" in host.dataset) {
            delete host.dataset.ewogRel;
        }

        return () => {
            if (rel && host.dataset.ewogRel === rel) {
                delete host.dataset.ewogRel;
            }
        };
    }, [rel]);

    return ref;
}

const ChatUsernameTag = ErrorBoundary.wrap(({ author, message }: MessageDecorationProps) => {
    const { inChat, relationshipColors, parentheses } = settings.use(CHAT_SETTING_KEYS);
    const user = message?.author;
    const rel = useStateFromStores(
        [RelationshipStore, UserStore],
        () => (relationshipColors && user && !user.bot && !user.system ? relationOf(user.id) : undefined),
        [relationshipColors, user?.id, user?.bot, user?.system]
    );
    const markerRef = useRelationHostRef(rel);

    if (!user || user.system || !user.username) return null;

    const shown = author?.nick || user.globalName || user.username;
    const showTag = inChat && !sameName(shown, user.username);

    if (!showTag) {
        return rel ? <span ref={markerRef} className={cl("marker")} aria-hidden="true" /> : null;
    }

    const color = rel ? RELATION_COLORS[rel] : (author?.colorString || undefined);
    return (
        <span
            ref={markerRef}
            className={cl("tag")}
            data-ekullaniciadi-rel={rel}
            style={color ? { color } : undefined}
            title={`@${user.username}`}
        >
            {formatTag(user.username, parentheses)}
        </span>
    );
}, { noop: true });

const MemberRelationMarker = ErrorBoundary.wrap(({ user }: DecoratorProps) => {
    const { relationshipColors } = settings.use(COLOR_SETTING_KEYS);
    const rel = useStateFromStores(
        [RelationshipStore, UserStore],
        () => (relationshipColors && user && !user.bot && !user.system ? relationOf(user.id) : undefined),
        [relationshipColors, user?.id, user?.bot, user?.system]
    );
    const markerRef = useRelationHostRef(rel);

    if (!rel) return null;

    return <span ref={markerRef} className={cl("marker")} aria-hidden="true" />;
}, { noop: true });

export default definePlugin({
    name: "EKullaniciAdi",
    description: "Sohbette görünen adların yanında (@kullanici) gösterir; arkadaşları mor, engellenenleri koyu kırmızı, diğer kişileri turkuaz renklendirir.",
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
