import "./style.css";

import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { HeaderBarButton } from "@api/HeaderBar";
import { definePluginSettings, SettingsStore } from "@api/Settings";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import {
    ContextMenuApi,
    GuildStore,
    Menu,
    SelectedGuildStore,
    showToast,
    useEffect,
    useState
} from "@webpack/common";
import type { CSSProperties, MouseEvent } from "react";

const cl = classNameFactory("vc-etemapaleti-");
const STORAGE_KEY = "ETemaPaleti_palette";
const STYLE_ELEMENT_ID = "vc-etemapaleti-vars";

export type PaletteId = "default" | "purple-neon" | "night-teal" | "obsidian-rose" | "dynamic" | "chameleon";

const MANAGED_CSS_VARS = [
    "--ewog-accent",
    "--ewog-on-accent",
    "--ewog-text",
    "--ewog-muted",
    "--ewog-link",
    "--ewog-danger",
    "--ewog-panel",
    "--ewog-panel-2",
    "--ewog-bar",
    "--ewog-bubble",
    "--ewog-hover",
    "--ewog-selected",
    "--main-color",
    "--hover-color",
    "--focus-color",
    "--channel-selected-bg",
    "--channel-unread",
    "--channel-unread-hover",
    "--background-shading",
    "--card-shading",
    "--popout-shading",
    "--modal-shading",
    "--input-shading",
    "--normal-text",
    "--muted-text"
] as const;

type ManagedCssVar = typeof MANAGED_CSS_VARS[number];
type PaletteVarMap = Record<ManagedCssVar, string>;

export interface PaletteDefinition {
    id: PaletteId;
    name: string;
    nameTr: string;
    description: string;
    descriptionTr: string;
    swatch: string;
    vars?: PaletteVarMap;
}

const PURPLE_NEON_VARS: PaletteVarMap = {
    "--ewog-accent": "#a855f7",
    "--ewog-on-accent": "#ffffff",
    "--ewog-text": "#f4f0ff",
    "--ewog-muted": "#a89cc4",
    "--ewog-link": "#c084fc",
    "--ewog-danger": "#f43f5e",
    "--ewog-panel": "rgba(18, 12, 32, 0.72)",
    "--ewog-panel-2": "rgba(12, 8, 24, 0.64)",
    "--ewog-bar": "rgba(23, 16, 40, 0.86)",
    "--ewog-bubble": "rgba(31, 21, 54, 0.88)",
    "--ewog-hover": "rgba(168, 85, 247, 0.14)",
    "--ewog-selected": "rgba(168, 85, 247, 0.24)",
    "--main-color": "#a855f7",
    "--hover-color": "#9333ea",
    "--focus-color": "#a855f7",
    "--channel-selected-bg": "#a855f7",
    "--channel-unread": "#c084fc",
    "--channel-unread-hover": "#a855f7",
    "--background-shading": "rgba(10, 7, 20, 0.54)",
    "--card-shading": "rgba(20, 14, 36, 0.36)",
    "--popout-shading": "rgba(16, 11, 30, 0.84)",
    "--modal-shading": "rgba(14, 9, 26, 0.74)",
    "--input-shading": "rgba(168, 85, 247, 0.08)",
    "--normal-text": "#f4f0ff",
    "--muted-text": "#a89cc4"
};

export const PALETTES: readonly PaletteDefinition[] = [
    {
        id: "default",
        name: "Default (Ewog Theme)",
        nameTr: "Varsayılan (Ewog Teması)",
        description: "Removes all color overrides and keeps your base theme untouched.",
        descriptionTr: "Tüm renk geçersiz kılmalarını kaldırır ve mevcut temanı olduğu gibi bırakır.",
        swatch: "#9214c4"
    },
    {
        id: "purple-neon",
        name: "Purple Neon",
        nameTr: "Mor Neon",
        description: "Deep cosmic frosted glass surfaces with purple neon accents.",
        descriptionTr: "Derin kozmik buzlu cam yüzeyler ve mor neon vurgular.",
        swatch: "#a855f7",
        vars: PURPLE_NEON_VARS
    },
    {
        id: "night-teal",
        name: "Night Teal",
        nameTr: "Gece Turkuazı",
        description: "Arctic obsidian frosted glass surfaces with teal accents.",
        descriptionTr: "Arktik obsidyen buzlu cam yüzeyler ve turkuaz vurgular.",
        swatch: "#14b8a6",
        vars: {
            "--ewog-accent": "#14b8a6",
            "--ewog-on-accent": "#ffffff",
            "--ewog-text": "#ecfeff",
            "--ewog-muted": "#8eb2b8",
            "--ewog-link": "#2dd4bf",
            "--ewog-danger": "#f43f5e",
            "--ewog-panel": "rgba(9, 21, 26, 0.74)",
            "--ewog-panel-2": "rgba(6, 15, 19, 0.66)",
            "--ewog-bar": "rgba(12, 27, 33, 0.86)",
            "--ewog-bubble": "rgba(16, 35, 42, 0.88)",
            "--ewog-hover": "rgba(20, 184, 166, 0.14)",
            "--ewog-selected": "rgba(20, 184, 166, 0.22)",
            "--main-color": "#14b8a6",
            "--hover-color": "#0d9488",
            "--focus-color": "#14b8a6",
            "--channel-selected-bg": "#14b8a6",
            "--channel-unread": "#2dd4bf",
            "--channel-unread-hover": "#14b8a6",
            "--background-shading": "rgba(6, 14, 18, 0.56)",
            "--card-shading": "rgba(11, 25, 31, 0.38)",
            "--popout-shading": "rgba(9, 21, 26, 0.85)",
            "--modal-shading": "rgba(7, 17, 22, 0.74)",
            "--input-shading": "rgba(20, 184, 166, 0.08)",
            "--normal-text": "#ecfeff",
            "--muted-text": "#8eb2b8"
        }
    },
    {
        id: "obsidian-rose",
        name: "Obsidian Rose",
        nameTr: "Koyu Obsidyen",
        description: "Ultra-dark crimson slate glass surfaces with ruby accents.",
        descriptionTr: "Ultra koyu kızıl arduvaz cam yüzeyler ve yakut vurgular.",
        swatch: "#e11d48",
        vars: {
            "--ewog-accent": "#e11d48",
            "--ewog-on-accent": "#ffffff",
            "--ewog-text": "#fff1f2",
            "--ewog-muted": "#b498a1",
            "--ewog-link": "#fb7185",
            "--ewog-danger": "#fb7185",
            "--ewog-panel": "rgba(20, 10, 14, 0.76)",
            "--ewog-panel-2": "rgba(14, 7, 10, 0.68)",
            "--ewog-bar": "rgba(26, 13, 18, 0.88)",
            "--ewog-bubble": "rgba(34, 17, 24, 0.9)",
            "--ewog-hover": "rgba(225, 29, 72, 0.14)",
            "--ewog-selected": "rgba(225, 29, 72, 0.24)",
            "--main-color": "#e11d48",
            "--hover-color": "#be123c",
            "--focus-color": "#e11d48",
            "--channel-selected-bg": "#e11d48",
            "--channel-unread": "#fb7185",
            "--channel-unread-hover": "#e11d48",
            "--background-shading": "rgba(11, 5, 8, 0.58)",
            "--card-shading": "rgba(24, 12, 17, 0.4)",
            "--popout-shading": "rgba(18, 9, 13, 0.86)",
            "--modal-shading": "rgba(14, 7, 10, 0.76)",
            "--input-shading": "rgba(225, 29, 72, 0.08)",
            "--normal-text": "#fff1f2",
            "--muted-text": "#b498a1"
        }
    },
    {
        id: "dynamic",
        name: "Dynamic Server Color",
        nameTr: "Dinamik Sunucu Rengi",
        description: "Generates a matching accent color from the selected server name and ID (purple in DMs).",
        descriptionTr: "Seçili sunucunun adına ve kimliğine göre uyumlu vurgu rengi üretir (DM'lerde mor).",
        swatch: "#a855f7"
    },
    {
        id: "chameleon",
        name: "Chameleon (Wallpaper Color)",
        nameTr: "Bukalemun (Duvar Kağıdı Rengi)",
        description: "Automatically adapts the Ewog interface to the dominant color of your CustomBackground wallpaper.",
        descriptionTr: "CustomBackground duvar kağıdının baskın rengine göre tüm Ewog arayüzünü otomatik uyarlar.",
        swatch: "#a855f7"
    }
];

const settings = definePluginSettings({
    palette: {
        type: OptionType.SELECT,
        description: "Choose the active theme palette for the Ewog interface.",
        options: [
            { label: "Default (Ewog Theme)", value: "default", default: true },
            { label: "Purple Neon", value: "purple-neon" },
            { label: "Night Teal", value: "night-teal" },
            { label: "Obsidian Rose", value: "obsidian-rose" },
            { label: "Dynamic Server Color", value: "dynamic" },
            { label: "Chameleon (Wallpaper Color)", value: "chameleon" }
        ]
    }
});

let pluginRunning = false;
let activePaletteId: PaletteId = "default";
let activeDynamicSwatch = "#a855f7";
let activeChameleonRgb: [number, number, number] | null = null;
let activeChameleonSwatch = "#a855f7";
let styleEl: HTMLStyleElement | null = null;
let reassertTimer: ReturnType<typeof setTimeout> | undefined;
const paletteListeners = new Set<() => void>();

function isValidPaletteId(value: unknown): value is PaletteId {
    return typeof value === "string" && PALETTES.some(p => p.id === value);
}

function readLocalPalette(): PaletteId | undefined {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        return isValidPaletteId(stored) ? stored : undefined;
    } catch {
        return undefined;
    }
}

function writeLocalPalette(id: PaletteId) {
    try {
        localStorage.setItem(STORAGE_KEY, id);
    } catch {
        // Ignore storage quota / privacy mode errors
    }
}

function readPersistedSettingPalette(): PaletteId | undefined {
    const raw = SettingsStore.plain.plugins?.ThemePalette?.palette;
    return isValidPaletteId(raw) ? raw : undefined;
}

function persistPalette(id: PaletteId) {
    activePaletteId = id;
    writeLocalPalette(id);
    if (settings.store.palette !== id) {
        settings.store.palette = id;
    }
    void DataStore.set(STORAGE_KEY, id).catch(() => {});
}

function notifyListeners() {
    for (const listener of paletteListeners) listener();
}

function hashSeed(input: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    const hue = ((h % 360) + 360) % 360;
    const sat = s / 100;
    const light = l / 100;
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = light - c / 2;

    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (hue < 60) {
        r1 = c;
        g1 = x;
    } else if (hue < 120) {
        r1 = x;
        g1 = c;
    } else if (hue < 180) {
        g1 = c;
        b1 = x;
    } else if (hue < 240) {
        g1 = x;
        b1 = c;
    } else if (hue < 300) {
        r1 = x;
        b1 = c;
    } else {
        r1 = c;
        b1 = x;
    }

    return [
        Math.round((r1 + m) * 255),
        Math.round((g1 + m) * 255),
        Math.round((b1 + m) * 255)
    ];
}

function rgbToHex(r: number, g: number, b: number): string {
    return `#${[r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")}`;
}

function rgbaCss([r, g, b]: [number, number, number], alpha: number): string {
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function rgbToHue(r: number, g: number, b: number): number {
    const rn = Math.max(0, Math.min(255, r)) / 255;
    const gn = Math.max(0, Math.min(255, g)) / 255;
    const bn = Math.max(0, Math.min(255, b)) / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const delta = max - min;
    if (delta < 0.03) return 270;

    let h = 0;
    if (max === rn) {
        h = ((gn - bn) / delta) % 6;
    } else if (max === gn) {
        h = (bn - rn) / delta + 2;
    } else {
        h = (rn - gn) / delta + 4;
    }

    return ((h * 60) + 360) % 360;
}

function computePaletteFromHue(rawHue: number): { swatch: string; vars: PaletteVarMap; } {
    const hue = ((rawHue % 360) + 360) % 360;
    const accentLight = hue >= 48 && hue <= 172 ? 44 : 56;
    const accentRgb = hslToRgb(hue, 78, accentLight);
    const hoverRgb = hslToRgb(hue, 80, Math.max(accentLight - 9, 32));
    const linkRgb = hslToRgb(hue, 86, Math.min(accentLight + 16, 76));
    const textRgb = hslToRgb(hue, 30, 95);
    const mutedRgb = hslToRgb(hue, 18, 66);

    const panelRgb = hslToRgb(hue, 32, 9);
    const panel2Rgb = hslToRgb(hue, 30, 6);
    const barRgb = hslToRgb(hue, 34, 12);
    const bubbleRgb = hslToRgb(hue, 34, 15);
    const bgShadeRgb = hslToRgb(hue, 30, 5);

    const accentHex = rgbToHex(...accentRgb);
    const hoverHex = rgbToHex(...hoverRgb);
    const linkHex = rgbToHex(...linkRgb);

    return {
        swatch: accentHex,
        vars: {
            "--ewog-accent": accentHex,
            "--ewog-on-accent": "#ffffff",
            "--ewog-text": rgbToHex(...textRgb),
            "--ewog-muted": rgbToHex(...mutedRgb),
            "--ewog-link": linkHex,
            "--ewog-danger": "#f43f5e",
            "--ewog-panel": rgbaCss(panelRgb, 0.74),
            "--ewog-panel-2": rgbaCss(panel2Rgb, 0.66),
            "--ewog-bar": rgbaCss(barRgb, 0.86),
            "--ewog-bubble": rgbaCss(bubbleRgb, 0.88),
            "--ewog-hover": rgbaCss(accentRgb, 0.14),
            "--ewog-selected": rgbaCss(accentRgb, 0.24),
            "--main-color": accentHex,
            "--hover-color": hoverHex,
            "--focus-color": accentHex,
            "--channel-selected-bg": accentHex,
            "--channel-unread": linkHex,
            "--channel-unread-hover": accentHex,
            "--background-shading": rgbaCss(bgShadeRgb, 0.54),
            "--card-shading": rgbaCss(panelRgb, 0.38),
            "--popout-shading": rgbaCss(panelRgb, 0.85),
            "--modal-shading": rgbaCss(panel2Rgb, 0.74),
            "--input-shading": rgbaCss(accentRgb, 0.08),
            "--normal-text": rgbToHex(...textRgb),
            "--muted-text": rgbToHex(...mutedRgb)
        }
    };
}

function computeDynamicGuildPalette(guildId?: string | null): { swatch: string; vars: PaletteVarMap; } {
    const guild = guildId ? GuildStore.getGuild(guildId) : undefined;
    if (!guild) {
        return { swatch: "#a855f7", vars: PURPLE_NEON_VARS };
    }

    const seed = hashSeed(`${guild.id}:${guild.name}`);
    return computePaletteFromHue(seed % 360);
}

function computeChameleonPalette(rgb: [number, number, number] | null): { swatch: string; vars: PaletteVarMap; } {
    if (!rgb) {
        return { swatch: "#a855f7", vars: PURPLE_NEON_VARS };
    }

    return computePaletteFromHue(rgbToHue(rgb[0], rgb[1], rgb[2]));
}

function removeStyleElement() {
    if (styleEl) {
        styleEl.remove();
        styleEl = null;
    }
    document.getElementById(STYLE_ELEMENT_ID)?.remove();
}

function writeStyleElement(vars: PaletteVarMap) {
    if (!styleEl || !styleEl.isConnected) {
        document.getElementById(STYLE_ELEMENT_ID)?.remove();
        styleEl = document.createElement("style");
        styleEl.id = STYLE_ELEMENT_ID;
        document.head.appendChild(styleEl);
    } else if (document.head.lastElementChild !== styleEl) {
        // Keep palette override at the end of <head> so it always wins over theme stylesheets
        document.head.appendChild(styleEl);
    }

    const decls = MANAGED_CSS_VARS.map(prop => `    ${prop}: ${vars[prop]} !important;`).join("\n");
    styleEl.textContent = `:root,
html,
body,
.theme-light,
.theme-dark,
.theme-darker,
.theme-midnight,
:is(.theme-dark, .theme-light .theme-dark),
:is(.theme-darker, .theme-light .theme-darker),
:is(.theme-midnight, .theme-light .theme-midnight) {
${decls}
}`;
}

function clearPaletteVars() {
    removeStyleElement();
    const root = document.documentElement;
    for (const prop of MANAGED_CSS_VARS) {
        root.style.removeProperty(prop);
    }
    root.removeAttribute("data-ewog-palette");
}

function resolvePalette(id: string | undefined): PaletteDefinition {
    return PALETTES.find(p => p.id === id) ?? PALETTES[0];
}

function applyActivePalette() {
    const current = getCurrentPalette();
    if (!pluginRunning || current.id === "default") {
        activeDynamicSwatch = "#a855f7";
        clearPaletteVars();
        notifyListeners();
        return;
    }

    let vars: PaletteVarMap;
    if (current.id === "dynamic") {
        const computed = computeDynamicGuildPalette(SelectedGuildStore.getGuildId());
        activeDynamicSwatch = computed.swatch;
        ({ vars } = computed);
    } else if (current.id === "chameleon") {
        const computed = computeChameleonPalette(activeChameleonRgb);
        activeChameleonSwatch = computed.swatch;
        ({ vars } = computed);
    } else {
        activeDynamicSwatch = current.swatch;
        vars = current.vars ?? PURPLE_NEON_VARS;
    }

    writeStyleElement(vars);
    const root = document.documentElement;
    for (const prop of MANAGED_CSS_VARS) {
        root.style.setProperty(prop, vars[prop], "important");
    }
    root.setAttribute("data-ewog-palette", current.id);
    notifyListeners();
}

export function getChameleonSwatch(): string {
    return activeChameleonSwatch;
}

export function setChameleonRgb(rgb: [number, number, number] | null): void {
    const normalized: [number, number, number] | null = rgb
        ? [
            Math.max(0, Math.min(255, Math.round(rgb[0]))),
            Math.max(0, Math.min(255, Math.round(rgb[1]))),
            Math.max(0, Math.min(255, Math.round(rgb[2])))
        ]
        : null;

    const unchanged = (activeChameleonRgb === null && normalized === null) ||
        (activeChameleonRgb !== null &&
            normalized !== null &&
            activeChameleonRgb[0] === normalized[0] &&
            activeChameleonRgb[1] === normalized[1] &&
            activeChameleonRgb[2] === normalized[2]);

    if (unchanged) return;

    activeChameleonRgb = normalized;
    activeChameleonSwatch = computeChameleonPalette(normalized).swatch;

    if (pluginRunning && activePaletteId === "chameleon") {
        applyActivePalette();
    } else {
        notifyListeners();
    }
}

export function subscribePaletteChange(listener: () => void): () => void {
    paletteListeners.add(listener);
    return () => {
        paletteListeners.delete(listener);
    };
}

export function getCurrentPalette(): PaletteDefinition {
    return resolvePalette(activePaletteId);
}

export function setPalette(id: PaletteId): PaletteDefinition {
    const next = resolvePalette(id);
    persistPalette(next.id);
    applyActivePalette();
    return next;
}

export function cyclePalette(): PaletteDefinition {
    const current = getCurrentPalette();
    const index = PALETTES.findIndex(p => p.id === current.id);
    const next = PALETTES[(index + 1) % PALETTES.length];
    const applied = setPalette(next.id);
    showToast({ text: t(`Theme palette: ${applied.name}`, `Tema paleti: ${applied.nameTr}`), variant: "success" });
    return applied;
}

function PaletteIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M12 2.5C6.75 2.5 2.5 6.55 2.5 11.55C2.5 16.55 6.75 20.6 12 20.6C13.15 20.6 14 19.72 14 18.62C14 18.1 13.8 17.63 13.48 17.27C13.17 16.92 12.98 16.46 12.98 15.96C12.98 14.88 13.86 14 14.95 14H17.25C19.87 14 21.5 12.02 21.5 9.65C21.5 5.62 17.25 2.5 12 2.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
            />
            <circle cx="7.4" cy="11.2" r="1.35" fill="currentColor" />
            <circle cx="10.2" cy="7.5" r="1.35" fill="currentColor" />
            <circle cx="14.6" cy="7.5" r="1.35" fill="currentColor" />
            <circle cx="17.2" cy="10.6" r="1.35" fill="currentColor" />
        </svg>
    );
}

function PaletteButtonIcon({ width = 18, height = 18 }: { width?: number; height?: number; }) {
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        paletteListeners.add(listener);
        return () => {
            paletteListeners.delete(listener);
        };
    }, []);

    const current = getCurrentPalette();
    const swatch = current.id === "dynamic"
        ? activeDynamicSwatch
        : current.id === "chameleon"
            ? activeChameleonSwatch
            : current.swatch;
    const style = { "--etemapaleti-swatch": swatch } as CSSProperties;

    return (
        <span className={cl("icon-wrap")} style={style}>
            <PaletteIcon width={width} height={height} />
            <span className={cl("dot")} />
        </span>
    );
}

function PaletteMenu() {
    const lang = useEwogLanguage();
    const [selectedId, setSelectedId] = useState<PaletteId>(() => getCurrentPalette().id);

    return (
        <Menu.Menu navId="vc-etemapaleti-menu" onClose={ContextMenuApi.closeContextMenu}>
            <Menu.MenuGroup label={t("Theme Palette", "Tema Paleti", lang)}>
                {PALETTES.map(palette => (
                    <Menu.MenuRadioItem
                        key={palette.id}
                        id={`vc-etemapaleti-${palette.id}`}
                        group="vc-etemapaleti-group"
                        label={t(palette.name, palette.nameTr, lang)}
                        checked={selectedId === palette.id}
                        action={() => {
                            setSelectedId(palette.id);
                            const applied = setPalette(palette.id);
                            showToast({
                                text: t(`Theme palette: ${applied.name}`, `Tema paleti: ${applied.nameTr}`, lang),
                                variant: "success"
                            });
                            ContextMenuApi.closeContextMenu();
                        }}
                    />
                ))}
            </Menu.MenuGroup>
        </Menu.Menu>
    );
}

function openPaletteMenu(e: MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    ContextMenuApi.openContextMenu(e, () => <PaletteMenu />);
}

function PaletteHeaderButton() {
    const lang = useEwogLanguage();
    const [, setTick] = useState(0);

    useEffect(() => {
        const listener = () => setTick(n => n + 1);
        paletteListeners.add(listener);
        return () => {
            paletteListeners.delete(listener);
        };
    }, []);

    const current = getCurrentPalette();
    const paletteName = t(current.name, current.nameTr, lang);

    return (
        <HeaderBarButton
            icon={PaletteButtonIcon}
            tooltip={t(`Theme Palette · ${paletteName}`, `Tema Paleti · ${paletteName}`, lang)}
            aria-label={t(`Theme Palette: ${paletteName}`, `Tema Paleti: ${paletteName}`, lang)}
            selected={current.id !== "default"}
            className={cl("header-btn")}
            onClick={openPaletteMenu}
            onContextMenu={openPaletteMenu}
        />
    );
}

function onSettingsPaletteChange(nextValue: unknown) {
    if (!pluginRunning) return;
    const resolved = resolvePalette(isValidPaletteId(nextValue) ? nextValue : undefined).id;
    activePaletteId = resolved;
    writeLocalPalette(resolved);
    void DataStore.set(STORAGE_KEY, resolved).catch(() => {});
    applyActivePalette();
}

export default definePlugin({
    name: "ThemePalette",
    description: "Provides six one-click theme palettes for Ewog, including Default, Purple Neon, Night Teal, Obsidian Rose, Dynamic Server Color, and Chameleon.",
    authors: [EwogDevs.OWog],
    tags: ["Appearance", "Customisation"],
    dependencies: ["HeaderBarAPI"],
    enabledByDefault: true,
    settings,

    headerBarButton: {
        icon: PaletteIcon,
        render: () => <PaletteHeaderButton />
    },

    flux: {
        CHANNEL_SELECT() {
            if (pluginRunning && activePaletteId === "dynamic") applyActivePalette();
        },
        GUILD_SELECT() {
            if (pluginRunning && activePaletteId === "dynamic") applyActivePalette();
        },
        CONNECTION_OPEN() {
            if (pluginRunning && activePaletteId !== "default") applyActivePalette();
        }
    },

    start() {
        pluginRunning = true;

        const fromSettings = readPersistedSettingPalette();
        const fromLocal = readLocalPalette();
        const initial = fromSettings ?? fromLocal ?? "default";
        activePaletteId = initial;

        if (!fromSettings && fromLocal) {
            settings.store.palette = fromLocal;
        } else if (fromSettings && fromSettings !== fromLocal) {
            writeLocalPalette(fromSettings);
        }

        SettingsStore.addChangeListener("plugins.ThemePalette.palette", onSettingsPaletteChange);
        applyActivePalette();

        // Re-assert style order after asynchronous theme stylesheets finish attaching
        reassertTimer = setTimeout(() => {
            if (pluginRunning && activePaletteId !== "default") applyActivePalette();
        }, 1500);

        // Fallback restore from IndexedDB DataStore if neither settings.json nor localStorage had an explicit value
        if (!fromSettings && !fromLocal) {
            void DataStore.get(STORAGE_KEY).then(stored => {
                if (!pluginRunning || !isValidPaletteId(stored) || stored === activePaletteId) return;
                persistPalette(stored);
                applyActivePalette();
            }).catch(() => {});
        }
    },

    stop() {
        pluginRunning = false;
        clearTimeout(reassertTimer);
        reassertTimer = undefined;
        SettingsStore.removeChangeListener("plugins.ThemePalette.palette", onSettingsPaletteChange);
        clearPaletteVars();
        notifyListeners();
    }
});
