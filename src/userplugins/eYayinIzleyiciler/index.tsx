import "./style.css";

import { addSurfacePropsProvider } from "@api/SurfaceClasses";
import ErrorBoundary from "@components/ErrorBoundary";
import type { User } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { openUserProfile } from "@utils/discord";
import definePlugin from "@utils/types";
import { ApplicationStreamingStore, createRoot, Tooltip, useLayoutEffect, useMemo, UserStore, useStateFromStores } from "@webpack/common";
import type { Root } from "react-dom/client";

const cl = classNameFactory("vc-eyayinizle-");
const MAX_AVATARS = 7;

let mountEl: HTMLDivElement | undefined;
let root: Root | undefined;
let cleanupSurface: (() => void) | undefined;

const StreamViewersBar = ErrorBoundary.wrap(() => {
    // Return primitive key (null when not streaming, comma-joined viewer IDs when streaming)
    const viewerKey = useStateFromStores([ApplicationStreamingStore], () => {
        const stream = ApplicationStreamingStore.getCurrentUserActiveStream();
        if (!stream) return null;
        const me = UserStore.getCurrentUser()?.id;
        return ApplicationStreamingStore.getViewerIds(stream)
            .filter(id => id !== me)
            .join(",");
    });

    const active = viewerKey !== null;

    // Stamp host attribute directly so EUyeUi can stack above without expensive :has() CSS selectors
    useLayoutEffect(() => {
        const host = mountEl?.parentElement;
        if (!host) return;
        if (active) host.dataset.eyayinizleActive = "true";
        else delete host.dataset.eyayinizleActive;
        return () => {
            delete host.dataset.eyayinizleActive;
        };
    }, [active]);

    const { count, users } = useMemo(() => {
        if (!viewerKey) return { count: 0, users: [] as User[] };
        const ids = viewerKey.split(",");
        const resolved = ids
            .map(id => UserStore.getUser(id))
            .filter((u): u is User => Boolean(u));
        return { count: ids.length, users: resolved };
    }, [viewerKey]);

    if (!active) return null;

    const shown = users.slice(0, MAX_AVATARS);
    const overflow = Math.max(0, count - shown.length);
    const overflowNames = users.slice(MAX_AVATARS).map(u => u.globalName ?? u.username).join(", ");

    return (
        <div className={cl("bar")} role="status" aria-label={`Yayını ${count} kişi izliyor`}>
            <span className={cl("live")} aria-hidden="true" />
            <span className={cl("count", { empty: count === 0 })}>
                {count > 0 ? `${count} izleyici` : "Henüz izleyen yok"}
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
                        <Tooltip text={overflowNames || `+${overflow} diğer izleyici`}>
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
    name: "EYayinIzleyiciler",
    description: "Ekran paylaşırken sol alttaki profilinin hemen üstünde kaç kişinin izlediğini ve izleyicilerin küçük profil fotoğraflarını gösterir.",
    tags: ["Voice", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["SurfaceClassesAPI"],
    enabledByDefault: true,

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
