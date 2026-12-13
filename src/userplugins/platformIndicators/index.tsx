import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import type { NicknameIconProps } from "@api/NicknameIcons";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { FluxStore } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { AuthenticationStore, PresenceStore, SessionsStore, Tooltip, UserStore, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-eplatform-");

const settings = definePluginSettings({
    inChat: {
        type: OptionType.BOOLEAN,
        description: "Show platform icons next to usernames in chat messages.",
        default: true
    },
    inMemberList: {
        type: OptionType.BOOLEAN,
        description: "Show platform icons in the server member list.",
        default: true
    },
    inProfile: {
        type: OptionType.BOOLEAN,
        description: "Show platform icons on user profiles.",
        default: true
    },
    inDmList: {
        type: OptionType.BOOLEAN,
        description: "Show platform icons in the direct messages list.",
        default: true
    },
    showBots: {
        type: OptionType.BOOLEAN,
        description: "Show platform icons for bot accounts.",
        default: false
    },
    colorMobileIndicator: {
        type: OptionType.BOOLEAN,
        description: "Match the mobile status indicator color to the user's presence status.",
        default: true,
        restartNeeded: true
    }
});

const CHAT_KEYS: ["inChat", "showBots"] = ["inChat", "showBots"];
const MEMBER_KEYS: ["inMemberList", "showBots"] = ["inMemberList", "showBots"];
const PROFILE_KEY: ["inProfile"] = ["inProfile"];
const SHOW_BOTS_KEY: ["showBots"] = ["showBots"];
const EMPTY_STORES: FluxStore[] = [];

let presenceStores: FluxStore[] | undefined;
let selfPlatformStores: FluxStore[] | undefined;

function getPresenceStores(): FluxStore[] {
    if (!presenceStores && PresenceStore) presenceStores = [PresenceStore];
    return presenceStores ?? EMPTY_STORES;
}

function getSelfPlatformStores(): FluxStore[] {
    if (!selfPlatformStores && PresenceStore && SessionsStore) {
        selfPlatformStores = [PresenceStore, SessionsStore];
    }
    return selfPlatformStores ?? getPresenceStores();
}

const STATUS_PRIORITY: Record<string, number> = {
    online: 3,
    idle: 2,
    dnd: 1
};

const STATUS_COLORS: Record<string, string> = {
    online: "#23a55a",
    idle: "#f0b232",
    dnd: "#f23f43"
};
const FALLBACK_STATUS_COLOR = "#80848e";

const PLATFORM_LABELS: Record<string, readonly [string, string]> = {
    desktop: ["Desktop", "Bilgisayar"],
    mobile: ["Mobile", "Mobil"],
    web: ["Web", "Tarayıcı"],
    embedded: ["Console / Game", "Konsol / Oyun"],
    vr: ["VR", "VR"]
};

const STATUS_LABELS: Record<string, readonly [string, string]> = {
    online: ["Online", "Çevrimiçi"],
    idle: ["Idle", "Boşta"],
    dnd: ["Do Not Disturb", "Rahatsız Etmeyin"],
    invisible: ["Invisible", "Görünmez"],
    offline: ["Offline", "Çevrimdışı"]
};

interface IconSpec {
    path: string;
    viewBox: string;
    size: number;
    smallSize: number;
    compactSize: number;
}

const ICON_SPECS: Record<string, IconSpec> = {
    desktop: {
        path: "M4 2.5c-1.103 0-2 .897-2 2v11c0 1.104.897 2 2 2h7v2H7v2h10v-2h-4v-2h7c1.103 0 2-.896 2-2v-11c0-1.103-.897-2-2-2H4Zm16 2v9H4v-9h16Z",
        viewBox: "0 0 24 24",
        size: 17,
        smallSize: 15,
        compactSize: 14
    },
    web: {
        path: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93Zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39Z",
        viewBox: "0 0 24 24",
        size: 17,
        smallSize: 15,
        compactSize: 14
    },
    mobile: {
        path: "M 187 0 L 813 0 C 916.277 0 1000 83.723 1000 187 L 1000 1313 C 1000 1416.277 916.277 1500 813 1500 L 187 1500 C 83.723 1500 0 1416.277 0 1313 L 0 187 C 0 83.723 83.723 0 187 0 Z M 125 1000 L 875 1000 L 875 250 L 125 250 Z M 500 1125 C 430.964 1125 375 1180.964 375 1250 C 375 1319.036 430.964 1375 500 1375 C 569.036 1375 625 1319.036 625 1250 C 625 1180.964 569.036 1125 500 1125 Z",
        viewBox: "0 0 1000 1500",
        size: 15,
        smallSize: 13,
        compactSize: 12
    },
    embedded: {
        path: "M3.06 20.4q-1.53 0-2.37-1.065T.06 16.74l1.26-9q.27-1.8 1.605-2.97T6.06 3.6h11.88q1.8 0 3.135 1.17t1.605 2.97l1.26 9q.21 1.53-.63 2.595T20.94 20.4q-.63 0-1.17-.225T18.78 19.5l-2.7-2.7H7.92l-2.7 2.7q-.45.45-.99.675t-1.17.225Zm14.94-7.2q.51 0 .855-.345T19.2 12q0-.51-.345-.855T18 10.8q-.51 0-.855.345T16.8 12q0 .51.345 .855T18 13.2Zm-2.4-3.6q.51 0 .855-.345T16.8 8.4q0-.51-.345-.855T15.6 7.2q-.51 0-.855.345T14.4 8.4q0 .51.345 .855T15.6 9.6ZM6.9 13.2h1.8v-2.1h2.1v-1.8h-2.1v-2.1h-1.8v2.1h-2.1v1.8h2.1v2.1Z",
        viewBox: "0 0 24 24",
        size: 17,
        smallSize: 15,
        compactSize: 14
    },
    vr: {
        path: "M8.46 8.64a1 1 0 0 1 1 1c0 .44-.3.8-.72.92l-.11.07c-.08.06-.2.19-.2.41a.99.99 0 0 1-.98.86h-.06a1 1 0 0 1-.94-1.05l.02-.32c.05-1.06.92-1.9 1.99-1.9ZM15.55 5a5.5 5.5 0 0 1 5.15 3.67h.3a2 2 0 0 1 2 2v3.18a2 2 0 0 1-2 1.99h-.2A4.54 4.54 0 0 1 16.55 19a4.45 4.45 0 0 1-3.6-1.83 1.2 1.2 0 0 0-1.9 0 4.44 4.44 0 0 1-3.9 1.82 4.54 4.54 0 0 1-3.94-3.15H3a2 2 0 0 1-2-2v-3.18c0-1.1.9-1.99 2-1.99h.3A5.5 5.5 0 0 1 8.46 5h7.09Zm-7.1 2C6.6 7 5.06 8.5 4.97 10.41l-.02.66v3.18c0 1.43 1.05 2.66 2.34 2.74.85.06 1.63-.32 2.14-1.01a3.2 3.2 0 0 1 2.57-1.3c1 0 1.97.48 2.57 1.3.5.69 1.3 1.08 2.14 1.01 1.3-.08 2.34-1.31 2.34-2.74l-.02-3.84a3.54 3.54 0 0 0-3.49-3.43H8.45Z",
        viewBox: "0 4 24 16",
        size: 17,
        smallSize: 15,
        compactSize: 14
    }
};

export type PlatformIconVariant = "message" | "member" | "profile" | "compact";

export interface UserPlatformIconProps {
    userId: string;
    compact?: boolean;
    variant?: PlatformIconVariant;
}

function serializeClientStatus(statusMap: Record<string, string | undefined> | null | undefined): string {
    if (!statusMap) return "";
    let sig = "";
    const d = statusMap.desktop;
    if (d) sig = `desktop:${d}`;
    const m = statusMap.mobile;
    if (m) sig += sig ? `|mobile:${m}` : `mobile:${m}`;
    const w = statusMap.web;
    if (w) sig += sig ? `|web:${w}` : `web:${w}`;
    const e = statusMap.embedded;
    if (e) sig += sig ? `|embedded:${e}` : `embedded:${e}`;
    const v = statusMap.vr;
    if (v) sig += sig ? `|vr:${v}` : `vr:${v}`;
    return sig;
}

/**
 * Returns a primitive string signature (e.g. "desktop:online|mobile:idle" or "")
 * so useStateFromStores skips re-rendering on unrelated PresenceStore updates.
 */
function getPlatformSignature(userId: string): string {
    return serializeClientStatus(PresenceStore?.getClientStatus?.(userId));
}

function getSelfPlatformSignature(userId: string): string {
    const sessions = SessionsStore?.getSessions?.();
    if (sessions && typeof sessions === "object") {
        const ownStatus: Record<string, string> = {};
        for (const key in sessions) {
            const session = sessions[key];
            const client = session?.clientInfo?.client;
            if (!client || client === "unknown" || !session.status) continue;
            const prev = ownStatus[client];
            if (!prev || (STATUS_PRIORITY[session.status] ?? 0) > (STATUS_PRIORITY[prev] ?? 0)) {
                ownStatus[client] = session.status;
            }
        }
        const sig = serializeClientStatus(ownStatus);
        if (sig) return sig;
    }
    return getPlatformSignature(userId);
}

function getTooltipText(platform: string, status: string, lang: EwogLanguage): string {
    const platformPair = PLATFORM_LABELS[platform];
    const platformLabel = platformPair ? t(platformPair[0], platformPair[1], lang) : (platform.charAt(0).toUpperCase() + platform.slice(1));
    const statusPair = STATUS_LABELS[status];
    const statusLabel = statusPair ? t(statusPair[0], statusPair[1], lang) : undefined;
    return statusLabel ? `${platformLabel} · ${statusLabel}` : platformLabel;
}

function PlatformIconGlyph({
    platform,
    status,
    variant
}: {
    platform: string;
    status: string;
    variant: PlatformIconVariant;
}) {
    const lang = useEwogLanguage();
    const spec = ICON_SPECS[platform] ?? ICON_SPECS.desktop;
    const size = variant === "compact"
        ? spec.compactSize
        : variant === "member" || variant === "profile"
            ? spec.smallSize
            : spec.size;
    const color = STATUS_COLORS[status] ?? FALLBACK_STATUS_COLOR;
    const tooltip = getTooltipText(platform, status, lang);

    return (
        <Tooltip text={tooltip}>
            {tooltipProps => (
                <svg
                    {...tooltipProps}
                    className={cl("icon")}
                    width={size}
                    height={size}
                    viewBox={spec.viewBox}
                    fill={color}
                    aria-label={tooltip}
                >
                    <path d={spec.path} />
                </svg>
            )}
        </Tooltip>
    );
}

function PlatformIconList({ signature, variant }: { signature: string; variant: PlatformIconVariant; }) {
    if (!signature) return null;

    const parts = signature.split("|");
    return (
        <span className={cl("wrap", variant)}>
            {parts.map(part => {
                const sep = part.indexOf(":");
                if (sep <= 0) return null;
                const platform = part.slice(0, sep);
                const status = part.slice(sep + 1);
                return (
                    <PlatformIconGlyph
                        key={platform}
                        platform={platform}
                        status={status}
                        variant={variant}
                    />
                );
            })}
        </span>
    );
}

function OtherPlatformIcon({ userId, variant }: { userId: string; variant: PlatformIconVariant; }) {
    const signature = useStateFromStores(
        getPresenceStores(),
        () => getPlatformSignature(userId),
        [userId]
    );
    return <PlatformIconList signature={signature} variant={variant} />;
}

function SelfPlatformIcon({ userId, variant }: { userId: string; variant: PlatformIconVariant; }) {
    const signature = useStateFromStores(
        getSelfPlatformStores(),
        () => getSelfPlatformSignature(userId),
        [userId]
    );
    return <PlatformIconList signature={signature} variant={variant} />;
}

export const UserPlatformIcon = ErrorBoundary.wrap(({ userId, compact, variant }: UserPlatformIconProps) => {
    const { showBots } = settings.use(SHOW_BOTS_KEY);
    if (!userId) return null;
    const user = UserStore?.getUser?.(userId);
    if (user?.system || (user?.bot && !showBots)) return null;

    const resolvedVariant: PlatformIconVariant = variant ?? (compact ? "compact" : "message");
    if (userId === AuthenticationStore?.getId?.()) {
        return <SelfPlatformIcon userId={userId} variant={resolvedVariant} />;
    }
    return <OtherPlatformIcon userId={userId} variant={resolvedVariant} />;
}, { noop: true });

export function shouldShowPlatformInDmList(): boolean {
    return settings.store.inDmList;
}

const ChatPlatformIcon = ErrorBoundary.wrap(({ message }: MessageDecorationProps) => {
    const { inChat, showBots } = settings.use(CHAT_KEYS);
    if (!inChat || !message?.author || message.author.system || message.webhookId || (message.author.bot && !showBots)) {
        return null;
    }
    return <UserPlatformIcon userId={message.author.id} variant="message" />;
}, { noop: true });

const MemberPlatformIcon = ErrorBoundary.wrap(({ user }: DecoratorProps) => {
    const { inMemberList, showBots } = settings.use(MEMBER_KEYS);
    if (!inMemberList || !user || user.system || (user.bot && !showBots)) return null;
    return <UserPlatformIcon userId={user.id} variant="member" />;
}, { noop: true });

const ProfilePlatformIcon = ErrorBoundary.wrap(({ userId }: NicknameIconProps) => {
    const { inProfile } = settings.use(PROFILE_KEY);
    if (!inProfile || !userId) return null;
    return <UserPlatformIcon userId={userId} variant="profile" />;
}, { noop: true });

export default definePlugin({
    name: "PlatformIndicators",
    description: "Display status-colored platform icons next to usernames for desktop, mobile, web, and console sessions.",
    authors: [EwogDevs.OWog],
    tags: ["Appearance", "Friends"],
    dependencies: ["MemberListDecoratorsAPI", "MessageDecorationsAPI", "NicknameIconsAPI"],
    enabledByDefault: true,
    settings,

    renderNicknameIcon(props) {
        return <ProfilePlatformIcon {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberPlatformIcon {...props} />;
    },

    renderMessageDecoration(props) {
        return <ChatPlatformIcon {...props} />;
    },

    patches: [
        {
            find: ".Masks.STATUS_ONLINE_MOBILE",
            predicate: () => settings.store.colorMobileIndicator,
            replacement: [
                {
                    // Return the STATUS_ONLINE_MOBILE mask if the user is on mobile, no matter the status
                    match: /\.STATUS_TYPING;switch(?=.+?(if\(\i\)return \i\.\i\.Masks\.STATUS_ONLINE_MOBILE))/,
                    replace: ".STATUS_TYPING;$1;switch"
                },
                {
                    // Return the STATUS_ONLINE_MOBILE mask if the user is on mobile, no matter the status
                    match: /switch\(\i\)\{case \i\.\i\.ONLINE:(if\(\i\)return\{[^}]+\})/,
                    replace: "$1;$&"
                }
            ]
        },
        {
            find: ".AVATAR_STATUS_MOBILE_16;",
            predicate: () => settings.store.colorMobileIndicator,
            replacement: [
                {
                    // Return the AVATAR_STATUS_MOBILE size mask if the user is on mobile, no matter the status
                    match: /\i===\i\.\i\.ONLINE&&(?=.{0,70}\.AVATAR_STATUS_MOBILE_16;)/,
                    replace: ""
                },
                {
                    // Fix sizes for mobile indicators which aren't online
                    match: /(?<=\(\i\.status,)(\i)(?=,\{.{0,15}isMobile:(\i))/,
                    replace: '$2?"online":$1'
                },
                {
                    // Make isMobile true no matter the status
                    match: /(?<=\i&&!\i)&&\i===\i\.\i\.ONLINE/,
                    replace: ""
                }
            ]
        },
        {
            find: "}isMobileOnline(",
            predicate: () => settings.store.colorMobileIndicator,
            replacement: {
                // Make isMobileOnline return true no matter what is the user status
                match: /(?<=\i\[\i\.\i\.MOBILE\])===\i\.\i\.ONLINE/,
                replace: "!= null"
            }
        }
    ]
});
