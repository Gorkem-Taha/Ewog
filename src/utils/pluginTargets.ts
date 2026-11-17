export const PluginTargets = ["web", "browser", "discordDesktop", "vesktop", "ewogdesktop", "desktop", "dev"] as const;
export type PluginTarget = typeof PluginTargets[number];
