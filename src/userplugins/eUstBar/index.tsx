import "./style.css";

import { definePluginSettings } from "@api/Settings";
import { addSurfacePropsProvider, notifySurfaceClassesChanged } from "@api/SurfaceClasses";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RTCConnectionQuality } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { useFixedTimer } from "@utils/react";
import definePlugin, { type IconProps, OptionType } from "@utils/types";
import {
    ChannelStore,
    NavigationRouter,
    RTCConnectionStore,
    Tooltip,
    useRef,
    UserStore,
    useStateFromStores,
    VoiceStateStore
} from "@webpack/common";

const cl = classNameFactory("vc-eustbar-");
const cleanups: (() => void)[] = [];

const settings = definePluginSettings({
    glassBar: {
        type: OptionType.BOOLEAN,
        description: "Üst pencere ve kanal başlık çubuğuna buzlu cam görünümü uygula.",
        default: true,
        onChange: () => {
            notifySurfaceClassesChanged("headerBar");
            notifySurfaceClassesChanged("titleBar");
        }
    },
    showVoicePill: {
        type: OptionType.BOOLEAN,
        description: "Sesteyken üst çubukta tıklanabilir canlı ses kapsülünü göster.",
        default: true
    },
    showPing: {
        type: OptionType.BOOLEAN,
        description: "Ses kapsülünde anlık gecikmeyi (ms) göster.",
        default: true
    },
    showDuration: {
        type: OptionType.BOOLEAN,
        description: "Ses kapsülünde seste geçen süreyi göster.",
        default: true
    }
});

const PILL_SETTING_KEYS: ["showVoicePill", "showPing", "showDuration"] = ["showVoicePill", "showPing", "showDuration"];

function VoicePillIcon({ height = 18, width = 18, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            className={className}
            aria-hidden="true"
        >
            <path
                d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"
                fill="currentColor"
            />
            <path
                d="M6.5 11.5a.75.75 0 0 0-1.5 0A7 7 0 0 0 11.25 18.46V21H8.75a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-2.5v-2.54A7 7 0 0 0 19 11.5a.75.75 0 0 0-1.5 0 5.5 5.5 0 1 1-11 0Z"
                fill="currentColor"
            />
        </svg>
    );
}

function formatDuration(ms: number) {
    const safeMs = Math.max(0, ms);
    const totalMinutes = Math.floor(safeMs / 60_000);
    if (totalMinutes < 1) return "<1 dk";
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${totalMinutes} dk`;
    return minutes > 0 ? `${hours} sa ${minutes} dk` : `${hours} sa`;
}

function getQualityMeta(quality: RTCConnectionQuality | undefined) {
    switch (quality) {
        case "fine":
            return { tone: "good", label: "İyi bağlantı" };
        case "average":
            return { tone: "average", label: "Orta bağlantı" };
        case "bad":
            return { tone: "bad", label: "Zayıf bağlantı" };
        default:
            return { tone: "unknown", label: "Bağlantı ölçülüyor" };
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

interface ConnectedVoicePillProps {
    channelId: string;
    guildId?: string;
    channelName: string;
    quality: RTCConnectionQuality | undefined;
    connectedAtSec?: number;
}

function ConnectedVoicePill({
    channelId,
    guildId,
    channelName,
    quality,
    connectedAtSec,
    showPing,
    showDuration
}: ConnectedVoicePillProps & { showPing: boolean; showDuration: boolean; }) {
    const fallbackStartRef = useRef<{ channelId: string; startedAt: number; }>({
        channelId,
        startedAt: Date.now()
    });
    if (fallbackStartRef.current.channelId !== channelId) {
        fallbackStartRef.current = { channelId, startedAt: Date.now() };
    }

    // Refresh ping & elapsed duration every 15 seconds while in voice
    useFixedTimer({ interval: 15_000 });

    const ping = getLivePing();
    const storeDuration = RTCConnectionStore.getDuration();
    const elapsedMs = typeof storeDuration === "number" && storeDuration > 0
        ? storeDuration
        : connectedAtSec != null
            ? Date.now() - connectedAtSec * 1000
            : Date.now() - fallbackStartRef.current.startedAt;

    const durationText = formatDuration(elapsedMs);
    const { tone, label: qualityLabel } = getQualityMeta(quality);
    const pingText = ping != null ? `${ping} ms` : "— ms";
    const tooltipText = `${channelName} • ${qualityLabel} • ${pingText} • ${durationText} (Kanala git)`;

    function handleClick() {
        const target = guildId ? `/channels/${guildId}/${channelId}` : `/channels/@me/${channelId}`;
        NavigationRouter.transitionTo(target);
    }

    return (
        <Tooltip text={tooltipText} position="bottom">
            {tooltipProps => (
                <button
                    {...tooltipProps}
                    type="button"
                    className={cl("voice-pill")}
                    onClick={handleClick}
                    aria-label={tooltipText}
                >
                    <span className={cl("dot", `dot-${tone}`)} aria-hidden="true" />
                    <span className={cl("channel")}>{channelName}</span>
                    {showPing ? (
                        <>
                            <span className={cl("sep")} aria-hidden="true">·</span>
                            <span className={cl("ping", `ping-${tone}`)}>{pingText}</span>
                        </>
                    ) : null}
                    {showDuration ? (
                        <>
                            <span className={cl("sep")} aria-hidden="true">·</span>
                            <span className={cl("duration")}>{durationText}</span>
                        </>
                    ) : null}
                </button>
            )}
        </Tooltip>
    );
}

const VoiceStatusPill = ErrorBoundary.wrap(() => {
    const { showVoicePill, showPing, showDuration } = settings.use(PILL_SETTING_KEYS);
    // Return primitive key so unrelated VoiceStateStore/UserStore events never re-render this button
    const voiceKey = useStateFromStores(
        [RTCConnectionStore, ChannelStore, VoiceStateStore],
        () => {
            if (!showVoicePill || !RTCConnectionStore.isConnected()) return "";
            const channelId = RTCConnectionStore.getChannelId();
            if (!channelId) return "";

            const channel = ChannelStore.getChannel(channelId);
            const guildId = channel?.guild_id || RTCConnectionStore.getGuildId() || "";
            const currentUserId = UserStore.getCurrentUser()?.id;
            const connectedAtSec = currentUserId
                ? (VoiceStateStore.getVoiceStateForUser(currentUserId)?.connectedAt ?? "")
                : "";
            const quality = RTCConnectionStore.getQuality() ?? "";
            const name = channel?.name || "Sesli Kanal";

            return `${channelId}\0${guildId}\0${name}\0${quality}\0${connectedAtSec}`;
        },
        [showVoicePill]
    );

    if (!showVoicePill || !voiceKey) return null;

    const [channelId, rawGuildId, channelName, rawQuality, rawConnectedAt] = voiceKey.split("\0");
    const guildId = rawGuildId || undefined;
    const quality = (rawQuality || undefined) as RTCConnectionQuality | undefined;
    const connectedAtSec = rawConnectedAt ? Number(rawConnectedAt) : undefined;

    return (
        <ConnectedVoicePill
            channelId={channelId}
            guildId={guildId}
            channelName={channelName}
            quality={quality}
            connectedAtSec={connectedAtSec}
            showPing={showPing}
            showDuration={showDuration}
        />
    );
}, { noop: true });

export default definePlugin({
    name: "EUstBar",
    description: "Üst pencere ve kanal başlık çubuklarını buzlu cam görünümle yeniler; seste iken canlı kalite, ping ve süre gösteren tıklanabilir ses kapsülü ekler.",
    tags: ["Appearance", "Voice"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI", "HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: VoicePillIcon,
        render: () => <VoiceStatusPill />,
        priority: -10
    },

    start() {
        cleanups.push(
            addSurfacePropsProvider("headerBar", () => ({
                "data-eustbar": settings.store.glassBar ? "true" : undefined,
                "data-eustbar-bar": "true"
            })),
            addSurfacePropsProvider("titleBar", () => ({
                "data-eustbar": settings.store.glassBar ? "true" : undefined
            }))
        );
    },

    stop() {
        for (const fn of cleanups.splice(0)) fn();
    }
});
