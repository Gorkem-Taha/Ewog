import "./style.css";

import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Message } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast, hasGuildFeature } from "@utils/discord";
import { Logger } from "@utils/Logger";
import definePlugin, { makeRange, OptionType } from "@utils/types";
import { findByCodeLazy } from "@webpack";
import {
    ChannelStore,
    GuildMemberStore,
    GuildRoleStore,
    GuildStore,
    SelectedGuildStore,
    useLayoutEffect,
    useRef,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties } from "react";

export type EnhancedRoleStyleMode = "auto-gradient" | "holographic" | "discord-only";

export interface RoleColorInput {
    colorString?: string | null;
    colorStrings?: {
        primaryColor?: string | null;
        secondaryColor?: string | null;
        tertiaryColor?: string | null;
    } | null;
}

export interface ResolvedRoleGradient {
    primary: string;
    secondary?: string;
    tertiary?: string;
    gradient?: string;
    isHolographic: boolean;
}

interface RoleHeaderProps {
    guildId?: string;
    id?: string;
}

interface MessageAuthorLike {
    colorString?: string | null;
    colorStrings?: RoleColorInput["colorStrings"];
}

const cl = classNameFactory("vc-egelistirilmisrol-");
const logger = new Logger("EGelistirilmisRol");
const useMessageAuthor: (message: Message) => MessageAuthorLike | null | undefined = findByCodeLazy(
    '"Result cannot be null because the message is not null"'
);

const ATTR_ROOT = "data-egelistirilmisrol";
const ATTR_MODE = "data-egelistirilmisrol-mode";
const ATTR_ANIMATE = "data-egelistirilmisrol-animate";
const HOST_SELECTOR = '[class*="nameAndDecorators_"], [class*="headerText_"]';

const gradientCache = new Map<string, ResolvedRoleGradient>();

function isLiteModeSuppressed(): boolean {
    return document.documentElement.dataset.elitemodNoRoles === "true";
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function parseHex(hex: string): [number, number, number] | null {
    const clean = hex.trim().replace(/^#/, "");
    if (clean.length === 3) {
        const r = parseInt(clean[0] + clean[0], 16);
        const g = parseInt(clean[1] + clean[1], 16);
        const b = parseInt(clean[2] + clean[2], 16);
        return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
    }
    if (clean.length !== 6) return null;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;

    if (max === min) return [0, 0, l];

    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;

    if (max === rn) {
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
    } else if (max === gn) {
        h = (bn - rn) / d + 2;
    } else {
        h = (rn - gn) / d + 4;
    }

    return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
    const hue = ((h % 360) + 360) % 360;
    const sat = clamp(s, 0, 1);
    const light = clamp(l, 0, 1);

    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = light - c / 2;

    let rn = 0;
    let gn = 0;
    let bn = 0;

    if (hue < 60) {
        rn = c;
        gn = x;
    } else if (hue < 120) {
        rn = x;
        gn = c;
    } else if (hue < 180) {
        gn = c;
        bn = x;
    } else if (hue < 240) {
        gn = x;
        bn = c;
    } else if (hue < 300) {
        rn = x;
        bn = c;
    } else {
        rn = c;
        bn = x;
    }

    const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
    return `#${toHex(rn)}${toHex(gn)}${toHex(bn)}`;
}

function synthesizeGradientStops(primary: string, holographic: boolean): { secondary: string; tertiary?: string; } {
    const rgb = parseHex(primary);
    if (!rgb) {
        return holographic
            ? { secondary: "#ffbbec", tertiary: "#a9c9ff" }
            : { secondary: primary };
    }

    const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);

    if (holographic) {
        if (s < 0.12) {
            return { secondary: "#a9c9ff", tertiary: "#ffbbec" };
        }
        const secondary = hslToHex(h + 38, clamp(s + 0.14, 0.62, 0.96), clamp(Math.max(l + 0.22, 0.74), 0.72, 0.88));
        const tertiary = hslToHex(h - 36, clamp(s + 0.1, 0.58, 0.94), clamp(Math.max(l + 0.14, 0.66), 0.64, 0.84));
        return { secondary, tertiary };
    }

    if (s < 0.12) {
        const l2 = l < 0.65 ? clamp(l + 0.22, 0.45, 0.92) : clamp(l - 0.2, 0.48, 0.82);
        return { secondary: hslToHex(h, clamp(s + 0.08, 0, 0.2), l2) };
    }

    // Shift yellow/gold hues slightly warm instead of greenish
    const hueShift = h >= 40 && h <= 75 ? -22 : 28;
    let l2: number;
    if (l < 0.4) {
        l2 = clamp(l + 0.28, 0.48, 0.76);
    } else if (l < 0.68) {
        l2 = clamp(l + 0.18, 0.56, 0.86);
    } else {
        l2 = clamp(l - 0.16, 0.46, 0.72);
    }

    const s2 = clamp(s + 0.08, 0.35, 0.96);
    return { secondary: hslToHex(h + hueShift, s2, l2) };
}

function buildLinearGradient(primary: string, secondary: string, tertiary?: string): string {
    const stops = [primary, secondary, tertiary, primary].filter(Boolean).join(", ");
    return `linear-gradient(90deg, ${stops})`;
}

function resolveRoleGradient(
    guildId: string | undefined,
    roleOrMember: RoleColorInput | null | undefined,
    mode: EnhancedRoleStyleMode = "auto-gradient"
): ResolvedRoleGradient | null {
    if (!roleOrMember) return null;

    const { colorStrings } = roleOrMember;
    const primary = colorStrings?.primaryColor || roleOrMember.colorString || undefined;
    if (!primary) return null;

    const nativeSecondary = colorStrings?.secondaryColor || undefined;
    const nativeTertiary = colorStrings?.tertiaryColor || undefined;

    if (mode === "discord-only") {
        const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
        if (!guild || !hasGuildFeature(guild, "ENHANCED_ROLE_COLORS") || !nativeSecondary) {
            return { primary, isHolographic: false };
        }
        return {
            primary,
            secondary: nativeSecondary,
            tertiary: nativeTertiary,
            gradient: buildLinearGradient(primary, nativeSecondary, nativeTertiary),
            isHolographic: Boolean(nativeTertiary)
        };
    }

    const cacheKey = `${mode}|${primary}|${nativeSecondary ?? ""}|${nativeTertiary ?? ""}`;
    const cached = gradientCache.get(cacheKey);
    if (cached) return cached;

    let result: ResolvedRoleGradient;

    if (mode === "holographic") {
        if (nativeSecondary && nativeTertiary) {
            result = {
                primary,
                secondary: nativeSecondary,
                tertiary: nativeTertiary,
                gradient: buildLinearGradient(primary, nativeSecondary, nativeTertiary),
                isHolographic: true
            };
        } else if (nativeSecondary) {
            const synth = synthesizeGradientStops(primary, true);
            result = {
                primary,
                secondary: nativeSecondary,
                tertiary: synth.tertiary ?? synth.secondary,
                gradient: buildLinearGradient(primary, nativeSecondary, synth.tertiary ?? synth.secondary),
                isHolographic: true
            };
        } else {
            const synth = synthesizeGradientStops(primary, true);
            result = {
                primary,
                secondary: synth.secondary,
                tertiary: synth.tertiary,
                gradient: buildLinearGradient(primary, synth.secondary, synth.tertiary),
                isHolographic: true
            };
        }
    } else if (nativeSecondary) {
        result = {
            primary,
            secondary: nativeSecondary,
            tertiary: nativeTertiary,
            gradient: buildLinearGradient(primary, nativeSecondary, nativeTertiary),
            isHolographic: Boolean(nativeTertiary)
        };
    } else {
        const synth = synthesizeGradientStops(primary, false);
        result = {
            primary,
            secondary: synth.secondary,
            gradient: buildLinearGradient(primary, synth.secondary),
            isHolographic: false
        };
    }

    if (gradientCache.size >= 512) gradientCache.clear();
    gradientCache.set(cacheKey, result);
    return result;
}

function syncRootAttributes() {
    const root = document.documentElement;
    const { styleMode, animateGradient } = settings.store;

    root.setAttribute(ATTR_ROOT, "true");
    root.setAttribute(ATTR_MODE, styleMode ?? "auto-gradient");

    if (animateGradient) root.setAttribute(ATTR_ANIMATE, "true");
    else root.removeAttribute(ATTR_ANIMATE);
}

function clearRootAttributes() {
    const root = document.documentElement;
    root.removeAttribute(ATTR_ROOT);
    root.removeAttribute(ATTR_MODE);
    root.removeAttribute(ATTR_ANIMATE);
}

const settings = definePluginSettings({
    styleMode: {
        type: OptionType.SELECT,
        description: "Gelişmiş rol renklerinin nasıl uygulanacağını seç.",
        options: [
            {
                label: "Otomatik Gradyan (Herkes İçin Gelişmiş Rol Stili)",
                value: "auto-gradient",
                default: true
            },
            {
                label: "Holografik Parlama (Tüm Roller)",
                value: "holographic"
            },
            {
                label: "Yalnızca Sunucunun Kendi Gelişmiş Rolleri",
                value: "discord-only"
            }
        ] as const,
        onChange: syncRootAttributes
    },
    chatMentions: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Sohbet bahsetmelerinde ve mesaj kutusunda rol rengi ve gradyanı göster.",
        restartNeeded: true
    },
    memberList: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Üye listesi rol başlıklarında rol rengi ve gradyanı göster.",
        restartNeeded: true
    },
    voiceUsers: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Sesli kanaldaki kullanıcı adlarında rol rengi ve gradyanı göster.",
        restartNeeded: true
    },
    reactorsList: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Tepki verenler listesinde rol rengi ve gradyanı göster.",
        restartNeeded: true
    },
    pollResults: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Anket sonuçlarında rol rengi ve gradyanı göster.",
        restartNeeded: true
    },
    bothRoleDotAndColor: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Hem rol noktasını hem renkli veya gradyanlı ismi birlikte göster ve noktaya tıklayınca rengi panoya kopyala.",
        restartNeeded: true
    },
    animateGradient: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Gradyan rol renklerinde hafif akıcı kayma animasyonu oynat.",
        onChange: syncRootAttributes
    },
    colorChatMessages: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Mesaj metinlerini de yazarın rol rengiyle hafifçe renklendir.",
        restartNeeded: true
    },
    messageSaturation: {
        type: OptionType.SLIDER,
        description: "Mesaj metni renklendirme yoğunluğu.",
        markers: makeRange(0, 100, 10),
        default: 25
    }
});

const STYLE_MODE_KEYS: ["styleMode"] = ["styleMode"];
const MESSAGE_SATURATION_KEYS: ["messageSaturation"] = ["messageSaturation"];

export function makeRoleGradientStyle(
    guildId: string | undefined,
    memberOrRole: RoleColorInput | null | undefined
): CSSProperties | undefined {
    if (isLiteModeSuppressed()) return undefined;

    const resolved = resolveRoleGradient(guildId, memberOrRole, settings.store.styleMode);
    if (!resolved) return undefined;

    if (!resolved.gradient) {
        return { color: resolved.primary };
    }

    const shouldAnimate = settings.store.animateGradient || resolved.isHolographic;

    return {
        color: resolved.primary,
        backgroundImage: resolved.gradient,
        backgroundClip: "text",
        WebkitBackgroundClip: "text",
        backgroundSize: "200% 100%",
        WebkitTextFillColor: "transparent",
        animation: shouldAnimate ? "vc-egelistirilmisrol-shift 6s linear infinite" : undefined
    };
}

function clearHostGradient(host: HTMLElement) {
    if ("ewogRoleGrad" in host.dataset) delete host.dataset.ewogRoleGrad;
    if ("ewogRoleHolo" in host.dataset) delete host.dataset.ewogRoleHolo;
    host.style.removeProperty("--ewog-role-gradient");
    host.style.removeProperty("--ewog-role-primary");
}

function useRoleGradientHostRef(resolved: ResolvedRoleGradient | null) {
    const ref = useRef<HTMLSpanElement | null>(null);
    const gradient = resolved?.gradient;
    const primary = resolved?.primary;
    const isHolo = resolved?.isHolographic ?? false;

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;

        const host = el.closest<HTMLElement>(HOST_SELECTOR) ?? el.parentElement?.parentElement;
        if (!host) return;

        if (gradient && primary && !isLiteModeSuppressed()) {
            if (host.dataset.ewogRoleGrad !== "true") host.dataset.ewogRoleGrad = "true";
            if (isHolo) {
                if (host.dataset.ewogRoleHolo !== "true") host.dataset.ewogRoleHolo = "true";
            } else if ("ewogRoleHolo" in host.dataset) {
                delete host.dataset.ewogRoleHolo;
            }

            if (host.style.getPropertyValue("--ewog-role-gradient") !== gradient) {
                host.style.setProperty("--ewog-role-gradient", gradient);
            }
            if (host.style.getPropertyValue("--ewog-role-primary") !== primary) {
                host.style.setProperty("--ewog-role-primary", primary);
            }
        } else {
            clearHostGradient(host);
        }

        return () => {
            clearHostGradient(host);
        };
    }, [gradient, primary, isHolo]);

    return ref;
}

function serializeColorInput(input: RoleColorInput | null | undefined): string {
    if (!input) return "";
    const p = input.colorStrings?.primaryColor || input.colorString || "";
    if (!p) return "";
    const s = input.colorStrings?.secondaryColor || "";
    const t = input.colorStrings?.tertiaryColor || "";
    return `${p}|${s}|${t}`;
}

function deserializeColorInput(serialized: string): RoleColorInput | null {
    if (!serialized) return null;
    const [primaryColor, secondaryColor, tertiaryColor] = serialized.split("|");
    if (!primaryColor) return null;
    return {
        colorString: primaryColor,
        colorStrings: {
            primaryColor,
            secondaryColor: secondaryColor || undefined,
            tertiaryColor: tertiaryColor || undefined
        }
    };
}

const ChatRoleMarker = ErrorBoundary.wrap(({ author, channel, message }: MessageDecorationProps) => {
    const { styleMode } = settings.use(STYLE_MODE_KEYS);
    const guildId = channel?.guild_id;
    const userId = message?.author?.id;
    const authorColor = author?.colorString;

    const colorKey = useStateFromStores(
        [GuildMemberStore],
        () => {
            if (styleMode === "discord-only" || !guildId || !userId) return "";
            const member = GuildMemberStore.getMember(guildId, userId);
            const fromMember = serializeColorInput(member);
            if (fromMember) return fromMember;
            return authorColor ? `${authorColor}||` : "";
        },
        [styleMode, guildId, userId, authorColor]
    );

    const resolved = colorKey
        ? resolveRoleGradient(guildId, deserializeColorInput(colorKey), styleMode)
        : null;
    const markerRef = useRoleGradientHostRef(resolved);

    if (!resolved?.gradient) return null;

    return <span ref={markerRef} className={cl("marker")} aria-hidden="true" />;
}, { noop: true });

const MemberRoleMarker = ErrorBoundary.wrap(({ type, user }: DecoratorProps) => {
    const { styleMode } = settings.use(STYLE_MODE_KEYS);

    const colorState = useStateFromStores(
        [SelectedGuildStore, GuildMemberStore],
        () => {
            if (styleMode === "discord-only" || type !== "guild" || !user?.id) return "";
            const guildId = SelectedGuildStore.getGuildId();
            if (!guildId) return "";
            const serialized = serializeColorInput(GuildMemberStore.getMember(guildId, user.id));
            return serialized ? `${guildId}::${serialized}` : "";
        },
        [styleMode, type, user?.id]
    );

    let resolved: ResolvedRoleGradient | null = null;
    if (colorState) {
        const sepIdx = colorState.indexOf("::");
        const guildId = colorState.slice(0, sepIdx);
        const serialized = colorState.slice(sepIdx + 2);
        resolved = resolveRoleGradient(guildId, deserializeColorInput(serialized), styleMode);
    }

    const markerRef = useRoleGradientHostRef(resolved);

    if (!resolved?.gradient) return null;

    return <span ref={markerRef} className={cl("marker")} aria-hidden="true" />;
}, { noop: true });

export default definePlugin({
    name: "EGelistirilmisRol",
    description: "Discord'un gelişmiş rol renklerini (gradyan/holografik rol stilleri) sohbet, üye listesi, ses kanalları, bahsetmeler ve tepkilerde herkes için görünür kılar.",
    authors: [EwogDevs.OWog],
    tags: ["Roles", "Appearance"],
    dependencies: ["MessageDecorationsAPI", "MemberListDecoratorsAPI"],
    enabledByDefault: true,
    settings,

    patches: [
        // Chat Mentions
        {
            find: ".USER_MENTION)",
            replacement: [
                {
                    match: /(?<=user:(\i),guildId:([^,]+?),.{0,100}?children:\i=>\i)\((\i)\)/,
                    replace: "({...$3,color:$self.getColorInt($1?.id,$2),roleColors:$self.getRoleColors($1?.id,$2)})"
                }
            ],
            predicate: () => settings.store.chatMentions
        },
        // Slate
        {
            find: '"text":"locked"',
            replacement: [
                {
                    match: /(?<=let\{id:(\i),guildId:\i,channelId:(\i)\}.{0,500}?popoutProps:)\i(?=[},])/,
                    replace: "{...$&,color:$self.getColorInt($1,$2),roleColors:$self.getRoleColors($1,$2)}"
                }
            ],
            predicate: () => settings.store.chatMentions
        },
        // Member List Role Headers (in threads)
        {
            find: 'tutorialId:"whos-online',
            replacement: [
                {
                    match: /(?<=#{intl::CHANNEL_MEMBERS_A11Y_LABEL}.{0,400}?)children:(?=.{0,20}?(?:—|\\u2014) ",\i\])/,
                    replace: "style:$self.getRoleStyle(arguments[0]),$&"
                }
            ],
            predicate: () => settings.store.memberList
        },
        // Member List Role Headers
        {
            find: "?null:new Intl.NumberFormat",
            replacement: [
                {
                    match: /(?<=#{intl::CHANNEL_MEMBERS_A11Y_LABEL},\{title:\i,count:\i\}\)\}\),\(0,\i\.jsxs\)\("div",\{)/,
                    replace: "style:$self.getRoleStyle(arguments[0]),"
                }
            ],
            predicate: () => settings.store.memberList
        },
        // Voice Users
        {
            find: "#{intl::GUEST_NAME_SUFFIX})]",
            replacement: [
                {
                    match: /#{intl::GUEST_NAME_SUFFIX}.{0,50}?"".*?\](?=\})(?<=guildId:(\i),.+?user:(\i).+?)/,
                    replace: "$&,style:$self.getColorStyle($2.id,$1),"
                }
            ],
            predicate: () => settings.store.voiceUsers
        },
        // Reaction List
        {
            find: "MessageReactions.render:",
            replacement: {
                match: /tag:"strong",variant:"body-md\/medium"(?<=onContextMenu:.{0,15}\((\i),(\i),\i\).+?)/,
                replace: "$&,style:$self.getColorStyle($2?.id,$1?.channel?.id)"
            },
            predicate: () => settings.store.reactorsList
        },
        // Poll Results
        {
            find: ",reactionVoteCounts",
            replacement: {
                match: /\.SIZE_32.+?variant:"body-md\/normal",className:\i\.\i,(?="aria-label":)/,
                replace: "$&style:$self.getColorStyle(arguments[0]?.user?.id,arguments[0]?.channel?.id),"
            },
            predicate: () => settings.store.pollResults
        },
        // Messages
        {
            find: ".SEND_FAILED,",
            replacement: {
                match: /(?<=\]:(\i)\.isUnsupported.{0,50}?,)(?=children:\[)/,
                replace: "style:$self.useMessageColorsStyle($1),"
            },
            predicate: () => settings.store.colorChatMessages
        },
        // Role Dot click-to-copy HEX color
        {
            find: "M0 4C0 1.79086 1.79086 0 4 0H16C18.2091 0 20 1.79086 20 4V16C20 18.2091 18.2091 20 16 20H4C1.79086 20 0 18.2091 0 16V4Z",
            replacement: {
                match: /,viewBox:"0 0 20 20"/,
                replace: "$&,onClick:()=>$self.copyRoleColor(arguments[0]?.color),style:{cursor:'pointer'}"
            }
        },
        // Show both Role Dot and colored/gradient username
        {
            find: '"dot"===',
            all: true,
            noWarn: true,
            predicate: () => settings.store.bothRoleDotAndColor,
            replacement: {
                match: /"(?:username|dot)"===\i(?!\.\i)/g,
                replace: "true"
            }
        }
    ],

    start() {
        syncRootAttributes();
    },

    stop() {
        clearRootAttributes();
        gradientCache.clear();
    },

    renderMessageDecoration(props) {
        return <ChatRoleMarker {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberRoleMarker {...props} />;
    },

    copyRoleColor(color?: string) {
        if (!color) return;
        copyWithToast(color, `Rol rengi kopyalandı: ${color}`);
    },

    getMember(userId?: string, channelOrGuildId?: string) {
        if (!userId || !channelOrGuildId) return null;
        try {
            const guildId = ChannelStore.getChannel(channelOrGuildId)?.guild_id ?? GuildStore.getGuild(channelOrGuildId)?.id;
            if (guildId == null) return null;

            const member = GuildMemberStore.getMember(guildId, userId);
            return member ? { guildId, member } : null;
        } catch (e) {
            logger.error("Failed to get member", e);
            return null;
        }
    },

    getColorInt(userId?: string, channelOrGuildId?: string) {
        if (isLiteModeSuppressed()) return undefined;
        try {
            const colorString = this.getMember(userId, channelOrGuildId)?.member.colorString;
            return colorString ? parseInt(colorString.slice(1), 16) : undefined;
        } catch (e) {
            logger.error("Failed to get color int", e);
            return undefined;
        }
    },

    getRoleColors(userId?: string, channelOrGuildId?: string) {
        if (isLiteModeSuppressed()) return null;
        try {
            const data = this.getMember(userId, channelOrGuildId);
            if (!data) return null;

            const resolved = resolveRoleGradient(data.guildId, data.member, settings.store.styleMode);
            if (!resolved?.secondary) return null;

            return {
                primaryColor: resolved.primary,
                secondaryColor: resolved.secondary,
                tertiaryColor: resolved.tertiary ?? null
            };
        } catch (e) {
            logger.error("Failed to get role colors", e);
            return null;
        }
    },

    getColorStyle(userId?: string, channelOrGuildId?: string) {
        if (isLiteModeSuppressed()) return undefined;
        try {
            const data = this.getMember(userId, channelOrGuildId);
            return data ? makeRoleGradientStyle(data.guildId, data.member) : undefined;
        } catch (e) {
            logger.error("Failed to get color style", e);
            return undefined;
        }
    },

    useMessageColorsStyle(message: Message) {
        const { messageSaturation } = settings.use(MESSAGE_SATURATION_KEYS);
        const author = useMessageAuthor(message);

        if (isLiteModeSuppressed() || message?.state === "SEND_FAILED" || !author?.colorString || messageSaturation === 0) {
            return null;
        }

        const value = `color-mix(in oklab, ${author.colorString} ${messageSaturation}%, var({DEFAULT}))`;
        return {
            color: value.replace("{DEFAULT}", "--text-default"),
            "--text-strong": value.replace("{DEFAULT}", "--text-strong"),
            "--text-muted": value.replace("{DEFAULT}", "--text-muted")
        };
    },

    getRoleStyle(props?: RoleHeaderProps) {
        if (isLiteModeSuppressed() || !props?.guildId || !props?.id) return undefined;
        try {
            const role = GuildRoleStore.getRole(props.guildId, props.id);
            return role ? makeRoleGradientStyle(props.guildId, role) : undefined;
        } catch (e) {
            logger.error("Failed to get role style", e);
            return undefined;
        }
    }
});
