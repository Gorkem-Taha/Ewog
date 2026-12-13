import "./style.css";

import * as DataStore from "@api/DataStore";
import { t, useEwogLanguage } from "@api/EwogI18n";
import type { DecoratorProps } from "@api/MemberListDecorators";
import type { MessageDecorationProps } from "@api/MessageDecorations";
import type { NicknameIconProps } from "@api/NicknameIcons";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import type { User } from "@ewog/discord-types";
import { isHiddenUser, useConcealKey } from "@userplugins/privacyLock/state";
import { openNote, personNotes } from "@userplugins/userNotes";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { findByPropsLazy } from "@webpack";
import {
    MediaEngineStore,
    Menu,
    ReactDOM,
    showToast,
    UserStore,
    useState,
    VoiceStateStore,
    zustandCreate
} from "@webpack/common";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";

const cl = classNameFactory("vc-eseskisi-");
const logger = new Logger("VoiceVolumeMemory");

const VOLUMES_KEY = "ESesKisiHafizasi_volumes";
const VOLUME_PRESETS = [25, 50, 75, 100, 125, 150, 175, 200] as const;
const CARD_WIDTH = 280;
const MAX_NOTE_PREVIEW = 500;

interface MediaEngineActionsShape {
    setLocalVolume(userId: string, volume: number, context?: string): void;
}

const MediaEngineActions: MediaEngineActionsShape = findByPropsLazy("setLocalVolume");

interface VolumeStoreState {
    volumes: Record<string, number>;
}

interface VolumeStoreHook {
    <T>(selector: (state: VolumeStoreState) => T): T;
    getState(): VolumeStoreState;
    setState(state: VolumeStoreState): void;
}

const useVolumeStore: VolumeStoreHook = proxyLazy(() => zustandCreate(() => ({ volumes: {} })));

let pluginActive = false;
let pendingWrite = Promise.resolve();

const settings = definePluginSettings({
    autoApplyVolumes: {
        type: OptionType.BOOLEAN,
        description: "Automatically apply saved per-user voice volumes when joining voice.",
        default: true
    },
    showNoteInChat: {
        type: OptionType.BOOLEAN,
        description: "Show a personal note badge next to users with notes in chat.",
        default: true
    },
    showNoteInMemberList: {
        type: OptionType.BOOLEAN,
        description: "Show a personal note badge next to users with notes in the member list.",
        default: true
    },
    showNoteInProfile: {
        type: OptionType.BOOLEAN,
        description: "Show personal note and saved volume badges on user profiles.",
        default: true
    }
});

const CHAT_KEY: ["showNoteInChat"] = ["showNoteInChat"];
const MEMBER_KEY: ["showNoteInMemberList"] = ["showNoteInMemberList"];
const PROFILE_KEY: ["showNoteInProfile"] = ["showNoteInProfile"];

function sanitizeVolumes(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== "object") return {};
    const cleaned: Record<string, number> = {};
    for (const [userId, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 200) {
            cleaned[userId] = Math.round(value);
        }
    }
    return cleaned;
}

function getDisplayName(user: User | undefined): string {
    return user?.globalName || user?.username || t("User", "Kullanıcı");
}

function setUserLocalVolume(userId: string, pct: number): boolean {
    try {
        MediaEngineActions?.setLocalVolume?.(userId, pct, "default");
        return true;
    } catch (error) {
        logger.warn("Failed to apply local voice volume.", error);
        return false;
    }
}

function persistVolumes(next: Record<string, number>) {
    useVolumeStore.setState({ volumes: next });
    const op = pendingWrite.then(() => DataStore.set(VOLUMES_KEY, next));
    pendingWrite = op.catch(error => {
        logger.warn("Failed to save user voice volumes.", error);
    });
    return op;
}

async function loadVolumes() {
    try {
        const stored = await DataStore.get<Record<string, number>>(VOLUMES_KEY);
        if (!pluginActive) return;
        useVolumeStore.setState({ volumes: sanitizeVolumes(stored) });
        applyChannelSavedVolumes();
    } catch (error) {
        logger.warn("Failed to load saved voice volumes.", error);
    }
}

function applyAndSaveVolume(user: User, pct: number) {
    const clamped = Math.max(0, Math.min(200, Math.round(pct)));
    const ok = setUserLocalVolume(user.id, clamped);
    const next = { ...useVolumeStore.getState().volumes, [user.id]: clamped };
    void persistVolumes(next);
    const name = getDisplayName(user);
    if (ok) {
        showToast({
            text: t(`Saved ${name}'s volume at ${clamped}%.`, `${name} ses seviyesi %${clamped} olarak kaydedildi.`),
            variant: "success"
        });
    } else {
        showToast({
            text: t(`Remembered ${name}'s volume as ${clamped}%.`, `${name} ses seviyesi %${clamped} olarak hafızaya alındı.`)
        });
    }
}

function clearSavedVolume(user: User) {
    const current = useVolumeStore.getState().volumes;
    if (current[user.id] !== undefined) {
        const next = { ...current };
        delete next[user.id];
        void persistVolumes(next);
    }
    setUserLocalVolume(user.id, 100);
    const name = getDisplayName(user);
    showToast({
        text: t(`Cleared saved volume for ${name} (100%).`, `${name} ses seviyesi hafızadan kaldırıldı (%100).`)
    });
}

function applyChannelSavedVolumes(candidateUserIds?: Iterable<string>) {
    if (!pluginActive || !settings.store.autoApplyVolumes) return;
    const me = UserStore.getCurrentUser()?.id;
    if (!me) return;

    const myChannelId = VoiceStateStore.getVoiceStateForUser(me)?.channelId;
    if (!myChannelId) return;

    const savedVolumes = useVolumeStore.getState().volumes;
    if (Object.keys(savedVolumes).length === 0) return;

    const channelStates = VoiceStateStore.getVoiceStatesForChannel(myChannelId);
    if (!channelStates) return;

    const targets = candidateUserIds ?? Object.keys(channelStates);
    for (const userId of targets) {
        if (!userId || userId === me || !channelStates[userId] || isHiddenUser(userId)) continue;
        const saved = savedVolumes[userId];
        if (typeof saved !== "number") continue;

        const current = MediaEngineStore?.getLocalVolume?.(userId, "default");
        if (typeof current !== "number" || Math.abs(current - saved) > 1) {
            setUserLocalVolume(userId, saved);
        }
    }
}

interface CardPos {
    left: number;
    top: number;
    placeAbove: boolean;
}

type BadgeVariant = "default" | "compact" | "profile";

interface MemoryHoverCardProps {
    userId: string;
    noteText: string;
    savedVolume: number;
    pos: CardPos;
}

function VolumePill({ volume }: { volume: number; }) {
    const lang = useEwogLanguage();
    const tone = volume < 100 ? "vol-low" : volume > 100 ? "vol-high" : "";
    return (
        <span className={cl("vol-pill", tone || undefined)}>
            <span aria-hidden="true">🔊</span>{lang === "tr" ? `%${volume}` : `${volume}%`}
        </span>
    );
}

function MemoryHoverCard({ userId, noteText, savedVolume, pos }: MemoryHoverCardProps) {
    const lang = useEwogLanguage();
    const displayName = getDisplayName(UserStore.getUser(userId));
    const hasNote = noteText.length > 0;
    const hasVolume = savedVolume >= 0;
    const preview = noteText.length > MAX_NOTE_PREVIEW
        ? `${noteText.slice(0, MAX_NOTE_PREVIEW).trimEnd()}…`
        : noteText;

    const style: CSSProperties = pos.placeAbove
        ? { left: `${pos.left}px`, bottom: `${window.innerHeight - pos.top + 10}px` }
        : { left: `${pos.left}px`, top: `${pos.top + 10}px` };

    return ReactDOM.createPortal(
        <div className={cl("card")} style={style} role="tooltip">
            <div className={cl("head")}>
                <div className={cl("meta")}>
                    <span className={cl("label")}>{hasNote ? t("Personal Note", "Kişisel Not", lang) : t("Ewog Volume Memory", "Ewog Ses Hafızası", lang)}</span>
                    <span className={cl("name")}>{displayName}</span>
                </div>
                {hasVolume ? <VolumePill volume={savedVolume} /> : null}
            </div>

            {hasNote ? (
                <p className={cl("note")}>{preview}</p>
            ) : hasVolume ? (
                <p className={cl("empty")}>
                    {t(
                        `Saved volume: ${savedVolume}%. Change it from the right-click menu.`,
                        `Kayıtlı ses seviyesi: %${savedVolume}. Sağ tık menüsünden değiştirebilirsin.`,
                        lang
                    )}
                </p>
            ) : null}

            <div className={cl("hint")}>
                {hasNote ? t("Click to edit note", "Notu düzenlemek için tıkla", lang) : t("Click to add a personal note", "Kişisel not eklemek için tıkla", lang)}
            </div>
        </div>,
        document.body
    );
}

const UserMemoryBadge = ErrorBoundary.wrap(({ userId, variant }: { userId: string; variant: BadgeVariant; }) => {
    const lang = useEwogLanguage();
    useConcealKey();
    const ownId = UserStore.getCurrentUser()?.id ?? "";

    // Primitive selectors so unrelated notes/volumes never trigger re-renders
    const noteText = personNotes.useList(state => {
        if (!ownId) return "";
        const found = state.items.find(item => item.ownerId === ownId && item.userId === userId);
        return found?.note ?? "";
    });
    const savedVolume = useVolumeStore(state => state.volumes[userId] ?? -1);
    const [pos, setPos] = useState<CardPos | null>(null);

    if (!ownId || isHiddenUser(userId)) return null;

    const hasNote = noteText.length > 0;
    const hasVolume = savedVolume >= 0;
    const showVolumePill = variant === "profile" && hasVolume;

    if (!hasNote && !showVolumePill) return null;

    const handleEnter = (event: MouseEvent<HTMLSpanElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const left = Math.max(12, Math.min(window.innerWidth - CARD_WIDTH - 12, rect.left + rect.width / 2 - CARD_WIDTH / 2));
        const placeAbove = rect.top > 210;
        setPos({ left, top: placeAbove ? rect.top : rect.bottom, placeAbove });
    };

    const triggerOpenNote = () => {
        setPos(null);
        void openNote(userId);
    };

    const handleClick = (event: MouseEvent<HTMLSpanElement>) => {
        event.preventDefault();
        event.stopPropagation();
        triggerOpenNote();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            triggerOpenNote();
        }
    };

    const ariaParts: string[] = [];
    if (hasNote) ariaParts.push(t("Personal note", "Kişisel not", lang));
    if (hasVolume) ariaParts.push(t(`Saved volume ${savedVolume}%`, `Kayıtlı ses %${savedVolume}`, lang));

    return (
        <span
            role="button"
            tabIndex={0}
            className={cl("wrap", {
                compact: variant === "compact",
                profile: variant === "profile"
            })}
            onMouseEnter={handleEnter}
            onMouseLeave={() => setPos(null)}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            aria-label={ariaParts.join(" · ")}
        >
            {hasNote ? <span className={cl("badge")} aria-hidden="true">📝</span> : null}
            {showVolumePill ? <VolumePill volume={savedVolume} /> : null}
            {pos ? (
                <MemoryHoverCard
                    userId={userId}
                    noteText={noteText}
                    savedVolume={savedVolume}
                    pos={pos}
                />
            ) : null}
        </span>
    );
}, { noop: true });

const ChatMemoryBadge = ErrorBoundary.wrap(({ message }: MessageDecorationProps) => {
    const { showNoteInChat } = settings.use(CHAT_KEY);
    if (!showNoteInChat || !message?.author || message.author.system) return null;
    return <UserMemoryBadge userId={message.author.id} variant="default" />;
}, { noop: true });

const MemberMemoryBadge = ErrorBoundary.wrap(({ user }: DecoratorProps) => {
    const { showNoteInMemberList } = settings.use(MEMBER_KEY);
    if (!showNoteInMemberList || !user || user.system) return null;
    return <UserMemoryBadge userId={user.id} variant="compact" />;
}, { noop: true });

const ProfileMemoryBadge = ErrorBoundary.wrap(({ userId }: NicknameIconProps) => {
    const { showNoteInProfile } = settings.use(PROFILE_KEY);
    if (!showNoteInProfile || !userId) return null;
    const user = UserStore.getUser(userId);
    if (user?.system) return null;
    return <UserMemoryBadge userId={userId} variant="profile" />;
}, { noop: true });

export default definePlugin({
    name: "VoiceVolumeMemory",
    description: "Remembers per-user voice volume levels, applies them automatically when joining voice, and displays personal note badges.",
    authors: [EwogDevs.OWog],
    tags: ["Voice", "Friends", "Utility"],
    dependencies: ["MessageDecorationsAPI", "MemberListDecoratorsAPI", "NicknameIconsAPI"],
    enabledByDefault: true,
    settings,

    contextMenus: {
        "user-context"(children, { user }: { user?: User; }) {
            if (!user) return;
            const me = UserStore.getCurrentUser()?.id;
            if (!me || user.id === me || isHiddenUser(user.id)) return;

            const saved = useVolumeStore.getState().volumes[user.id];
            const rootLabel = saved !== undefined
                ? t(`User Volume (Ewog · ${saved}%)`, `Ses Seviyesi (Ewog · %${saved})`)
                : t("User Volume (Ewog)", "Ses Seviyesi (Ewog)");

            children.push(
                <Menu.MenuItem id="vc-eseskisi-volume-root" label={rootLabel}>
                    {VOLUME_PRESETS.map(pct => (
                        <Menu.MenuRadioItem
                            key={pct}
                            id={`vc-eseskisi-vol-${pct}`}
                            group="vc-eseskisi-vol"
                            label={pct === 100 ? t("100% (Normal)", "%100 (Normal)") : t(`${pct}%`, `%${pct}`)}
                            checked={saved === pct}
                            action={() => applyAndSaveVolume(user, pct)}
                        />
                    ))}
                    {saved !== undefined ? <Menu.MenuSeparator /> : null}
                    {saved !== undefined ? (
                        <Menu.MenuItem
                            id="vc-eseskisi-vol-clear"
                            label={t("Remove Saved Volume", "Hafızadan Kaldır")}
                            color="danger"
                            action={() => clearSavedVolume(user)}
                        />
                    ) : null}
                </Menu.MenuItem>
            );
        }
    },

    flux: {
        VOICE_STATE_UPDATES({ voiceStates }: { voiceStates?: { userId: string; channelId?: string | null; }[]; }) {
            if (!pluginActive || !settings.store.autoApplyVolumes || !Array.isArray(voiceStates) || voiceStates.length === 0) return;
            const me = UserStore.getCurrentUser()?.id;
            if (!me) return;

            const myChannelId = VoiceStateStore.getVoiceStateForUser(me)?.channelId;
            if (!myChannelId) return;

            let selfUpdated = false;
            const joinedUsers: string[] = [];
            for (const vs of voiceStates) {
                if (vs.userId === me && vs.channelId === myChannelId) {
                    selfUpdated = true;
                } else if (vs.channelId === myChannelId && vs.userId !== me) {
                    joinedUsers.push(vs.userId);
                }
            }

            if (selfUpdated) {
                applyChannelSavedVolumes();
            } else if (joinedUsers.length > 0) {
                applyChannelSavedVolumes(joinedUsers);
            }
        },

        RTC_CONNECTION_STATE({ state }: { state?: string; }) {
            if (state === "RTC_CONNECTED") {
                applyChannelSavedVolumes();
            }
        }
    },

    renderMessageDecoration(props) {
        return <ChatMemoryBadge {...props} />;
    },

    renderMemberListDecorator(props) {
        return <MemberMemoryBadge {...props} />;
    },

    renderNicknameIcon(props) {
        return <ProfileMemoryBadge {...props} />;
    },

    start() {
        pluginActive = true;
        void loadVolumes();
        void personNotes.load().catch(error => logger.warn("Failed to load user notes.", error));
    },

    stop() {
        pluginActive = false;
    }
});
