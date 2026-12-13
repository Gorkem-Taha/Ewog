import "./style.css";

import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { RTCConnectionQuality } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin from "@utils/types";
import {
    ChannelStore,
    GuildStore,
    React,
    ReactDOM,
    RTCConnectionStore,
    SelectedChannelStore,
    Tooltip,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-voicenetlab-");
const logger = new Logger("VoiceNetLab");

const VIEWPORT_MARGIN = 12;
const POPOVER_WIDTH = 364;
const POLL_INTERVAL_MS = 1000;
const MAX_SAMPLES = 30;
const SPARK_W = 320;
const SPARK_H = 70;

type VerdictTone = "excellent" | "good" | "unstable" | "poor" | "neutral";
type PillTone = "good" | "warn" | "bad" | "neutral";

interface SamplePoint {
    pingMs: number | null;
    lossPct: number | null;
    ts: number;
}

interface PrevCounters {
    ts: number;
    packetsLost: number;
    packetsReceived: number;
    audioBytes: number;
    videoBytes: number;
    hasPacketBaseline: boolean;
}

interface DiagnosticsSnapshot {
    pingMs: number | null;
    avgPingMs: number | null;
    jitterMs: number | null;
    packetLossPct: number | null;
    packetsLostTotal: number | null;
    packetsReceivedTotal: number | null;
    audioCodec: string | null;
    audioBitrateKbps: number | null;
    videoCodec: string | null;
    videoDecoder: string | null;
    videoBitrateKbps: number | null;
    videoWidth: number | null;
    videoHeight: number | null;
    videoFps: number | null;
    videoFramesDropped: number | null;
    videoFreezeCount: number | null;
    hostname: string;
    state: string;
    quality: RTCConnectionQuality | "";
    activePeers: number;
}

interface HealthVerdict {
    tone: VerdictTone;
    label: string;
    stroke: string;
}

interface RawStatEntry {
    id?: unknown;
    type?: unknown;
    kind?: unknown;
    mediaType?: unknown;
    codecId?: unknown;
    mimeType?: unknown;
    state?: unknown;
    nominated?: unknown;
    selected?: unknown;
    currentRoundTripTime?: unknown;
    jitter?: unknown;
    packetsLost?: unknown;
    packetsReceived?: unknown;
    packetsSent?: unknown;
    bytesReceived?: unknown;
    bytesSent?: unknown;
    frameWidth?: unknown;
    frameHeight?: unknown;
    framesPerSecond?: unknown;
    decoderImplementation?: unknown;
    framesDropped?: unknown;
    freezeCount?: unknown;
}

type RTCPeerConnectionCtor = typeof window.RTCPeerConnection;

let originalRTCPeerConnection: RTCPeerConnectionCtor | null = null;
const trackedPeers = new Set<WeakRef<RTCPeerConnection>>();

function pruneClosedPeers(): RTCPeerConnection[] {
    const active: RTCPeerConnection[] = [];
    for (const ref of trackedPeers) {
        const pc = ref.deref();
        if (!pc || pc.connectionState === "closed" || pc.signalingState === "closed") {
            trackedPeers.delete(ref);
            continue;
        }
        active.push(pc);
    }
    return active;
}

function installPeerInterceptor() {
    if (originalRTCPeerConnection !== null || typeof window === "undefined") return;
    const NativeCtor = window.RTCPeerConnection;
    if (typeof NativeCtor !== "function") return;
    originalRTCPeerConnection = NativeCtor;

    class TrackedRTCPeerConnection extends NativeCtor {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            trackedPeers.add(new WeakRef(this));
            pruneClosedPeers();
        }
    }

    window.RTCPeerConnection = TrackedRTCPeerConnection;
}

function uninstallPeerInterceptor() {
    if (originalRTCPeerConnection !== null && typeof window !== "undefined") {
        window.RTCPeerConnection = originalRTCPeerConnection;
    }
    originalRTCPeerConnection = null;
    trackedPeers.clear();
}

function readNum(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readStr(value: unknown): string | null {
    return typeof value === "string" && value.length > 0 ? value : null;
}

function toStatEntry(value: unknown): RawStatEntry | null {
    if (typeof value !== "object" || value === null) return null;
    return value as RawStatEntry;
}

function normalizeCodecName(mimeType: string): string {
    const slash = mimeType.indexOf("/");
    const raw = slash >= 0 ? mimeType.slice(slash + 1) : mimeType;
    return raw.trim().toUpperCase();
}

function readStorePings(): number[] {
    const rawPings = RTCConnectionStore?.getPings?.();
    if (!Array.isArray(rawPings)) return [];
    const result: number[] = [];
    for (const item of rawPings) {
        if (typeof item === "number" && Number.isFinite(item) && item >= 0) {
            result.push(Math.round(item));
            continue;
        }
        if (typeof item === "object" && item !== null && "value" in item) {
            const val = readNum((item as { value?: unknown; }).value);
            if (val !== null && val >= 0) {
                result.push(Math.round(val));
            }
        }
    }
    return result;
}

function getStoreLivePing(): number | null {
    const lastPing = RTCConnectionStore?.getLastPing?.();
    if (typeof lastPing === "number" && Number.isFinite(lastPing) && lastPing >= 0) {
        return Math.round(lastPing);
    }
    const avgPing = RTCConnectionStore?.getAveragePing?.();
    if (typeof avgPing === "number" && Number.isFinite(avgPing) && avgPing > 0) {
        return Math.round(avgPing);
    }
    return null;
}

function getStoreAvgPing(): number | null {
    const avgPing = RTCConnectionStore?.getAveragePing?.();
    if (typeof avgPing === "number" && Number.isFinite(avgPing) && avgPing > 0) {
        return Math.round(avgPing);
    }
    return null;
}

function formatHostnameRegion(hostname: string): string {
    if (!hostname) return "";
    const trimmed = hostname.replace(/\.discord\.media$/i, "");
    return trimmed || hostname;
}

function formatBitrate(kbps: number | null): string {
    if (kbps === null || !Number.isFinite(kbps)) return "—";
    if (kbps >= 1000) return `${(kbps / 1000).toFixed(2)} Mbps`;
    return `${Math.round(kbps)} kbps`;
}

function toQuality(value: string): RTCConnectionQuality | "" {
    if (value === "fine" || value === "average" || value === "bad" || value === "unknown") {
        return value;
    }
    return "";
}

function getPillTone(pingMs: number | null, quality: RTCConnectionQuality | ""): PillTone {
    if (quality === "bad") return "bad";
    if (pingMs === null) return "neutral";
    if (pingMs >= 180) return "bad";
    if (pingMs >= 110 || quality === "average") return "warn";
    return "good";
}

function computeVerdict(pingMs: number | null, lossPct: number | null, lang: EwogLanguage): HealthVerdict {
    if (pingMs === null && lossPct === null) {
        return {
            tone: "neutral",
            label: t("Measuring", "Ölçülüyor", lang),
            stroke: "#949ba4"
        };
    }

    const ping = pingMs ?? 0;
    const loss = lossPct ?? 0;
    const highPing = pingMs !== null && ping >= 180;
    const highLoss = lossPct !== null && loss >= 5;

    if (highPing && highLoss) {
        return {
            tone: "poor",
            label: t("Poor — Packet Loss & High Ping", "Zayıf — Paket Kaybı ve Yüksek Ping", lang),
            stroke: "#f87171"
        };
    }
    if (highLoss) {
        return {
            tone: "poor",
            label: t("Poor — Packet Loss", "Zayıf — Paket Kaybı", lang),
            stroke: "#f87171"
        };
    }
    if (highPing) {
        return {
            tone: "poor",
            label: t("Poor — High Ping", "Zayıf — Yüksek Ping", lang),
            stroke: "#f87171"
        };
    }

    if ((pingMs !== null && ping >= 110) || (lossPct !== null && loss >= 2)) {
        return {
            tone: "unstable",
            label: t("Unstable", "Dalgalı", lang),
            stroke: "#fbbf24"
        };
    }

    if ((pingMs !== null && ping >= 60) || (lossPct !== null && loss >= 0.5)) {
        return {
            tone: "good",
            label: t("Good", "İyi", lang),
            stroke: "#2dd4bf"
        };
    }

    return {
        tone: "excellent",
        label: t("Excellent", "Mükemmel", lang),
        stroke: "#4ade80"
    };
}

async function collectDiagnostics(prev: PrevCounters | null): Promise<{ snapshot: DiagnosticsSnapshot; nextCounters: PrevCounters; }> {
    const peers = pruneClosedPeers();
    const now = performance.now();

    let bestRttMs: number | null = null;
    let bestRttPreferred = false;
    let maxJitterMs: number | null = null;
    let totalPacketsLost = 0;
    let totalPacketsReceived = 0;
    let hasInboundPacketStats = false;
    let totalAudioBytes = 0;
    let totalVideoBytes = 0;
    let hasAudioBytes = false;
    let hasVideoBytes = false;

    const audioCodecs = new Set<string>();
    const videoCodecs = new Set<string>();
    const videoDecoders = new Set<string>();
    let bestVideoPixels = 0;
    let bestVideoWidth: number | null = null;
    let bestVideoHeight: number | null = null;
    let bestVideoFps: number | null = null;
    let totalVideoFramesDropped = 0;
    let totalVideoFreezeCount = 0;
    let hasVideoDropStats = false;

    for (const pc of peers) {
        let report: RTCStatsReport;
        try {
            report = await pc.getStats();
        } catch (err) {
            logger.debug("Failed to read RTCPeerConnection stats", err);
            continue;
        }

        const codecMap = new Map<string, string>();
        const entries: RawStatEntry[] = [];

        report.forEach((rawValue: unknown) => {
            const entry = toStatEntry(rawValue);
            if (!entry) return;
            entries.push(entry);
            if (entry.type === "codec") {
                const id = readStr(entry.id);
                const mimeType = readStr(entry.mimeType);
                if (id && mimeType) {
                    codecMap.set(id, normalizeCodecName(mimeType));
                }
            }
        });

        for (const entry of entries) {
            const type = readStr(entry.type);
            if (!type) continue;

            if (type === "candidate-pair") {
                const state = readStr(entry.state);
                const rtt = readNum(entry.currentRoundTripTime);
                if (state === "succeeded" && rtt !== null && rtt >= 0) {
                    const rttMs = Math.round(rtt * 1000);
                    const preferred = entry.nominated === true || entry.selected === true;
                    if (bestRttMs === null || (preferred && !bestRttPreferred)) {
                        bestRttMs = rttMs;
                        bestRttPreferred = preferred;
                    }
                }
                continue;
            }

            if (type !== "inbound-rtp" && type !== "outbound-rtp") continue;

            const kind = readStr(entry.kind) ?? readStr(entry.mediaType);
            const bytesRx = readNum(entry.bytesReceived);
            const bytesTx = readNum(entry.bytesSent);
            const packetsRx = readNum(entry.packetsReceived);
            const packetsTx = readNum(entry.packetsSent);
            const isActiveMedia = (bytesRx !== null && bytesRx > 0)
                || (bytesTx !== null && bytesTx > 0)
                || (packetsRx !== null && packetsRx > 0)
                || (packetsTx !== null && packetsTx > 0);

            const codecId = readStr(entry.codecId);
            const codecName = codecId ? codecMap.get(codecId) : undefined;
            if (codecName && isActiveMedia) {
                if (kind === "audio") audioCodecs.add(codecName);
                if (kind === "video") videoCodecs.add(codecName);
            }

            if (kind === "audio") {
                if (bytesRx !== null && bytesRx >= 0) {
                    totalAudioBytes += bytesRx;
                    hasAudioBytes = true;
                }
                if (bytesTx !== null && bytesTx >= 0) {
                    totalAudioBytes += bytesTx;
                    hasAudioBytes = true;
                }
            } else if (kind === "video") {
                if (bytesRx !== null && bytesRx >= 0) {
                    totalVideoBytes += bytesRx;
                    hasVideoBytes = true;
                }
                if (bytesTx !== null && bytesTx >= 0) {
                    totalVideoBytes += bytesTx;
                    hasVideoBytes = true;
                }

                const width = readNum(entry.frameWidth);
                const height = readNum(entry.frameHeight);
                const fps = readNum(entry.framesPerSecond);
                const decoderImpl = readStr(entry.decoderImplementation);
                if (decoderImpl && isActiveMedia) {
                    videoDecoders.add(decoderImpl);
                }
                const dropped = readNum(entry.framesDropped);
                if (dropped !== null && dropped >= 0) {
                    totalVideoFramesDropped += Math.round(dropped);
                    hasVideoDropStats = true;
                }
                const freezes = readNum(entry.freezeCount);
                if (freezes !== null && freezes >= 0) {
                    totalVideoFreezeCount += Math.round(freezes);
                    hasVideoDropStats = true;
                }
                if (width !== null && height !== null && width > 0 && height > 0) {
                    const pixels = width * height;
                    if (pixels >= bestVideoPixels) {
                        bestVideoPixels = pixels;
                        bestVideoWidth = Math.round(width);
                        bestVideoHeight = Math.round(height);
                        bestVideoFps = fps !== null && fps >= 0 ? Math.round(fps) : bestVideoFps;
                    }
                } else if (bestVideoFps === null && fps !== null && fps > 0) {
                    bestVideoFps = Math.round(fps);
                }
            }

            if (type === "inbound-rtp") {
                const jitter = readNum(entry.jitter);
                if (jitter !== null && jitter >= 0) {
                    const jitterMs = jitter * 1000;
                    if (maxJitterMs === null || jitterMs > maxJitterMs) {
                        maxJitterMs = jitterMs;
                    }
                }
                const lost = readNum(entry.packetsLost);
                if (packetsRx !== null && packetsRx >= 0) {
                    totalPacketsReceived += packetsRx;
                    hasInboundPacketStats = true;
                }
                if (lost !== null) {
                    totalPacketsLost += Math.max(0, lost);
                    hasInboundPacketStats = true;
                }
            }
        }
    }

    let packetLossPct: number | null = null;
    if (hasInboundPacketStats) {
        if (prev?.hasPacketBaseline) {
            const deltaLost = Math.max(0, totalPacketsLost - prev.packetsLost);
            const deltaRx = Math.max(0, totalPacketsReceived - prev.packetsReceived);
            const deltaTotal = deltaLost + deltaRx;
            if (deltaTotal > 0) {
                packetLossPct = (deltaLost / deltaTotal) * 100;
            }
        }
        if (packetLossPct === null) {
            const cumulativeTotal = totalPacketsLost + totalPacketsReceived;
            if (cumulativeTotal > 0) {
                packetLossPct = (totalPacketsLost / cumulativeTotal) * 100;
            }
        }
    } else {
        const packetStats = RTCConnectionStore?.getPacketStats?.();
        if (packetStats && typeof packetStats.inbound === "number" && typeof packetStats.lost === "number") {
            const total = Math.max(0, packetStats.inbound) + Math.max(0, packetStats.lost);
            if (total > 0) {
                packetLossPct = (Math.max(0, packetStats.lost) / total) * 100;
            }
        }
        if (packetLossPct === null) {
            const outboundLoss = RTCConnectionStore?.getOutboundLossRate?.();
            if (typeof outboundLoss === "number" && Number.isFinite(outboundLoss) && outboundLoss >= 0) {
                packetLossPct = outboundLoss <= 1 ? outboundLoss * 100 : outboundLoss;
            }
        }
    }

    let audioBitrateKbps: number | null = null;
    let videoBitrateKbps: number | null = null;
    if (prev) {
        const deltaSec = (now - prev.ts) / 1000;
        if (deltaSec > 0.15) {
            if (hasAudioBytes && totalAudioBytes >= prev.audioBytes) {
                audioBitrateKbps = ((totalAudioBytes - prev.audioBytes) * 8) / deltaSec / 1000;
            }
            if (hasVideoBytes && totalVideoBytes >= prev.videoBytes) {
                videoBitrateKbps = ((totalVideoBytes - prev.videoBytes) * 8) / deltaSec / 1000;
            }
        }
    }

    const pingMs = bestRttMs ?? getStoreLivePing();
    const avgPingMs = getStoreAvgPing();
    const hostname = RTCConnectionStore?.getHostname?.() ?? "";
    const state = RTCConnectionStore?.getState?.() ?? "";
    const quality = RTCConnectionStore?.getQuality?.() ?? "";

    const nextCounters: PrevCounters = {
        ts: now,
        packetsLost: totalPacketsLost,
        packetsReceived: totalPacketsReceived,
        audioBytes: totalAudioBytes,
        videoBytes: totalVideoBytes,
        hasPacketBaseline: hasInboundPacketStats
    };

    const snapshot: DiagnosticsSnapshot = {
        pingMs,
        avgPingMs,
        jitterMs: maxJitterMs,
        packetLossPct,
        packetsLostTotal: hasInboundPacketStats ? totalPacketsLost : null,
        packetsReceivedTotal: hasInboundPacketStats ? totalPacketsReceived : null,
        audioCodec: audioCodecs.size > 0 ? Array.from(audioCodecs).join(" / ") : null,
        audioBitrateKbps,
        videoCodec: videoCodecs.size > 0 ? Array.from(videoCodecs).join(" / ") : null,
        videoDecoder: videoDecoders.size > 0 ? Array.from(videoDecoders).join(" / ") : null,
        videoBitrateKbps,
        videoWidth: bestVideoWidth,
        videoHeight: bestVideoHeight,
        videoFps: bestVideoFps,
        videoFramesDropped: hasVideoDropStats ? totalVideoFramesDropped : null,
        videoFreezeCount: hasVideoDropStats ? totalVideoFreezeCount : null,
        hostname,
        state,
        quality,
        activePeers: peers.length
    };

    return { snapshot, nextCounters };
}

function NetLabIcon({ width = 14, height = 14, className }: { width?: number; height?: number; className?: string; }) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
            <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
            <circle cx="12" cy="12" r="2" />
            <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
            <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
        </svg>
    );
}

interface SparklineProps {
    samples: SamplePoint[];
    stroke: string;
    lang: EwogLanguage;
}

function PingSparkline({ samples, stroke, lang }: SparklineProps) {
    const validPings = samples
        .map(s => s.pingMs)
        .filter((v): v is number => v !== null && Number.isFinite(v));

    const minPing = validPings.length > 0 ? Math.min(...validPings) : null;
    const maxPing = validPings.length > 0 ? Math.max(...validPings) : null;
    const avgPing = validPings.length > 0
        ? Math.round(validPings.reduce((acc, v) => acc + v, 0) / validPings.length)
        : null;

    const padX = 4;
    const padY = 8;
    const plotW = SPARK_W - padX * 2;
    const plotH = SPARK_H - padY * 2;
    const scaleMax = Math.max(maxPing ?? 60, 40);
    const scaleMin = Math.max(0, Math.min(minPing ?? 0, scaleMax - 20));
    const range = Math.max(10, scaleMax - scaleMin);

    const coords: { x: number; y: number; loss: number; ts: number; }[] = [];
    const totalSlots = Math.max(samples.length - 1, 1);

    for (let i = 0; i < samples.length; i++) {
        const sample = samples[i];
        if (sample.pingMs === null) continue;
        const x = samples.length === 1
            ? padX + plotW
            : padX + (i / totalSlots) * plotW;
        const norm = (sample.pingMs - scaleMin) / range;
        const y = padY + plotH - Math.max(0, Math.min(1, norm)) * plotH;
        coords.push({ x, y, loss: sample.lossPct ?? 0, ts: sample.ts });
    }

    const linePoints = coords.map(pt => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
    const firstPt = coords.length > 0 ? coords[0] : null;
    const lastPt = coords.length > 0 ? coords[coords.length - 1] : null;
    const areaPoints = firstPt && lastPt && coords.length >= 2
        ? `${firstPt.x.toFixed(1)},${(padY + plotH).toFixed(1)} ${linePoints} ${lastPt.x.toFixed(1)},${(padY + plotH).toFixed(1)}`
        : "";

    return (
        <div className={cl("chart-card")}>
            <div className={cl("chart-head")}>
                <span className={cl("chart-title")}>
                    {t("RTT Ping (30s)", "RTT Ping (30 sn)", lang)}
                </span>
                <div className={cl("chart-stats")}>
                    <span>
                        {t("Min", "Min", lang)} <strong>{minPing !== null ? `${minPing}` : "—"}</strong>
                    </span>
                    <span>
                        {t("Avg", "Ort", lang)} <strong>{avgPing !== null ? `${avgPing}` : "—"}</strong>
                    </span>
                    <span>
                        {t("Max", "Maks", lang)} <strong>{maxPing !== null ? `${maxPing}` : "—"}</strong>
                    </span>
                </div>
            </div>
            <svg
                className={cl("sparkline")}
                viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={t("Live RTT ping graph", "Canlı RTT ping grafiği", lang)}
            >
                <defs>
                    <linearGradient id="vc-voicenetlab-spark-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
                        <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
                    </linearGradient>
                </defs>
                <line x1={padX} y1={padY} x2={SPARK_W - padX} y2={padY} stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" strokeWidth="1" />
                <line x1={padX} y1={padY + plotH / 2} x2={SPARK_W - padX} y2={padY + plotH / 2} stroke="rgba(255,255,255,0.07)" strokeDasharray="3 3" strokeWidth="1" />
                <line x1={padX} y1={padY + plotH} x2={SPARK_W - padX} y2={padY + plotH} stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
                {areaPoints ? (
                    <polygon points={areaPoints} fill="url(#vc-voicenetlab-spark-fill)" />
                ) : null}
                {coords.length >= 2 ? (
                    <polyline
                        points={linePoints}
                        fill="none"
                        stroke={stroke}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                ) : null}
                {coords.map(pt => (
                    pt.loss > 0 ? (
                        <line
                            key={pt.ts}
                            x1={pt.x}
                            y1={padY + plotH}
                            x2={pt.x}
                            y2={Math.max(padY, padY + plotH - Math.min(18, pt.loss * 2.5))}
                            stroke="#f87171"
                            strokeWidth="2.5"
                            strokeOpacity="0.75"
                        />
                    ) : null
                ))}
                {lastPt ? (
                    <circle cx={lastPt.x} cy={lastPt.y} r="3.4" fill={stroke} stroke="#161820" strokeWidth="1.5" />
                ) : null}
            </svg>
        </div>
    );
}

interface PopoverProps {
    anchorRect: DOMRect;
    channelId: string;
    guildId: string;
    onClose(): void;
}

const VoiceNetLabPopover = ErrorBoundary.wrap(({ anchorRect, channelId, guildId, onClose }: PopoverProps) => {
    const lang = useEwogLanguage();
    const popoverRef = useRef<HTMLDivElement>(null);
    const prevCountersRef = useRef<PrevCounters | null>(null);
    const [pos, setPos] = useState<{ top: number; left: number; }>(() => ({
        top: Math.round(anchorRect.bottom + 8),
        left: Math.max(
            VIEWPORT_MARGIN,
            Math.min(window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN, Math.round(anchorRect.right - POPOVER_WIDTH))
        )
    }));

    const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot>(() => ({
        pingMs: getStoreLivePing(),
        avgPingMs: getStoreAvgPing(),
        jitterMs: null,
        packetLossPct: null,
        packetsLostTotal: null,
        packetsReceivedTotal: null,
        audioCodec: null,
        audioBitrateKbps: null,
        videoCodec: null,
        videoDecoder: null,
        videoBitrateKbps: null,
        videoWidth: null,
        videoHeight: null,
        videoFps: null,
        videoFramesDropped: null,
        videoFreezeCount: null,
        hostname: RTCConnectionStore?.getHostname?.() ?? "",
        state: RTCConnectionStore?.getState?.() ?? "",
        quality: RTCConnectionStore?.getQuality?.() ?? "",
        activePeers: pruneClosedPeers().length
    }));

    const [samples, setSamples] = useState<SamplePoint[]>(() => {
        const seeded = readStorePings().slice(-(MAX_SAMPLES - 1));
        const now = Date.now();
        return seeded.map((ping, idx) => ({
            pingMs: ping,
            lossPct: null,
            ts: now - (seeded.length - idx) * POLL_INTERVAL_MS
        }));
    });

    const channelMeta = useMemo(() => {
        const channel = channelId ? ChannelStore?.getChannel?.(channelId) : undefined;
        const resolvedGuildId = channel?.guild_id ?? guildId;
        const guild = resolvedGuildId ? GuildStore?.getGuild?.(resolvedGuildId) : undefined;
        return {
            channelName: channel?.name ? `#${channel.name}` : t("Voice Call", "Sesli Arama", lang),
            guildName: guild?.name ?? t("Direct Call", "Doğrudan Arama", lang)
        };
    }, [channelId, guildId, lang]);

    useLayoutEffect(() => {
        const updatePos = () => {
            const width = popoverRef.current?.offsetWidth ?? POPOVER_WIDTH;
            const height = popoverRef.current?.offsetHeight ?? 420;
            const left = Math.max(
                VIEWPORT_MARGIN,
                Math.min(window.innerWidth - width - VIEWPORT_MARGIN, Math.round(anchorRect.right - width))
            );
            const top = Math.max(
                VIEWPORT_MARGIN,
                Math.min(window.innerHeight - height - VIEWPORT_MARGIN, Math.round(anchorRect.bottom + 8))
            );
            setPos({ top, left });
        };
        updatePos();
        window.addEventListener("resize", updatePos);
        return () => window.removeEventListener("resize", updatePos);
    }, [anchorRect]);

    useEffect(() => {
        const onPointerDown = (e: MouseEvent) => {
            const target = e.target as Node | null;
            if (popoverRef.current?.contains(target)) return;
            if (target instanceof Element && target.closest(`.${cl("pill")}`)) return;
            onClose();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        document.addEventListener("mousedown", onPointerDown, true);
        window.addEventListener("keydown", onKeyDown, true);
        return () => {
            document.removeEventListener("mousedown", onPointerDown, true);
            window.removeEventListener("keydown", onKeyDown, true);
        };
    }, [onClose]);

    useEffect(() => {
        let cancelled = false;
        let inFlight = false;
        prevCountersRef.current = null;

        const runSample = async () => {
            if (cancelled || inFlight) return;
            inFlight = true;
            try {
                const { snapshot: nextSnap, nextCounters } = await collectDiagnostics(prevCountersRef.current);
                if (cancelled) return;
                prevCountersRef.current = nextCounters;
                setSnapshot(nextSnap);
                setSamples(prev => {
                    const nextPoint: SamplePoint = {
                        pingMs: nextSnap.pingMs,
                        lossPct: nextSnap.packetLossPct,
                        ts: Date.now()
                    };
                    const merged = [...prev, nextPoint];
                    return merged.length > MAX_SAMPLES ? merged.slice(merged.length - MAX_SAMPLES) : merged;
                });
            } catch (err) {
                logger.debug("Diagnostic poll failed", err);
            } finally {
                inFlight = false;
            }
        };

        void runSample();
        const timerId = window.setInterval(() => {
            void runSample();
        }, POLL_INTERVAL_MS);

        return () => {
            cancelled = true;
            window.clearInterval(timerId);
        };
    }, [channelId]);

    const verdict = computeVerdict(snapshot.pingMs, snapshot.packetLossPct, lang);

    const pingValTone = snapshot.pingMs === null
        ? ""
        : snapshot.pingMs >= 180
            ? "tile-val-bad"
            : snapshot.pingMs >= 110
                ? "tile-val-warn"
                : "tile-val-good";

    const lossValTone = snapshot.packetLossPct === null
        ? ""
        : snapshot.packetLossPct >= 5
            ? "tile-val-bad"
            : snapshot.packetLossPct >= 2
                ? "tile-val-warn"
                : "tile-val-good";

    const jitterValTone = snapshot.jitterMs === null
        ? ""
        : snapshot.jitterMs >= 30
            ? "tile-val-bad"
            : snapshot.jitterMs >= 15
                ? "tile-val-warn"
                : "tile-val-good";

    const streamDisplay = snapshot.videoWidth !== null && snapshot.videoHeight !== null
        ? snapshot.videoFps !== null
            ? `${snapshot.videoWidth}×${snapshot.videoHeight} @ ${snapshot.videoFps} FPS`
            : `${snapshot.videoWidth}×${snapshot.videoHeight}`
        : snapshot.videoFps !== null
            ? `${snapshot.videoFps} FPS`
            : t("Idle", "Boşta", lang);

    function handleCopyReport() {
        const validPings = samples
            .map(s => s.pingMs)
            .filter((v): v is number => v !== null && Number.isFinite(v));
        const minP = validPings.length > 0 ? Math.min(...validPings) : null;
        const maxP = validPings.length > 0 ? Math.max(...validPings) : null;
        const avgP = validPings.length > 0
            ? Math.round(validPings.reduce((acc, v) => acc + v, 0) / validPings.length)
            : snapshot.avgPingMs;

        const lines = [
            `VoiceNetLab Diagnostic Report (${new Date().toISOString()})`,
            `Channel: ${channelMeta.guildName} > ${channelMeta.channelName}`,
            `Region / Host: ${snapshot.hostname || "N/A"}`,
            `State: ${snapshot.state || "N/A"} | Quality: ${snapshot.quality || "N/A"} | WebRTC Peers: ${snapshot.activePeers}`,
            `Verdict: ${verdict.label}`,
            `RTT Ping: ${snapshot.pingMs !== null ? `${snapshot.pingMs} ms` : "N/A"} (min ${minP ?? "-"} / avg ${avgP ?? "-"} / max ${maxP ?? "-"} ms)`,
            `Packet Loss: ${snapshot.packetLossPct !== null ? `${snapshot.packetLossPct.toFixed(2)}%` : "N/A"}`,
            `Jitter: ${snapshot.jitterMs !== null ? `${snapshot.jitterMs.toFixed(1)} ms` : "N/A"}`,
            `Audio: ${snapshot.audioCodec ?? "N/A"} @ ${formatBitrate(snapshot.audioBitrateKbps)}`,
            `Video: ${snapshot.videoCodec ?? "Idle"}${snapshot.videoDecoder ? ` (${snapshot.videoDecoder})` : ""} @ ${formatBitrate(snapshot.videoBitrateKbps)}`,
            `Stream: ${streamDisplay}${snapshot.videoFramesDropped !== null ? ` | Dropped: ${snapshot.videoFramesDropped} / Freezes: ${snapshot.videoFreezeCount ?? 0}` : ""}`
        ];

        void copyWithToast(
            lines.join("\n"),
            t("Diagnostic report copied to clipboard.", "Tanı raporu panoya kopyalandı.", lang)
        );
    }

    const style: CSSProperties = { top: `${pos.top}px`, left: `${pos.left}px` };

    return ReactDOM.createPortal(
        <div
            ref={popoverRef}
            className={cl("popover")}
            style={style}
            role="dialog"
            aria-label={t("VoiceNetLab Diagnostics", "VoiceNetLab Ağ Tanı Laboratuvarı", lang)}
        >
            <div className={cl("head")}>
                <div className={cl("head-info")}>
                    <div className={cl("title")}>{channelMeta.channelName}</div>
                    <div className={cl("sub")}>{channelMeta.guildName}</div>
                    {snapshot.hostname ? (
                        <div className={cl("host")} title={snapshot.hostname}>
                            {formatHostnameRegion(snapshot.hostname)}
                        </div>
                    ) : null}
                </div>
                <span className={cl("verdict", `verdict-${verdict.tone}`)}>
                    {verdict.label}
                </span>
            </div>

            <PingSparkline samples={samples} stroke={verdict.stroke} lang={lang} />

            <div className={cl("grid")}>
                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Ping (RTT)", "Ping (RTT)", lang)}</span>
                    <span className={classes(cl("tile-val"), pingValTone && cl(pingValTone))}>
                        {snapshot.pingMs !== null ? `${snapshot.pingMs} ms` : "—"}
                    </span>
                    <span className={cl("tile-sub")}>
                        {snapshot.avgPingMs !== null
                            ? t(`Avg ${snapshot.avgPingMs} ms`, `Ort ${snapshot.avgPingMs} ms`, lang)
                            : snapshot.state || t("Waiting", "Bekleniyor", lang)}
                    </span>
                </div>

                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Packet Loss", "Paket Kaybı", lang)}</span>
                    <span className={classes(cl("tile-val"), lossValTone && cl(lossValTone))}>
                        {snapshot.packetLossPct !== null ? `${snapshot.packetLossPct.toFixed(1)}%` : "—"}
                    </span>
                    <span className={cl("tile-sub")}>
                        {snapshot.packetsLostTotal !== null && snapshot.packetsReceivedTotal !== null
                            ? `${snapshot.packetsLostTotal} / ${snapshot.packetsReceivedTotal}`
                            : t("Inbound RTP", "Gelen RTP", lang)}
                    </span>
                </div>

                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Jitter", "Jitter", lang)}</span>
                    <span className={classes(cl("tile-val"), jitterValTone && cl(jitterValTone))}>
                        {snapshot.jitterMs !== null ? `${snapshot.jitterMs.toFixed(1)} ms` : "—"}
                    </span>
                    <span className={cl("tile-sub")}>
                        {t("RTP timing variance", "RTP gecikme sapması", lang)}
                    </span>
                </div>

                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Audio Codec & Bitrate", "Ses Kodeği ve Bit Hızı", lang)}</span>
                    <span className={cl("tile-val")}>
                        {snapshot.audioCodec ?? "—"}
                    </span>
                    <span className={cl("tile-sub")}>
                        {formatBitrate(snapshot.audioBitrateKbps)}
                    </span>
                </div>

                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Video Codec & Bitrate", "Video Kodeği ve Bit Hızı", lang)}</span>
                    <span className={cl("tile-val")} title={snapshot.videoDecoder ?? undefined}>
                        {snapshot.videoCodec ?? t("Idle", "Boşta", lang)}
                    </span>
                    <span className={cl("tile-sub")}>
                        {snapshot.videoBitrateKbps !== null && snapshot.videoBitrateKbps > 0
                            ? `${formatBitrate(snapshot.videoBitrateKbps)}${snapshot.videoDecoder ? ` • ${snapshot.videoDecoder}` : ""}`
                            : snapshot.videoDecoder ?? t("No active stream", "Aktif yayın yok", lang)}
                    </span>
                </div>

                <div className={cl("tile")}>
                    <span className={cl("tile-lbl")}>{t("Stream Res & FPS", "Yayın Çözünürlük & FPS", lang)}</span>
                    <span className={cl("tile-val")} title={streamDisplay}>
                        {streamDisplay}
                    </span>
                    <span className={cl("tile-sub")}>
                        {snapshot.videoFramesDropped !== null && (snapshot.videoFramesDropped > 0 || (snapshot.videoFreezeCount ?? 0) > 0)
                            ? t(
                                `Dropped ${snapshot.videoFramesDropped} • Freeze ${snapshot.videoFreezeCount ?? 0}`,
                                `Düşen ${snapshot.videoFramesDropped} • Donma ${snapshot.videoFreezeCount ?? 0}`,
                                lang
                            )
                            : snapshot.videoWidth !== null
                                ? t("Active video track", "Aktif video akışı", lang)
                                : t("Waiting for video", "Video bekleniyor", lang)}
                    </span>
                </div>
            </div>

            <div className={cl("foot")}>
                <span className={cl("foot-meta")}>
                    {snapshot.activePeers > 0
                        ? t(`WebRTC • ${snapshot.activePeers} peer(s)`, `WebRTC • ${snapshot.activePeers} bağlantı`, lang)
                        : t("RTC Store telemetry", "RTC Store telemetrisi", lang)}
                </span>
                <Button size="small" variant="secondary" onClick={handleCopyReport}>
                    {t("Copy Diagnostic Report", "Tanı Raporunu Kopyala", lang)}
                </Button>
            </div>
        </div>,
        document.body
    );
}, { noop: true });

function VoiceNetLabHeaderButtonInner() {
    const lang = useEwogLanguage();
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
    const btnRef = useRef<HTMLDivElement>(null);

    const voiceStores = useMemo(
        () => [RTCConnectionStore, SelectedChannelStore, ChannelStore, GuildStore].filter(Boolean),
        []
    );

    const voiceKey = useStateFromStores(
        voiceStores,
        () => {
            const connected = Boolean(RTCConnectionStore?.isConnected?.());
            const channelId = RTCConnectionStore?.getChannelId?.() ?? SelectedChannelStore?.getVoiceChannelId?.() ?? "";
            if (!connected && !channelId) return "";
            const ping = getStoreLivePing();
            const quality = RTCConnectionStore?.getQuality?.() ?? "";
            const guildId = RTCConnectionStore?.getGuildId?.() ?? "";
            return `${channelId}|${guildId}|${ping ?? -1}|${quality}`;
        },
        []
    );

    const parsed = useMemo(() => {
        if (!voiceKey) return null;
        const [channelId, guildId, pingStr, qualityRaw] = voiceKey.split("|");
        const pingNum = Number(pingStr);
        const pingMs = Number.isFinite(pingNum) && pingNum >= 0 ? pingNum : null;
        const quality = toQuality(qualityRaw ?? "");
        return { channelId, guildId, pingMs, quality };
    }, [voiceKey]);

    useEffect(() => {
        if (!parsed) setOpen(false);
    }, [parsed]);

    if (!parsed) return null;

    const pillTone = getPillTone(parsed.pingMs, parsed.quality);

    function handleToggle(e: ReactMouseEvent<HTMLDivElement>) {
        e.preventDefault();
        e.stopPropagation();
        if (open) {
            setOpen(false);
            return;
        }
        const rect = btnRef.current?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect();
        setAnchorRect(rect);
        setOpen(true);
    }

    return (
        <>
            <Tooltip
                text={t(
                    "VoiceNetLab — Open live WebRTC voice & stream diagnostics",
                    "VoiceNetLab — Canlı WebRTC ses ve yayın tanı panelini aç",
                    lang
                )}
            >
                {tooltipProps => (
                    <div
                        {...tooltipProps}
                        ref={btnRef}
                        role="button"
                        tabIndex={0}
                        className={classes(cl("pill"), pillTone !== "good" && cl(`pill-${pillTone}`))}
                        onClick={handleToggle}
                        onKeyDown={e => {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                const rect = btnRef.current?.getBoundingClientRect();
                                if (rect) {
                                    setAnchorRect(rect);
                                    setOpen(prev => !prev);
                                }
                            }
                        }}
                    >
                        <span className={cl("dot")} />
                        <NetLabIcon width={13} height={13} className={cl("pill-icon")} />
                        <span className={cl("pill-ping")}>
                            {parsed.pingMs !== null ? `${parsed.pingMs} ms` : "…"}
                        </span>
                    </div>
                )}
            </Tooltip>
            {open && anchorRect ? (
                <VoiceNetLabPopover
                    key={parsed.channelId}
                    anchorRect={anchorRect}
                    channelId={parsed.channelId}
                    guildId={parsed.guildId}
                    onClose={() => setOpen(false)}
                />
            ) : null}
        </>
    );
}

const VoiceNetLabHeaderButton = ErrorBoundary.wrap(VoiceNetLabHeaderButtonInner, { noop: true });

export default definePlugin({
    name: "VoiceNetLab",
    description: "Real-time WebRTC voice & stream diagnostics lab with live RTT ping sparkline, packet loss, jitter, bitrate, active codecs, FPS, and connection quality verdict.",
    tags: ["Voice", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,

    headerBarButton: {
        icon: NetLabIcon,
        render: () => <VoiceNetLabHeaderButton />,
        priority: 5
    },

    start() {
        installPeerInterceptor();
    },

    stop() {
        uninstallPeerInterceptor();
    }
});
