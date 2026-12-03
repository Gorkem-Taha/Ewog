import "./style.css";

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { type RelationKind, relationOf, relationshipColorsEnabled, useRelationHostRef } from "@userplugins/eKullaniciAdi";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { useFixedTimer } from "@utils/react";
import definePlugin, { OptionType } from "@utils/types";
import { RelationshipStore, UserStore, useStateFromStores, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-evoicetime-");

const settings = definePluginSettings({
    showSelf: {
        type: OptionType.BOOLEAN,
        description: "Kendi ses süreni de göster.",
        default: true
    }
});

const SETTING_KEYS: ["showSelf"] = ["showSelf"];

function formatDuration(ms: number) {
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 1) return "<1 dk";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours === 0) return `${minutes} dk`;
    return rest ? `${hours} sa ${rest} dk` : `${hours} sa`;
}

function VoiceTimePill({ connectedAt, rel }: { connectedAt: number; rel: RelationKind | undefined; }) {
    const hostRef = useRelationHostRef(rel);
    useFixedTimer({ interval: 30_000 });

    return (
        <span ref={hostRef} className={cl("time")}>
            {formatDuration(Date.now() - connectedAt * 1000)}
        </span>
    );
}

const VoiceTime = ErrorBoundary.wrap(({ userId }: { userId: string; }) => {
    const { showSelf } = settings.use(SETTING_KEYS);
    const connectedAt = useStateFromStores(
        [VoiceStateStore],
        () => VoiceStateStore.getVoiceStateForUser(userId)?.connectedAt,
        [userId]
    );
    const rel = useStateFromStores(
        [RelationshipStore, UserStore],
        () => (isPluginEnabled("EKullaniciAdi") && relationshipColorsEnabled() ? relationOf(userId) : undefined),
        [userId]
    );
    const markerRef = useRelationHostRef(rel);

    const isSelf = userId === UserStore.getCurrentUser()?.id;
    const showPill = connectedAt != null && (showSelf || !isSelf);

    if (showPill) {
        return <VoiceTimePill connectedAt={connectedAt} rel={rel} />;
    }

    return rel ? <span ref={markerRef} className={cl("marker")} aria-hidden="true" /> : null;
}, { noop: true });

export default definePlugin({
    name: "EVoiceTime",
    description: "Sesli kanaldaki herkesin ismi yanında ne kadar süredir seste olduğunu gösterir.",
    tags: ["Voice"],
    authors: [EwogDevs.OWog],
    settings,

    patches: [
        {
            find: "VOICE_PANEL}}",
            replacement: {
                match: /getName\((\i)\),\i\?.{0,100}?#{intl::GUEST_NAME_SUFFIX}\)\]\}\):""/,
                replace: "$&,$self.renderTime($1.id)"
            }
        }
    ],

    renderTime(userId: string) {
        return <VoiceTime userId={userId} />;
    }
});
