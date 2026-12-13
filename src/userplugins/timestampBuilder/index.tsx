import "./style.css";

import { ChatBarButton, type ChatBarButtonFactory } from "@api/ChatButtons";
import { ApplicationCommandInputType, ApplicationCommandOptionType, type EwogCommand, findOption, sendBotMessage } from "@api/Commands";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { copyWithToast, insertTextIntoChatInputBox } from "@utils/discord";
import definePlugin, { type IconProps } from "@utils/types";
import { ReactDOM, showToast, useEffect, useRef, useState } from "@webpack/common";
import type { ChangeEvent, CSSProperties, MouseEvent as ReactMouseEvent } from "react";

const cl = classNameFactory("vc-ezaman-");

type TimestampFormat = "R" | "t" | "T" | "d" | "D" | "f" | "F";

interface FormatMeta {
    code: TimestampFormat;
    label: string;
    labelTr: string;
}

const FORMATS: readonly FormatMeta[] = [
    { code: "R", label: "Relative / Countdown", labelTr: "Göreli / Geri Sayım" },
    { code: "t", label: "Short Time", labelTr: "Kısa Saat" },
    { code: "T", label: "Long Time", labelTr: "Uzun Saat" },
    { code: "d", label: "Short Date", labelTr: "Kısa Tarih" },
    { code: "D", label: "Long Date", labelTr: "Uzun Tarih" },
    { code: "f", label: "Date & Time", labelTr: "Tarih ve Saat" },
    { code: "F", label: "Full Date", labelTr: "Tam Tarih" }
];

const VALID_FORMATS = new Set<string>(FORMATS.map(f => f.code));

interface Preset {
    id: string;
    label: string;
    labelTr: string;
    resolve: (nowMs: number) => number;
}

function atClockTime(nowMs: number, dayOffset: number, hour: number, minute: number): number {
    const d = new Date(nowMs);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(hour, minute, 0, 0);
    return Math.floor(d.getTime() / 1000);
}

const PRESETS: readonly Preset[] = [
    { id: "5m", label: "+5 min", labelTr: "+5 dk", resolve: now => Math.floor(now / 1000) + 5 * 60 },
    { id: "15m", label: "+15 min", labelTr: "+15 dk", resolve: now => Math.floor(now / 1000) + 15 * 60 },
    { id: "30m", label: "+30 min", labelTr: "+30 dk", resolve: now => Math.floor(now / 1000) + 30 * 60 },
    { id: "1h", label: "+1 hr", labelTr: "+1 saat", resolve: now => Math.floor(now / 1000) + 60 * 60 },
    { id: "3h", label: "+3 hr", labelTr: "+3 saat", resolve: now => Math.floor(now / 1000) + 3 * 60 * 60 },
    { id: "today21", label: "Today 21:00", labelTr: "Bugün 21:00", resolve: now => atClockTime(now, 0, 21, 0) },
    { id: "tomorrow21", label: "Tomorrow 21:00", labelTr: "Yarın 21:00", resolve: now => atClockTime(now, 1, 21, 0) }
];

interface LocaleFormatters {
    shortTime: Intl.DateTimeFormat;
    longTime: Intl.DateTimeFormat;
    shortDate: Intl.DateTimeFormat;
    longDate: Intl.DateTimeFormat;
    weekday: Intl.DateTimeFormat;
    relative: Intl.RelativeTimeFormat;
}

const cachedFormatters: Partial<Record<EwogLanguage, LocaleFormatters>> = {};

function getFormatters(lang: EwogLanguage): LocaleFormatters {
    const existing = cachedFormatters[lang];
    if (existing) return existing;
    const locale = lang === "tr" ? "tr-TR" : "en-US";
    const created: LocaleFormatters = {
        shortTime: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }),
        longTime: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
        shortDate: new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }),
        longDate: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }),
        weekday: new Intl.DateTimeFormat(locale, { weekday: "long" }),
        relative: new Intl.RelativeTimeFormat(locale, { numeric: "always" })
    };
    cachedFormatters[lang] = created;
    return created;
}

function capitalizeLocale(text: string, lang: EwogLanguage): string {
    return text ? text[0].toLocaleUpperCase(lang === "tr" ? "tr-TR" : "en-US") + text.slice(1) : text;
}

function formatRelative(unixSec: number, nowMs: number, lang: EwogLanguage): string {
    const diffSec = unixSec - Math.floor(nowMs / 1000);
    const absSec = Math.abs(diffSec);
    if (absSec < 5) return t("now", "şimdi", lang);

    const { relative } = getFormatters(lang);
    if (absSec < 45) return relative.format(diffSec, "second");

    const diffMin = Math.round(diffSec / 60);
    if (Math.abs(diffMin) < 45) return relative.format(diffMin, "minute");

    const diffHour = Math.round(diffSec / 3600);
    if (Math.abs(diffHour) < 22) return relative.format(diffHour, "hour");

    const diffDay = Math.round(diffSec / 86400);
    if (Math.abs(diffDay) < 26) return relative.format(diffDay, "day");

    const diffMonth = Math.round(diffSec / (86400 * 30));
    if (Math.abs(diffMonth) < 11) return relative.format(diffMonth, "month");

    const diffYear = Math.round(diffSec / (86400 * 365)) || (diffSec > 0 ? 1 : -1);
    return relative.format(diffYear, "year");
}

function formatPreview(unixSec: number, format: TimestampFormat, nowMs: number, lang: EwogLanguage): string {
    if (format === "R") return formatRelative(unixSec, nowMs, lang);

    const date = new Date(unixSec * 1000);
    const f = getFormatters(lang);
    switch (format) {
        case "t":
            return f.shortTime.format(date);
        case "T":
            return f.longTime.format(date);
        case "d":
            return f.shortDate.format(date);
        case "D":
            return f.longDate.format(date);
        case "f":
            return `${f.longDate.format(date)} ${f.shortTime.format(date)}`;
        case "F":
            return `${capitalizeLocale(f.weekday.format(date), lang)}, ${f.longDate.format(date)} ${f.shortTime.format(date)}`;
    }
}

function toLocalDateTimeInputValue(unixSec: number): string {
    const d = new Date(unixSec * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseLocalDateTimeInput(value: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6] ?? 0);
    const date = new Date(year, month - 1, day, hour, minute, second, 0);
    if (
        date.getFullYear() !== year
        || date.getMonth() !== month - 1
        || date.getDate() !== day
        || date.getHours() !== hour
        || date.getMinutes() !== minute
    ) {
        return null;
    }
    return Math.floor(date.getTime() / 1000);
}

const UNIT_SECONDS: Record<string, number> = {
    sn: 1,
    s: 1,
    sec: 1,
    secs: 1,
    saniye: 1,
    sanıye: 1,
    dk: 60,
    m: 60,
    min: 60,
    mın: 60,
    mins: 60,
    mıns: 60,
    dakika: 60,
    sa: 3600,
    saat: 3600,
    h: 3600,
    hr: 3600,
    hrs: 3600,
    hour: 3600,
    hours: 3600,
    g: 86400,
    gun: 86400,
    gün: 86400,
    d: 86400,
    day: 86400,
    days: 86400,
    hf: 604800,
    hafta: 604800,
    w: 604800,
    wk: 604800,
    week: 604800,
    weeks: 604800
};

function buildValidatedLocalDate(year: number, month: number, day: number, hour: number, minute: number, second: number): number | null {
    if (hour > 23 || minute > 59 || second > 59) return null;
    const date = new Date(year, month - 1, day, hour, minute, second, 0);
    if (
        date.getFullYear() !== year
        || date.getMonth() !== month - 1
        || date.getDate() !== day
    ) {
        return null;
    }
    return Math.floor(date.getTime() / 1000);
}

function parseTimeInput(raw: string, nowMs = Date.now()): number | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const lower = trimmed.toLocaleLowerCase("tr-TR").replace(/\s+/g, " ");

    if (lower === "şimdi" || lower === "simdi" || lower === "now") {
        return Math.floor(nowMs / 1000);
    }

    // 1. Relative durations: e.g. "15dk", "2sa", "1g", "1h 30m", "-10dk", "+2sa 15dk"
    const signMatch = /^([+-])?\s*(.+)$/.exec(lower);
    if (signMatch) {
        const sign = signMatch[1] === "-" ? -1 : 1;
        const body = signMatch[2];
        const tokenRe = /(\d+(?:[.,]\d+)?)\s*([a-zğüşıöç]+)/g;
        let consumed = "";
        let totalSeconds = 0;
        let valid = true;

        for (const match of body.matchAll(tokenRe)) {
            const amount = Number(match[1].replace(",", "."));
            const unitSec = UNIT_SECONDS[match[2]];
            if (!Number.isFinite(amount) || !unitSec) {
                valid = false;
                break;
            }
            totalSeconds += amount * unitSec;
            consumed += match[0];
        }

        if (valid && consumed && consumed.replace(/\s+/g, "") === body.replace(/\s+/g, "")) {
            return Math.floor(nowMs / 1000) + Math.round(sign * totalSeconds);
        }
    }

    // 2. Time of day: "21:30", "09:05:30", "bugün 21:00", "yarın 21:00"
    const clockMatch = /^(?:(bugün|bugun|today|yarın|yarin|tomorrow)\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(lower);
    if (clockMatch) {
        const dayWord = clockMatch[1];
        const hour = Number(clockMatch[2]);
        const minute = Number(clockMatch[3]);
        const second = Number(clockMatch[4] ?? 0);
        if (hour > 23 || minute > 59 || second > 59) return null;

        const target = new Date(nowMs);
        target.setHours(hour, minute, second, 0);

        if (dayWord === "yarın" || dayWord === "yarin" || dayWord === "tomorrow") {
            target.setDate(target.getDate() + 1);
        } else if (!dayWord && target.getTime() <= nowMs) {
            target.setDate(target.getDate() + 1);
        }
        return Math.floor(target.getTime() / 1000);
    }

    // 3. ISO date/time with optional explicit timezone: "2026-12-05 21:00", "2026-12-05T21:00:00Z"
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[t\s](\d{2}):(\d{2})(?::(\d{2}))?(z|[+-]\d{2}:?\d{2})?)?$/.exec(lower);
    if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        const hour = Number(isoMatch[4] ?? 0);
        const minute = Number(isoMatch[5] ?? 0);
        const second = Number(isoMatch[6] ?? 0);
        const tz = isoMatch[7];

        if (tz) {
            const check = buildValidatedLocalDate(year, month, day, hour, minute, second);
            if (check === null) return null;
            const parsed = Date.parse(trimmed.replace(" ", "T"));
            return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
        }
        return buildValidatedLocalDate(year, month, day, hour, minute, second);
    }

    // 4. Turkish date/time: "05.12.2026" or "05.12.2026 21:00"
    const trDateMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(lower);
    if (trDateMatch) {
        const day = Number(trDateMatch[1]);
        const month = Number(trDateMatch[2]);
        const year = Number(trDateMatch[3]);
        const hour = Number(trDateMatch[4] ?? 0);
        const minute = Number(trDateMatch[5] ?? 0);
        const second = Number(trDateMatch[6] ?? 0);
        return buildValidatedLocalDate(year, month, day, hour, minute, second);
    }

    // 5. Raw 10-digit Unix timestamp
    if (/^\d{10}$/.test(trimmed)) {
        const unix = Number(trimmed);
        return Number.isSafeInteger(unix) ? unix : null;
    }

    return null;
}

function ClockIcon({ width = 20, height = 20, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            className={className}
            aria-hidden="true"
        >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
            <path d="M12 7v5l3.5 2.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

interface PopoverPos {
    left: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
}

function computePopoverPosition(rect: DOMRect): PopoverPos {
    const margin = 12;
    const gap = 10;
    const width = Math.min(356, window.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.left + rect.width / 2 - width / 2));

    const spaceAbove = rect.top - margin - gap;
    const spaceBelow = window.innerHeight - rect.bottom - margin - gap;
    const placeAbove = spaceAbove >= 340 || spaceAbove >= spaceBelow;

    if (placeAbove) {
        return {
            left,
            bottom: Math.max(margin, window.innerHeight - rect.top + gap),
            maxHeight: Math.max(220, spaceAbove)
        };
    }

    return {
        left,
        top: Math.max(margin, rect.bottom + gap),
        maxHeight: Math.max(220, spaceBelow)
    };
}

interface TimestampPopoverProps {
    pos: PopoverPos;
    triggerEl: HTMLElement | null;
    onClose: () => void;
}

function TimestampPopover({ pos, triggerEl, onClose }: TimestampPopoverProps) {
    const lang = useEwogLanguage();
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [unix, setUnix] = useState(() => Math.floor(Date.now() / 1000) + 15 * 60);
    const [activePreset, setActivePreset] = useState<string | null>("15m");
    const [format, setFormat] = useState<TimestampFormat>("R");

    useEffect(() => {
        const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.stopPropagation();
                onClose();
            }
        };
        const handleMouseDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (popoverRef.current?.contains(target)) return;
            if (triggerEl?.contains(target)) return;
            onClose();
        };

        document.addEventListener("keydown", handleKeyDown, true);
        document.addEventListener("mousedown", handleMouseDown, true);
        return () => {
            document.removeEventListener("keydown", handleKeyDown, true);
            document.removeEventListener("mousedown", handleMouseDown, true);
        };
    }, [onClose, triggerEl]);

    const tag = `<t:${unix}:${format}>`;
    const preview = formatPreview(unix, format, nowMs, lang);

    const style: CSSProperties = {
        left: `${pos.left}px`,
        maxHeight: `${pos.maxHeight}px`,
        ...(pos.bottom !== undefined ? { bottom: `${pos.bottom}px` } : { top: `${pos.top ?? 12}px` })
    };

    const handlePresetClick = (preset: Preset) => {
        const current = Date.now();
        setNowMs(current);
        setUnix(preset.resolve(current));
        setActivePreset(preset.id);
    };

    const handleDateInputChange = (event: ChangeEvent<HTMLInputElement>) => {
        const parsed = parseLocalDateTimeInput(event.target.value);
        if (parsed !== null) {
            setUnix(parsed);
            setActivePreset(null);
        }
    };

    const handleInsert = () => {
        insertTextIntoChatInputBox(`${tag} `);
        onClose();
    };

    const handleCopy = () => {
        void copyWithToast(tag, t("Timestamp copied.", "Zaman damgası kopyalandı.", lang));
    };

    return ReactDOM.createPortal(
        <div ref={popoverRef} className={cl("popover")} style={style} role="dialog" aria-label={t("Timestamp builder", "Zaman damgası oluşturucu", lang)}>
            <div className={cl("header")}>
                <div className={cl("title-wrap")}>
                    <span className={cl("title-badge")}>
                        <ClockIcon width={15} height={15} />
                    </span>
                    <span className={cl("title")}>{t("Timestamp", "Zaman Damgası", lang)}</span>
                </div>
                <button type="button" className={cl("close")} aria-label={t("Close", "Kapat", lang)} onClick={onClose}>
                    ×
                </button>
            </div>

            <div className={cl("section")}>
                <span className={cl("label")}>{t("Quick Presets", "Hızlı Ön Ayarlar", lang)}</span>
                <div className={cl("chips")}>
                    {PRESETS.map(preset => (
                        <button
                            key={preset.id}
                            type="button"
                            className={cl("chip", { active: activePreset === preset.id })}
                            onClick={() => handlePresetClick(preset)}
                        >
                            {t(preset.label, preset.labelTr, lang)}
                        </button>
                    ))}
                </div>
            </div>

            <div className={cl("section")}>
                <label htmlFor="vc-ezaman-datetime" className={cl("label")}>{t("Custom Date & Time", "Özel Tarih & Saat", lang)}</label>
                <input
                    id="vc-ezaman-datetime"
                    type="datetime-local"
                    className={cl("input")}
                    value={toLocalDateTimeInputValue(unix)}
                    onChange={handleDateInputChange}
                />
            </div>

            <div className={cl("section")}>
                <span className={cl("label")}>{t("Format", "Biçim", lang)}</span>
                <div className={cl("formats")}>
                    {FORMATS.map(item => (
                        <button
                            key={item.code}
                            type="button"
                            className={cl("format", { active: format === item.code })}
                            onClick={() => setFormat(item.code)}
                        >
                            <span className={cl("format-left")}>
                                <span className={cl("format-code")}>{item.code}</span>
                                <span className={cl("format-name")}>{t(item.label, item.labelTr, lang)}</span>
                            </span>
                            <span className={cl("format-sample")}>{formatPreview(unix, item.code, nowMs, lang)}</span>
                        </button>
                    ))}
                </div>
            </div>

            <div className={cl("preview")}>
                <span className={cl("pill")} title={preview}>{preview}</span>
                <code className={cl("code")}>{tag}</code>
            </div>

            <div className={cl("actions")}>
                <button type="button" className={cl("btn", "btn-secondary")} onClick={handleCopy}>
                    {t("Copy", "Kopyala", lang)}
                </button>
                <button type="button" className={cl("btn", "btn-primary")} onClick={handleInsert}>
                    {t("Insert into Message", "Mesaja Ekle", lang)}
                </button>
            </div>
        </div>,
        document.body
    );
}

const TimestampChatBarButton: ChatBarButtonFactory = ({ isAnyChat, channel }) => {
    const lang = useEwogLanguage();
    const [pos, setPos] = useState<PopoverPos | null>(null);
    const triggerElRef = useRef<HTMLElement | null>(null);
    const isOpen = pos !== null;

    useEffect(() => {
        setPos(null);
    }, [channel.id]);

    useEffect(() => {
        if (!isOpen) return;
        const handleResize = () => {
            const el = triggerElRef.current;
            if (!el || !el.isConnected) {
                setPos(null);
                return;
            }
            setPos(computePopoverPosition(el.getBoundingClientRect()));
        };
        window.addEventListener("resize", handleResize);
        return () => window.removeEventListener("resize", handleResize);
    }, [isOpen]);

    if (!isAnyChat) return null;

    const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
        if (pos) {
            setPos(null);
            return;
        }
        const el = event.currentTarget;
        triggerElRef.current = el;
        setPos(computePopoverPosition(el.getBoundingClientRect()));
    };

    return (
        <>
            <ChatBarButton tooltip={t("Insert timestamp", "Zaman damgası ekle", lang)} onClick={handleClick}>
                <ClockIcon width={20} height={20} className={cl("trigger-icon", { open: pos !== null })} />
            </ChatBarButton>
            {pos ? (
                <TimestampPopover
                    pos={pos}
                    triggerEl={triggerElRef.current}
                    onClose={() => setPos(null)}
                />
            ) : null}
        </>
    );
};

function createTimestampCommand(name: string, timeOption: string, formatOption: string): EwogCommand {
    return {
        name,
        description: "Creates a dynamic Discord timestamp (<t:...:R>).",
        inputType: ApplicationCommandInputType.BUILT_IN_TEXT,
        options: [
            {
                name: timeOption,
                description: "Duration or date (e.g. 15m, 2h, 1d, 21:30, 2026-12-05 21:00)",
                type: ApplicationCommandOptionType.STRING,
                required: true
            },
            {
                name: formatOption,
                description: "Timestamp format (default: R)",
                type: ApplicationCommandOptionType.STRING,
                required: false,
                choices: FORMATS.map(f => ({
                    label: `${f.code} — ${f.label}`,
                    name: `${f.code} — ${f.label}`,
                    value: f.code
                }))
            }
        ],
        execute(args, ctx) {
            const rawTime = findOption<string>(args, timeOption, "");
            const rawFormat = findOption<string>(args, formatOption, "R");
            const format: TimestampFormat = VALID_FORMATS.has(rawFormat) ? (rawFormat as TimestampFormat) : "R";

            const unix = parseTimeInput(rawTime);
            if (unix === null) {
                showToast({
                    text: t("Invalid time format. Examples: 15m, 2h, 21:30", "Geçersiz zaman biçimi. Örnek: 15dk, 2sa, 21:30"),
                    variant: "critical"
                });
                sendBotMessage(ctx.channel.id, {
                    content: [
                        t(`Invalid duration or date: \`${rawTime}\``, `Geçersiz süre veya tarih: \`${rawTime}\``),
                        t("Supported examples:", "Desteklenen örnekler:"),
                        t("• Relative duration: `15m`, `2h`, `1d`, `30s`, `1h 30m`, `15dk`, `2sa`", "• Göreli süre: `15dk`, `2sa`, `1g`, `30sn`, `1sa 30dk`, `45m`, `2h`"),
                        t("• Time of day: `21:30`, `today 21:00`, `tomorrow 21:00`", "• Saat: `21:30`, `bugün 21:00`, `yarın 21:00`"),
                        t("• Date and time: `2026-12-05 21:00`, `05.12.2026 21:00`", "• Tarih ve saat: `2026-12-05 21:00`, `05.12.2026 21:00`")
                    ].join("\n"),
                    author: {
                        username: "Ewog"
                    }
                });
                return;
            }

            return {
                content: `<t:${unix}:${format}>`
            };
        }
    };
}

export default definePlugin({
    name: "TimestampBuilder",
    description: "Creates live-preview dynamic Discord timestamps (<t:...:R>) from the chat bar or the /timestamp (Turkish: /zaman) slash command.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["ChatInputButtonAPI", "CommandsAPI"],
    enabledByDefault: true,

    chatBarButton: {
        icon: ClockIcon,
        render: TimestampChatBarButton
    },

    commands: [
        createTimestampCommand("timestamp", "time", "format"),
        createTimestampCommand("zaman", "sure", "bicim")
    ]
});
