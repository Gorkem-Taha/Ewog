import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { ActivityHistoryView } from "@userplugins/activityHistory";
import { AffinityRadarView } from "@userplugins/affinityRadar";
import { CacheView } from "@userplugins/cacheInspector.desktop";
import { ChatAnalyticsView } from "@userplugins/chatAnalytics";
import DailyView from "@userplugins/dailySummary/DailyView";
import { dayKey, formatVoice, fullDay, useDaily } from "@userplugins/dailySummary/store";
import { WrappedView } from "@userplugins/dataPackageWrapped";
import { AutomationsView } from "@userplugins/ewogAutomations";
import { FriendsManagerView } from "@userplugins/friendsManager";
import { MediaAlbumView, saveUrlToAlbum } from "@userplugins/mediaAlbum.desktop";
import { BookmarksView } from "@userplugins/messageBookmarks";
import { ModCenterView } from "@userplugins/modCommandCenter";
import { NitroBoostTrackerView } from "@userplugins/nitroBoostTracker";
import { PerfView } from "@userplugins/performanceMonitor/PerfView";
import { isHiddenTarget, useConcealKey } from "@userplugins/privacyLock/state";
import { CapturesView } from "@userplugins/screenRecorder.desktop";
import { ServerChangelogView } from "@userplugins/serverChangelog";
import { ServerPulseView } from "@userplugins/serverPulse";
import { openUserIntelModal } from "@userplugins/userIntel";
import { VoiceLogView } from "@userplugins/voiceActivityLog/VoiceLogView";
import { VoiceSessionStatsView } from "@userplugins/voiceSessionStats";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { findComponentByCodeLazy } from "@webpack";
import { Alerts, Clickable, Modal, moment, openModal, React, showToast, TextInput, Tooltip, useEffect, useMemo, useRef, useState } from "@webpack/common";
import type { ComponentType, CSSProperties, SVGProps } from "react";

import { AccountSecurityView } from "./AccountSecurityView";
import { parseJump, replyTo } from "./actions";
import { DateFilter } from "./DateFilter";
import { DoctorView } from "./DoctorView";
import { exportHistoryFile, importHistoryFile } from "./historyBackup";
import { NotificationSettingsView } from "./NotificationSettingsView";
import { PaneHeader } from "./PaneHeader";
import { reportSearch } from "./search";
import { SearchAndUserView } from "./SearchAndUserView";
import { CATEGORIES, Category, CATEGORY_KEYS, categoryOf, clearReports, deleteReport, getCategoryName, isUnread, jumpTo, markSeen, Report, reportTime, ROUTE, settings as reportsSettings, toggleStar, type Tone, TONES, useInbox } from "./store";
import { consumePendingInboxView, VIEW_META } from "./viewMeta";
import { WatchlistHubView } from "./WatchlistHubView";

const cl = classNameFactory("vc-einbox-");
const NOTIFY_MASTER_KEY: ["notify"] = ["notify"];

function FriendsManagerPane() {
    return (
        <FriendsManagerView
            onInspect={userId => {
                if (isPluginEnabled("UserIntel")) openUserIntelModal(userId);
                else openUserProfile(userId);
            }}
        />
    );
}

const SPECIAL_VIEWS = {
    accountSecurity: { ...VIEW_META.accountSecurity, Component: AccountSecurityView },
    doctor: { ...VIEW_META.doctor, Component: DoctorView },
    notificationSettings: { ...VIEW_META.notificationSettings, Component: NotificationSettingsView },
    watchlistHub: { ...VIEW_META.watchlistHub, Component: WatchlistHubView },
    friendsManager: { ...VIEW_META.friendsManager, Component: FriendsManagerPane },
    modCenter: { ...VIEW_META.modCenter, Component: ModCenterView },
    automations: { ...VIEW_META.automations, Component: AutomationsView },
    storageCache: { ...VIEW_META.storageCache, Component: CacheView },
    searchAndUsers: { ...VIEW_META.searchAndUsers, Component: SearchAndUserView },
    bookmarks: { ...VIEW_META.bookmarks, Component: BookmarksView },
    voiceLog: { ...VIEW_META.voiceLog, Component: VoiceLogView },
    perf: { ...VIEW_META.perf, Component: PerfView },
    mediaAlbums: {
        plugin: "MediaAlbum",
        name: "Media Albums",
        nameTr: "Medya albümleri",
        icon: "▧",
        color: "#7064b2",
        preview: "Your saved photos and videos",
        previewTr: "Kaydettiğin fotoğraf ve videolar",
        Component: MediaAlbumView
    },
    captures: { ...VIEW_META.captures, Component: CapturesView },
    daily: { ...VIEW_META.daily, Component: DailyView },
    affinityRadar: { ...VIEW_META.affinityRadar, Component: AffinityRadarView },
    dataPackageWrapped: { ...VIEW_META.dataPackageWrapped, Component: WrappedView },
    serverPulse: { ...VIEW_META.serverPulse, Component: ServerPulseView },
    chatAnalytics: { ...VIEW_META.chatAnalytics, Component: ChatAnalyticsView },
    serverChangelog: { ...VIEW_META.serverChangelog, Component: ServerChangelogView },
    voiceSessionStats: { ...VIEW_META.voiceSessionStats, Component: VoiceSessionStatsView },
    nitroBoostTracker: { ...VIEW_META.nitroBoostTracker, Component: NitroBoostTrackerView },
    activityHistory: { ...VIEW_META.activityHistory, Component: ActivityHistoryView }
};

type SpecialView = keyof typeof SPECIAL_VIEWS;
type View = Category | "all" | SpecialView;

type SidebarGroupId = "reports" | "dataLab" | "social" | "media" | "system";

const SOCIAL_VIEWS: readonly SpecialView[] = ["watchlistHub", "friendsManager", "searchAndUsers", "voiceLog"];
const MEDIA_VIEWS: readonly SpecialView[] = ["bookmarks", "mediaAlbums", "captures", "daily"];
const SYSTEM_VIEWS: readonly SpecialView[] = ["accountSecurity", "doctor", "modCenter", "notificationSettings", "automations", "perf", "storageCache"];
const DATA_LAB_ORDER: readonly SpecialView[] = [
    "affinityRadar",
    "dataPackageWrapped",
    "serverPulse",
    "chatAnalytics",
    "serverChangelog",
    "voiceSessionStats",
    "nitroBoostTracker",
    "activityHistory"
];

const SIDEBAR_COLLAPSE_KEY = "ewog_reports_sidebar_collapsed_v1";

function loadCollapsedState(): Record<SidebarGroupId, boolean> {
    const defaults: Record<SidebarGroupId, boolean> = {
        reports: false,
        dataLab: false,
        social: false,
        media: false,
        system: false
    };
    try {
        const raw = localStorage.getItem(SIDEBAR_COLLAPSE_KEY);
        if (!raw) return defaults;
        const parsed = JSON.parse(raw) as Partial<Record<SidebarGroupId, unknown>>;
        return {
            reports: typeof parsed.reports === "boolean" ? parsed.reports : false,
            dataLab: typeof parsed.dataLab === "boolean" ? parsed.dataLab : false,
            social: typeof parsed.social === "boolean" ? parsed.social : false,
            media: typeof parsed.media === "boolean" ? parsed.media : false,
            system: typeof parsed.system === "boolean" ? parsed.system : false
        };
    } catch {
        return defaults;
    }
}

const SPECIAL_KEYS = Object.keys(SPECIAL_VIEWS) as SpecialView[];
const SPECIAL_SETTING_PATHS = SPECIAL_KEYS.map(view => `plugins.${SPECIAL_VIEWS[view].plugin}.enabled` as const);
const ALL_VIEW = { name: "All Reports", nameTr: "Tüm raporlar", icon: "E", color: "#9214c4" };

const isSpecial = (view: View): view is SpecialView => Object.hasOwn(SPECIAL_VIEWS, view);
const viewInfo = (view: View) => view === "all" ? ALL_VIEW : isSpecial(view) ? SPECIAL_VIEWS[view] : CATEGORIES[view];
const viewTitle = (view: View, lang: EwogLanguage) => {
    const info = viewInfo(view);
    return t(info.name, info.nameTr, lang);
};

interface NavLinkProps {
    selected: boolean;
    route: string;
    text: string;
    icon: ComponentType<SVGProps<SVGSVGElement>>;
    children?: React.ReactNode;
}

const NavLink = findComponentByCodeLazy<NavLinkProps>("nitroHoverGradient:", "linkClassName:");
const NumberBadge = findComponentByCodeLazy<{ count: number; }>("BADGE_NOTIFICATION_BACKGROUND", "let{count:");

function InboxIcon(props: SVGProps<SVGSVGElement>) {
    return (
        <svg {...props} width={20} height={20} viewBox="0 0 24 24" fill="none">
            <path
                d="M12 2.75 19.25 5.9v5.45c0 4.58-3.04 8.58-7.25 9.9-4.21-1.32-7.25-5.32-7.25-9.9V5.9L12 2.75Z"
                fill="currentColor"
                fillOpacity={0.2}
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinejoin="round"
            />
            <path
                d="M7.6 12.6h2.25l1.55-3.45 2.1 5.35 1.45-2.65h1.55"
                stroke="currentColor"
                strokeWidth={1.9}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <circle cx={16.9} cy={11.85} r={1.2} fill="currentColor" />
        </svg>
    );
}

function AlbumIcon() {
    return (
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="m21 15-4.5-4.5a2 2 0 0 0-2.83 0L6 18" />
        </svg>
    );
}

function DownloadIcon() {
    return (
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="m7 10 5 5 5-5" />
            <path d="M5 20h14" />
        </svg>
    );
}

function ExpandIcon() {
    return (
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 3h6v6" />
            <path d="M9 21H3v-6" />
            <path d="m21 3-7 7" />
            <path d="m3 21 7-7" />
        </svg>
    );
}

export function canSaveToAlbum(): boolean {
    return !IS_WEB && isPluginEnabled("MediaAlbum");
}

export function toHighResAvatarUrl(url: string, size = 1024): string {
    if (!url) return url;
    try {
        const parsed = new URL(url);
        const isDiscordCdn = parsed.hostname === "cdn.discordapp.com" || parsed.hostname === "media.discordapp.net";
        if ((isDiscordCdn && !parsed.pathname.startsWith("/embed/avatars/")) || parsed.searchParams.has("size")) {
            parsed.searchParams.set("size", String(size));
            return parsed.toString();
        }
        return url;
    } catch {
        return url;
    }
}

function detectImageExtension(contentType: string | null, url: string): string {
    const type = contentType?.toLowerCase() ?? "";
    if (type.includes("gif")) return "gif";
    if (type.includes("png")) return "png";
    if (type.includes("webp")) return "webp";
    if (type.includes("jpeg") || type.includes("jpg")) return "jpg";

    try {
        const { pathname } = new URL(url);
        const match = /\.(gif|png|webp|jpe?g)$/i.exec(pathname);
        if (match) return match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    } catch { /* ignore invalid URL */ }

    return "png";
}

function sanitizeFilename(base: string): string {
    const cleaned = base.replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^[._]+|[._]+$/g, "");
    return cleaned || "avatar";
}

export async function downloadMediaUrl(url: string, filenameBase: string): Promise<void> {
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        const ext = detectImageExtension(response.headers.get("content-type") ?? blob.type, url);
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = `${sanitizeFilename(filenameBase)}.${ext}`;
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        showToast({ text: t("Avatar downloaded.", "Profil resmi indirildi."), variant: "success" });
    } catch {
        if (!IS_WEB && typeof EwogNative !== "undefined" && EwogNative?.native?.openExternal) {
            void EwogNative.native.openExternal(url);
        } else {
            window.open(url, "_blank", "noopener,noreferrer");
        }
    }
}

export interface AvatarLightboxOptions {
    url: string;
    title: string;
    subtitle?: string;
    filenameBase: string;
}

function AvatarLightboxModal({ url, title, subtitle, filenameBase, ...modalProps }: AvatarLightboxOptions & RenderModalProps) {
    const lang = useEwogLanguage();
    const [saving, setSaving] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const fullUrl = toHighResAvatarUrl(url, 1024);
    const showAlbum = canSaveToAlbum();

    async function handleSave() {
        if (saving) return;
        setSaving(true);
        try {
            await saveUrlToAlbum(fullUrl);
        } finally {
            setSaving(false);
        }
    }

    async function handleDownload() {
        if (downloading) return;
        setDownloading(true);
        try {
            await downloadMediaUrl(fullUrl, filenameBase);
        } finally {
            setDownloading(false);
        }
    }

    const actions: ModalAction[] = [
        {
            text: t("Copy Link", "Bağlantıyı Kopyala", lang),
            variant: "secondary",
            onClick: () => void copyWithToast(fullUrl, t("Avatar link copied.", "Profil resmi bağlantısı kopyalandı.", lang))
        },
        {
            text: downloading ? t("Downloading...", "İndiriliyor...", lang) : t("Download", "İndir", lang),
            variant: "secondary",
            loading: downloading,
            disabled: downloading,
            onClick: () => void handleDownload()
        }
    ];

    if (showAlbum) {
        actions.push({
            text: saving ? t("Saving...", "Kaydediliyor...", lang) : t("Save to Album", "Albüme Kaydet", lang),
            variant: "primary",
            loading: saving,
            disabled: saving,
            onClick: () => void handleSave()
        });
    }

    return (
        <Modal {...modalProps} size="lg" title={title} subtitle={subtitle} actions={actions}>
            <div className={cl("lightbox")}>
                <img className={cl("lightbox-img")} src={fullUrl} alt={title} />
            </div>
        </Modal>
    );
}

export function openAvatarLightbox(options: AvatarLightboxOptions) {
    openModal(props => <AvatarLightboxModal {...props} {...options} />);
}

function resolveAvatarPreview(report: Report): string | undefined {
    if (report.previewImageUrl) return toHighResAvatarUrl(report.previewImageUrl, 512);
    const lowerTitle = report.title?.toLowerCase() ?? "";
    if (categoryOf(report) === "profiles" && (lowerTitle.includes("profil resmini") || lowerTitle.includes("profile picture") || lowerTitle.includes("avatar")) && report.avatarUrl) {
        return toHighResAvatarUrl(report.avatarUrl, 512);
    }
    return undefined;
}

function avatarFilenameBase(report: Report): string {
    const handle = plain(report.text).replace(/^@/, "").trim() || report.userId || "profile";
    return `avatar-${handle}-${moment(reportTime(report)).format("YYYYMMDD-HHmm")}`;
}

function AvatarPreviewCard({ report, previewUrl }: { report: Report; previewUrl: string; }) {
    const lang = useEwogLanguage();
    const [saving, setSaving] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const previousUrl = report.previousImageUrl ? toHighResAvatarUrl(report.previousImageUrl, 128) : undefined;
    const fullPreviewUrl = toHighResAvatarUrl(previewUrl, 1024);
    const filenameBase = avatarFilenameBase(report);
    const title = report.title ?? t("Profile picture", "Profil resmi", lang);
    const subtitle = plain(report.text) || undefined;
    const showAlbum = canSaveToAlbum();

    async function handleSave() {
        if (saving) return;
        setSaving(true);
        try {
            await saveUrlToAlbum(fullPreviewUrl);
        } finally {
            setSaving(false);
        }
    }

    async function handleDownload() {
        if (downloading) return;
        setDownloading(true);
        try {
            await downloadMediaUrl(fullPreviewUrl, filenameBase);
        } finally {
            setDownloading(false);
        }
    }

    function openNewLightbox() {
        openAvatarLightbox({
            url: previewUrl,
            title,
            subtitle,
            filenameBase
        });
    }

    function openOldLightbox() {
        if (!report.previousImageUrl) return;
        openAvatarLightbox({
            url: report.previousImageUrl,
            title: `${title} (${t("Previous", "Eski", lang)})`,
            subtitle,
            filenameBase: `${filenameBase}-old`
        });
    }

    return (
        <div className={cl("avatar-preview")}>
            <div className={cl("avatar-stage")}>
                {previousUrl
                    ? (
                        <>
                            <Tooltip text={t("Enlarge previous avatar", "Eski profil resmini büyüt", lang)}>
                                {tooltipProps => (
                                    <Clickable {...tooltipProps} className={cl("avatar-old")} onClick={openOldLightbox}>
                                        <img src={previousUrl} alt={t("Previous avatar", "Eski profil resmi", lang)} loading="lazy" />
                                        <span className={cl("avatar-tag")}>{t("Old", "Eski", lang)}</span>
                                    </Clickable>
                                )}
                            </Tooltip>
                            <span className={cl("avatar-arrow")} aria-hidden="true">→</span>
                        </>
                    )
                    : null}
                <Tooltip text={t("Open full size (1024px)", "Tam boyutta aç (1024px)", lang)}>
                    {tooltipProps => (
                        <Clickable {...tooltipProps} className={cl("avatar-new")} onClick={openNewLightbox}>
                            <div className={cl("avatar-frame")}>
                                <img className={cl("avatar-large")} src={previewUrl} alt={t("New avatar", "Yeni profil resmi", lang)} loading="lazy" />
                                <span className={cl("avatar-zoom-hint")} aria-hidden="true">
                                    <ExpandIcon />
                                </span>
                            </div>
                            {previousUrl ? <span className={cl("avatar-tag", "avatar-tag-new")}>{t("New", "Yeni", lang)}</span> : null}
                        </Clickable>
                    )}
                </Tooltip>
            </div>
            <div className={cl("avatar-controls")}>
                {showAlbum
                    ? (
                        <button
                            type="button"
                            className={cl("avatar-btn", "avatar-btn-primary")}
                            disabled={saving}
                            onClick={() => void handleSave()}
                        >
                            <AlbumIcon />
                            <span>{saving ? t("Saving...", "Kaydediliyor...", lang) : t("Save to Album", "Albüme Kaydet", lang)}</span>
                        </button>
                    )
                    : null}
                <button
                    type="button"
                    className={cl("avatar-btn")}
                    disabled={downloading}
                    onClick={() => void handleDownload()}
                >
                    <DownloadIcon />
                    <span>{downloading ? t("Downloading...", "İndiriliyor...", lang) : t("Download", "İndir", lang)}</span>
                </button>
                <button
                    type="button"
                    className={cl("avatar-btn")}
                    onClick={openNewLightbox}
                >
                    <ExpandIcon />
                    <span>{t("Enlarge", "Büyüt", lang)}</span>
                </button>
            </div>
        </div>
    );
}

function useVisibleReports() {
    const reports = useInbox(s => s.reports);
    const concealKey = useConcealKey();
    return useMemo(() => reports.filter(r => !isHiddenTarget(r)), [reports, concealKey]);
}

function countUnread(reports: Report[], lastSeen: Partial<Record<Category, number>>) {
    let count = 0;
    for (const report of reports) if (isUnread(report, lastSeen)) count++;
    return count;
}

const plain = (text: string) => text.replaceAll("**", "");
const previewOf = (report: Report) => report.title ? `${report.title}: ${plain(report.text)}` : plain(report.text);

function renderText(text: string) {
    return text.split("**").map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part);
}

function dayLabel(time: number, lang: EwogLanguage) {
    const day = moment(time);
    if (day.isSame(moment(), "day")) return t("Today", "Bugün", lang);
    if (day.isSame(moment().subtract(1, "day"), "day")) return t("Yesterday", "Dün", lang);
    return day.locale(lang === "tr" ? "tr" : "en").format("D MMMM YYYY");
}

function shortTime(time: number, lang: EwogLanguage) {
    const day = moment(time);
    return day.isSame(moment(), "day") ? day.format("HH:mm") : dayLabel(time, lang);
}

function confirmClear(view: Category | "all", date: string, lang: EwogLanguage) {
    Alerts.show({
        title: date
            ? t("Delete reports for the selected date?", "Seçili tarihteki raporlar silinsin mi?", lang)
            : view === "all"
                ? t("Delete all reports?", "Tüm raporlar silinsin mi?", lang)
                : t(`Clear ${getCategoryName(view, lang)}?`, `${getCategoryName(view, lang)} temizlensin mi?`, lang),
        body: t("Visible, unstarred reports will be permanently deleted.", "Görünür, yıldızsız raporlar kalıcı olarak silinir.", lang),
        confirmText: t("Delete", "Sil", lang),
        cancelText: t("Cancel", "Vazgeç", lang),
        onConfirm: () => clearReports(view === "all" ? null : view, date)
    });
}

function ChatAvatar({ view }: { view: View; }) {
    const { icon, color } = viewInfo(view);
    return <div className={cl("chat-avatar")} style={{ backgroundColor: color }}>{icon}</div>;
}

function SpecialItem({ view, selected, onSelect }: { view: SpecialView; selected: boolean; onSelect(): void; }) {
    const lang = useEwogLanguage();
    const meta = SPECIAL_VIEWS[view];
    return (
        <Clickable className={cl("chat", { selected })} onClick={onSelect}>
            <ChatAvatar view={view} />
            <div className={cl("chat-body")}>
                <div className={cl("chat-top")}>
                    <span className={cl("chat-name")}>{t(meta.name, meta.nameTr, lang)}</span>
                </div>
                <div className={cl("chat-bottom")}>
                    <span className={cl("chat-preview")}>{t(meta.preview, meta.previewTr, lang)}</span>
                </div>
            </div>
        </Clickable>
    );
}

function ChatItem({ view, reports, selected, onSelect }: { view: Category | "all"; reports: Report[]; selected: boolean; onSelect(): void; }) {
    const lang = useEwogLanguage();
    const lastSeen = useInbox(s => s.lastSeen);
    const last = reports.at(-1);
    const unread = useMemo(() => countUnread(reports, lastSeen), [reports, lastSeen]);

    return (
        <Clickable className={cl("chat", { selected })} onClick={onSelect}>
            <ChatAvatar view={view} />
            <div className={cl("chat-body")}>
                <div className={cl("chat-top")}>
                    <span className={cl("chat-name")}>{viewTitle(view, lang)}</span>
                    {last ? <span className={cl("chat-time", { unread: unread > 0 })}>{shortTime(reportTime(last), lang)}</span> : null}
                </div>
                <div className={cl("chat-bottom")}>
                    <span className={cl("chat-preview")}>{last ? previewOf(last) : t("No reports yet", "Henüz rapor yok", lang)}</span>
                    {unread ? <span className={cl("chat-unread")}>{unread}</span> : null}
                </div>
            </div>
        </Clickable>
    );
}

const TONE_LABELS: Record<Tone, readonly [string, string]> = {
    mention: ["Direct mention", "Doğrudan etiket"],
    role: ["Role mention", "Rol etiketi"],
    everyone: ["@everyone", "@everyone"],
    reply: ["Reply", "Yanıt"],
    keyword: ["Keyword", "Kelime"],
    danger: ["Critical", "Önemli"],
    warning: ["Warning", "Uyarı"],
    success: ["Positive", "Olumlu"],
    info: ["Info", "Bilgi"],
    neutral: ["Other", "Diğer"]
};

function ReportRow({ report, showCategory }: { report: Report; showCategory: boolean; }) {
    const lang = useEwogLanguage();
    const { userId, avatarUrl, jump } = report;
    const messageLink = parseJump(jump) ? jump : undefined;
    const previewUrl = resolveAvatarPreview(report);

    return (
        <div className={cl("row")}>
            {avatarUrl && userId
                ? <img className={cl("avatar")} src={avatarUrl} alt="" onClick={() => openUserProfile(userId)} />
                : <div className={cl("avatar", "avatar-ewog")}>E</div>}
            <div className={cl("bubble", { toned: Boolean(report.tone) })} style={report.tone ? { "--einbox-tone": TONES[report.tone] } as CSSProperties : undefined}>
                {showCategory ? <div className={cl("bubble-category")}>{getCategoryName(categoryOf(report), lang)}</div> : null}
                {report.title ? <div className={cl("bubble-title")}>{report.title}</div> : null}
                {jump
                    ? <Clickable className={cl("text", "jump")} onClick={() => jumpTo(jump)}>{renderText(report.text)}</Clickable>
                    : <div className={cl("text")}>{renderText(report.text)}</div>}
                {report.lines?.map((line, i) => <div key={i} className={cl("line")}>{line}</div>)}
                {previewUrl ? <AvatarPreviewCard report={report} previewUrl={previewUrl} /> : null}
                {report.members?.length
                    ? (
                        <div className={cl("members")}>
                            <div className={cl("members-label")}>{t(`${report.members.length} in voice`, `Seste ${report.members.length} kişi`, lang)}</div>
                            {report.members.map(m => (
                                <Clickable key={m.id} className={cl("member")} onClick={() => openUserProfile(m.id)}>
                                    {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : <span className={cl("member-fallback")}>{m.name[0]}</span>}
                                    <span className={cl("member-name")}>{m.name}</span>
                                    {m.detail ? <span className={cl("member-detail")}>{m.detail}</span> : null}
                                </Clickable>
                            ))}
                        </div>
                    )
                    : null}
                {userId
                    ? <Clickable className={cl("id")} onClick={() => copyWithToast(userId, t("User ID copied.", "Kullanıcı kimliği kopyalandı.", lang))}>ID: {userId}</Clickable>
                    : null}
                {messageLink
                    ? (
                        <div className={cl("actions")}>
                            <Clickable className={cl("action")} onClick={() => void replyTo(messageLink)}>{t("↩ Reply", "↩ Yanıtla", lang)}</Clickable>
                        </div>
                    )
                    : null}
                <div className={cl("meta")}>
                    <span>{moment(reportTime(report)).format("HH:mm")}</span>
                    <Tooltip text={report.starred ? t("Remove star", "Yıldızı kaldır", lang) : t("Star report", "Yıldızla", lang)}>
                        {tooltipProps => (
                            <Clickable {...tooltipProps} className={cl("star", { starred: Boolean(report.starred) })} onClick={() => toggleStar(report.id)}>
                                {report.starred ? "★" : "☆"}
                            </Clickable>
                        )}
                    </Tooltip>
                    <Tooltip text={t("Delete report", "Raporu sil", lang)}>
                        {tooltipProps => (
                            <Clickable {...tooltipProps} className={cl("delete")} onClick={() => deleteReport(report.id)}>
                                <TrashIcon width={14} height={14} />
                            </Clickable>
                        )}
                    </Tooltip>
                </div>
            </div>
        </div>
    );
}

type Filter = "all" | "starred" | Tone;

const REPORT_PAGE = 100;

function Conversation({ view, reports, date, onDate }: {
    view: Category | "all";
    reports: Report[];
    date: string;
    onDate(value: string): void;
}) {
    const lang = useEwogLanguage();
    const [query, setQuery] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [limit, setLimit] = useState(REPORT_PAGE);
    const days = useDaily(state => state.days);
    const dates = useMemo(() => [...new Set([...reports.map(report => dayKey(reportTime(report))), ...Object.keys(days)])], [reports, days]);
    const day = date.length === 10 ? days[date] : undefined;
    const daily = day ? fullDay(day) : undefined;
    const inView = useMemo(
        () => reports.filter(report => (view === "all" || categoryOf(report) === view) && (!date || dayKey(reportTime(report)).startsWith(date))),
        [reports, view, date]
    );
    const tones = useMemo(() => [...new Set(inView.map(r => r.tone).filter((tone): tone is Tone => Boolean(tone)))], [inView]);
    const visible = useMemo(() => {
        const matches = reportSearch(query);
        return inView.filter(r => (filter === "all" || (filter === "starred" ? r.starred : r.tone === filter)) && matches(r));
    }, [inView, filter, query]);
    const messagesRef = useRef<HTMLDivElement>(null);

    const latest = inView.at(-1)?.id;
    const lastReceived = useMemo(() => inView.reduce((max, report) => Math.max(max, report.time), 0), [inView]);
    useEffect(() => {
        if (!date) void markSeen(view === "all" ? CATEGORY_KEYS : [view]);
    }, [view, date, lastReceived]);

    useEffect(() => {
        if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }, [view, date, query, filter, latest]);

    const shown = visible.slice(-limit);
    const countLabel = visible.length
        ? (visible.length === 1 ? t("1 report", "1 rapor", lang) : t(`${visible.length} reports`, `${visible.length} rapor`, lang))
        : t("No reports", "Rapor yok", lang);

    return (
        <div className={cl("conversation")}>
            <PaneHeader icon={viewInfo(view).icon} color={viewInfo(view).color} title={viewTitle(view, lang)} subtitle={countLabel}>
                <Button variant="dangerSecondary" size="small" disabled={!inView.length} onClick={() => confirmClear(view, date, lang)}>
                    {date ? t("Clear selected date", "Seçili tarihi temizle", lang) : t("Clear feed", "Sohbeti temizle", lang)}
                </Button>
            </PaneHeader>
            <div className="vc-einbox-history-controls">
                <DateFilter dates={dates} value={date} onChange={value => { setLimit(REPORT_PAGE); onDate(value); }} />
                {view === "all" ? <div className="vc-einbox-history-actions">
                    <Button variant="secondary" size="small" onClick={exportHistoryFile}>{t("Back up history", "Geçmişi yedekle", lang)}</Button>
                    <Button variant="secondary" size="small" onClick={importHistoryFile}>{t("Import", "İçeri aktar", lang)}</Button>
                </div> : null}
                {daily ? (
                    <small>
                        {t(
                            `${daily.messages} sent messages · ${formatVoice(daily.voice)} in voice · ${formatVoice(Object.values(daily.games).reduce((total, time) => total + time, 0))} in games`,
                            `${daily.messages} gönderilen mesaj · ${formatVoice(daily.voice)} seste · ${formatVoice(Object.values(daily.games).reduce((total, time) => total + time, 0))} oyunda`,
                            lang
                        )}
                    </small>
                ) : null}
            </div>
            <div className={cl("toolbar")}>
                <div className={cl("filters")}>
                    <Clickable className={cl("filter", { selected: filter === "all" })} onClick={() => { setLimit(REPORT_PAGE); setFilter("all"); }}>{t("All", "Tümü", lang)}</Clickable>
                    <Clickable className={cl("filter", { selected: filter === "starred" })} onClick={() => { setLimit(REPORT_PAGE); setFilter("starred"); }}>{t("★ Starred", "★ Yıldızlı", lang)}</Clickable>
                    {tones.map(tone => (
                        <Clickable key={tone} className={cl("filter", { selected: filter === tone })} style={{ "--einbox-tone": TONES[tone] } as CSSProperties} onClick={() => { setLimit(REPORT_PAGE); setFilter(tone); }}>
                            <span className={cl("dot")} />{t(TONE_LABELS[tone][0], TONE_LABELS[tone][1], lang)}
                        </Clickable>
                    ))}
                </div>
                <div className={cl("search")}>
                    <TextInput
                        value={query}
                        onChange={value => { setLimit(REPORT_PAGE); setQuery(value); }}
                        placeholder={t("Search text, ID, or message link", "Metin, ID veya mesaj linki ara", lang)}
                        aria-label={t("Search reports by text, ID, or message link", "Raporlarda metin, ID veya mesaj linki ara", lang)}
                    />
                </div>
            </div>
            <div ref={messagesRef} className={cl("messages")}>
                {visible.length > shown.length ? (
                    <div className="vc-einbox-history-older">
                        <Button variant="secondary" size="small" onClick={() => {
                            const previousHeight = messagesRef.current?.scrollHeight ?? 0;
                            const previousTop = messagesRef.current?.scrollTop ?? 0;
                            setLimit(limit + REPORT_PAGE);
                            requestAnimationFrame(() => {
                                if (messagesRef.current) messagesRef.current.scrollTop = previousTop + messagesRef.current.scrollHeight - previousHeight;
                            });
                        }}>{t("Show older reports", "Daha eski raporları göster", lang)}</Button>
                    </div>
                ) : null}
                {shown.length
                    ? shown.map((report, i) => (
                        <React.Fragment key={report.id}>
                            {i === 0 || dayLabel(reportTime(shown[i - 1]), lang) !== dayLabel(reportTime(report), lang)
                                ? <div className={cl("day")}><span>{dayLabel(reportTime(report), lang)}</span></div>
                                : null}
                            <ReportRow report={report} showCategory={view === "all"} />
                        </React.Fragment>
                    ))
                    : <div className={cl("empty")}>{inView.length
                        ? t("No reports match this filter.", "Bu filtreye uyan rapor yok.", lang)
                        : date
                            ? t("No reports for the selected date.", "Seçili tarihte rapor yok.", lang)
                            : t("No reports in this feed yet.", "Bu sohbette henüz rapor yok.", lang)}</div>}
            </div>
            <div className={cl("footer")}>{t("Only Ewog can post in this feed.", "Bu sohbete sadece Ewog yazabilir.", lang)}</div>
        </div>
    );
}

function isValidInboxView(candidate: unknown): candidate is View {
    if (candidate === "all") return true;
    if (typeof candidate !== "string") return false;
    return Object.hasOwn(SPECIAL_VIEWS, candidate) || Object.hasOwn(CATEGORIES, candidate);
}

function resolveInboxView(candidate: unknown): View | null {
    if (candidate === "userDetails" || candidate === "unifiedSearch") return "searchAndUsers";
    return isValidInboxView(candidate) ? candidate : null;
}

function InboxPage() {
    const lang = useEwogLanguage();
    const [view, setView] = useState<View>(() => {
        const initial = resolveInboxView(consumePendingInboxView());
        return initial ?? "all";
    });
    const [date, setDate] = useState("");
    const [sidebarQuery, setSidebarQuery] = useState("");
    const [collapsedSections, setCollapsedSections] = useState<Record<SidebarGroupId, boolean>>(loadCollapsedState);
    const { notify } = reportsSettings.use(NOTIFY_MASTER_KEY);
    const reports = useVisibleReports();
    useSettings(SPECIAL_SETTING_PATHS);
    const specials = SPECIAL_KEYS.filter(v => (!IS_WEB || (v !== "mediaAlbums" && v !== "captures" && v !== "storageCache")) && (SPECIAL_VIEWS[v].plugin === "ReportsHub" || isPluginEnabled(SPECIAL_VIEWS[v].plugin)));
    const enabledSet = useMemo(() => new Set(specials), [specials]);
    const Special = isSpecial(view) && specials.includes(view) ? SPECIAL_VIEWS[view].Component : null;

    const toggleSection = (key: SidebarGroupId) => {
        setCollapsedSections(prev => {
            const next = { ...prev, [key]: !prev[key] };
            try {
                localStorage.setItem(SIDEBAR_COLLAPSE_KEY, JSON.stringify(next));
            } catch {
                // Ignore storage quota errors
            }
            return next;
        });
    };

    const q = sidebarQuery.trim().toLowerCase();
    const matchesQuery = (v: View) => {
        if (!q) return true;
        const info = viewInfo(v);
        const hay = `${info.name} ${info.nameTr} ${"preview" in info ? info.preview : ""} ${"previewTr" in info ? info.previewTr : ""}`.toLowerCase();
        return hay.includes(q);
    };

    const reportItems = (["all", ...CATEGORY_KEYS] as const).filter(matchesQuery);
    const dataLabItems = DATA_LAB_ORDER.filter(v => enabledSet.has(v) && matchesQuery(v));
    const socialItems = SOCIAL_VIEWS.filter(v => enabledSet.has(v) && matchesQuery(v));
    const mediaItems = MEDIA_VIEWS.filter(v => enabledSet.has(v) && matchesQuery(v));
    const systemItems = SYSTEM_VIEWS.filter(v => enabledSet.has(v) && matchesQuery(v));
    const hasSearchFilter = q.length > 0;

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; }>;
            const resolved = resolveInboxView(detail?.view);
            if (resolved) {
                consumePendingInboxView();
                setView(resolved);
            }
        };
        window.addEventListener("ewog:einbox-select", onSelect);
        return () => window.removeEventListener("ewog:einbox-select", onSelect);
    }, []);

    const lastSeen = useInbox(s => s.lastSeen);
    const unread = useMemo(() => countUnread(reports, lastSeen), [reports, lastSeen]);
    const byCategory = useMemo(() => {
        const map = new Map<Category, Report[]>();
        for (const report of reports) {
            const category = categoryOf(report);
            let list = map.get(category);
            if (!list) {
                list = [];
                map.set(category, list);
            }
            list.push(report);
        }
        return map;
    }, [reports]);

    return (
        <div className={cl("page")}>
            <aside className={cl("sidebar")}>
                <div className={cl("sidebar-header")}>
                    <span>{t("Ewog Reports", "Ewog Raporları", lang)}</span>
                    <div className={cl("sidebar-header-right")}>
                        <Tooltip text={notify ? t("Notifications ON — click to mute all", "Bildirimler AÇIK — susturmak için tıkla", lang) : t("Notifications MUTED — click to unmute", "Bildirimler SESSİZDE — açmak için tıkla", lang)}>
                            {tooltipProps => (
                                <Clickable
                                    {...tooltipProps}
                                    className={cl("notify-quick-btn", { muted: !notify })}
                                    onClick={() => {
                                        reportsSettings.store.notify = !notify;
                                    }}
                                >
                                    {notify ? "🔔" : "🔕"}
                                </Clickable>
                            )}
                        </Tooltip>
                        {unread ? <span className={cl("chat-unread")}>{unread}</span> : null}
                    </div>
                </div>
                <div className={cl("sidebar-search")}>
                    <TextInput
                        value={sidebarQuery}
                        onChange={setSidebarQuery}
                        placeholder={t("Filter sections...", "Bölüm ara...", lang)}
                    />
                </div>
                <div className={cl("chats")}>
                    {reportItems.length > 0 ? (
                        <>
                            <button
                                type="button"
                                className={cl("section-toggle", "section-toggle-reports")}
                                onClick={() => toggleSection("reports")}
                                aria-expanded={hasSearchFilter || !collapsedSections.reports}
                            >
                                <span className={cl("section-chevron")}>{!hasSearchFilter && collapsedSections.reports ? "▸" : "▾"}</span>
                                <span>{t("Reports", "Raporlar", lang)}</span>
                                <span className={cl("section-count")}>{reportItems.length}</span>
                            </button>
                            {(hasSearchFilter || !collapsedSections.reports) && reportItems.map(v => (
                                <ChatItem
                                    key={v}
                                    view={v}
                                    reports={v === "all" ? reports : byCategory.get(v) ?? EMPTY_REPORTS}
                                    selected={view === v}
                                    onSelect={() => setView(v)}
                                />
                            ))}
                        </>
                    ) : null}

                    {socialItems.length > 0 ? (
                        <>
                            <button
                                type="button"
                                className={cl("section-toggle", "section-toggle-social")}
                                onClick={() => toggleSection("social")}
                                aria-expanded={hasSearchFilter || !collapsedSections.social}
                            >
                                <span className={cl("section-chevron")}>{!hasSearchFilter && collapsedSections.social ? "▸" : "▾"}</span>
                                <span>{t("People & Social", "Kişiler ve Sosyal", lang)}</span>
                                <span className={cl("section-count")}>{socialItems.length}</span>
                            </button>
                            {(hasSearchFilter || !collapsedSections.social) && socialItems.map(v => <SpecialItem key={v} view={v} selected={view === v} onSelect={() => setView(v)} />)}
                        </>
                    ) : null}

                    {mediaItems.length > 0 ? (
                        <>
                            <button
                                type="button"
                                className={cl("section-toggle", "section-toggle-media")}
                                onClick={() => toggleSection("media")}
                                aria-expanded={hasSearchFilter || !collapsedSections.media}
                            >
                                <span className={cl("section-chevron")}>{!hasSearchFilter && collapsedSections.media ? "▸" : "▾"}</span>
                                <span>{t("Media & Saved", "Medya ve Kayıtlar", lang)}</span>
                                <span className={cl("section-count")}>{mediaItems.length}</span>
                            </button>
                            {(hasSearchFilter || !collapsedSections.media) && mediaItems.map(v => <SpecialItem key={v} view={v} selected={view === v} onSelect={() => setView(v)} />)}
                        </>
                    ) : null}

                    {systemItems.length > 0 ? (
                        <>
                            <button
                                type="button"
                                className={cl("section-toggle", "section-toggle-system")}
                                onClick={() => toggleSection("system")}
                                aria-expanded={hasSearchFilter || !collapsedSections.system}
                            >
                                <span className={cl("section-chevron")}>{!hasSearchFilter && collapsedSections.system ? "▸" : "▾"}</span>
                                <span>{t("Control & System", "Yönetim ve Sistem", lang)}</span>
                                <span className={cl("section-count")}>{systemItems.length}</span>
                            </button>
                            {(hasSearchFilter || !collapsedSections.system) && systemItems.map(v => <SpecialItem key={v} view={v} selected={view === v} onSelect={() => setView(v)} />)}
                        </>
                    ) : null}

                    {dataLabItems.length > 0 ? (
                        <>
                            <button
                                type="button"
                                className={cl("section-toggle", "section-toggle-lab")}
                                onClick={() => toggleSection("dataLab")}
                                aria-expanded={hasSearchFilter || !collapsedSections.dataLab}
                            >
                                <span className={cl("section-chevron")}>{!hasSearchFilter && collapsedSections.dataLab ? "▸" : "▾"}</span>
                                <span>{t("Discord Data Lab", "Discord Veri Laboratuvarı", lang)}</span>
                                <span className={cl("section-count", "section-count-lab")}>{dataLabItems.length}</span>
                            </button>
                            {(hasSearchFilter || !collapsedSections.dataLab) && dataLabItems.map(v => <SpecialItem key={v} view={v} selected={view === v} onSelect={() => setView(v)} />)}
                        </>
                    ) : null}

                    {hasSearchFilter && reportItems.length === 0 && dataLabItems.length === 0 && socialItems.length === 0 && mediaItems.length === 0 && systemItems.length === 0 ? (
                        <div className={cl("sidebar-empty")}>{t("No matching sections.", "Eşleşen bölüm bulunamadı.", lang)}</div>
                    ) : null}
                </div>
            </aside>
            <section key={view} className={cl("pane")}>
                {Special ? <Special /> : isSpecial(view)
                    ? <div className={cl("empty")}>{t(
                        `Enable the ${SPECIAL_VIEWS[view].plugin} plugin to open this view.`,
                        `Bu görünümü açmak için ${SPECIAL_VIEWS[view].plugin} eklentisini etkinleştir.`,
                        lang
                    )}</div>
                    : <Conversation view={view} reports={reports} date={date} onDate={setDate} />}
            </section>
        </div>
    );
}

const EMPTY_REPORTS: Report[] = [];

function InboxLink() {
    const lang = useEwogLanguage();
    const reports = useVisibleReports();
    const lastSeen = useInbox(s => s.lastSeen);
    const unread = useMemo(() => countUnread(reports, lastSeen), [reports, lastSeen]);

    return (
        <NavLink selected={location.pathname === ROUTE} route={ROUTE} icon={InboxIcon} text={t("Ewog Reports", "Ewog Raporları", lang)}>
            {unread ? <NumberBadge count={unread} /> : null}
        </NavLink>
    );
}

export const renderInboxLink = ErrorBoundary.wrap(InboxLink, { noop: true });
export const renderInboxPage = ErrorBoundary.wrap(InboxPage);
