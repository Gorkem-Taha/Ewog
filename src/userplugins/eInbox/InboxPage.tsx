import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import type { ModalAction, RenderModalProps } from "@ewog/discord-types";
import { UnifiedSearchView } from "@userplugins/eBirlesikArama";
import DailyView from "@userplugins/eDaily/DailyView";
import { dayKey, formatVoice, fullDay, useDaily } from "@userplugins/eDaily/store";
import { UserSummaryPane } from "@userplugins/eKullaniciOzeti";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { MediaAlbumView, saveUrlToAlbum } from "@userplugins/eMedyaAlbumu.desktop";
import { PerfView } from "@userplugins/ePerformans/PerfView";
import { VoiceLogView } from "@userplugins/eSesGunlugu/VoiceLogView";
import { CapturesView } from "@userplugins/eSesKayit.desktop";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { findComponentByCodeLazy } from "@webpack";
import { Alerts, Clickable, Modal, moment, openModal, React, showToast, TextInput, Tooltip, useEffect, useMemo, useRef, useState } from "@webpack/common";
import type { ComponentType, CSSProperties, SVGProps } from "react";

import { parseJump, replyTo } from "./actions";
import { DateFilter } from "./DateFilter";
import { exportHistoryFile, importHistoryFile } from "./historyBackup";
import { PaneHeader } from "./PaneHeader";
import { reportSearch } from "./search";
import { CATEGORIES, Category, CATEGORY_KEYS, categoryOf, clearReports, deleteReport, isUnread, jumpTo, markSeen, Report, reportTime, ROUTE, toggleStar, type Tone, TONES, useInbox } from "./store";
import { consumePendingInboxView, VIEW_META } from "./viewMeta";

const cl = classNameFactory("vc-einbox-");

const SPECIAL_VIEWS = {
    voiceLog: { ...VIEW_META.voiceLog, Component: VoiceLogView },
    perf: { ...VIEW_META.perf, Component: PerfView },
    userDetails: { plugin: "EKullaniciOzeti", name: "Kullanıcı özeti", icon: "◎", color: "#8566a2", preview: "Kullanıcı kimliğine göre geçmiş", Component: UserSummaryPane },
    unifiedSearch: { plugin: "EBirlesikArama", name: "Birleşik arama", icon: "⌕", color: "#476eaa", preview: "Raporlar ve gönderilen dosyalar", Component: UnifiedSearchView },
    mediaAlbums: { plugin: "EMedyaAlbumu", name: "Medya albümleri", icon: "▧", color: "#7064b2", preview: "Kaydettiğin fotoğraf ve videolar", Component: MediaAlbumView },
    captures: { ...VIEW_META.captures, Component: CapturesView },
    daily: { ...VIEW_META.daily, Component: DailyView }
};

type SpecialView = keyof typeof SPECIAL_VIEWS;
type View = Category | "all" | SpecialView;

const SPECIAL_KEYS = Object.keys(SPECIAL_VIEWS) as SpecialView[];
const SPECIAL_SETTING_PATHS = SPECIAL_KEYS.map(view => `plugins.${SPECIAL_VIEWS[view].plugin}.enabled` as const);
const ALL_VIEW = { name: "Tüm raporlar", icon: "E", color: "#9214c4" };

const isSpecial = (view: View): view is SpecialView => Object.hasOwn(SPECIAL_VIEWS, view);
const viewInfo = (view: View) => view === "all" ? ALL_VIEW : isSpecial(view) ? SPECIAL_VIEWS[view] : CATEGORIES[view];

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
        <svg {...props} width={20} height={20} viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C6.48 2 2 6.02 2 11c0 2.7 1.32 5.12 3.4 6.78L4.5 22l4.3-2.37c1 .25 2.08.37 3.2.37 5.52 0 10-4.02 10-9S17.52 2 12 2Zm-4 10a1.25 1.25 0 1 1 0-2.5A1.25 1.25 0 0 1 8 12Zm4 0a1.25 1.25 0 1 1 0-2.5A1.25 1.25 0 0 1 12 12Zm4 0a1.25 1.25 0 1 1 0-2.5A1.25 1.25 0 0 1 16 12Z" />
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
    return !IS_WEB && isPluginEnabled("EMedyaAlbumu");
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
    return cleaned || "profil-resmi";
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
        showToast({ text: "Profil resmi indirildi.", variant: "success" });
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
            text: "Bağlantıyı Kopyala",
            variant: "secondary",
            onClick: () => void copyWithToast(fullUrl, "Profil resmi bağlantısı kopyalandı.")
        },
        {
            text: downloading ? "İndiriliyor..." : "İndir",
            variant: "secondary",
            loading: downloading,
            disabled: downloading,
            onClick: () => void handleDownload()
        }
    ];

    if (showAlbum) {
        actions.push({
            text: saving ? "Kaydediliyor..." : "Albüme Kaydet",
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
    if (categoryOf(report) === "profiles" && report.title?.includes("profil resmini") && report.avatarUrl) {
        return toHighResAvatarUrl(report.avatarUrl, 512);
    }
    return undefined;
}

function avatarFilenameBase(report: Report): string {
    const handle = plain(report.text).replace(/^@/, "").trim() || report.userId || "profil";
    return `avatar-${handle}-${moment(reportTime(report)).format("YYYYMMDD-HHmm")}`;
}

function AvatarPreviewCard({ report, previewUrl }: { report: Report; previewUrl: string; }) {
    const [saving, setSaving] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const previousUrl = report.previousImageUrl ? toHighResAvatarUrl(report.previousImageUrl, 128) : undefined;
    const fullPreviewUrl = toHighResAvatarUrl(previewUrl, 1024);
    const filenameBase = avatarFilenameBase(report);
    const title = report.title ?? "Profil resmi";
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
            title: `${title} (Eski)`,
            subtitle,
            filenameBase: `${filenameBase}-eski`
        });
    }

    return (
        <div className={cl("avatar-preview")}>
            <div className={cl("avatar-stage")}>
                {previousUrl
                    ? (
                        <>
                            <Tooltip text="Eski profil resmini büyüt">
                                {tooltipProps => (
                                    <Clickable {...tooltipProps} className={cl("avatar-old")} onClick={openOldLightbox}>
                                        <img src={previousUrl} alt="Eski profil resmi" loading="lazy" />
                                        <span className={cl("avatar-tag")}>Eski</span>
                                    </Clickable>
                                )}
                            </Tooltip>
                            <span className={cl("avatar-arrow")} aria-hidden="true">→</span>
                        </>
                    )
                    : null}
                <Tooltip text="Tam boyutta aç (1024px)">
                    {tooltipProps => (
                        <Clickable {...tooltipProps} className={cl("avatar-new")} onClick={openNewLightbox}>
                            <div className={cl("avatar-frame")}>
                                <img className={cl("avatar-large")} src={previewUrl} alt="Yeni profil resmi" loading="lazy" />
                                <span className={cl("avatar-zoom-hint")} aria-hidden="true">
                                    <ExpandIcon />
                                </span>
                            </div>
                            {previousUrl ? <span className={cl("avatar-tag", "avatar-tag-new")}>Yeni</span> : null}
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
                            <span>{saving ? "Kaydediliyor..." : "Albüme Kaydet"}</span>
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
                    <span>{downloading ? "İndiriliyor..." : "İndir"}</span>
                </button>
                <button
                    type="button"
                    className={cl("avatar-btn")}
                    onClick={openNewLightbox}
                >
                    <ExpandIcon />
                    <span>Büyüt</span>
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

function dayLabel(time: number) {
    const day = moment(time);
    if (day.isSame(moment(), "day")) return "Bugün";
    if (day.isSame(moment().subtract(1, "day"), "day")) return "Dün";
    return day.locale("tr").format("D MMMM YYYY");
}

function shortTime(time: number) {
    const day = moment(time);
    return day.isSame(moment(), "day") ? day.format("HH:mm") : dayLabel(time);
}

function confirmClear(view: Category | "all", date: string) {
    Alerts.show({
        title: date ? "Seçili tarihteki raporlar silinsin mi?" : view === "all" ? "Tüm raporlar silinsin mi?" : `${CATEGORIES[view].name} temizlensin mi?`,
        body: "Görünür, yıldızsız raporlar kalıcı olarak silinir.",
        confirmText: "Sil",
        cancelText: "Vazgeç",
        onConfirm: () => clearReports(view === "all" ? null : view, date)
    });
}

function ChatAvatar({ view }: { view: View; }) {
    const { icon, color } = viewInfo(view);
    return <div className={cl("chat-avatar")} style={{ backgroundColor: color }}>{icon}</div>;
}

function SpecialItem({ view, selected, onSelect }: { view: SpecialView; selected: boolean; onSelect(): void; }) {
    return (
        <Clickable className={cl("chat", { selected })} onClick={onSelect}>
            <ChatAvatar view={view} />
            <div className={cl("chat-body")}>
                <div className={cl("chat-top")}>
                    <span className={cl("chat-name")}>{SPECIAL_VIEWS[view].name}</span>
                </div>
                <div className={cl("chat-bottom")}>
                    <span className={cl("chat-preview")}>{SPECIAL_VIEWS[view].preview}</span>
                </div>
            </div>
        </Clickable>
    );
}

function ChatItem({ view, reports, selected, onSelect }: { view: Category | "all"; reports: Report[]; selected: boolean; onSelect(): void; }) {
    const lastSeen = useInbox(s => s.lastSeen);
    const last = reports.at(-1);
    const unread = useMemo(() => countUnread(reports, lastSeen), [reports, lastSeen]);

    return (
        <Clickable className={cl("chat", { selected })} onClick={onSelect}>
            <ChatAvatar view={view} />
            <div className={cl("chat-body")}>
                <div className={cl("chat-top")}>
                    <span className={cl("chat-name")}>{viewInfo(view).name}</span>
                    {last ? <span className={cl("chat-time", { unread: unread > 0 })}>{shortTime(reportTime(last))}</span> : null}
                </div>
                <div className={cl("chat-bottom")}>
                    <span className={cl("chat-preview")}>{last ? previewOf(last) : "Henüz rapor yok"}</span>
                    {unread ? <span className={cl("chat-unread")}>{unread}</span> : null}
                </div>
            </div>
        </Clickable>
    );
}

const TONE_NAMES: Record<Tone, string> = {
    mention: "Doğrudan etiket",
    role: "Rol etiketi",
    everyone: "@everyone",
    reply: "Yanıt",
    keyword: "Kelime",
    danger: "Önemli",
    warning: "Uyarı",
    success: "Olumlu",
    info: "Bilgi",
    neutral: "Diğer"
};

function ReportRow({ report, showCategory }: { report: Report; showCategory: boolean; }) {
    const { userId, avatarUrl, jump } = report;
    const messageLink = parseJump(jump) ? jump : undefined;
    const previewUrl = resolveAvatarPreview(report);

    return (
        <div className={cl("row")}>
            {avatarUrl && userId
                ? <img className={cl("avatar")} src={avatarUrl} alt="" onClick={() => openUserProfile(userId)} />
                : <div className={cl("avatar", "avatar-ewog")}>E</div>}
            <div className={cl("bubble", { toned: Boolean(report.tone) })} style={report.tone ? { "--einbox-tone": TONES[report.tone] } as CSSProperties : undefined}>
                {showCategory ? <div className={cl("bubble-category")}>{CATEGORIES[categoryOf(report)].name}</div> : null}
                {report.title ? <div className={cl("bubble-title")}>{report.title}</div> : null}
                {jump
                    ? <Clickable className={cl("text", "jump")} onClick={() => jumpTo(jump)}>{renderText(report.text)}</Clickable>
                    : <div className={cl("text")}>{renderText(report.text)}</div>}
                {report.lines?.map((line, i) => <div key={i} className={cl("line")}>{line}</div>)}
                {previewUrl ? <AvatarPreviewCard report={report} previewUrl={previewUrl} /> : null}
                {report.members?.length
                    ? (
                        <div className={cl("members")}>
                            <div className={cl("members-label")}>Seste {report.members.length} kişi</div>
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
                    ? <Clickable className={cl("id")} onClick={() => copyWithToast(userId, "Kullanıcı kimliği kopyalandı.")}>ID: {userId}</Clickable>
                    : null}
                {messageLink
                    ? (
                        <div className={cl("actions")}>
                            <Clickable className={cl("action")} onClick={() => void replyTo(messageLink)}>↩ Yanıtla</Clickable>
                        </div>
                    )
                    : null}
                <div className={cl("meta")}>
                    <span>{moment(reportTime(report)).format("HH:mm")}</span>
                    <Tooltip text={report.starred ? "Yıldızı kaldır" : "Yıldızla"}>
                        {tooltipProps => (
                            <Clickable {...tooltipProps} className={cl("star", { starred: Boolean(report.starred) })} onClick={() => toggleStar(report.id)}>
                                {report.starred ? "★" : "☆"}
                            </Clickable>
                        )}
                    </Tooltip>
                    <Tooltip text="Raporu sil">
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
    const tones = useMemo(() => [...new Set(inView.map(r => r.tone).filter((t): t is Tone => Boolean(t)))], [inView]);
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

    return (
        <div className={cl("conversation")}>
            <PaneHeader icon={viewInfo(view).icon} color={viewInfo(view).color} title={viewInfo(view).name} subtitle={visible.length ? `${visible.length} rapor` : "Rapor yok"}>
                <Button variant="dangerSecondary" size="small" disabled={!inView.length} onClick={() => confirmClear(view, date)}>
                    {date ? "Seçili tarihi temizle" : "Sohbeti temizle"}
                </Button>
            </PaneHeader>
            <div className="vc-einbox-history-controls">
                <DateFilter dates={dates} value={date} onChange={value => { setLimit(REPORT_PAGE); onDate(value); }} />
                {view === "all" ? <div className="vc-einbox-history-actions">
                    <Button variant="secondary" size="small" onClick={exportHistoryFile}>Geçmişi yedekle</Button>
                    <Button variant="secondary" size="small" onClick={importHistoryFile}>İçeri aktar</Button>
                </div> : null}
                {daily ? <small>{daily.messages} gönderilen mesaj · {formatVoice(daily.voice)} seste · {formatVoice(Object.values(daily.games).reduce((total, time) => total + time, 0))} oyunda</small> : null}
            </div>
            <div className={cl("toolbar")}>
                <div className={cl("filters")}>
                    <Clickable className={cl("filter", { selected: filter === "all" })} onClick={() => { setLimit(REPORT_PAGE); setFilter("all"); }}>Tümü</Clickable>
                    <Clickable className={cl("filter", { selected: filter === "starred" })} onClick={() => { setLimit(REPORT_PAGE); setFilter("starred"); }}>★ Yıldızlı</Clickable>
                    {tones.map(t => (
                        <Clickable key={t} className={cl("filter", { selected: filter === t })} style={{ "--einbox-tone": TONES[t] } as CSSProperties} onClick={() => { setLimit(REPORT_PAGE); setFilter(t); }}>
                            <span className={cl("dot")} />{TONE_NAMES[t]}
                        </Clickable>
                    ))}
                </div>
                <div className={cl("search")}>
                    <TextInput value={query} onChange={value => { setLimit(REPORT_PAGE); setQuery(value); }} placeholder="Metin, ID veya mesaj linki ara" aria-label="Raporlarda metin, ID veya mesaj linki ara" />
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
                        }}>Daha eski raporları göster</Button>
                    </div>
                ) : null}
                {shown.length
                    ? shown.map((report, i) => (
                        <React.Fragment key={report.id}>
                            {i === 0 || dayLabel(reportTime(shown[i - 1])) !== dayLabel(reportTime(report))
                                ? <div className={cl("day")}><span>{dayLabel(reportTime(report))}</span></div>
                                : null}
                            <ReportRow report={report} showCategory={view === "all"} />
                        </React.Fragment>
                    ))
                    : <div className={cl("empty")}>{inView.length ? "Bu filtreye uyan rapor yok." : date ? "Seçili tarihte rapor yok." : "Bu sohbette henüz rapor yok."}</div>}
            </div>
            <div className={cl("footer")}>Bu sohbete sadece Ewog yazabilir.</div>
        </div>
    );
}

function isValidInboxView(candidate: unknown): candidate is View {
    if (candidate === "all") return true;
    if (typeof candidate !== "string") return false;
    return Object.hasOwn(SPECIAL_VIEWS, candidate) || Object.hasOwn(CATEGORIES, candidate);
}

function InboxPage() {
    const [view, setView] = useState<View>(() => {
        const initial = consumePendingInboxView();
        return initial && isValidInboxView(initial) ? initial : "all";
    });
    const [date, setDate] = useState("");
    const reports = useVisibleReports();
    useSettings(SPECIAL_SETTING_PATHS);
    const specials = SPECIAL_KEYS.filter(v => (!IS_WEB || (v !== "mediaAlbums" && v !== "captures")) && isPluginEnabled(SPECIAL_VIEWS[v].plugin));
    const Special = isSpecial(view) && specials.includes(view) ? SPECIAL_VIEWS[view].Component : null;

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; }>;
            if (isValidInboxView(detail?.view)) {
                consumePendingInboxView();
                setView(detail.view);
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
                    <span>Ewog Raporları</span>
                    {unread ? <span className={cl("chat-unread")}>{unread}</span> : null}
                </div>
                <div className={cl("chats")}>
                    {specials.length ? <div className={cl("section-label")}>Görünümler</div> : null}
                    {specials.map(v => <SpecialItem key={v} view={v} selected={view === v} onSelect={() => setView(v)} />)}
                    <div className={cl("section-label")}>Raporlar</div>
                    {(["all", ...CATEGORY_KEYS] as const).map(v => (
                        <ChatItem
                            key={v}
                            view={v}
                            reports={v === "all" ? reports : byCategory.get(v) ?? EMPTY_REPORTS}
                            selected={view === v}
                            onSelect={() => setView(v)}
                        />
                    ))}
                </div>
            </aside>
            <section key={view} className={cl("pane")}>
                {Special ? <Special /> : isSpecial(view)
                    ? <div className={cl("empty")}>Bu görünümü açmak için {SPECIAL_VIEWS[view].plugin} eklentisini etkinleştir.</div>
                    : <Conversation view={view} reports={reports} date={date} onDate={setDate} />}
            </section>
        </div>
    );
}

const EMPTY_REPORTS: Report[] = [];

function InboxLink() {
    const reports = useVisibleReports();
    const lastSeen = useInbox(s => s.lastSeen);
    const unread = useMemo(() => countUnread(reports, lastSeen), [reports, lastSeen]);

    return (
        <NavLink selected={location.pathname === ROUTE} route={ROUTE} icon={InboxIcon} text="Ewog Raporları">
            {unread ? <NumberBadge count={unread} /> : null}
        </NavLink>
    );
}

export const renderInboxLink = ErrorBoundary.wrap(InboxLink, { noop: true });
export const renderInboxPage = ErrorBoundary.wrap(InboxPage);
