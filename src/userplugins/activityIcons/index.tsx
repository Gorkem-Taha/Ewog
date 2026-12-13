import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Activity, FluxStore } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { ApplicationStore, PresenceStore, ReactDOM, useMemo, useState, useStateFromStores } from "@webpack/common";
import type { CSSProperties, MouseEvent } from "react";

const cl = classNameFactory("vc-eetkinlik-");

const settings = definePluginSettings({
    inChat: {
        type: OptionType.BOOLEAN,
        description: "Show activity icons next to usernames in chat messages.",
        default: true
    },
    inMemberList: {
        type: OptionType.BOOLEAN,
        description: "Show activity icons next to usernames in the member list.",
        default: true
    },
    inDmList: {
        type: OptionType.BOOLEAN,
        description: "Show activity icons next to usernames in the DM list.",
        default: true
    },
    size: {
        type: OptionType.SELECT,
        description: "Size of the circular activity icon.",
        options: [
            { label: "Small (16px)", value: 16 },
            { label: "Balanced (18px)", value: 18, default: true },
            { label: "Large (20px)", value: 20 }
        ]
    }
});

const CHAT_KEY: ["inChat"] = ["inChat"];
const MEMBER_KEY: ["inMemberList"] = ["inMemberList"];
const SIZE_KEY: ["size"] = ["size"];
const EMPTY_ACTIVITIES: Activity[] = [];
const EMPTY_STORES: FluxStore[] = [];

let presenceStores: FluxStore[] | undefined;

function getPresenceStores(): FluxStore[] {
    if (!presenceStores && PresenceStore) presenceStores = [PresenceStore];
    return presenceStores ?? EMPTY_STORES;
}

const PRIORITY: Record<number, number> = { 1: 0, 0: 1, 2: 2, 3: 3, 5: 4 };

const KIND_META: Record<number, { labelEn: string; labelTr: string; glyph: string; cls: string; }> = {
    0: { labelEn: "PLAYING", labelTr: "OYNUYOR", glyph: "🎮", cls: "playing" },
    1: { labelEn: "STREAMING", labelTr: "YAYINDA", glyph: "📡", cls: "streaming" },
    2: { labelEn: "LISTENING", labelTr: "DİNLİYOR", glyph: "🎵", cls: "listening" },
    3: { labelEn: "WATCHING", labelTr: "İZLİYOR", glyph: "📺", cls: "watching" },
    5: { labelEn: "COMPETING", labelTr: "YARIŞIYOR", glyph: "🏆", cls: "competing" }
};

function resolveAssetUrl(asset: string | undefined, applicationId: string | undefined): string | undefined {
    if (!asset) return undefined;
    if (asset.startsWith("spotify:")) return `https://i.scdn.co/image/${asset.slice("spotify:".length)}`;
    if (asset.startsWith("mp:")) return `https://media.discordapp.net/${asset.slice("mp:".length)}`;
    if (asset.startsWith("https://")) return asset;
    if (applicationId) return `https://cdn.discordapp.com/app-assets/${applicationId}/${asset}.png?size=128`;
    return undefined;
}

function activityImage(activity: Activity): string | undefined {
    const asset = resolveAssetUrl(activity.assets?.large_image, activity.application_id)
        ?? resolveAssetUrl(activity.assets?.small_image, activity.application_id);
    if (asset) return asset;
    if (activity.application_id) {
        const app = ApplicationStore.getApplication(activity.application_id);
        if (app?.icon) return `https://cdn.discordapp.com/app-icons/${activity.application_id}/${app.icon}.png?size=128`;
    }
    return undefined;
}

function formatElapsed(start: number | undefined, lang: EwogLanguage) {
    if (!start || !Number.isFinite(start)) return "";
    const diff = Math.max(0, Date.now() - start);
    const totalMinutes = Math.floor(diff / 60_000);
    if (totalMinutes < 1) return t("Just started", "Az önce başladı", lang);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (!hours) return t(`${minutes}m elapsed`, `${minutes} dk geçti`, lang);
    return minutes
        ? t(`${hours}h ${minutes}m elapsed`, `${hours} sa ${minutes} dk geçti`, lang)
        : t(`${hours}h elapsed`, `${hours} sa geçti`, lang);
}

/**
 * Returns a primitive string signature so useStateFromStores skips re-rendering when nothing changed for this user.
 */
function getActivitySignature(userId: string): string {
    const raw = PresenceStore.getActivities(userId);
    if (!raw?.length) return "";
    let sig = "";
    for (let i = 0; i < raw.length; i++) {
        const a = raw[i];
        if (!a || a.type === 4 || !a.name) continue;
        sig += `${a.type}|${a.name}|${a.application_id ?? ""}|${a.assets?.large_image ?? ""}|${a.assets?.small_image ?? ""}|${a.details ?? ""}|${a.state ?? ""}|${a.timestamps?.start ?? ""};`;
    }
    return sig;
}

function getRealActivities(userId: string): Activity[] {
    const raw = PresenceStore.getActivities(userId);
    if (!raw?.length) return EMPTY_ACTIVITIES;
    const filtered = raw.filter(a => a && a.type !== 4 && Boolean(a.name));
    if (filtered.length <= 1) return filtered;
    return filtered.toSorted((a, b) => (PRIORITY[a.type] ?? 9) - (PRIORITY[b.type] ?? 9));
}

function ActivityArt({ activity, large }: { activity: Activity; large?: boolean; }) {
    const rawUrl = activityImage(activity);
    const [failedUrl, setFailedUrl] = useState<string | undefined>();
    const url = rawUrl && rawUrl !== failedUrl ? rawUrl : undefined;
    const meta = KIND_META[activity.type] ?? KIND_META[0];

    if (url) {
        return <img className={cl(large ? "art" : "img")} src={url} alt="" draggable={false} onError={() => setFailedUrl(rawUrl)} />;
    }
    return <span className={cl(large ? "art-glyph" : "glyph")} aria-hidden="true">{meta.glyph}</span>;
}

interface CardPos {
    left: number;
    top: number;
    placeAbove: boolean;
}

function ActivityHoverCard({ activities, pos }: { activities: Activity[]; pos: CardPos; }) {
    const lang = useEwogLanguage();
    const style: CSSProperties = pos.placeAbove
        ? { left: `${pos.left}px`, bottom: `${window.innerHeight - pos.top + 10}px` }
        : { left: `${pos.left}px`, top: `${pos.top + 10}px` };

    return ReactDOM.createPortal(
        <div className={cl("card")} style={style} role="tooltip">
            {activities.slice(0, 3).map((activity, idx) => {
                const meta = KIND_META[activity.type] ?? KIND_META[0];
                const elapsed = formatElapsed(activity.timestamps?.start, lang);
                return (
                    <div key={`${activity.application_id ?? activity.name}-${idx}`} className={cl("entry")}>
                        <div className={cl("art-wrap")}>
                            <ActivityArt activity={activity} large />
                        </div>
                        <div className={cl("info")}>
                            <span className={cl("kind", meta.cls)}>{t(meta.labelEn, meta.labelTr, lang)}</span>
                            <span className={cl("title")}>{activity.name}</span>
                            {activity.details ? <span className={cl("detail")}>{activity.details}</span> : null}
                            {activity.state ? <span className={cl("state")}>{activity.state}</span> : null}
                            {elapsed ? <span className={cl("elapsed")}>{elapsed}</span> : null}
                        </div>
                    </div>
                );
            })}
        </div>,
        document.body
    );
}

export const UserActivityAvatar = ErrorBoundary.wrap(({ userId, sizeOverride }: { userId: string; sizeOverride?: number; }) => {
    const { size } = settings.use(SIZE_KEY);
    const sig = useStateFromStores(getPresenceStores(), () => getActivitySignature(userId), [userId]);
    const activities = useMemo(() => (sig ? getRealActivities(userId) : EMPTY_ACTIVITIES), [sig, userId]);
    const [pos, setPos] = useState<CardPos | null>(null);

    if (!activities.length) return null;

    const primary = activities[0];
    const meta = KIND_META[primary.type] ?? KIND_META[0];
    const iconSize = sizeOverride ?? size;

    const handleEnter = (event: MouseEvent<HTMLSpanElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const cardWidth = 280;
        const left = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, rect.left + rect.width / 2 - cardWidth / 2));
        const placeAbove = rect.top > 180;
        setPos({ left, top: placeAbove ? rect.top : rect.bottom, placeAbove });
    };

    return (
        <span
            className={cl("wrap")}
            style={{ "--eetkinlik-size": `${iconSize}px` } as CSSProperties}
            onMouseEnter={handleEnter}
            onMouseLeave={() => setPos(null)}
            aria-label={primary.name}
        >
            <span className={cl("avatar", meta.cls)}>
                <ActivityArt activity={primary} />
            </span>
            {activities.length > 1 ? <span className={cl("extra")}>+{activities.length - 1}</span> : null}
            {pos ? <ActivityHoverCard activities={activities} pos={pos} /> : null}
        </span>
    );
}, { noop: true });

export function shouldShowInDmList() {
    return settings.store.inDmList;
}

const ChatActivityIcon = ErrorBoundary.wrap(({ message }: MessageDecorationProps) => {
    const { inChat } = settings.use(CHAT_KEY);
    if (!inChat || !message?.author || message.author.bot || message.author.system) return null;
    return <UserActivityAvatar userId={message.author.id} />;
}, { noop: true });

const MemberActivityIcon = ErrorBoundary.wrap(({ user }: DecoratorProps) => {
    const { inMemberList } = settings.use(MEMBER_KEY);
    if (!inMemberList || !user || user.bot || user.system) return null;
    return <UserActivityAvatar userId={user.id} sizeOverride={16} />;
}, { noop: true });

export default definePlugin({
    name: "ActivityIcons",
    description: "Displays active games and activities as compact circular icons next to usernames with a detailed hover card.",
    tags: ["Appearance", "Friends", "Chat"],
    authors: [EwogDevs.OWog],
    dependencies: ["MessageDecorationsAPI", "MemberListDecoratorsAPI"],
    enabledByDefault: true,
    settings,

    renderMessageDecoration(props) {
        return <ChatActivityIcon {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberActivityIcon {...props} />;
    }
});
