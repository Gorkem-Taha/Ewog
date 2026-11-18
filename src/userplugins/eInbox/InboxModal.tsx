import ErrorBoundary from "@components/ErrorBoundary";
import { TrashIcon } from "@components/Icons";
import { RenderModalProps } from "@ewog/discord-types";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openUserProfile } from "@utils/discord";
import { findComponentByCodeLazy } from "@webpack";
import { Alerts, Clickable, Modal, moment, openModal, React, Tooltip, useEffect, useRef } from "@webpack/common";
import type { ComponentType, SVGProps } from "react";

import { clearReports, deleteReport, jumpTo, markSeen, Report, useInbox } from "./store";

const cl = classNameFactory("vc-einbox-");

interface NavLinkProps {
    selected: boolean;
    route: string;
    text: string;
    icon: ComponentType<SVGProps<SVGSVGElement>>;
    onClick(): void;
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

function renderText(text: string) {
    return text.split("**").map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part);
}

function dayLabel(time: number) {
    const day = moment(time);
    if (day.isSame(moment(), "day")) return "Bugün";
    if (day.isSame(moment().subtract(1, "day"), "day")) return "Dün";
    return day.format("D MMMM YYYY");
}

function confirmClear() {
    Alerts.show({
        title: "Tüm raporlar silinsin mi?",
        body: "Bu işlem geri alınamaz.",
        confirmText: "Hepsini sil",
        cancelText: "Vazgeç",
        onConfirm: clearReports
    });
}

function ReportRow({ report, onClose }: { report: Report; onClose(): void; }) {
    const { userId, avatarUrl, jump } = report;

    return (
        <div className={cl("row")}>
            {avatarUrl && userId
                ? <img className={cl("avatar")} src={avatarUrl} alt="" onClick={() => openUserProfile(userId)} />
                : <div className={cl("avatar", "avatar-ewog")}>E</div>}
            <div className={cl("bubble")}>
                {jump
                    ? (
                        <Clickable className={cl("text", "jump")} onClick={() => { onClose(); jumpTo(jump); }}>
                            {renderText(report.text)}
                        </Clickable>
                    )
                    : <div className={cl("text")}>{renderText(report.text)}</div>}
                {userId
                    ? <Clickable className={cl("id")} onClick={() => copyWithToast(userId, "Kullanıcı kimliği kopyalandı.")}>ID: {userId}</Clickable>
                    : null}
                <div className={cl("meta")}>
                    <span>{moment(report.time).format("HH:mm")}</span>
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

function InboxModal(props: RenderModalProps) {
    const reports = useInbox(s => s.reports);
    const bottomRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        markSeen();
        bottomRef.current?.scrollIntoView();
    }, [reports.length]);

    return (
        <Modal
            {...props}
            size="md"
            title="Ewog"
            subtitle={reports.length ? `${reports.length} rapor` : "Rapor yok"}
            actions={[{ text: "Tümünü sil", variant: "critical-primary", onClick: confirmClear, disabled: !reports.length }]}
        >
            <div className={cl("chat")}>
                {reports.length
                    ? reports.map((report, i) => (
                        <React.Fragment key={report.id}>
                            {i === 0 || dayLabel(reports[i - 1].time) !== dayLabel(report.time)
                                ? <div className={cl("day")}><span>{dayLabel(report.time)}</span></div>
                                : null}
                            <ReportRow report={report} onClose={props.onClose} />
                        </React.Fragment>
                    ))
                    : <div className={cl("empty")}>Henüz rapor yok. Biri seni arkadaşlıktan çıkardığında ya da bir sunucudan attığında burada göreceksin.</div>}
                <div ref={bottomRef} />
            </div>
        </Modal>
    );
}

export function openInbox() {
    openModal(props => (
        <ErrorBoundary>
            <InboxModal {...props} />
        </ErrorBoundary>
    ));
}

function InboxLink() {
    const unread = useInbox(s => s.reports.filter(r => r.time > s.lastSeen).length);

    return (
        <NavLink selected={false} route={location.pathname} icon={InboxIcon} text="Ewog Raporları" onClick={openInbox}>
            {unread ? <NumberBadge count={unread} /> : null}
        </NavLink>
    );
}

export const renderInboxLink = ErrorBoundary.wrap(InboxLink, { noop: true });
