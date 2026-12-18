import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { setNotificationPreviewsHidden } from "@api/Notifications";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { EyeSlashIcon } from "@components/Icons";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin, { OptionType } from "@utils/types";
import { createRoot, FluxDispatcher, zustandCreate } from "@webpack/common";
import type { Root } from "react-dom/client";

const ACTIVE = "vc-eyayin-active";
const useBroadcast = proxyLazy(() => zustandCreate(() => ({ active: false })));
export const isBroadcastActive = () => useBroadcast.getState().active;
export const useBroadcastActive = () => useBroadcast(state => state.active);

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function syncBlurAttributes() {
    const el = document.documentElement;
    if (!useBroadcast.getState().active) {
        el.style.removeProperty("--vc-eyayin-blur");
        el.removeAttribute("data-eyayin-blur-messages");
        el.removeAttribute("data-eyayin-blur-servers");
        el.removeAttribute("data-eyayin-hover-unblur");
        return;
    }

    const { blurAmount, blurMessages, blurServers, unblurOnHover } = settings.store;
    el.style.setProperty("--vc-eyayin-blur", `${blurAmount}px`);
    el.setAttribute("data-eyayin-blur-messages", String(blurMessages));
    el.setAttribute("data-eyayin-blur-servers", String(blurServers));
    el.setAttribute("data-eyayin-hover-unblur", String(unblurOnHover));
}

const settings = definePluginSettings({
    blurAmount: {
        type: OptionType.SLIDER,
        description: "Blur intensity in pixels applied to sensitive areas while Stream Privacy is active.",
        markers: [4, 6, 8, 10, 12, 16, 20],
        default: 10,
        stickToMarkers: false,
        onChange: syncBlurAttributes
    },
    blurMessages: {
        type: OptionType.BOOLEAN,
        description: "Blur chat message contents, embeds, attachments, and replies.",
        default: true,
        onChange: syncBlurAttributes
    },
    blurServers: {
        type: OptionType.BOOLEAN,
        description: "Blur server list/dock icons, server titles, and channel names.",
        default: true,
        onChange: syncBlurAttributes
    },
    unblurOnHover: {
        type: OptionType.BOOLEAN,
        description: "Temporarily unblur an item while hovering your mouse over it (leave off to avoid accidental leaks on stream).",
        default: false,
        onChange: syncBlurAttributes
    }
});

function BroadcastIndicator() {
    const lang = useEwogLanguage();
    return (
        <div className="vc-eyayin-status">
            <span role="status">{t("Stream privacy (Blur) active", "Yayın gizliliği (Blur) açık", lang)}</span>
            <Button size="small" variant="secondary" onClick={() => setBroadcast(false)}>
                {t("Disable", "Kapat", lang)}
            </Button>
        </div>
    );
}

function setBroadcast(active: boolean) {
    if (useBroadcast.getState().active === active) return;

    useBroadcast.setState({ active });
    setNotificationPreviewsHidden(active);
    if (active) {
        document.documentElement.classList.add(ACTIVE);
        syncBlurAttributes();
        container = document.createElement("div");
        container.className = "vc-eyayin-ui";
        document.body.append(container);
        root = createRoot(container);
        root.render(<BroadcastIndicator />);
    } else {
        document.documentElement.classList.remove(ACTIVE);
        syncBlurAttributes();
        root?.unmount();
        container?.remove();
        root = undefined;
        container = undefined;
    }
}

export function toggleStreamPrivacy() {
    setBroadcast(!useBroadcast.getState().active);
}

function toggle() {
    toggleStreamPrivacy();
}

function keyboard(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey ||
        !event.altKey || !event.shiftKey || event.code !== "KeyY") return;
    event.preventDefault();
    toggle();
}

function suppressPreview(action: { type: string; }) {
    return useBroadcast.getState().active && action.type === "NOTIFICATION_CREATE";
}

function BroadcastButton() {
    const lang = useEwogLanguage();
    const active = useBroadcastActive();
    const tooltip = active
        ? t("Disable Stream Privacy", "Yayın için temiz görünümü kapat", lang)
        : t("Enable Stream Privacy", "Yayın için temiz görünümü aç", lang);
    return <HeaderBarButton icon={EyeSlashIcon} tooltip={tooltip} aria-label={tooltip} selected={active} onClick={toggle} />;
}

export default definePlugin({
    name: "StreamPrivacy",
    description: "Blur direct messages, usernames, avatars, voice channels, and hide notification previews while screen sharing.",
    authors: [EwogDevs.OWog],
    tags: ["Privacy", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: { icon: EyeSlashIcon, render: () => <BroadcastButton /> },
    toolboxActions: { "Toggle Stream Privacy": toggle },

    start() {
        window.addEventListener("keydown", keyboard);
        FluxDispatcher.addInterceptor(suppressPreview);
    },

    stop() {
        setBroadcast(false);
        window.removeEventListener("keydown", keyboard);
        const interceptors = FluxDispatcher._interceptors;
        const index = interceptors?.indexOf(suppressPreview) ?? -1;
        if (index !== -1) interceptors.splice(index, 1);
    }
});
