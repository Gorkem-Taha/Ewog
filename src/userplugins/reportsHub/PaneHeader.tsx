import { classNameFactory } from "@utils/css";
import type { ReactNode } from "react";

const cl = classNameFactory("vc-einbox-");

interface PaneHeaderProps {
    icon: ReactNode;
    color: string;
    title: string;
    subtitle?: ReactNode;
    children?: ReactNode;
}

export function PaneHeader({ icon, color, title, subtitle, children }: PaneHeaderProps) {
    return (
        <div className={cl("pane-header")}>
            <div className={cl("pane-icon")} style={{ backgroundColor: color }}>{icon}</div>
            <div className={cl("pane-title")}>
                <span>{title}</span>
                {subtitle ? <small>{subtitle}</small> : null}
            </div>
            {children ? <div className={cl("pane-actions")}>{children}</div> : null}
        </div>
    );
}
