import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { setNotificationPreviewsHidden } from "@api/Notifications";
import { Button } from "@components/Button";
import { EyeSlashIcon } from "@components/Icons";
import { isHiddenGuild } from "@userplugins/privacyLock/state";
import { EwogDevs } from "@utils/constants";
import { proxyLazy } from "@utils/lazy";
import definePlugin from "@utils/types";
import { createRoot, FluxDispatcher, GuildStore, NavigationRouter, SelectedGuildStore, useState, zustandCreate } from "@webpack/common";
import type { Root } from "react-dom/client";

const ACTIVE = "vc-eyayin-active";
const PRIVATE = "vc-eyayin-private";
const useBroadcast = proxyLazy(() => zustandCreate(() => ({ active: false })));
export const isBroadcastActive = () => useBroadcast.getState().active;
export const useBroadcastActive = () => useBroadcast(state => state.active);
let container: HTMLDivElement | undefined;
let root: Root | undefined;
let lastChannel: string | undefined;
let routeFrame = 0;

function serverChat(path: string) {
    return /^\/channels\/\d{1,20}\/\d{1,20}(?:\/\d{1,20})?\/?$/.test(path);
}

function BroadcastIndicator({ channel }: { channel?: string; }) {
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
    const [choosing, setChoosing] = useState(false);
    const guilds = choosing ? Object.values(GuildStore.getGuilds()).filter(guild => !isHiddenGuild(guild.id)).sort((a, b) => a.name.localeCompare(b.name, locale)) : [];
    return <>
        <div className="vc-eyayin-status">
            <span role="status">{t("Stream privacy active", "Yayın görünümü açık", lang)}</span>
            <Button size="small" variant="secondary" onClick={() => setBroadcast(false)}>{t("Disable", "Kapat", lang)}</Button>
        </div>
        <div className="vc-eyayin-curtain" role="region" aria-label={t("Stream privacy", "Yayın görünümü", lang)}>
            <div className="vc-eyayin-card">
                <EyeSlashIcon width={28} height={28} />
                <strong>{t("This screen is hidden while streaming", "Bu ekran yayında gizli", lang)}</strong>
                <p>{t("Only server chats are shown in clean stream view.", "Temiz görünümde sunucu sohbetleri gösterilir.", lang)}</p>
                <div className="vc-eyayin-actions">
                    {channel && <Button onClick={() => {
                        if (!isHiddenGuild(channel.split("/")[2])) NavigationRouter.transitionTo(channel);
                    }}>{t("Return to last server channel", "Son sunucu kanalına dön", lang)}</Button>}
                    <Button variant="secondary" onClick={() => setChoosing(value => !value)}>{t("Select server", "Sunucu seç", lang)}</Button>
                    <Button variant="secondary" onClick={() => setBroadcast(false)}>{t("Exit stream privacy", "Temiz görünümü kapat", lang)}</Button>
                </div>
                {choosing && <select aria-label={t("Select server", "Sunucu seç", lang)} value="" onChange={event => {
                    const id = event.target.value;
                    if (!id || isHiddenGuild(id)) return;
                    setChoosing(false);
                    NavigationRouter.transitionToGuild(id);
                }}>
                    <option value="">{guilds.length ? t("Select server", "Sunucu seç", lang) : t("No available servers", "Açılabilir sunucu yok", lang)}</option>
                    {guilds.map(guild => <option key={guild.id} value={guild.id}>{guild.name}</option>)}
                </select>}
            </div>
        </div>
    </>;
}

function syncRoute() {
    const path = window.location.pathname;
    const guildId = path.split("/")[2];
    const visible = serverChat(path) && guildId === SelectedGuildStore.getGuildId() && !isHiddenGuild(guildId);
    if (visible) lastChannel = path.split("/").slice(0, 4).join("/");
    if (!useBroadcast.getState().active) return;
    document.documentElement.classList.toggle(PRIVATE, !visible);
    const channel = lastChannel && !isHiddenGuild(lastChannel.split("/")[2]) ? lastChannel : undefined;
    root?.render(<BroadcastIndicator channel={channel} />);
}

function routePending(event: NavigateEvent) {
    if (!useBroadcast.getState().active) return;
    const { origin, pathname } = new URL(event.destination.url);
    if (origin !== window.location.origin || !serverChat(pathname)) {
        document.documentElement.classList.add(PRIVATE);
    }
}

function routeAfterSelect() {
    if (!useBroadcast.getState().active) {
        syncRoute();
        return;
    }
    cancelAnimationFrame(routeFrame);
    routeFrame = requestAnimationFrame(syncRoute);
}

function setBroadcast(active: boolean) {
    if (useBroadcast.getState().active === active) return;

    useBroadcast.setState({ active });
    setNotificationPreviewsHidden(active);
    if (active) {
        document.documentElement.classList.add(PRIVATE, ACTIVE);
        container = document.createElement("div");
        container.className = "vc-eyayin-ui";
        document.body.append(container);
        root = createRoot(container);
        syncRoute();
    } else {
        document.documentElement.classList.remove(ACTIVE, PRIVATE);
        cancelAnimationFrame(routeFrame);
        root?.unmount();
        container?.remove();
        root = undefined;
        container = undefined;
    }
}

function toggle() {
    setBroadcast(!useBroadcast.getState().active);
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
    description: "Hide direct messages, usernames, avatars, and notification previews while screen sharing.",
    authors: [EwogDevs.OWog],
    tags: ["Privacy", "Utility"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,

    headerBarButton: { icon: EyeSlashIcon, render: () => <BroadcastButton /> },
    toolboxActions: { "Toggle Stream Privacy": toggle },
    flux: {
        CHANNEL_SELECT({ guildId }: { guildId?: string | null; }) {
            if (useBroadcast.getState().active && (!guildId || guildId === "@me")) document.documentElement.classList.add(PRIVATE);
            routeAfterSelect();
        }
    },

    start() {
        syncRoute();
        window.addEventListener("keydown", keyboard);
        window.addEventListener("popstate", syncRoute);
        window.navigation?.addEventListener("navigate", routePending);
        window.navigation?.addEventListener("currententrychange", syncRoute);
        FluxDispatcher.addInterceptor(suppressPreview);
    },

    stop() {
        setBroadcast(false);
        window.removeEventListener("keydown", keyboard);
        window.removeEventListener("popstate", syncRoute);
        window.navigation?.removeEventListener("navigate", routePending);
        window.navigation?.removeEventListener("currententrychange", syncRoute);
        const interceptors = FluxDispatcher._interceptors;
        const index = interceptors?.indexOf(suppressPreview) ?? -1;
        if (index !== -1) interceptors.splice(index, 1);
        lastChannel = undefined;
    }
});
