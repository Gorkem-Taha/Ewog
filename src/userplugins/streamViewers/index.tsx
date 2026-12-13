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
import { ApplicationStreamingStore, createRoot, Tooltip, useLayoutEffect, useMemo, UserStore, useStateFromStores } from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-eyayinizle-");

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

let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
let cleanupSurface: (() => void) | undefined;

const StreamViewersBar = ErrorBoundary.wrap(() => {
    const lang = useEwogLanguage();
    const { showWhenEmpty, maxAvatars } = settings.use(VIEWER_SETTING_KEYS);
    const limit = Number(maxAvatars) || 7;
    // Return primitive key (null when not streaming, comma-joined viewer IDs when streaming)
    const viewerKey = useStateFromStores([ApplicationStreamingStore], () => {
        const stream = ApplicationStreamingStore.getCurrentUserActiveStream();
        if (!stream) return null;
        const me = UserStore.getCurrentUser()?.id;
        return ApplicationStreamingStore.getViewerIds(stream)
            .filter(id => id !== me)
            .join(",");
    });

    const { count, users } = useMemo(() => {
        if (!viewerKey) return { count: 0, users: [] as User[] };
        const ids = viewerKey.split(",");
        const resolved = ids
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u));
        return { count: ids.length, users: resolved };
    }, [viewerKey]);

    const active = viewerKey !== null && (showWhenEmpty || count > 0);

    // Stamp host attribute directly so sibling overlays can stack above without expensive :has() CSS selectors
    useLayoutEffect(() => {
        const host = mountEl?.parentElement;
        if (!host) return;
        if (active) host.dataset.eyayinizleActive = "true";
        else delete host.dataset.eyayinizleActive;
        return () => {
            delete host.dataset.eyayinizleActive;
        };
    }, [active]);

    if (!active) return null;

    const shown = users.slice(0, limit);
    const overflow = Math.max(0, count - shown.length);
    const overflowNames = users.slice(limit).map(u => u.globalName ?? u.username).join(", ");

    const ariaStatus = count === 1
        ? t("1 person is watching your stream", "Yayını 1 kişi izliyor", lang)
        : t(`${count} people are watching your stream`, `Yayını ${count} kişi izliyor`, lang);
    const countLabel = count > 0
        ? (count === 1 ? t("1 viewer", "1 izleyici", lang) : t(`${count} viewers`, `${count} izleyici`, lang))
        : t("No viewers yet", "Henüz izleyen yok", lang);
    const overflowFallback = overflow === 1
        ? t("+1 other viewer", "+1 diğer izleyici", lang)
        : t(`+${overflow} other viewers`, `+${overflow} diğer izleyici`, lang);

    return (
        <div className={cl("bar")} role="status" aria-label={ariaStatus}>
            <span className={cl("live")} aria-hidden="true" />
            <span className={cl("count", { empty: count === 0 })}>
                {countLabel}
            </span>
            {shown.length > 0 ? (
                <div className={cl("avatars")}>
                    {shown.map(user => {
                        const label = user.globalName ? `${user.globalName} (@${user.username})` : `@${user.username}`;
                        return (
                            <Tooltip key={user.id} text={label}>
                                {tooltipProps => (
                                    <button
                                        {...tooltipProps}
                                        type="button"
                                        className={cl("avatar-btn")}
                                        aria-label={label}
                                        onClick={() => openUserProfile(user.id)}
                                    >
                                        <img
                                            className={cl("avatar")}
                                            src={user.getAvatarURL(undefined, 48, false)}
                                            alt=""
                                            draggable={false}
                                        />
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
    if (!el) return;

    if (!mountEl) {
        mountEl = document.createElement("div");
        mountEl.className = "vc-eyayinizle-root";
        root = createRoot(mountEl);
        root.render(<StreamViewersBar />);
    }

    if (mountEl.parentElement !== el) {
        el.append(mountEl);
    }
}

export default definePlugin({
    name: "StreamViewers",
    description: "Shows your live stream viewer count and clickable viewer avatars right above your profile bar while sharing your screen.",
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
        if (mountEl?.parentElement) delete mountEl.parentElement.dataset.eyayinizleActive;
        root?.unmount();
        mountEl?.remove();
        root = undefined;
        mountEl = undefined;
    }
});
