export const PluginTargets = ["web", "browser", "discordDesktop", "vesktop", "equibop", "desktop", "dev"] as const;
export type PluginTarget = typeof PluginTargets[number];
