import "./style.css";

import { findGroupChildrenByChildId, type NavContextMenuPatchCallback } from "@api/ContextMenu";
import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import type { Message, RenderModalProps } from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { type IconProps } from "@utils/types";
import {
    Menu,
    Modal,
    moment,
    NavigationRouter,
    openModal,
    showToast,
    TextArea,
    TextInput,
    useState
} from "@webpack/common";

import {
    cancelReminder,
    checkDueReminders,
    getTomorrowTenTimestamp,
    loadReminders,
    resetRemindersLoadState,
    scheduleReminder,
    useReminders
} from "./store";

const cl = classNameFactory("vc-mreminders-");
const CHECK_INTERVAL_MS = 15_000;
const MAX_CUSTOM_MINUTES = 43_200;

let checkTimer: ReturnType<typeof setInterval> | undefined;

function ReminderClockIcon({ height = 18, width = 18, className }: IconProps) {
    return (
        <svg
            width={width}
            height={height}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={className}
            aria-hidden="true"
        >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
        </svg>
    );
}

interface CustomReminderModalProps extends RenderModalProps {
    message: Message;
}

function CustomReminderModal({ message, ...modalProps }: CustomReminderModalProps) {
    const lang = useEwogLanguage();
    const [minutesText, setMinutesText] = useState("30");
    const [note, setNote] = useState("");
    const [error, setError] = useState("");

    const authorName = message.author.globalName ?? message.author.username;

    function handleSubmit() {
        const parsed = Number(minutesText.trim());
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_CUSTOM_MINUTES) {
            setError(
                t(
                    "Enter a duration between 1 and 43200 minutes.",
                    "1 ile 43200 dakika arasında bir süre gir.",
                    lang
                )
            );
            return;
        }
        scheduleReminder(message, Date.now() + Math.round(parsed) * 60_000, note);
        modalProps.onClose();
    }

    return (
        <Modal
            {...modalProps}
            title={t("Schedule Message Reminder", "Mesaj Hatırlatması Planla", lang)}
            subtitle={authorName}
            actions={[
                {
                    text: t("Cancel", "Vazgeç", lang),
                    variant: "secondary",
                    onClick: modalProps.onClose
                },
                {
                    text: t("Set Reminder", "Hatırlatma Kur", lang),
                    variant: "primary",
                    onClick: handleSubmit
                }
            ]}
        >
            <div className={cl("modal-body")}>
                <div className={cl("field")}>
                    <label htmlFor="vc-mreminders-minutes" className={cl("label")}>
                        {t("Remind me in (minutes)", "Kaç dakika sonra hatırlatılsın", lang)}
                    </label>
                    <TextInput
                        id="vc-mreminders-minutes"
                        type="number"
                        value={minutesText}
                        onChange={value => {
                            setMinutesText(value);
                            if (error) setError("");
                        }}
                        placeholder="30"
                        autoFocus
                    />
                    {error ? <span className={cl("error")}>{error}</span> : null}
                </div>

                <div className={cl("field")}>
                    <label htmlFor="vc-mreminders-note" className={cl("label")}>
                        {t("Note (optional)", "Not (isteğe bağlı)", lang)}
                    </label>
                    <TextArea
                        id="vc-mreminders-note"
                        value={note}
                        onChange={setNote}
                        placeholder={t("Why are you coming back to this message?", "Bu mesaja neden geri dönüyorsun?", lang)}
                        rows={3}
                        maxLength={240}
                    />
                </div>
            </div>
        </Modal>
    );
}

function PendingRemindersAbout() {
    const lang = useEwogLanguage();
    const reminders = useReminders();

    if (reminders.length === 0) {
        return (
            <div className={cl("about-empty")}>
                {t(
                    'No active reminders. Right-click any message and choose "Remind Me" to schedule one.',
                    'Aktif hatırlatma yok. Planlamak için herhangi bir mesaja sağ tıklayıp "Hatırlat" seçeneğini kullan.',
                    lang
                )}
            </div>
        );
    }

    return (
        <div className={cl("about-list")}>
            <div className={cl("about-header")}>
                {t(
                    `Active Reminders (${reminders.length})`,
                    `Aktif Hatırlatmalar (${reminders.length})`,
                    lang
                )}
            </div>

            {reminders.map(reminder => {
                const dueLabel = moment(reminder.remindAt).format("LLL");
                return (
                    <div key={reminder.id} className={cl("about-item")}>
                        {reminder.authorAvatar ? (
                            <img className={cl("about-avatar")} src={reminder.authorAvatar} alt="" loading="lazy" />
                        ) : (
                            <span className={cl("about-avatar-fallback")}>
                                {reminder.authorName.slice(0, 1).toUpperCase()}
                            </span>
                        )}

                        <div className={cl("about-info")}>
                            <div className={cl("about-top")}>
                                <span className={cl("about-author")}>{reminder.authorName}</span>
                                <span className={cl("about-due")}>{dueLabel}</span>
                            </div>
                            {reminder.note ? (
                                <div className={cl("about-note")}>{reminder.note}</div>
                            ) : null}
                            <div className={cl("about-preview")}>
                                {reminder.content || t("(No text content)", "(Metin içeriği yok)", lang)}
                            </div>
                        </div>

                        <div className={cl("about-actions")}>
                            <Button
                                size="small"
                                variant="secondary"
                                onClick={() => NavigationRouter.transitionTo(reminder.jumpPath)}
                            >
                                {t("Jump", "Git", lang)}
                            </Button>
                            <Button
                                size="small"
                                variant="dangerSecondary"
                                onClick={() => {
                                    cancelReminder(reminder.id);
                                    showToast({
                                        text: t("Reminder cancelled.", "Hatırlatma iptal edildi.", lang),
                                        variant: "default"
                                    });
                                }}
                            >
                                {t("Cancel", "İptal", lang)}
                            </Button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

const patchMessageContextMenu: NavContextMenuPatchCallback = (
    children,
    { message }: { message?: Message; }
) => {
    if (!message) return;

    const submenu = (
        <Menu.MenuItem
            id="vc-mreminders-menu"
            key="vc-mreminders-menu"
            label={t("Remind Me", "Hatırlat")}
            leadingAccessory={{ type: "icon", icon: ReminderClockIcon }}
        >
            <Menu.MenuItem
                id="vc-mreminders-15m"
                label={t("In 15 minutes", "15 dakika sonra")}
                action={() => scheduleReminder(message, Date.now() + 15 * 60_000)}
            />
            <Menu.MenuItem
                id="vc-mreminders-1h"
                label={t("In 1 hour", "1 saat sonra")}
                action={() => scheduleReminder(message, Date.now() + 60 * 60_000)}
            />
            <Menu.MenuItem
                id="vc-mreminders-3h"
                label={t("In 3 hours", "3 saat sonra")}
                action={() => scheduleReminder(message, Date.now() + 3 * 60 * 60_000)}
            />
            <Menu.MenuItem
                id="vc-mreminders-tomorrow"
                label={t("Tomorrow 10:00", "Yarın 10:00")}
                action={() => scheduleReminder(message, getTomorrowTenTimestamp())}
            />
            <Menu.MenuSeparator />
            <Menu.MenuItem
                id="vc-mreminders-custom"
                label={t("Custom...", "Özel...")}
                action={() => openModal(props => <CustomReminderModal {...props} message={message} />)}
            />
        </Menu.MenuItem>
    );

    const group = findGroupChildrenByChildId("copy-text", children) ?? findGroupChildrenByChildId("pin", children);
    if (group) {
        group.push(submenu);
    } else {
        children.push(<Menu.MenuGroup key="vc-mreminders-group">{submenu}</Menu.MenuGroup>);
    }
};

export default definePlugin({
    name: "MessageReminders",
    description: "Schedule local reminders on any message with quick presets or a custom delay, sending a notification and logging to ReportsHub when due.",
    tags: ["Chat", "Notifications", "Utility"],
    authors: [EwogDevs.OWog],
    dependencies: ["ReportsHub"],
    enabledByDefault: true,
    settingsAboutComponent: PendingRemindersAbout,

    contextMenus: {
        message: patchMessageContextMenu
    },

    start() {
        void loadReminders().then(() => checkDueReminders());
        checkTimer = setInterval(() => {
            void checkDueReminders();
        }, CHECK_INTERVAL_MS);
    },

    stop() {
        if (checkTimer !== undefined) {
            clearInterval(checkTimer);
            checkTimer = undefined;
        }
        resetRemindersLoadState();
    }
});
