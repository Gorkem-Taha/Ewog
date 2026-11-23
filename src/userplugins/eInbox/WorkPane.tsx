import "./workPane.css";

import { TextInput } from "@webpack/common";
import type { ReactNode } from "react";

import { PaneHeader } from "./PaneHeader";

export function WorkPane({ title, icon, color, count, empty, children, controls }: {
    title: string;
    icon: string;
    color: string;
    count: number;
    empty: string;
    children?: ReactNode;
    controls?: ReactNode;
}) {
    return (
        <div className="vc-einbox-work">
            <PaneHeader title={title} icon={icon} color={color} />
            {controls ? <div className="vc-einbox-work-controls">{controls}</div> : null}
            <div className="vc-einbox-work-list">
                {count ? children : <p>{empty}</p>}
            </div>
        </div>
    );
}

export function WorkRow({ title, meta, children, actions }: {
    title: string;
    meta?: string;
    children?: ReactNode;
    actions?: ReactNode;
}) {
    return (
        <article className="vc-einbox-work-row">
            <strong>{title}</strong>
            {meta ? <small>{meta}</small> : null}
            {children}
            {actions ? <div className="vc-einbox-work-actions">{actions}</div> : null}
        </article>
    );
}

export function WorkSearch({ value, onChange, placeholder }: {
    value: string;
    onChange(value: string): void;
    placeholder: string;
}) {
    return <div className="vc-einbox-work-search"><TextInput value={value} onChange={onChange} placeholder={placeholder} aria-label={placeholder} /></div>;
}
