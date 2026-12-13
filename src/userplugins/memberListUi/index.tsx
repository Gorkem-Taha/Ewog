import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RTCConnectionQuality } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { useFixedTimer } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import {
    ChannelStore,
    createRoot,
    NavigationRouter,
    RTCConnectionStore,
    Tooltip,
    useRef,
    UserStore,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-euyeui-");

const settings = definePluginSettings({
    glassMembers: {
        type: OptionType.BOOLEAN,
        description: "Apply a frosted glass card style to the member list.",
        default: true,
        onChange: () => notifySurfaceClassesChanged("membersList")
    },
    showVoiceMiniCard: {
        type: OptionType.BOOLEAN,
        description: "Show a live voice room mini card above the bottom-left user panel while in voice.",
        default: true
    }
});

const VOICE_CARD_KEY: ["showVoiceMiniCard"] = ["showVoiceMiniCard"];

let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
const cleanups: (() => void)[] = [];

function formatCallTimer(ms: number) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (value: number) => String(value).padStart(2, "0");

    if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
    return `${pad(minutes)}:${pad(seconds)}`;
}

function getQualityMeta(quality: RTCConnectionQuality | undefined, lang: EwogLanguage) {
    switch (quality) {
        case "fine":
            return { tone: "good", label: t("Good connection", "İyi bağlantı", lang) };
        case "average":
            return { tone: "average", label: t("Fair connection", "Orta bağlantı", lang) };
        case "bad":
            return { tone: "bad", label: t("Poor connection", "Zayıf bağlantı", lang) };
        default:
            return { tone: "unknown", label: t("Measuring connection", "Bağlantı ölçülüyor", lang) };
    }
}

function getLivePing() {
    const lastPing = RTCConnectionStore.getLastPing();
    if (typeof lastPing === "number" && Number.isFinite(lastPing)) {
        return Math.round(lastPing);
    }
    const avgPing = RTCConnectionStore.getAveragePing();
    if (typeof avgPing === "number" && Number.isFinite(avgPing) && avgPing > 0) {
        return Math.round(avgPing);
    }
    return null;
}

interface ConnectedVoiceCardProps {
    channelId: string;
    guildId?: string;
    channelName: string;
    quality: RTCConnectionQuality | undefined;
    memberCount: number;
    connectedAtSec?: number;
}

function ConnectedVoiceCard({
    channelId,
    guildId,
    channelName,
    quality,
    memberCount,
    connectedAtSec
}: ConnectedVoiceCardProps) {
    const lang = useEwogLanguage();
    const fallbackStartRef = useRef<{ channelId: string; startedAt: number; }>({
        channelId,
        startedAt: Date.now()
    });
    if (fallbackStartRef.current.channelId !== channelId) {
        fallbackStartRef.current = { channelId, startedAt: Date.now() };
    }

    useFixedTimer({ interval: 1000 });

    const ping = getLivePing();
    const storeDuration = RTCConnectionStore.getDuration();
    const elapsedMs = typeof storeDuration === "number" && storeDuration > 0
        ? storeDuration
        : connectedAtSec != null
            ? Date.now() - connectedAtSec * 1000
            : Date.now() - fallbackStartRef.current.startedAt;

    const displayName = channelName || t("Voice Channel", "Sesli Kanal", lang);
    const timerText = formatCallTimer(elapsedMs);
    const { tone, label: qualityLabel } = getQualityMeta(quality, lang);
    const pingText = ping != null ? `${ping} ms` : "— ms";
    const membersText = t(
        memberCount === 1 ? "1 member" : `${memberCount} members`,
        `${memberCount} kişi`,
        lang
    );
    const tooltipText = `${displayName} • ${qualityLabel} • ${pingText} • ${membersText}`;

    function handleClick() {
        const target = guildId ? `/channels/${guildId}/${channelId}` : `/channels/@me/${channelId}`;
        NavigationRouter.transitionTo(target);
    }

    return (
        <Tooltip text={tooltipText} position="top">
            {tooltipProps => (
                <button
                    {...tooltipProps}
                    type="button"
                    className={cl("voice-card")}
                    onClick={handleClick}
                    role="status"
                    aria-label={tooltipText}
                >
                    <span className={cl("voice-dot", `voice-dot-${tone}`)} aria-hidden="true" />
                    <span className={cl("voice-name")}>{displayName}</span>
                    <span className={cl("voice-stats")}>
                        <span className={cl("voice-ping", `voice-ping-${tone}`)}>{pingText}</span>
                        <span className={cl("voice-sep")} aria-hidden="true">·</span>
                        <span className={cl("voice-timer")}>{timerText}</span>
                        <span className={cl("voice-members")}>{membersText}</span>
                    </span>
                </button>
            )}
        </Tooltip>
    );
}

const VoiceRoomMiniCard = ErrorBoundary.wrap(() => {
    const { showVoiceMiniCard } = settings.use(VOICE_CARD_KEY);
    // Return primitive key so unrelated VoiceStateStore events across other channels never re-render
    const voiceKey = useStateFromStores(
        [RTCConnectionStore, ChannelStore, VoiceStateStore],
        () => {
            if (!showVoiceMiniCard || !RTCConnectionStore.isConnected()) return "";
            const channelId = RTCConnectionStore.getChannelId();
            if (!channelId) return "";

            const channel = ChannelStore.getChannel(channelId);
            const guildId = channel?.guild_id || RTCConnectionStore.getGuildId() || "";
            const states = VoiceStateStore.getVoiceStatesForChannel(channelId);
            const stateCount = states ? Object.keys(states).length : 0;
            const rtcCount = RTCConnectionStore.getUserIds()?.length ?? 0;
            const memberCount = Math.max(1, stateCount || rtcCount);
            const currentUserId = UserStore.getCurrentUser()?.id;
            const connectedAtSec = currentUserId
                ? (VoiceStateStore.getVoiceStateForUser(currentUserId)?.connectedAt ?? "")
                : "";
            const quality = RTCConnectionStore.getQuality() ?? "";
            const name = channel?.name || "";

            return `${channelId}\0${guildId}\0${name}\0${quality}\0${memberCount}\0${connectedAtSec}`;
        },
        [showVoiceMiniCard]
    );

    if (!showVoiceMiniCard || !voiceKey) return null;

    const [channelId, rawGuildId, channelName, rawQuality, rawCount, rawConnectedAt] = voiceKey.split("\0");
    const guildId = rawGuildId || undefined;
    const quality = (rawQuality || undefined) as RTCConnectionQuality | undefined;
    const memberCount = Number(rawCount) || 1;
    const connectedAtSec = rawConnectedAt ? Number(rawConnectedAt) : undefined;

    return (
        <ConnectedVoiceCard
            channelId={channelId}
            guildId={guildId}
            channelName={channelName}
            quality={quality}
            memberCount={memberCount}
            connectedAtSec={connectedAtSec}
        />
    );
}, { noop: true });

function attachHost(el: HTMLElement | null) {
    if (!el) return;

    if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "vc-euyeui-voice-root";
        root = createRoot(mountEl);
        root.render(<VoiceRoomMiniCard />);
    }

    if (mountEl.parentElement !== el) {
        el.append(mountEl);
    }
}

export default definePlugin({
    name: "MemberListUI",
    description: "Adds a frosted glass card style to the member list and displays a live voice room mini card above the bottom-left user panel while in voice.",
    tags: ["Appearance", "Voice"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    start() {
        cleanups.push(
            addSurfacePropsProvider("membersList", () => ({
                "data-euyeui-members": settings.store.glassMembers ? "true" : undefined
            })),
            addSurfacePropsProvider("userArea", () => ({
                ref: attachHost,
                "data-euyeui-voice-host": "true"
            }))
        );
    },

    stop() {
        for (const fn of cleanups.splice(0)) fn();
        root?.unmount();
        mountEl?.remove();
        root = undefined;
        mountEl = undefined;
    }
});
