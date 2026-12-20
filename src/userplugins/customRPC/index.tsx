import "./style.css";

import { getEwogLanguage, t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { EwogDevs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { showToast, useMemo, useState } from "@webpack/common";

import { RpcEditor } from "./RpcEditor";
import {
    applyCustomRpc,
    clearCustomRpc,
    normalizeActivityType,
    normalizeTimestampMode,
    parsePresetsJson,
    resetSessionStartMs,
    type RpcConfig,
    type RpcPreset,
    serializePresets
} from "./rpcEngine";

let pluginRunning = false;

const settings = definePluginSettings({
    rpcEnabled: {
        type: OptionType.BOOLEAN,
        description: "Publish CustomRPC status while the plugin is enabled.",
        default: true,
        hidden: true
    },
    applicationId: {
        type: OptionType.STRING,
        description: "Discord Application ID (17-20 digit snowflake).",
        default: "",
        hidden: true
    },
    activityType: {
        type: OptionType.NUMBER,
        description: "Discord Activity Type (0 Playing, 1 Streaming, 2 Listening, 3 Watching, 5 Competing).",
        default: 3,
        hidden: true
    },
    name: {
        type: OptionType.STRING,
        description: "Activity name.",
        default: "Ewog",
        hidden: true
    },
    details: {
        type: OptionType.STRING,
        description: "Activity details (first line).",
        default: "",
        hidden: true
    },
    state: {
        type: OptionType.STRING,
        description: "Activity state (second line).",
        default: "",
        hidden: true
    },
    streamUrl: {
        type: OptionType.STRING,
        description: "Twitch or YouTube stream URL (used when Streaming).",
        default: "",
        hidden: true
    },
    timestampMode: {
        type: OptionType.STRING,
        description: "Timestamp mode (none, now, custom).",
        default: "now",
        hidden: true
    },
    startTimestamp: {
        type: OptionType.STRING,
        description: "Custom start timestamp (Unix seconds or milliseconds).",
        default: "",
        hidden: true
    },
    endTimestamp: {
        type: OptionType.STRING,
        description: "Optional custom end timestamp (Unix seconds or milliseconds).",
        default: "",
        hidden: true
    },
    largeImage: {
        type: OptionType.STRING,
        description: "Large image external URL, mp: key, or Developer Portal asset name.",
        default: "",
        hidden: true
    },
    largeText: {
        type: OptionType.STRING,
        description: "Large image hover text.",
        default: "",
        hidden: true
    },
    smallImage: {
        type: OptionType.STRING,
        description: "Small badge external URL, mp: key, or Developer Portal asset name.",
        default: "",
        hidden: true
    },
    smallText: {
        type: OptionType.STRING,
        description: "Small badge hover text.",
        default: "",
        hidden: true
    },
    button1Label: {
        type: OptionType.STRING,
        description: "Button 1 label.",
        default: "",
        hidden: true
    },
    button1Url: {
        type: OptionType.STRING,
        description: "Button 1 URL.",
        default: "",
        hidden: true
    },
    button2Label: {
        type: OptionType.STRING,
        description: "Button 2 label.",
        default: "",
        hidden: true
    },
    button2Url: {
        type: OptionType.STRING,
        description: "Button 2 URL.",
        default: "",
        hidden: true
    },
    partySize: {
        type: OptionType.STRING,
        description: "Optional current party size.",
        default: "",
        hidden: true
    },
    partyMax: {
        type: OptionType.STRING,
        description: "Optional maximum party size.",
        default: "",
        hidden: true
    },
    presetsJson: {
        type: OptionType.STRING,
        description: "Saved CustomRPC user presets (JSON).",
        default: "[]",
        hidden: true
    },
    studio: {
        type: OptionType.COMPONENT,
        component: () => (
            <ErrorBoundary>
                <CustomRpcStudio />
            </ErrorBoundary>
        )
    }
});

function readConfigFromStore(): RpcConfig {
    const s = settings.store;
    return {
        applicationId: String(s.applicationId ?? ""),
        activityType: normalizeActivityType(s.activityType),
        name: String(s.name ?? ""),
        details: String(s.details ?? ""),
        state: String(s.state ?? ""),
        streamUrl: String(s.streamUrl ?? ""),
        timestampMode: normalizeTimestampMode(s.timestampMode),
        startTimestamp: String(s.startTimestamp ?? ""),
        endTimestamp: String(s.endTimestamp ?? ""),
        largeImage: String(s.largeImage ?? ""),
        largeText: String(s.largeText ?? ""),
        smallImage: String(s.smallImage ?? ""),
        smallText: String(s.smallText ?? ""),
        button1Label: String(s.button1Label ?? ""),
        button1Url: String(s.button1Url ?? ""),
        button2Label: String(s.button2Label ?? ""),
        button2Url: String(s.button2Url ?? ""),
        partySize: String(s.partySize ?? ""),
        partyMax: String(s.partyMax ?? "")
    };
}

function writeConfigPatch(patch: Partial<RpcConfig>): void {
    const s = settings.store;
    if (patch.applicationId !== undefined) s.applicationId = patch.applicationId;
    if (patch.activityType !== undefined) s.activityType = patch.activityType;
    if (patch.name !== undefined) s.name = patch.name;
    if (patch.details !== undefined) s.details = patch.details;
    if (patch.state !== undefined) s.state = patch.state;
    if (patch.streamUrl !== undefined) s.streamUrl = patch.streamUrl;
    if (patch.timestampMode !== undefined) s.timestampMode = patch.timestampMode;
    if (patch.startTimestamp !== undefined) s.startTimestamp = patch.startTimestamp;
    if (patch.endTimestamp !== undefined) s.endTimestamp = patch.endTimestamp;
    if (patch.largeImage !== undefined) s.largeImage = patch.largeImage;
    if (patch.largeText !== undefined) s.largeText = patch.largeText;
    if (patch.smallImage !== undefined) s.smallImage = patch.smallImage;
    if (patch.smallText !== undefined) s.smallText = patch.smallText;
    if (patch.button1Label !== undefined) s.button1Label = patch.button1Label;
    if (patch.button1Url !== undefined) s.button1Url = patch.button1Url;
    if (patch.button2Label !== undefined) s.button2Label = patch.button2Label;
    if (patch.button2Url !== undefined) s.button2Url = patch.button2Url;
    if (patch.partySize !== undefined) s.partySize = patch.partySize;
    if (patch.partyMax !== undefined) s.partyMax = patch.partyMax;
}

async function publishRpc(options: { interactive: boolean; resetNowTimer?: boolean; }): Promise<boolean> {
    const lang = getEwogLanguage();

    if (!pluginRunning) {
        if (options.interactive) {
            showToast({
                text: t(
                    "Enable the CustomRPC plugin first to publish your status.",
                    "Durumunu yayınlamak için önce CustomRPC eklentisini etkinleştir.",
                    lang
                ),
                variant: "critical"
            });
        }
        return false;
    }

    if (!settings.store.rpcEnabled) {
        clearCustomRpc();
        return false;
    }

    const res = await applyCustomRpc(readConfigFromStore(), {
        resetNowTimer: options.resetNowTimer
    });

    if (!options.interactive) {
        return res.ok;
    }

    if (!res.ok) {
        if (res.errorCode === "invalid_app_id") {
            showToast({
                text: t(
                    "Please enter a valid 17–20 digit Discord Application ID.",
                    "Lütfen 17–20 haneli geçerli bir Discord Application ID gir.",
                    lang
                ),
                variant: "critical"
            });
        } else if (res.errorCode === "missing_name") {
            showToast({
                text: t(
                    "Activity Name cannot be empty.",
                    "Etkinlik Adı boş olamaz.",
                    lang
                ),
                variant: "critical"
            });
        } else if (res.errorCode === "invalid_stream_url") {
            showToast({
                text: t(
                    "Streaming activity requires a valid Twitch or YouTube URL.",
                    "Yayın etkinliği için geçerli bir Twitch veya YouTube URL'si gerekir.",
                    lang
                ),
                variant: "critical"
            });
        }
        return false;
    }

    if (res.unresolvedImages && res.unresolvedImages.length > 0) {
        showToast({
            text: t(
                "Custom RPC applied (note: an external image URL could not be resolved by Discord).",
                "Özel RPC uygulandı (not: harici bir görsel URL'si Discord tarafından çözümlenemedi).",
                lang
            ),
            variant: "default"
        });
    } else {
        showToast({
            text: t("Custom RPC applied!", "Özel RPC uygulandı!", lang),
            variant: "success"
        });
    }
    return true;
}

function CustomRpcStudio() {
    const state = settings.use([
        "rpcEnabled",
        "applicationId",
        "activityType",
        "name",
        "details",
        "state",
        "streamUrl",
        "timestampMode",
        "startTimestamp",
        "endTimestamp",
        "largeImage",
        "largeText",
        "smallImage",
        "smallText",
        "button1Label",
        "button1Url",
        "button2Label",
        "button2Url",
        "partySize",
        "partyMax",
        "presetsJson"
    ]);
    const [isApplying, setIsApplying] = useState(false);

    const config: RpcConfig = {
        applicationId: String(state.applicationId ?? ""),
        activityType: normalizeActivityType(state.activityType),
        name: String(state.name ?? ""),
        details: String(state.details ?? ""),
        state: String(state.state ?? ""),
        streamUrl: String(state.streamUrl ?? ""),
        timestampMode: normalizeTimestampMode(state.timestampMode),
        startTimestamp: String(state.startTimestamp ?? ""),
        endTimestamp: String(state.endTimestamp ?? ""),
        largeImage: String(state.largeImage ?? ""),
        largeText: String(state.largeText ?? ""),
        smallImage: String(state.smallImage ?? ""),
        smallText: String(state.smallText ?? ""),
        button1Label: String(state.button1Label ?? ""),
        button1Url: String(state.button1Url ?? ""),
        button2Label: String(state.button2Label ?? ""),
        button2Url: String(state.button2Url ?? ""),
        partySize: String(state.partySize ?? ""),
        partyMax: String(state.partyMax ?? "")
    };

    const presets = useMemo(
        () => parsePresetsJson(String(state.presetsJson ?? "[]")),
        [state.presetsJson]
    );

    const handleApply = async () => {
        setIsApplying(true);
        try {
            settings.store.rpcEnabled = true;
            await publishRpc({ interactive: true, resetNowTimer: true });
        } finally {
            setIsApplying(false);
        }
    };

    const handleClear = () => {
        const lang = getEwogLanguage();
        settings.store.rpcEnabled = false;
        clearCustomRpc();
        showToast({
            text: t("Custom RPC cleared.", "Özel RPC temizlendi.", lang),
            variant: "default"
        });
    };

    const handleToggleEnabled = async () => {
        const lang = getEwogLanguage();
        if (state.rpcEnabled) {
            settings.store.rpcEnabled = false;
            clearCustomRpc();
            showToast({
                text: t("Custom RPC paused.", "Özel RPC duraklatıldı.", lang),
                variant: "default"
            });
            return;
        }

        setIsApplying(true);
        try {
            settings.store.rpcEnabled = true;
            const ok = await publishRpc({ interactive: true, resetNowTimer: true });
            if (!ok) {
                settings.store.rpcEnabled = false;
            }
        } finally {
            setIsApplying(false);
        }
    };

    const handleSavePresets = (next: RpcPreset[]) => {
        settings.store.presetsJson = serializePresets(next);
    };

    return (
        <RpcEditor
            config={config}
            rpcEnabled={Boolean(state.rpcEnabled)}
            isApplying={isApplying}
            presets={presets}
            onUpdateConfig={writeConfigPatch}
            onToggleEnabled={() => void handleToggleEnabled()}
            onApply={() => void handleApply()}
            onClear={handleClear}
            onSavePresets={handleSavePresets}
        />
    );
}

export default definePlugin({
    name: "CustomRPC",
    description: "Set a custom Discord Rich Presence activity (Watching, Playing, Listening, Streaming, Competing) with custom/retro timestamps, external image URLs, buttons, saved presets, and live preview.",
    authors: [EwogDevs.OWog],
    tags: ["Appearance", "Utility"],
    enabledByDefault: false,
    requiresRestart: false,
    settings,

    // Discord hides Rich Presence buttons when viewing your own profile; disable that check so you can see them too.
    patches: [
        {
            find: ".USER_PROFILE_ACTIVITY_BUTTONS),",
            replacement: {
                match: /\.getId\(\)===\i\.id/,
                replace: "$& && false"
            }
        }
    ],

    flux: {
        CONNECTION_OPEN() {
            if (pluginRunning && settings.store.rpcEnabled) {
                void publishRpc({ interactive: false });
            }
        }
    },

    start() {
        pluginRunning = true;
        resetSessionStartMs();
        if (settings.store.rpcEnabled) {
            void publishRpc({ interactive: false });
        }
    },

    stop() {
        pluginRunning = false;
        clearCustomRpc();
    }
});
