import "./dateFilter.css";

import { moment } from "@webpack/common";
import type { ReactNode } from "react";

function DateSelect({ label, value, onChange, children, disabled }: {
    label: string;
    value: string;
    onChange(value: string): void;
    children: ReactNode;
    disabled?: boolean;
}) {
    return (
        <label>
            {label}
            <select value={value} onChange={event => onChange(event.target.value)} disabled={disabled}>
                {children}
            </select>
        </label>
    );
}

export function DateFilter({ dates, value, onChange }: {
    dates: string[];
    value: string;
    onChange(value: string): void;
}) {
    const year = value.slice(0, 4);
    const month = value.slice(0, 7);
    const years = [...new Set(dates.map(date => date.slice(0, 4)))];
    const months = year ? [...new Set(dates.filter(date => date.startsWith(year)).map(date => date.slice(0, 7)))] : [];
    const days = month.length === 7 ? dates.filter(date => date.startsWith(month)) : [];
    if (year && !years.includes(year)) years.push(year);
    if (month.length === 7 && !months.includes(month)) months.push(month);
    if (value.length === 10 && !days.includes(value)) days.push(value);

    return (
        <div className="vc-einbox-date-filter">
            <DateSelect label="Yıl" value={year} onChange={onChange}>
                <option value="">Tüm yıllar</option>
                {years.sort().reverse().map(key => <option key={key} value={key}>{key}</option>)}
            </DateSelect>
            <DateSelect label="Ay" value={month.length === 7 ? month : ""} onChange={key => onChange(key || year)} disabled={!year}>
                <option value="">Tüm aylar</option>
                {months.sort().reverse().map(key => <option key={key} value={key}>{moment(key, "YYYY-MM").locale("tr").format("MMMM")}</option>)}
            </DateSelect>
            <DateSelect label="Gün" value={value.length === 10 ? value : ""} onChange={key => onChange(key || month)} disabled={month.length !== 7}>
                <option value="">Tüm günler</option>
                {days.sort().reverse().map(key => <option key={key} value={key}>{moment(key, "YYYY-MM-DD").locale("tr").format("D MMMM dddd")}</option>)}
            </DateSelect>
        </div>
    );
}
