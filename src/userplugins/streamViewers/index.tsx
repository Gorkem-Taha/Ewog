import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { addSurfacePropsProvider } from "@api/SurfaceClasses";
import ErrorBoundary from "@components/ErrorBoundary";
import type { User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import definePlugin, { OptionType } from "@utils/types";
import {
    ApplicationStreamingStore,
    createRoot,
    Tooltip,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    UserStore,
    UserUtils,
    useStateFromStores
} from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-eyayinizle-");

const GO_LIVE_CLASS_RE = /activityPanel|stream|goLive/i;
const GO_LIVE_TEXT_RE = /go\s*live|\b(?:1440p|1080p|720p|480p|source)\b|\bfps\b/i;
const VOICE_CONN_CLASS_RE = /connection|rtcConnection/i;
const DISCONNECT_LABEL_RE = /disconnect|bağlantıyı kes/i;

const settings = definePluginSettings({
    showWhenEmpty: {
        type: OptionType.BOOLEAN,
        description: "Show the 'No viewers yet' bar even when nobody is watching your stream.",
        default: true
    },
    maxAvatars: {
        type: OptionType.SELECT,
        description: "Maximum number of viewer avatars displayed at once.",
        options: [
            { label: "4 avatars", value: 4 },
            { label: "7 avatars (Default)", value: 7, default: true },
            { label: "10 avatars", value: 10 }
        ]
    }
});

const VIEWER_SETTING_KEYS: ["showWhenEmpty", "maxAvatars"] = ["showWhenEmpty", "maxAvatars"];

interface ViewerEntry {
    id: string;
    user: User | undefined;
}

let hostEl: HTMLElement | undefined;
let hostObserver: MutationObserver | undefined;
let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
let cleanupSurface: (() => void) | undefined;

function hasMatchingClass(rootEl: Element, re: RegExp, maxDepth: number): boolean {
    if (typeof rootEl.className === "string" && re.test(rootEl.className)) return true;
    if (maxDepth <= 0) return false;
    for (const child of rootEl.children) {
        if (hasMatchingClass(child, re, maxDepth - 1)) return true;
    }
    return false;
}

function isGoLiveElement(el: Element): boolean {
    if (hasMatchingClass(el, GO_LIVE_CLASS_RE, 2)) return true;
    return GO_LIVE_TEXT_RE.test(el.textContent ?? "");
}

function isVoiceConnectionElement(el: Element): boolean {
    if (hasMatchingClass(el, VOICE_CONN_CLASS_RE, 3)) return true;
    for (const btn of el.querySelectorAll("button[aria-label]")) {
        const label = btn.getAttribute("aria-label");
        if (label && DISCONNECT_LABEL_RE.test(label)) return true;
    }
    return false;
}

function getDiscordChildren(parent: Element): HTMLElement[] {
    const result: HTMLElement[] = [];
    for (const child of parent.children) {
        if (child instanceof HTMLElement && child !== mountEl && !child.className.startsWith("vc-")) {
            result.push(child);
        }
    }
    return result;
}

function findGoLiveAnchor(host: HTMLElement): HTMLElement | null {
    const children = getDiscordChildren(host);

    for (const child of children) {
        const inner = getDiscordChildren(child);
        if (inner.length < 2) continue;
        const innerVoiceIdx = inner.findIndex(isVoiceConnectionElement);
        if (innerVoiceIdx > 0) {
            const nestedGoLive = inner.slice(0, innerVoiceIdx).find(isGoLiveElement);
            if (nestedGoLive) return nestedGoLive;
        }
    }

    const directGoLive = children.find(el => isGoLiveElement(el) && !isVoiceConnectionElement(el));
    if (directGoLive) return directGoLive;

    const voiceIdx = children.findIndex(isVoiceConnectionElement);
    if (voiceIdx > 0) return children[voiceIdx - 1];

    const anyGoLive = children.find(isGoLiveElement);
    if (anyGoLive) return anyGoLive;

    if (children.length >= 2) return children[0];
    return null;
}

function positionMount(host: HTMLElement) {
    if (!mountEl) return;

    const isStreaming = Boolean(ApplicationStreamingStore?.getCurrentUserActiveStream());
    if (!isStreaming) {
        if (mountEl.parentElement !== host) {
            host.append(mountEl);
        }
        return;
    }

    const goLiveEl = findGoLiveAnchor(host);
    if (goLiveEl) {
        if (mountEl.previousElementSibling !== goLiveEl) {
            goLiveEl.after(mountEl);
        }
        return;
    }

    if (mountEl.parentElement !== host) {
        host.append(mountEl);
    }
}

function repositionHostMount() {
    if (hostEl) positionMount(hostEl);
}

const StreamViewersBar = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const { showWhenEmpty, maxAvatars } = settings.use(VIEWER_SETTING_KEYS);
    const limit = Number(maxAvatars) || 7;
    const requestedIdsRef = useRef(new Set<string>());

    const stores = useMemo(
        () => [ApplicationStreamingStore, UserStore].filter(Boolean),
        []
    );

    // Return a primitive string key so useStateFromStores never allocates objects/arrays on each tick
    const viewerKey = useStateFromStores(stores, () => {
        const stream = ApplicationStreamingStore?.getCurrentUserActiveStream();
        if (!stream) return null;
        const me = UserStore?.getCurrentUser()?.id;
        return ApplicationStreamingStore.getViewerIds(stream)
            .filter(id => id !== me)
            .map(id => {
                const user = UserStore?.getUser(id);
                if (!user) return `${id}:0`;
                const name = encodeURIComponent(user.globalName ?? user.username);
                return `${id}:1:${user.avatar ?? ""}:${name}`;
            })
            .join(",");
    });

    const viewers = useMemo<ViewerEntry[]>(() => {
        if (!viewerKey) return [];
        return viewerKey.split(",").map(entry => {
            const [id] = entry.split(":");
            return { id, user: UserStore?.getUser(id) };
        });
    }, [viewerKey]);

    useEffect(() => {
        for (const viewer of viewers) {
            if (viewer.user || requestedIdsRef.current.has(viewer.id)) continue;
            requestedIdsRef.current.add(viewer.id);
            void UserUtils.getUser(viewer.id).catch(() => null);
        }
    }, [viewers]);

    const isStreaming = viewerKey !== null;
    const count = viewers.length;
    const active = isStreaming && (showWhenEmpty || count > 0);

    useLayoutEffect(() => {
        repositionHostMount();
        if (!isStreaming) return;
        const frameId = requestAnimationFrame(repositionHostMount);
        return () => cancelAnimationFrame(frameId);
    }, [isStreaming, active]);

    if (!active) return null;

    const shown = viewers.slice(0, limit);
    const overflow = Math.max(0, count - shown.length);
    const overflowNames = viewers
        .slice(limit)
        .map(v => v.user ? (v.user.globalName ?? v.user.username) : v.id)
        .join(", ");

    const ariaStatus = count === 1
        ? t("1 person is watching your stream", "Yayını 1 kişi izliyor", lang)
        : t(`${count} people are watching your stream`, `Yayını ${count} kişi izliyor`, lang);
    const countTooltip = count === 1
        ? t("1 viewer", "1 izleyici", lang)
        : t(`${count} viewers`, `${count} izleyici`, lang);
    const emptyLabel = t("No viewers yet", "Henüz izleyen yok", lang);
    const loadingLabel = t("Loading viewer...", "İzleyici yükleniyor...", lang);
    const overflowFallback = overflow === 1
        ? t("+1 other viewer", "+1 diğer izleyici", lang)
        : t(`+${overflow} other viewers`, `+${overflow} diğer izleyici`, lang);

    return (
        <div className={cl("bar")} role="status" aria-label={ariaStatus}>
            <div className={cl("meta")}>
                <span className={cl("live")} aria-hidden="true" />
                {count > 0 ? (
                    <Tooltip text={countTooltip}>
                        {tooltipProps => (
                            <span {...tooltipProps} className={cl("count")}>
                                {count}
                            </span>
                        )}
                    </Tooltip>
                ) : (
                    <span className={cl("count", { empty: true })}>
                        {emptyLabel}
                    </span>
                )}
            </div>
            {shown.length > 0 ? (
                <div className={cl("avatars")}>
                    {shown.map(({ id, user }) => {
                        const label = user
                            ? (user.globalName ? `${user.globalName} (@${user.username})` : `@${user.username}`)
                            : loadingLabel;
                        return (
                            <Tooltip key={id} text={label}>
                                {tooltipProps => (
                                    <button
                                        {...tooltipProps}
                                        type="button"
                                        className={cl("avatar-btn")}
                                        aria-label={label}
                                        onClick={() => openUserProfile(id)}
                                    >
                                        {user ? (
                                            <img
                                                className={cl("avatar")}
                                                src={user.getAvatarURL(undefined, 64, true)}
                                                alt=""
                                                draggable={false}
                                            />
                                        ) : (
                                            <span className={cl("avatar-fallback")} aria-hidden="true">?</span>
                                        )}
                                    </button>
                                )}
                            </Tooltip>
                        );
                    })}
                    {overflow > 0 ? (
                        <Tooltip text={overflowNames || overflowFallback}>
                            {tooltipProps => (
                                <span {...tooltipProps} className={cl("more")}>+{overflow}</span>
                            )}
                        </Tooltip>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}, { noop: true });

function attachHost(el: HTMLElement | null) {
    if (!el) {
        hostObserver?.disconnect();
        hostObserver = undefined;
        hostEl = undefined;
        return;
    }

    if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "vc-eyayinizle-root";
        root = createRoot(mountEl);
        root.render(<StreamViewersBar />);
    }

    if (hostEl !== el) {
        hostObserver?.disconnect();
        hostEl = el;
        hostObserver = new MutationObserver(() => positionMount(el));
        hostObserver.observe(el, { childList: true });
    }

    positionMount(el);
}

export default definePlugin({
    name: "StreamViewers",
    description: "Shows your live stream viewer count and clickable circular viewer avatars directly below the Go Live panel while sharing your screen.",
    tags: ["Voice", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,
    settings,

    start() {
        cleanupSurface = addSurfacePropsProvider("userArea", () => ({
            ref: attachHost,
            "data-eyayinizle-host": "true"
        }));
    },

    stop() {
        cleanupSurface?.();
        cleanupSurface = undefined;
        hostObserver?.disconnect();
        hostObserver = undefined;
        hostEl = undefined;
        root?.unmount();
        mountEl?.remove();
        root = undefined;
        mountEl = undefined;
    }
});
