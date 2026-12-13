import "./style.css";

import {
    findGroupChildrenByChildId,
    NavContextMenuPatchCallback,
} from "@api/ContextMenu";
import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { updateMessage } from "@api/MessageUpdater";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { EyeIcon, HistoryIcon } from "@components/Icons";
import type {
    Message,
    MessageAttachment,
    ModalAction,
    RenderModalProps,
} from "@ewog/discord-types";
import { EwogDevs } from "@utils/constants";
import { copyWithToast, getIntlMessage } from "@utils/discord";
import { Logger } from "@utils/Logger";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import { findCssClassesLazy } from "@webpack";
import {
    AuthenticationStore,
    ChannelStore,
    FluxDispatcher,
    Menu,
    MessageStore,
    Modal,
    openModal,
    Parser,
    SelectedChannelStore,
    Timestamp,
    UserStore,
    useStateFromStores,
} from "@webpack/common";

interface EditEntry {
    timestamp: Date;
    content: string;
}

interface LoggedAttachment extends MessageAttachment {
    deleted?: boolean;
}

interface LoggedMessage extends Message {
    deleted?: boolean;
    editHistory?: EditEntry[];
    firstEditTimestamp?: Date;
}

const logger = new Logger("MessageLogger");

const MessageClasses = findCssClassesLazy("edited", "communicationDisabled", "isSystemMessage");
const CodeContainerClasses = findCssClassesLazy("markup", "codeContainer");
const MiscClasses = findCssClassesLazy("messageContent", "markupRtl");

const DELETED_CLASS = "vc-emesajkayit-deleted";
const REMOVE_HISTORY_ID = "vc-emesajkayit-remove-history";
const TOGGLE_DELETE_STYLE_ID = "vc-emesajkayit-toggle-style";
const VIEW_HISTORY_ID = "vc-emesajkayit-view-history";
const CLEAR_CHANNEL_ID = "vc-emesajkayit-clear-channel";

const BUTTONS_TO_REMOVE = [
    "edit",
    "reply",
    "forward",
    "thread",
    "pin",
    "delete",
    "mark-unread",
    "apps",
    "bookmark",
    "reminder",
];

function applyDeleteStyle() {
    document.documentElement.dataset.emesajkayitStyle = settings.store.deleteStyle;
}

export const settings = definePluginSettings(
    {
        logDeletes: {
            type: OptionType.BOOLEAN,
            description: "Keep deleted messages visible in chat with a red highlight.",
            default: true,
        },
        logEdits: {
            type: OptionType.BOOLEAN,
            description: "Record and display previous versions of edited messages.",
            default: true,
        },
        logDeletedAttachments: {
            type: OptionType.BOOLEAN,
            description: "Keep attachments removed during edits or deletions visible.",
            default: true,
        },
        deleteStyle: {
            type: OptionType.SELECT,
            description: "Visual style for deleted messages.",
            default: "overlay",
            options: [
                { label: "Red Background (Recommended)", value: "overlay", default: true },
                { label: "Red Text", value: "text" },
            ],
            onChange: () => applyDeleteStyle(),
        },
        inlineEdits: {
            type: OptionType.BOOLEAN,
            description: "Show older edit versions directly above the edited message.",
            default: true,
        },
        ignoreBots: {
            type: OptionType.BOOLEAN,
            description: "Ignore messages sent by bots.",
            default: false,
        },
        ignoreSelf: {
            type: OptionType.BOOLEAN,
            description: "Ignore your own deleted and edited messages.",
            default: false,
        },
        ignoreSelfEdits: {
            type: OptionType.BOOLEAN,
            description: "Ignore your own message edits while still keeping your deleted messages.",
            default: false,
        },
    },
    {
        ignoreSelfEdits: {
            disabled() {
                return this.store.ignoreSelf;
            },
        },
    },
);

function toDate(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof (value as { toDate?: () => Date; }).toDate === "function") {
        const converted = (value as { toDate: () => Date; }).toDate();
        return Number.isNaN(converted.getTime()) ? null : converted;
    }
    const parsed = new Date(value as string | number);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatCopyTimestamp(value: unknown, lang: EwogLanguage): string {
    const date = toDate(value);
    if (!date) return t("Unknown time", "Bilinmeyen zaman", lang);
    return date.toLocaleString(lang === "tr" ? "tr-TR" : "en-US", {
        dateStyle: "medium",
        timeStyle: "medium",
    });
}

function parseMessageContent(content: string, message: Message) {
    return Parser.parse(content, true, {
        channelId: message.channel_id,
        messageId: message.id,
        allowLinks: true,
        allowHeading: true,
        allowList: true,
        allowEmojiLinks: true,
        viewingChannelId: SelectedChannelStore.getChannelId(),
    });
}

function doesMessageHaveHistory(message: LoggedMessage | undefined): boolean {
    if (!message) return false;
    return Boolean(
        message.deleted ||
        message.editHistory?.length ||
        message.attachments?.some((a: LoggedAttachment) => a.deleted),
    );
}

function clearMessageHistory(msg: LoggedMessage) {
    if (msg.deleted) {
        FluxDispatcher.dispatch({
            type: "MESSAGE_DELETE",
            channelId: msg.channel_id,
            id: msg.id,
            mlDeleted: true,
        });
    } else {
        const attachments = msg.attachments?.filter((a: LoggedAttachment) => !a.deleted);
        updateMessage(msg.channel_id, msg.id, { editHistory: [], attachments });
    }
}

interface HistoryModalProps extends RenderModalProps {
    channelId: string;
    messageId: string;
    fallbackMessage: LoggedMessage;
}

function EditHistoryModal({
    channelId,
    messageId,
    fallbackMessage,
    ...modalProps
}: HistoryModalProps) {
    const lang = useEwogLanguage();
    const message =
        useStateFromStores(
            [MessageStore],
            () => MessageStore.getMessage(channelId, messageId) as LoggedMessage | undefined,
        ) ?? fallbackMessage;

    const history = message.editHistory ?? [];
    const firstEditDate = toDate(message.firstEditTimestamp ?? message.editedTimestamp ?? message.timestamp);
    const createdDate = toDate(message.timestamp);
    const missedOriginal = Boolean(
        firstEditDate && createdDate && firstEditDate.getTime() !== createdDate.getTime(),
    );

    const versions: { label: string; timestamp: Date | null; content: string; isCurrent: boolean; }[] = [
        ...history.map((entry, idx) => ({
            label: t(`Version ${idx + 1}`, `${idx + 1}. Sürüm`, lang),
            timestamp: idx === 0 ? firstEditDate : toDate(history[idx - 1]?.timestamp),
            content: entry.content ?? "",
            isCurrent: false,
        })),
        {
            label: t("Current Version", "Güncel Sürüm", lang),
            timestamp: toDate(
                history[history.length - 1]?.timestamp ?? message.editedTimestamp ?? message.timestamp,
            ),
            content: message.content ?? "",
            isCurrent: true,
        },
    ];

    const authorName =
        message.author?.globalName ?? message.author?.username ?? t("Unknown user", "Bilinmeyen kullanıcı", lang);

    const copyAllHistory = () => {
        const formatted = versions
            .map(
                v =>
                    `[${v.label} · ${formatCopyTimestamp(v.timestamp, lang)}]\n${v.content || t("(Empty message)", "(Boş metin)", lang)}`,
            )
            .join("\n\n");
        void copyWithToast(formatted, t("Full edit history copied.", "Tüm düzenleme geçmişi kopyalandı.", lang));
    };

    const actions: ModalAction[] = [
        {
            text: t("Copy All", "Tümünü Kopyala", lang),
            variant: "secondary",
            onClick: copyAllHistory,
        },
        ...(history.length > 0
            ? [
                {
                    text: t("Clear History", "Geçmişi Temizle", lang),
                    variant: "critical-primary",
                    onClick: () => {
                        clearMessageHistory(message);
                        modalProps.onClose();
                    },
                } satisfies ModalAction,
            ]
            : []),
        {
            text: t("Close", "Kapat", lang),
            variant: "primary",
            onClick: modalProps.onClose,
        },
    ];

    return (
        <Modal
            {...modalProps}
            size="lg"
            title={t("Message Edit History", "Mesaj Düzenleme Geçmişi", lang)}
            subtitle={`${authorName} · ${t(`${versions.length} versions`, `${versions.length} sürüm`, lang)}`}
            actions={actions}
        >
            <div className="vc-emesajkayit-modal-list">
                {missedOriginal && (
                    <div className="vc-emesajkayit-modal-notice">
                        {t(
                            "This message was edited before your session started, so the original text was not captured. Only recorded versions are shown.",
                            "Bu mesaj oturum başlamadan önce düzenlendiği için en eski hâli kaydedilemedi; yalnızca kayıt altına alınan sürümler gösteriliyor.",
                            lang
                        )}
                    </div>
                )}

                {versions.map((version, index) => (
                    <div
                        key={index}
                        className={classes(
                            "vc-emesajkayit-version",
                            version.isCurrent && "vc-emesajkayit-version-current",
                        )}
                    >
                        <div className="vc-emesajkayit-version-header">
                            <div className="vc-emesajkayit-version-meta">
                                <span className="vc-emesajkayit-version-badge">{version.label}</span>
                                {version.timestamp && (
                                    <Timestamp
                                        className="vc-emesajkayit-version-time"
                                        timestamp={version.timestamp}
                                        isInline={false}
                                    />
                                )}
                            </div>
                            <Button
                                size="xs"
                                variant="secondary"
                                disabled={!version.content}
                                onClick={() =>
                                    void copyWithToast(
                                        version.content,
                                        t(`${version.label} copied.`, `${version.label} kopyalandı.`, lang),
                                    )
                                }
                            >
                                {t("Copy", "Kopyala", lang)}
                            </Button>
                        </div>

                        <div
                            className={classes(
                                CodeContainerClasses.markup,
                                MiscClasses.messageContent,
                                "vc-emesajkayit-version-body",
                            )}
                        >
                            {version.content ? (
                                parseMessageContent(version.content, message)
                            ) : (
                                <span className="vc-emesajkayit-empty">{t("(Empty message)", "(Boş metin)", lang)}</span>
                            )}
                        </div>
                    </div>
                ))}
            </div>
        </Modal>
    );
}

const SafeEditHistoryModal = ErrorBoundary.wrap(EditHistoryModal);

function openHistoryModal(message: LoggedMessage) {
    if (!message?.editHistory?.length) return;
    openModal(props => (
        <SafeEditHistoryModal
            {...props}
            channelId={message.channel_id}
            messageId={message.id}
            fallbackMessage={message}
        />
    ));
}

const patchMessageContextMenu: NavContextMenuPatchCallback = (children, { message }) => {
    const loggedMessage = message as LoggedMessage | undefined;
    if (!loggedMessage || !doesMessageHaveHistory(loggedMessage)) return;

    const { deleted, id, channel_id } = loggedMessage;

    if (deleted) {
        for (const buttonId of BUTTONS_TO_REMOVE) {
            const group = findGroupChildrenByChildId(buttonId, children);
            if (group) {
                const index = group.findIndex(c => c?.props?.id === buttonId);
                if (index !== -1) group.splice(index, 1);
            }
        }
    }

    if (loggedMessage.editHistory?.length) {
        children.push(
            <Menu.MenuItem
                id={VIEW_HISTORY_ID}
                key={VIEW_HISTORY_ID}
                label={t("View Edit History", "Düzenleme Geçmişini Gör")}
                leadingAccessory={{ type: "icon", icon: HistoryIcon }}
                action={() => openHistoryModal(loggedMessage)}
            />,
        );
    }

    if (deleted) {
        const domElement = document.getElementById(`chat-messages-${channel_id}-${id}`);
        if (domElement) {
            children.push(
                <Menu.MenuItem
                    id={TOGGLE_DELETE_STYLE_ID}
                    key={TOGGLE_DELETE_STYLE_ID}
                    label={t("Toggle Deleted Highlight", "Silinen Vurgusunu Aç/Kapa")}
                    leadingAccessory={{ type: "icon", icon: EyeIcon }}
                    action={() => domElement.classList.toggle(DELETED_CLASS)}
                />,
            );
        }
    }

    children.push(
        <Menu.MenuItem
            id={REMOVE_HISTORY_ID}
            key={REMOVE_HISTORY_ID}
            label={deleted
                ? t("Hide Deleted Message", "Silinen Mesajı Gizle")
                : t("Remove from Log", "Kayıttan Kaldır")}
            leadingAccessory={{ type: "icon", icon: HistoryIcon }}
            color="danger"
            action={() => clearMessageHistory(loggedMessage)}
        />,
    );
};

const patchChannelContextMenu: NavContextMenuPatchCallback = (
    children,
    { channel, user },
) => {
    const channelId =
        channel?.id ?? (user?.id ? ChannelStore.getDMFromUserId(user.id) : undefined);
    if (!channelId) return;

    const messages = MessageStore.getMessages(channelId);
    if (!messages?.some((msg: LoggedMessage) => doesMessageHaveHistory(msg))) return;

    const group = findGroupChildrenByChildId("mark-channel-read", children) ?? children;
    group.push(
        <Menu.MenuItem
            id={CLEAR_CHANNEL_ID}
            key={CLEAR_CHANNEL_ID}
            label={t("Clear Deleted Messages in Channel", "Kanalın Silinen Kayıtlarını Temizle")}
            color="danger"
            action={() => {
                messages.forEach((msg: LoggedMessage) => {
                    if (doesMessageHaveHistory(msg)) clearMessageHistory(msg);
                });
            }}
        />,
    );
};

export default definePlugin({
    name: "MessageLogger",
    description: "Keeps deleted messages and message edit history visible locally in chat.",
    authors: [EwogDevs.OWog],
    tags: ["Chat", "Utility"],
    dependencies: ["MessageUpdaterAPI"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        message: patchMessageContextMenu,
        "channel-context": patchChannelContextMenu,
        "thread-context": patchChannelContextMenu,
        "user-context": patchChannelContextMenu,
        "gdm-context": patchChannelContextMenu,
    },

    start() {
        applyDeleteStyle();
    },

    stop() {
        delete document.documentElement.dataset.emesajkayitStyle;
    },

    messagePopoverButton: {
        icon: HistoryIcon,
        render(message) {
            const current = MessageStore.getMessage(message.channel_id, message.id) as
                | LoggedMessage
                | undefined;

            if (!current || !doesMessageHaveHistory(current)) return null;

            return {
                label: t("Clear History", "Geçmişi Temizle"),
                icon: HistoryIcon,
                onClick: () => {
                    const latest = MessageStore.getMessage(message.channel_id, message.id) as
                        | LoggedMessage
                        | undefined;
                    if (!latest) return;

                    clearMessageHistory(latest);
                },
            };
        },
    },

    renderEdits: ErrorBoundary.wrap(
        ({
            message: { id: messageId, channel_id: channelId },
        }: {
            message: Message;
        }) => {
            const lang = useEwogLanguage();
            const message = useStateFromStores(
                [MessageStore],
                () => MessageStore.getMessage(channelId, messageId) as LoggedMessage | undefined,
                null,
                (oldMsg, newMsg) =>
                    oldMsg?.editHistory === newMsg?.editHistory &&
                    oldMsg?.content === newMsg?.content &&
                    (oldMsg?.editedTimestamp?.valueOf?.() ?? 0) ===
                        (newMsg?.editedTimestamp?.valueOf?.() ?? 0),
            );

            const { inlineEdits } = settings.use(["inlineEdits"]);
            const history = message?.editHistory ?? [];

            if (!inlineEdits || !message || history.length === 0) return null;

            return (
                <div className="vc-emesajkayit-edits">
                    {history.map((edit, idx) => (
                        <div key={idx} className="vc-emesajkayit-edited">
                            {edit.content ? (
                                parseMessageContent(edit.content, message)
                            ) : (
                                <span className="vc-emesajkayit-empty">{t("(Empty message)", "(Boş metin)", lang)}</span>
                            )}
                            <Timestamp
                                timestamp={edit.timestamp}
                                isEdited={true}
                                isInline={false}
                            >
                                <span className={MessageClasses.edited}>
                                    {" "}
                                    ({getIntlMessage("MESSAGE_EDITED")})
                                </span>
                            </Timestamp>
                        </div>
                    ))}
                </div>
            );
        },
        { noop: true },
    ),

    makeEdit(newMessage: any, oldMessage: any): EditEntry {
        return {
            timestamp: new Date(newMessage.edited_timestamp),
            content: oldMessage.content,
        };
    },

    handleUpdateAttachments(newMessage: LoggedMessage): LoggedAttachment[] {
        if (!settings.store.logDeletedAttachments) {
            return newMessage.attachments ?? [];
        }

        const oldMessage = MessageStore.getMessage(newMessage.channel_id, newMessage.id) as
            | LoggedMessage
            | undefined;

        if (!oldMessage || this.shouldIgnore(newMessage, true, oldMessage)) {
            return newMessage.attachments ?? [];
        }

        const oldAttachments = (oldMessage.attachments ?? []) as LoggedAttachment[];
        const nextAttachments = (newMessage.attachments ?? []) as LoggedAttachment[];

        if (!nextAttachments.length) {
            return oldAttachments.map((a): LoggedAttachment => ({ ...a, deleted: true }));
        }

        return oldAttachments
            .map(
                (oldAttachment): LoggedAttachment =>
                    nextAttachments.find(a => a.id === oldAttachment.id) ?? {
                        ...oldAttachment,
                        deleted: true,
                    },
            )
            .concat(nextAttachments.filter(a => !oldAttachments.some(o => o.id === a.id)));
    },

    handleDelete(
        cache: any,
        data: { ids?: string[]; id?: string; mlDeleted?: boolean; },
        isBulk: boolean,
    ) {
        try {
            if (cache == null || (!isBulk && (!data.id || !cache.has(data.id)))) return cache;

            const mutate = (id: string) => {
                const msg = cache.get(id);
                if (!msg) return;

                const EPHEMERAL = 64;
                const shouldIgnore =
                    data.mlDeleted ||
                    (msg.flags & EPHEMERAL) === EPHEMERAL ||
                    this.shouldIgnore(msg, false);

                if (shouldIgnore) {
                    cache = cache.remove(id);
                } else {
                    cache = cache.update(id, (m: any) =>
                        m.set("deleted", true).set(
                            "attachments",
                            m.attachments.map((a: LoggedAttachment) => ((a.deleted = true), a)),
                        ),
                    );
                }
            };

            if (isBulk) {
                data.ids?.forEach(mutate);
            } else if (data.id) {
                mutate(data.id);
            }
        } catch (e) {
            logger.error("Error during handleDelete", e);
        }
        return cache;
    },

    shouldIgnore(message: any, isEdit = false, fallbackMessage?: any) {
        try {
            const {
                ignoreBots,
                ignoreSelf,
                ignoreSelfEdits,
                logEdits,
                logDeletes,
            } = settings.store;
            const author = message?.author ?? fallbackMessage?.author;
            const myId = UserStore.getCurrentUser()?.id;

            return (
                (isEdit ? !logEdits : !logDeletes) ||
                Boolean(ignoreBots && author?.bot) ||
                Boolean(ignoreSelf && myId && author?.id === myId) ||
                Boolean(ignoreSelfEdits && isEdit && myId && author?.id === myId)
            );
        } catch {
            return false;
        }
    },

    normalizeNonce(msg: Message) {
        try {
            if (!msg.nonce || msg.author.id === AuthenticationStore.getId()) return;

            const prevMsg = MessageStore.getMessage(msg.channel_id, msg.nonce);
            if (!prevMsg || prevMsg.state !== "SENT") return;

            if (prevMsg.id !== msg.id) {
                delete (msg as any).nonce;
            }
        } catch (e) {
            logger.error("Error normalizing nonce", e);
        }
    },

    EditMarker({ message, className, children, ...props }: { message?: LoggedMessage; className?: string; children?: React.ReactNode; [key: string]: unknown; }) {
        const lang = useEwogLanguage();
        const loggedMessage = message;
        const hasHistory = Boolean(loggedMessage?.editHistory?.length);

        if (!hasHistory || !loggedMessage) {
            return (
                <span {...props} className={className}>
                    {children}
                </span>
            );
        }

        return (
            <span
                {...props}
                className={classes("vc-emesajkayit-edit-marker", className)}
                title={t("View edit history", "Düzenleme geçmişini görüntüle", lang)}
                role="button"
                tabIndex={0}
                onClick={() => openHistoryModal(loggedMessage)}
                onKeyDown={(e: React.KeyboardEvent<HTMLSpanElement>) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openHistoryModal(loggedMessage);
                    }
                }}
            >
                {children}
            </span>
        );
    },

    getReactionTarget(channelId: string) {
        const msgs = MessageStore.getMessages(channelId)?._array as LoggedMessage[] | undefined;
        return msgs?.findLast(msg => !msg.deleted);
    },

    patches: [
        {
            find: '"MessageStore"',
            replacement: [
                {
                    match: /(?<=MESSAGE_DELETE:function\((\i)\)\{)(?=let.{0,100}(\i\.\i)\.getOrCreate)/,
                    replace: `
                        let cache = $2.getOrCreate($1.channelId);
                        cache = $self.handleDelete(cache, $1, false);
                        $2.commit(cache);
                        return;
                    `,
                },
                {
                    match: /(?<=MESSAGE_DELETE_BULK:function\((\i)\){)(?=let.{0,100}(\i\.\i)\.getOrCreate)/,
                    replace: `
                        let cache = $2.getOrCreate($1.channelId);
                        cache = $self.handleDelete(cache, $1, true);
                        $2.commit(cache);
                        return;
                    `,
                },
                {
                    match: /(MESSAGE_UPDATE:function\((\i)\).+?)\.update\((\i)/,
                    replace: `
                        $1
                        .update($3, m =>
                            (($2.message.flags & 64) === 64 || $self.shouldIgnore($2.message, true, m)) ? m :
                            $2.message.edited_timestamp && $2.message.content !== m.content ?
                                m.set("editHistory", [...(m.editHistory || []), $self.makeEdit($2.message, m)]) :
                                m
                        )
                        .update($3
                    `,
                },
                {
                    match: /(?<=getLastEditableMessage\(\i\)\{.{0,200}\.find\((\i)=>)/,
                    replace: "!$1.deleted &&",
                },
            ],
        },
        {
            find: "}addReaction(",
            replacement: [
                {
                    match: /this\.customRenderedContent=(\i)\.customRenderedContent,/,
                    replace:
                        "this.customRenderedContent = $1.customRenderedContent," +
                        "this.deleted = $1.deleted || false," +
                        "this.editHistory = $1.editHistory || []," +
                        "this.firstEditTimestamp = $1.firstEditTimestamp || this.editedTimestamp || this.timestamp,",
                },
            ],
        },
        {
            find: ".PREMIUM_REFERRAL&&(",
            replacement: [
                {
                    match: /(?<=null!=\i\.edited_timestamp\)return )\i\(\i,\{reactions:(\i)\.reactions.{0,50}\}\)/,
                    replace:
                        "Object.assign($&,{ deleted:$1.deleted, editHistory:$1.editHistory, firstEditTimestamp:$1.firstEditTimestamp })",
                },
                {
                    match: /attachments:(\i)\.attachments\?\?\[\],/,
                    replace: "attachments: $self.handleUpdateAttachments($1),",
                },
            ],
        },
        {
            find: "#{intl::REMOVE_ATTACHMENT_TOOLTIP_TEXT}",
            replacement: [
                {
                    match: /\.SPOILER,(?=\[\i\.\i\]:)(?<=item:(\i),.{0,200}?)/,
                    replace: '$&"vc-emesajkayit-deleted-attachment": $1?.originalItem?.deleted,',
                },
                {
                    match: /(?<=\{let\{[^}]*?item:(\i),autoPlayGif:\i,)canRemoveItem:(\i)(?=,onRemoveItem:)/,
                    replace:
                        "_canRemoveItem:$2 = arguments[0].canRemoveItem && !$1?.originalItem?.deleted",
                },
            ],
        },
        {
            find: "Message must not be a thread starter message",
            replacement: [
                {
                    match: /\)\("li",\{(.+?),className:/,
                    replace:
                        ')("li",{$1,className:(arguments[0].message.deleted ? "vc-emesajkayit-deleted " : "")+',
                },
            ],
        },
        {
            find: ".SEND_FAILED,",
            replacement: {
                match: /\]:\i.isUnsupported.{0,20}?,children:\[/,
                replace:
                    "$&arguments[0]?.message?.editHistory?.length>0&&$self.renderEdits(arguments[0]),",
            },
        },
        {
            find: "#{intl::MESSAGE_EDITED}",
            replacement: {
                match: /(isInline:!1,children:.{0,50}?)"span",\{(?=className:)/,
                replace: "$1$self.EditMarker,{message:arguments[0].message,",
            },
        },
        {
            find: '"ReferencedMessageStore"',
            replacement: [
                {
                    match: /(?<=MESSAGE_DELETE:function\(\i\)\{)/,
                    replace: "return;",
                },
                {
                    match: /(?<=MESSAGE_DELETE_BULK:function\(\i\)\{)/,
                    replace: "return;",
                },
            ],
        },
        {
            find: ".MESSAGE,commandTargetId:",
            replacement: [
                {
                    match: /children:(\[""===.+?\])/,
                    replace: "children:arguments[0].message.deleted?[]:$1",
                },
            ],
        },
        {
            find: "this.truncateTop",
            replacement: {
                match: /receiveMessage\((\i)\)\{/,
                replace: "$& $self.normalizeNonce($1);",
            },
        },
        {
            find: "anyScopeRegex(/^\\+:(.+?): *$/)",
            replacement: {
                match: /(?<=anyScopeRegex\(\/\^\\\+:\(\.\+\?\): \*\$\/\),action\(\i,\i\)\{.{10,80}?\i=)\i\.\i\.getMessages\((\i\.id)\)\.last\(\)/,
                replace: "$self.getReactionTarget($1)",
            },
        },
    ],
});
