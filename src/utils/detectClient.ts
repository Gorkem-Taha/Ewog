import { tryOrElse } from "@utils/misc";

interface ClientData {
    name: string;
    version?: string | null;
    info?: string | boolean | null;
    spoofed?: string | null;
    shortHash?: string | null;
    hash?: string | null;
    dev?: boolean | null;
}

export function detectClient(): ClientData {
    if (IS_DISCORD_DESKTOP) {
        return {
            name: "Discord Desktop",
            version: DiscordNative.app.getVersion(),
        };
    }
    if (IS_VESKTOP) return {
        name: "Vesktop",
        version: EwogDesktopNative.app.getVersion(),
    };

    if (IS_EWOG_DESKTOP) {
        const ewogdesktopGitHash = tryOrElse(() => EwogDesktopNative.app.getGitHash?.(), null);
        const spoofInfo = tryOrElse(() => EwogDesktopNative.app.getPlatformSpoofInfo?.(), null);
        const isDevBuild = tryOrElse(() => EwogDesktopNative.app.isDevBuild?.(), false);
        return {
            name: "Ewog Desktop",
            version: EwogDesktopNative.app.getVersion(),
            spoofed: spoofInfo?.spoofed ? `${navigator.platform} (spoofed from ${spoofInfo.originalPlatform})` : null,
            dev: isDevBuild,
            shortHash: ewogdesktopGitHash?.slice(0, 7),
            hash: ewogdesktopGitHash,
        };
    }

    if ("legcord" in window) return {
        name: "LegCord",
        version: window.legcord.version,
    };

    if ("goofcord" in window) return {
        name: "GoofCord",
        version: window.goofcord.version,
    };

    return {
        name: typeof unsafeWindow !== "undefined" ? "UserScript" : "Web",
        info: navigator.userAgent
    };
}
