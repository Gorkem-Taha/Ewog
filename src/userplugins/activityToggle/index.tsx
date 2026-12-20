import "./style.css";

import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import type { UserAreaRenderProps } from "@api/UserArea";
import { getUserSettingLazy } from "@api/UserSettings";
import ErrorBoundary from "@components/ErrorBoundary";
import { getLastDispatchedActivity } from "@userplugins/customRPC/rpcEngine";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import definePlugin, { OptionType } from "@utils/types";
import { findByPropsLazy, findComponentByCodeLazy } from "@webpack";
import {
    ConnectedAccountsStore,
    FluxDispatcher,
    Menu,
    Popout,
    RunningGameStore,
    SelfPresenceStore,
    showToast,
    useEffect,
    useRef,
    useState,
    useStateFromStores
} from "@webpack/common";

const cl = classNameFactory("ewog-at-");
const PanelButton = findComponentByCodeLazy(".GREEN,positionKeyStemOverride:");
const ConnectedAccountActions = findByPropsLazy("setShowActivity");
const ShowCurrentGame = getUserSettingLazy<boolean>("status", "showCurrentGame")!;

const CUSTOM_RPC_SOCKET_ID = "EwogCustomRPC";
const MAX_SEEN_GAMES = 30;

interface KnownSocketActivity {
    socketId: string;
    name: string;
    appId: string;
    activity: Record<string, unknown>;
}

interface SeenGameEntry {
    key: string;
    name: string;
    appId?: string;
    active: boolean;
}

const knownSockets = new Map<string, KnownSocketActivity>();
const seenGames = new Map<string, { name: string; appId?: string; lastSeen: number; }>();
const seenListeners = new Set<() => void>();
let bypassingInterceptor = false;

function notifySeenListeners() {
    for (const cb of seenListeners) cb();
}

function parseHiddenList(raw: unknown): string[] {
    if (typeof raw !== "string" || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: string[] = [];
        const seen = new Set<string>();
        for (const item of parsed) {
            if (typeof item !== "string") continue;
            const trimmed = item.trim();
            if (!trimmed) continue;
            const norm = trimmed.toLowerCase();
            if (seen.has(norm)) continue;
            seen.add(norm);
            out.push(trimmed);
        }
        return out;
    } catch {
        return [];
    }
}

function saveHiddenList(list: string[]) {
    settings.store.hiddenGamesJson = JSON.stringify(list);
}

function recordSeenGame(name: string, appId?: string) {
    const clean = name.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    seenGames.set(key, {
        name: clean,
        appId: appId?.trim() || seenGames.get(key)?.appId,
        lastSeen: Date.now()
    });
    if (seenGames.size > MAX_SEEN_GAMES) {
        let oldestKey = "";
        let oldestAt = Infinity;
        for (const [k, v] of seenGames) {
            if (v.lastSeen < oldestAt) {
                oldestAt = v.lastSeen;
                oldestKey = k;
            }
        }
        if (oldestKey) seenGames.delete(oldestKey);
    }
    notifySeenListeners();
}

function isSpotifyActivity(activity: Record<string, unknown>): boolean {
    if (activity.id === "spotify:1") return true;
    if (activity.type === 2 && typeof activity.name === "string" && activity.name.toLowerCase() === "spotify") {
        return true;
    }
    return false;
}

function isCustomStatusActivity(activity: Record<string, unknown>): boolean {
    return activity.type === 4;
}

function matchesHiddenEntry(
    hiddenList: string[],
    name?: string,
    appId?: string,
    exeName?: string
): boolean {
    if (hiddenList.length === 0) return false;
    const normName = (name ?? "").trim().toLowerCase();
    const normAppId = (appId ?? "").trim().toLowerCase();
    const normExe = (exeName ?? "").trim().toLowerCase();

    for (const rawEntry of hiddenList) {
        const entry = rawEntry.trim().toLowerCase();
        if (!entry) continue;
        if (normAppId && normAppId === entry) return true;
        if (normName && (normName === entry || normName.includes(entry))) return true;
        if (normExe && normExe.includes(entry)) return true;
    }
    return false;
}

function shouldHideActivity(
    activity: Record<string, unknown>,
    socketId?: string
): boolean {
    if (socketId === CUSTOM_RPC_SOCKET_ID) return false;
    if (isCustomStatusActivity(activity) || isSpotifyActivity(activity)) return false;

    if (settings.store.hideAllGames) return true;

    const hiddenList = parseHiddenList(settings.store.hiddenGamesJson);
    const name = typeof activity.name === "string" ? activity.name : "";
    const appId = typeof activity.application_id === "string" ? activity.application_id : "";
    return matchesHiddenEntry(hiddenList, name, appId);
}

function shouldHideRunningGame(game: Record<string, unknown>): boolean {
    if (settings.store.hideAllGames) return true;
    const hiddenList = parseHiddenList(settings.store.hiddenGamesJson);
    const name = typeof game.name === "string" ? game.name : "";
    const appId = typeof game.id === "string" ? game.id : "";
    const exe = typeof game.exeName === "string"
        ? game.exeName
        : typeof game.exePath === "string"
            ? game.exePath
            : "";
    return matchesHiddenEntry(hiddenList, name, appId, exe);
}

function syncActiveHiddenActivities() {
    if (!FluxDispatcher?.dispatch) return;

    // 1. Re-evaluate every known local RPC / arRPC socket immediately
    bypassingInterceptor = true;
    try {
        for (const [socketId, entry] of knownSockets) {
            if (socketId === CUSTOM_RPC_SOCKET_ID) continue;
            const hidden = shouldHideActivity(entry.activity, socketId);
            FluxDispatcher.dispatch({
                type: "LOCAL_ACTIVITY_UPDATE",
                socketId,
                activity: hidden ? null : entry.activity
            });
        }
    } finally {
        bypassingInterceptor = false;
    }

    // 2. Also remove any hidden native RunningGameStore games immediately
    try {
        const running = RunningGameStore?.getRunningGames?.();
        if (Array.isArray(running) && running.length > 0) {
            const kept: unknown[] = [];
            const removed: unknown[] = [];
            for (const g of running) {
                const gameObj = g as unknown as Record<string, unknown>;
                if (shouldHideRunningGame(gameObj)) {
                    removed.push(g);
                } else {
                    kept.push(g);
                }
            }
            if (removed.length > 0) {
                bypassingInterceptor = true;
                try {
                    FluxDispatcher.dispatch({
                        type: "RUNNING_GAMES_CHANGE",
                        games: kept,
                        added: [],
                        removed
                    });
                } finally {
                    bypassingInterceptor = false;
                }
            }
        }
    } catch {
        // RunningGameStore may not be hydrated yet
    }
}

function collectDetectedGames(): SeenGameEntry[] {
    const map = new Map<string, SeenGameEntry>();

    // Active RPC / arRPC sockets (including currently hidden ones so user can unhide them!)
    for (const [socketId, entry] of knownSockets) {
        if (socketId === CUSTOM_RPC_SOCKET_ID) continue;
        const key = entry.name.toLowerCase();
        map.set(key, {
            key,
            name: entry.name,
            appId: entry.appId || undefined,
            active: true
        });
    }

    // Active SelfPresenceStore activities (skip CustomRPC, Spotify, and Custom Status)
    try {
        const customRpc = getLastDispatchedActivity();
        const selfActs = SelfPresenceStore?.getActivities?.() ?? [];
        for (const act of selfActs) {
            const obj = act as unknown as Record<string, unknown>;
            if (isCustomStatusActivity(obj) || isSpotifyActivity(obj)) continue;
            const name = typeof obj.name === "string" ? obj.name.trim() : "";
            const appId = typeof obj.application_id === "string" ? obj.application_id.trim() : "";
            if (!name) continue;
            if (customRpc && appId && appId === customRpc.application_id && name === customRpc.name) continue;
            const key = name.toLowerCase();
            if (!map.has(key)) {
                map.set(key, {
                    key,
                    name,
                    appId: appId || undefined,
                    active: true
                });
            }
        }
    } catch {
        // Ignore store access errors
    }

    // Active RunningGameStore games
    try {
        const running = RunningGameStore?.getRunningGames?.() ?? [];
        for (const g of running) {
            const name = typeof g.name === "string" ? g.name.trim() : "";
            if (!name) continue;
            const key = name.toLowerCase();
            if (!map.has(key)) {
                map.set(key, {
                    key,
                    name,
                    appId: typeof g.id === "string" ? g.id : undefined,
                    active: true
                });
            }
        }
    } catch {
        // Ignore store access errors
    }

    // Recently seen games during this session
    for (const [key, item] of seenGames) {
        if (!map.has(key)) {
            map.set(key, {
                key,
                name: item.name,
                appId: item.appId,
                active: false
            });
        }
    }

    return Array.from(map.values()).sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
}

function toggleHiddenGame(name: string) {
    const clean = name.trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    const list = parseHiddenList(settings.store.hiddenGamesJson);
    const exists = list.some(item => item.toLowerCase() === norm);
    const next = exists
        ? list.filter(item => item.toLowerCase() !== norm)
        : [...list, clean];

    saveHiddenList(next);
    syncActiveHiddenActivities();

    const lang = getEwogLanguage();
    showToast({
        text: exists
            ? t(`Showing "${clean}" again`, `"${clean}" tekrar gösterilecek`, lang)
            : t(`Hidden "${clean}" from your Discord status`, `"${clean}" Discord durumundan gizlendi`, lang),
        variant: "success"
    });
}

function activityInterceptor(action: Record<string, unknown>): boolean {
    if (bypassingInterceptor) return false;

    if (action.type === "LOCAL_ACTIVITY_UPDATE") {
        const socketId = typeof action.socketId === "string" ? action.socketId : "";
        if (socketId === CUSTOM_RPC_SOCKET_ID) return false;

        const activity = action.activity as Record<string, unknown> | null | undefined;
        if (!activity) {
            if (socketId && knownSockets.delete(socketId)) {
                notifySeenListeners();
            }
            return false;
        }

        if (isCustomStatusActivity(activity) || isSpotifyActivity(activity)) {
            return false;
        }

        const name = typeof activity.name === "string" ? activity.name.trim() : "";
        const appId = typeof activity.application_id === "string" ? activity.application_id.trim() : "";
        if (name) {
            recordSeenGame(name, appId);
            if (socketId) {
                knownSockets.set(socketId, {
                    socketId,
                    name,
                    appId,
                    activity: { ...activity }
                });
                notifySeenListeners();
            }
        }

        if (shouldHideActivity(activity, socketId)) {
            // Replace payload with null so LocalActivityStore clears this socket and Gateway never broadcasts it
            action.activity = null;
        }
        return false;
    }

    if (action.type === "RUNNING_GAMES_CHANGE") {
        const games = Array.isArray(action.games) ? (action.games as Record<string, unknown>[]) : null;
        if (!games) return false;

        for (const g of games) {
            if (typeof g?.name === "string" && g.name.trim()) {
                recordSeenGame(g.name, typeof g.id === "string" ? g.id : undefined);
            }
        }

        const kept: Record<string, unknown>[] = [];
        const hiddenNow: Record<string, unknown>[] = [];
        for (const g of games) {
            if (shouldHideRunningGame(g)) {
                hiddenNow.push(g);
            } else {
                kept.push(g);
            }
        }

        if (hiddenNow.length > 0) {
            action.games = kept;
            if (Array.isArray(action.added)) {
                action.added = (action.added as Record<string, unknown>[]).filter(g => !shouldHideRunningGame(g));
            }
            const prevRemoved = Array.isArray(action.removed) ? (action.removed as Record<string, unknown>[]) : [];
            action.removed = [...prevRemoved, ...hiddenNow];
        }
        return false;
    }

    return false;
}

function HiddenGamesManager() {
    const lang = useEwogLanguage();
    const { hideAllGames, hiddenGamesJson } = settings.use(["hideAllGames", "hiddenGamesJson"]);
    const [inputVal, setInputVal] = useState("");
    const [detected, setDetected] = useState<SeenGameEntry[]>(() => collectDetectedGames());

    useEffect(() => {
        const refresh = () => setDetected(collectDetectedGames());
        seenListeners.add(refresh);
        RunningGameStore?.addChangeListener?.(refresh);
        SelfPresenceStore?.addChangeListener?.(refresh);
        return () => {
            seenListeners.delete(refresh);
            RunningGameStore?.removeChangeListener?.(refresh);
            SelfPresenceStore?.removeChangeListener?.(refresh);
        };
    }, []);

    const hiddenList = parseHiddenList(hiddenGamesJson);

    const handleAdd = () => {
        const clean = inputVal.trim();
        if (!clean) return;
        const norm = clean.toLowerCase();
        if (!hiddenList.some(item => item.toLowerCase() === norm)) {
            saveHiddenList([...hiddenList, clean]);
            syncActiveHiddenActivities();
        }
        setInputVal("");
    };

    const handleRemove = (target: string) => {
        const norm = target.toLowerCase();
        saveHiddenList(hiddenList.filter(item => item.toLowerCase() !== norm));
        syncActiveHiddenActivities();
    };

    return (
        <div className={cl("panel")}>
            <div className={cl("card")}>
                <div className={cl("row")}>
                    <div>
                        <div className={cl("title")}>
                            {t("Hide All Real Games (Keep CustomRPC & Spotify)", "Tüm Gerçek Oyunları Gizle (CustomRPC & Spotify Kalsın)", lang)}
                        </div>
                        <div className={cl("desc")}>
                            {t(
                                "Blocks every detected game (including Linux arRPC and SDK Rich Presence games) from showing on your profile while keeping CustomRPC and Spotify visible.",
                                "Algılanan tüm oyunları (Linux arRPC ve SDK Rich Presence dâhil) profilinden gizler; CustomRPC ve Spotify görünmeye devam eder.",
                                lang
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        className={classes(cl("toggle-btn"), hideAllGames && cl("on"))}
                        onClick={() => {
                            settings.store.hideAllGames = !hideAllGames;
                            syncActiveHiddenActivities();
                        }}
                        aria-pressed={Boolean(hideAllGames)}
                    >
                        {hideAllGames ? t("Active", "Açık", lang) : t("Off", "Kapalı", lang)}
                    </button>
                </div>
            </div>

            <div className={cl("card")}>
                <div>
                    <div className={cl("title")}>
                        {t("Hidden Games & Apps List", "Gizlenen Oyun ve Uygulama Listesi", lang)}
                    </div>
                    <div className={cl("desc")}>
                        {t(
                            "Add a game/app name (partial match supported, e.g. \"Valorant\", \"Counter-Strike\") or Application ID. Works for arRPC, SDK RPC, and native Discord detection. You can also right-click the gamepad button next to Mute/Deafen to hide running games in 1 click.",
                            "Gizlemek istediğin oyun/uygulama adını (kısmi eşleşme destekli, ör. \"Valorant\", \"Counter-Strike\") veya Application ID'sini ekle. Hem Linux arRPC hem Windows oyun tespitinde çalışır. Ayrıca Sustur/Sağırlaştır yanındaki oyun kolu butonuna sağ tıklayarak çalışan oyunları tek tıkla gizleyebilirsin.",
                            lang
                        )}
                    </div>
                </div>

                <div className={cl("add-row")}>
                    <input
                        type="text"
                        className={cl("input")}
                        value={inputVal}
                        placeholder={t("Game name or Application ID (e.g. Valorant)...", "Oyun adı veya Application ID (ör. Valorant)...", lang)}
                        onChange={e => setInputVal(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === "Enter") {
                                e.preventDefault();
                                handleAdd();
                            }
                        }}
                    />
                    <button type="button" className={cl("add-btn")} onClick={handleAdd}>
                        {t("Hide", "Gizle", lang)}
                    </button>
                </div>

                {hiddenList.length > 0 ? (
                    <div className={cl("chips")}>
                        {hiddenList.map(item => (
                            <span key={item.toLowerCase()} className={cl("chip")}>
                                <span>{item}</span>
                                <button
                                    type="button"
                                    className={cl("chip-remove")}
                                    onClick={() => handleRemove(item)}
                                    aria-label={t(`Remove ${item}`, `${item} kaldır`, lang)}
                                    title={t("Stop hiding", "Gizlemeyi kaldır", lang)}
                                >
                                    ×
                                </button>
                            </span>
                        ))}
                    </div>
                ) : (
                    <div className={cl("empty")}>
                        {t("No specific games hidden yet.", "Henüz gizlenen bir oyun eklenmedi.", lang)}
                    </div>
                )}

                {detected.length > 0 && (
                    <>
                        <div className={cl("desc")}>
                            {t("Running / recently detected (click to toggle hide):", "Çalışan / son algılananlar (gizlemek için tıkla):", lang)}
                        </div>
                        <div className={cl("chips")}>
                            {detected.map(game => {
                                const isHidden = matchesHiddenEntry(hiddenList, game.name, game.appId);
                                return (
                                    <button
                                        key={game.key}
                                        type="button"
                                        className={classes(cl("chip"), !isHidden && cl("chip-detected"))}
                                        onClick={() => toggleHiddenGame(game.name)}
                                    >
                                        <span>{isHidden ? "✕" : "+"}</span>
                                        <span>{game.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

const settings = definePluginSettings({
    hideAllGames: {
        type: OptionType.BOOLEAN,
        description: "Hide all real games from your Discord profile while keeping CustomRPC and Spotify visible.",
        default: false,
        hidden: true
    },
    hiddenGamesJson: {
        type: OptionType.STRING,
        description: "JSON list of hidden game/app names or Application IDs.",
        default: "[]",
        hidden: true
    },
    hiddenGamesManager: {
        type: OptionType.COMPONENT,
        component: () => (
            <ErrorBoundary>
                <HiddenGamesManager />
            </ErrorBoundary>
        )
    }
});

function ActivityShareIcon({ className }: { className?: string; }) {
    const showCurrentGame = ShowCurrentGame.useSetting();

    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            {!showCurrentGame ? (
                <defs>
                    <mask id="vc-eetkinlikpaylas-mask">
                        <rect fill="white" x="0" y="0" width="24" height="24" />
                        <path fill="black" d="M23.27 4.73 19.27 .73 -.27 20.27 3.73 24.27Z" />
                    </mask>
                </defs>
            ) : null}
            <path
                fill={!showCurrentGame ? "var(--status-danger)" : "currentColor"}
                mask={!showCurrentGame ? "url(#vc-eetkinlikpaylas-mask)" : undefined}
                d="M3.06 20.4q-1.53 0-2.37-1.065T.06 16.74l1.26-9q.27-1.8 1.605-2.97T6.06 3.6h11.88q1.8 0 3.135 1.17t1.605 2.97l1.26 9q.21 1.53-.63 2.595T20.94 20.4q-.63 0-1.17-.225T18.78 19.5l-2.7-2.7H7.92l-2.7 2.7q-.45.45-.99.675t-1.17.225Zm14.94-7.2q.51 0 .855-.345T19.2 12q0-.51-.345-.855T18 10.8q-.51 0-.855.345T16.8 12q0 .51.345.855T18 13.2Zm-2.4-3.6q.51 0 .855-.345T16.8 8.4q0-.51-.345-.855T15.6 7.2q-.51 0-.855.345T14.4 8.4q0 .51.345.855T15.6 9.6ZM6.9 13.2h1.8v-2.1h2.1v-1.8h-2.1v-2.1h-1.8v2.1h-2.1v1.8h2.1v2.1Z"
            />
            {!showCurrentGame ? (
                <path fill="var(--status-danger)" d="M22.7 2.7a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4Z" />
            ) : null}
        </svg>
    );
}

function ActivityShareButton(props: UserAreaRenderProps) {
    const lang = useEwogLanguage();
    const showCurrentGame = ShowCurrentGame.useSetting();
    const { hideAllGames, hiddenGamesJson } = settings.use(["hideAllGames", "hiddenGamesJson"]);
    const connectedAccounts = useStateFromStores([ConnectedAccountsStore], () => ConnectedAccountsStore.getAccounts());
    const spotifyAccounts = connectedAccounts.filter(account => account.type === "spotify" && !account.revoked);
    const [spotifyOverrides, setSpotifyOverrides] = useState<Record<string, boolean>>({});
    const buttonRef = useRef<HTMLButtonElement | null>(null);

    const hiddenList = parseHiddenList(hiddenGamesJson);

    const buttonProps = {
        tooltipText: showCurrentGame
            ? t("Disable activity sharing (Right-click: hide specific games)", "Etkinlik paylaşımını kapat (Sağ tık: belirli oyunları gizle)", lang)
            : t("Enable activity sharing (Right-click: hide specific games)", "Etkinlik paylaşımını aç (Sağ tık: belirli oyunları gizle)", lang),
        icon: ActivityShareIcon,
        role: "switch",
        ariaChecked: showCurrentGame,
        redGlow: !showCurrentGame,
        plated: props?.nameplate != null,
        onClick: () => ShowCurrentGame.updateSetting(old => !old)
    };

    return (
        <Popout
            position="top"
            align="left"
            targetElementRef={buttonRef}
            renderPopout={({ closePopout }) => {
                const detected = collectDetectedGames();
                return (
                    <Menu.Menu navId="vc-eetkinlikpaylas-menu" onClose={closePopout}>
                        <Menu.MenuGroup label={t("Game Visibility", "Oyun Görünürlüğü", lang)}>
                            <Menu.MenuCheckboxItem
                                id="ewog-at-hide-all-games"
                                label={t("Hide all games (keep CustomRPC)", "Tüm oyunları gizle (CustomRPC kalsın)", lang)}
                                checked={Boolean(hideAllGames)}
                                action={() => {
                                    settings.store.hideAllGames = !hideAllGames;
                                    syncActiveHiddenActivities();
                                }}
                            />
                            {detected.map(game => {
                                const isHidden = matchesHiddenEntry(hiddenList, game.name, game.appId);
                                return (
                                    <Menu.MenuCheckboxItem
                                        key={game.key}
                                        id={`ewog-at-hide-game-${game.key}`}
                                        label={t(`Hide "${game.name}"`, `"${game.name}" gizle`, lang)}
                                        checked={isHidden}
                                        action={() => toggleHiddenGame(game.name)}
                                    />
                                );
                            })}
                            {hiddenList
                                .filter(item => !detected.some(g => g.name.toLowerCase() === item.toLowerCase()))
                                .map(item => (
                                    <Menu.MenuCheckboxItem
                                        key={`hidden-${item.toLowerCase()}`}
                                        id={`ewog-at-hidden-custom-${item.toLowerCase()}`}
                                        label={t(`Hide "${item}"`, `"${item}" gizle`, lang)}
                                        checked={true}
                                        action={() => toggleHiddenGame(item)}
                                    />
                                ))}
                        </Menu.MenuGroup>

                        {spotifyAccounts.length > 0 && (
                            <Menu.MenuGroup label="Spotify">
                                {spotifyAccounts.map(account => {
                                    const checked = spotifyOverrides[account.id] ?? account.showActivity;
                                    return (
                                        <Menu.MenuCheckboxItem
                                            key={account.id}
                                            id={`vc-eetkinlikpaylas-spotify-${account.id}`}
                                            label={spotifyAccounts.length === 1
                                                ? t("Share Spotify activity", "Spotify etkinliğini paylaş", lang)
                                                : t(`Share Spotify activity (${account.name})`, `Spotify etkinliğini paylaş (${account.name})`, lang)}
                                            checked={checked}
                                            action={() => {
                                                ConnectedAccountActions.setShowActivity(account.type, account.id, !checked);
                                                setSpotifyOverrides(current => ({ ...current, [account.id]: !checked }));
                                            }}
                                        />
                                    );
                                })}
                            </Menu.MenuGroup>
                        )}
                    </Menu.Menu>
                );
            }}
        >
            {popoutProps => (
                <PanelButton
                    ref={buttonRef}
                    onContextMenu={popoutProps.onClick}
                    {...buttonProps}
                />
            )}
        </Popout>
    );
}

export default definePlugin({
    name: "ActivityToggle",
    description: "Adds a quick activity sharing toggle next to mute/deafen and lets you hide specific games or all real games (keeping CustomRPC & Spotify) on Linux arRPC and Windows.",
    tags: ["Activity", "Shortcuts", "Privacy"],
    authors: [EwogDevs.OWog],
    dependencies: ["UserSettingsAPI", "UserAreaAPI"],
    enabledByDefault: true,
    settings,

    userAreaButton: {
        icon: ActivityShareIcon,
        render: ActivityShareButton
    },

    start() {
        FluxDispatcher.addInterceptor(activityInterceptor);
        // Clean any already-running hidden games on startup
        syncActiveHiddenActivities();
    },

    stop() {
        const interceptors = FluxDispatcher._interceptors;
        const index = interceptors?.indexOf(activityInterceptor) ?? -1;
        if (index !== -1) interceptors.splice(index, 1);
    }
});
