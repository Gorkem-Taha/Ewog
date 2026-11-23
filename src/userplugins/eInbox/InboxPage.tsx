import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import AwaitingView from "@userplugins/eAwaiting/AwaitingView";
import { UnifiedSearchView } from "@userplugins/eBirlesikArama";
import { WorkspacesView } from "@userplugins/eCalismaAlanlari";
import DailyView from "@userplugins/eDaily/DailyView";
import { dayKey, formatVoice, fullDay, useDaily } from "@userplugins/eDaily/store";
import { FileVersionsView } from "@userplugins/eDosyaTakip";
import { StatusPane } from "@userplugins/eDurum";
import { TasksView } from "@userplugins/eGorev";
import { DecisionsView } from "@userplugins/eKarar";
import { UserSummaryPane } from "@userplugins/eKullaniciOzeti";
import { isHiddenTarget, useConcealKey } from "@userplugins/eLock/state";
import { MediaAlbumView } from "@userplugins/eMedyaAlbumu.desktop";
import FilesView from "@userplugins/eMetadata/FilesView";
import PrivacyView from "@userplugins/ePrivacyAudit/PrivacyView";
import { PRESETS } from "@userplugins/eReminder";
import { FollowUpView } from "@userplugins/eTakip";
import { CalendarView } from "@userplugins/eTakvim";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { findComponentByCodeLazy } from "@webpack";
import { Alerts, Clickable, ContextMenuApi, Menu, moment, React, TextInput, Tooltip, useEffect, useMemo, useRef, useState } from "@webpack/common";
import type { ComponentType, CSSProperties, SVGProps } from "react";

import { parseJump, remindAbout, replyTo } from "./actions";
import { DateFilter } from "./DateFilter";
import { DeletedDmView } from "./DeletedDmView";
import { exportHistoryFile, importHistoryFile } from "./historyBackup";
import { PaneHeader } from "./PaneHeader";
import { reportSearch } from "./search";
import { CATEGORIES, Category, CATEGORY_KEYS, categoryOf, clearReports, deleteReport, isUnread, jumpTo, markSeen, Report, reportTime, ROUTE, toggleStar, type Tone, TONES, useInbox } from "./store";
import { VIEW_META } from "./viewMeta";

const cl = classNameFactory("vc-einbox-");

const SPECIAL_VIEWS = {
    workspaces: { plugin: "ECalismaAlanlari", name: "Çalışma alanları", icon: "▣", color: "#4d769e", preview: "Sabit sohbetler, sunucular ve sekmeler", Component: WorkspacesView },
    calendar: { plugin: "ETakvim", name: "Takvim", icon: "▦", color: "#5966c7", preview: "İşler ve etkinlikler", Component: CalendarView },
    health: { plugin: "EDurum", name: "Ewog durumu", icon: "◉", color: "#487d76", preview: "Yedek, bildirim ve eklenti hataları", Component: StatusPane },
    userDetails: { plugin: "EKullaniciOzeti", name: "Kullanıcı özeti", icon: "◎", color: "#8566a2", preview: "Kullanıcı kimliğine göre geçmiş", Component: UserSummaryPane },
    unifiedSearch: { plugin: "EBirlesikArama", name: "Birleşik arama", icon: "⌕", color: "#476eaa", preview: "Rapor, karar, görev ve dosyalar", Component: UnifiedSearchView },
    deletedDms: { plugin: "EInbox", name: "Silinen DM mesajları", icon: "⌫", color: "#a65c5c", preview: "Özel ve grup sohbeti arşivi", Component: DeletedDmView },
    mediaAlbums: { plugin: "EMedyaAlbumu", name: "Medya albümleri", icon: "▧", color: "#7064b2", preview: "Kaydettiğin fotoğraf ve videolar", Component: MediaAlbumView },
    awaiting: { ...VIEW_META.awaiting, Component: AwaitingView },
    waitingForReply: { plugin: "ETakip", name: "Cevap beklediklerin", icon: "↪", color: "#d16539", preview: "Gönderdiğin ve yanıt beklediğin mesajlar", Component: FollowUpView },
    tasks: { plugin: "EGorev", name: "Görevler", icon: "✓", color: "#278369", preview: "Bugünün işleri ve son tarihler", Component: TasksView },
    decisions: { plugin: "EKarar", name: "Karar defteri", icon: "§", color: "#5d6fc2", preview: "Mesajlardan kaydettiğin kararlar", Component: DecisionsView },
    daily: { ...VIEW_META.daily, Component: DailyView },
    audit: { ...VIEW_META.audit, Component: PrivacyView },
    files: { ...VIEW_META.files, Component: FilesView },
    fileVersions: { plugin: "EDosyaTakip", name: "Dosya sürümleri", icon: "▤", color: "#b06b2d", preview: "Hangi sürümü kime gönderdiğin", Component: FileVersionsView }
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

function useVisibleReports() {
    const reports = useInbox(s => s.reports);
    useConcealKey();
    return reports.filter(r => !isHiddenTarget(r));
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
    const unread = reports.filter(r => isUnread(r, lastSeen)).length;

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

function openRemindMenu(event: React.MouseEvent, report: Report) {
    ContextMenuApi.openContextMenu(event, () => (
        <Menu.Menu navId="vc-einbox-remind" onClose={ContextMenuApi.closeContextMenu}>
            {PRESETS.filter(p => p.show?.() ?? true).map(p => (
                <Menu.MenuItem key={p.id} id={`vc-einbox-remind-${p.id}`} label={p.label} action={() => remindAbout(report, p.due())} />
            ))}
        </Menu.Menu>
    ));
}

function ReportRow({ report, showCategory }: { report: Report; showCategory: boolean; }) {
    const { userId, avatarUrl, jump } = report;
    const messageLink = parseJump(jump) ? jump : undefined;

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
                            {isPluginEnabled("EReminder") ? <Clickable className={cl("action")} onClick={e => openRemindMenu(e, report)}>⏰ Sonra hatırlat</Clickable> : null}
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
    const inView = reports.filter(report => (view === "all" || categoryOf(report) === view) && (!date || dayKey(reportTime(report)).startsWith(date)));
    const tones = [...new Set(inView.map(r => r.tone).filter((t): t is Tone => Boolean(t)))];
    const matches = reportSearch(query);
    const visible = inView
        .filter(r => filter === "all" || (filter === "starred" ? r.starred : r.tone === filter))
        .filter(matches);
    const messagesRef = useRef<HTMLDivElement>(null);

    const latest = inView.at(-1)?.id;
    const lastReceived = inView.reduce((latest, report) => Math.max(latest, report.time), 0);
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

function InboxPage() {
    const [view, setView] = useState<View>("all");
    const [date, setDate] = useState("");
    const reports = useVisibleReports();
    useSettings(SPECIAL_SETTING_PATHS);
    const specials = SPECIAL_KEYS.filter(v => (!IS_WEB || v !== "mediaAlbums") && isPluginEnabled(SPECIAL_VIEWS[v].plugin));
    const Special = isSpecial(view) && specials.includes(view) ? SPECIAL_VIEWS[view].Component : null;

    const lastSeen = useInbox(s => s.lastSeen);
    const unread = reports.filter(r => isUnread(r, lastSeen)).length;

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
                            reports={v === "all" ? reports : reports.filter(r => categoryOf(r) === v)}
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

function InboxLink() {
    const reports = useVisibleReports();
    const lastSeen = useInbox(s => s.lastSeen);
    const unread = reports.filter(r => isUnread(r, lastSeen)).length;

    return (
        <NavLink selected={location.pathname === ROUTE} route={ROUTE} icon={InboxIcon} text="Ewog Raporları">
            {unread ? <NumberBadge count={unread} /> : null}
        </NavLink>
    );
}

export const renderInboxLink = ErrorBoundary.wrap(InboxLink, { noop: true });
export const renderInboxPage = ErrorBoundary.wrap(InboxPage);
