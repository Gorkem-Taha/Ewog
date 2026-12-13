import "./dateFilter.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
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
    const lang = useEwogLanguage();
    const locale = lang === "tr" ? "tr" : "en";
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
            <DateSelect label={t("Year", "Yıl", lang)} value={year} onChange={onChange}>
                <option value="">{t("All years", "Tüm yıllar", lang)}</option>
                {years.sort().reverse().map(key => <option key={key} value={key}>{key}</option>)}
            </DateSelect>
            <DateSelect label={t("Month", "Ay", lang)} value={month.length === 7 ? month : ""} onChange={key => onChange(key || year)} disabled={!year}>
                <option value="">{t("All months", "Tüm aylar", lang)}</option>
                {months.sort().reverse().map(key => <option key={key} value={key}>{moment(key, "YYYY-MM").locale(locale).format("MMMM")}</option>)}
            </DateSelect>
            <DateSelect label={t("Day", "Gün", lang)} value={value.length === 10 ? value : ""} onChange={key => onChange(key || month)} disabled={month.length !== 7}>
                <option value="">{t("All days", "Tüm günler", lang)}</option>
                {days.sort().reverse().map(key => <option key={key} value={key}>{moment(key, "YYYY-MM-DD").locale(locale).format("D MMMM dddd")}</option>)}
            </DateSelect>
        </div>
    );
}
