import "./style.css";

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { addReport } from "@userplugins/eInbox";
import { canSaveToAlbum, downloadMediaUrl, openAvatarLightbox, toHighResAvatarUrl } from "@userplugins/eInbox/InboxPage";
import { saveUrlToAlbum } from "@userplugins/eMedyaAlbumu.desktop";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { Clickable, lodash, moment, RelationshipStore, Tooltip, UserStore, useState, zustandCreate } from "@webpack/common";

const cl = classNameFactory("vc-eprofilehistory-");
const logger = new Logger("EProfileHistory");

const settings = definePluginSettings({
    report: {
        type: OptionType.BOOLEAN,
        description: "Arkadaşların adını ya da profil resmini değiştirince EInbox'a raporla.",
        default: true
    },
    offline: {
        type: OptionType.BOOLEAN,
        description: "Discord kapalıyken yapılan değişiklikleri açılışta raporla.",
        default: true
    }
});

type Field = "username" | "globalName" | "avatar";

interface Snap {
    username: string;
    globalName: string | null;
    avatar: string | null;
    avatarUrl: string;
}

interface Change {
    time: number;
    field: Field;
    from: string | null;
    to: string | null;
}

type Log = Record<string, Change[]>;

interface HistoryHook {
    <T>(selector: (state: { log: Log; }) => T): T;
    getState(): { log: Log; };
    setState(partial: { log: Log; }): void;
}

const LOG_KEY = "EProfileHistory_log";
const MAX_CHANGES = 20;
const MAX_USERS = 500;
const MAX_SNAPSHOT_USERS = 1000;
const FIELDS: Field[] = ["username", "globalName", "avatar"];

function trimLog(log: Log): Log {
    const entries = Object.entries(log);
    if (entries.length <= MAX_USERS) return log;
    entries.sort(([, a], [, b]) => (b[0]?.time ?? 0) - (a[0]?.time ?? 0));
    return Object.fromEntries(entries.slice(0, MAX_USERS));
}

function trimSnapshot(next: Record<string, Snap>, friendIds: ReadonlySet<string>): Record<string, Snap> {
    if (Object.keys(next).length <= MAX_SNAPSHOT_USERS) return next;
    const pruned: Record<string, Snap> = {};
    for (const id of friendIds) {
        if (next[id]) pruned[id] = next[id];
    }
    return pruned;
}

const useHistory: HistoryHook = proxyLazy(() => zustandCreate(() => ({ log: {} })));
const snapshotKey = () => `EProfileHistory_snapshot_${UserStore.getCurrentUser().id}`;

let snapshot: Record<string, Snap> | undefined;
let chain = Promise.resolve();

function currentFriends() {
    const snap: Record<string, Snap> = {};
    const friendIds = RelationshipStore.getFriendIDs();
    for (const id of friendIds) {
        const user = UserStore.getUser(id);
        if (user) snap[id] = { username: user.username, globalName: user.globalName ?? null, avatar: user.avatar ?? null, avatarUrl: user.getAvatarURL(undefined, 512, true) };
    }
    return snap;
}

function describe(change: Change, name: string, username: string) {
    if (change.field === "username") return { title: `${name} kullanıcı adını değiştirdi`, text: `**@${change.from}** → **@${change.to}**` };
    if (change.field === "globalName") return { title: `${username} görünen adını değiştirdi`, text: `**${change.from ?? username}** → **${change.to ?? username}**` };
    return { title: `${name} profil resmini değiştirdi`, text: `@${username}` };
}

async function compare() {
    if (!UserStore.getCurrentUser()) return;
    const offline = !snapshot;
    snapshot ??= await DataStore.get<Record<string, Snap>>(snapshotKey());

    if (!snapshot) {
        snapshot = currentFriends();
        await DataStore.set(snapshotKey(), snapshot);
        return;
    }

    const time = Date.now();
    const found: [string, Change][] = [];
    const updated: Record<string, Snap> = {};
    let hasUpdates = false;

    const friendIds = RelationshipStore.getFriendIDs();
    for (const id of friendIds) {
        const user = UserStore.getUser(id);
        if (!user) continue;
        const globalName = user.globalName ?? null;
        const avatar = user.avatar ?? null;
        const prev = snapshot[id];
        if (!prev) {
            updated[id] = { username: user.username, globalName, avatar, avatarUrl: user.getAvatarURL(undefined, 512, true) };
            hasUpdates = true;
            continue;
        }
        if (prev.username === user.username && prev.globalName === globalName && prev.avatar === avatar) continue;
        const next: Snap = { username: user.username, globalName, avatar, avatarUrl: user.getAvatarURL(undefined, 512, true) };
        updated[id] = next;
        hasUpdates = true;
        for (const field of FIELDS) {
            if (prev[field] === next[field]) continue;
            const [from, to] = field === "avatar" ? [prev.avatarUrl, next.avatarUrl] : [prev[field], next[field]];
            found.push([id, { time, field, from, to }]);
        }
    }

    if (!hasUpdates) return;
    snapshot = trimSnapshot({ ...snapshot, ...updated }, new Set(friendIds));
    await DataStore.set(snapshotKey(), snapshot);
    if (!found.length) return;

    const log = { ...useHistory.getState().log };
    for (const [id, change] of found) log[id] = [change, ...log[id] ?? []].slice(0, MAX_CHANGES);
    const trimmedLog = trimLog(log);
    useHistory.setState({ log: trimmedLog });
    await DataStore.set(LOG_KEY, trimmedLog);

    if (!settings.store.report || (offline && !settings.store.offline)) return;
    for (const [id, change] of found) {
        const user = UserStore.getUser(id);
        const name = user.globalName ?? user.username;
        await addReport({
            ...describe(change, name, user.username),
            tone: "info",
            lines: offline ? ["Discord kapalıyken değişti."] : undefined,
            category: "profiles",
            userId: id,
            avatarUrl: user.getAvatarURL(undefined, 64, false),
            ...(change.field === "avatar" ? {
                previewImageUrl: change.to ?? user.getAvatarURL(undefined, 512, true),
                previousImageUrl: change.from ?? undefined
            } : {})
        });
    }
}

function queueCompare() {
    chain = chain.then(compare).catch(e => logger.error("Profiller karşılaştırılamadı.", e));
}

const onUsersChange = proxyLazy(() => lodash.debounce(queueCompare, 3000));

function AvatarHistoryRow({ change, userId, label, handle }: { change: Change; userId: string; label: string; handle: string; }) {
    const [saving, setSaving] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const primaryUrl = change.to ?? change.from;
    const fullUrl = primaryUrl ? toHighResAvatarUrl(primaryUrl, 1024) : "";
    const dateText = moment(change.time).format("D MMM YYYY");
    const subtitle = `${handle ? `@${handle} · ` : ""}${moment(change.time).format("D MMM YYYY HH:mm")}`;
    const filenameBase = `avatar-${handle || userId}-${moment(change.time).format("YYYYMMDD-HHmm")}`;
    const showAlbum = canSaveToAlbum();

    async function handleSave() {
        if (!fullUrl || saving) return;
        setSaving(true);
        try {
            await saveUrlToAlbum(fullUrl);
        } finally {
            setSaving(false);
        }
    }

    async function handleDownload() {
        if (!fullUrl || downloading) return;
        setDownloading(true);
        try {
            await downloadMediaUrl(fullUrl, filenameBase);
        } finally {
            setDownloading(false);
        }
    }

    function openPreview(url: string, old = false) {
        openAvatarLightbox({
            url,
            title: old ? `${label} — Eski profil resmi` : `${label} — Profil resmi`,
            subtitle,
            filenameBase: old ? `${filenameBase}-eski` : filenameBase
        });
    }

    return (
        <div className={cl("avatar-card")}>
            <div className={cl("avatar-top")}>
                <span className={cl("date")}>{dateText}</span>
                <span className={cl("avatars")}>
                    {change.from
                        ? (
                            <Tooltip text="Eski profil resmini büyüt">
                                {tooltipProps => (
                                    <Clickable {...tooltipProps} className={cl("thumb-btn")} onClick={() => openPreview(change.from!, true)}>
                                        <img className={cl("thumb", "thumb-old")} src={toHighResAvatarUrl(change.from!, 128)} alt="Eski profil resmi" loading="lazy" />
                                    </Clickable>
                                )}
                            </Tooltip>
                        )
                        : null}
                    {change.from && change.to ? <span className={cl("arrow")} aria-hidden="true">→</span> : null}
                    {change.to
                        ? (
                            <Tooltip text="Yeni profil resmini büyüt">
                                {tooltipProps => (
                                    <Clickable {...tooltipProps} className={cl("thumb-btn")} onClick={() => openPreview(change.to!, false)}>
                                        <img className={cl("thumb", "thumb-new")} src={toHighResAvatarUrl(change.to!, 128)} alt="Yeni profil resmi" loading="lazy" />
                                    </Clickable>
                                )}
                            </Tooltip>
                        )
                        : null}
                </span>
            </div>
            {primaryUrl
                ? (
                    <div className={cl("avatar-actions")}>
                        {showAlbum
                            ? (
                                <button
                                    type="button"
                                    className={cl("action", "action-primary")}
                                    disabled={saving}
                                    onClick={() => void handleSave()}
                                >
                                    {saving ? "Kaydediliyor..." : "Albüme Kaydet"}
                                </button>
                            )
                            : null}
                        <button
                            type="button"
                            className={cl("action")}
                            disabled={downloading}
                            onClick={() => void handleDownload()}
                        >
                            {downloading ? "İndiriliyor..." : "İndir"}
                        </button>
                        <button
                            type="button"
                            className={cl("action")}
                            onClick={() => openPreview(primaryUrl, !change.to)}
                        >
                            Büyüt
                        </button>
                    </div>
                )
                : null}
        </div>
    );
}

function HistorySection({ userId }: { userId: string; isSideBar: boolean; }) {
    const changes = useHistory(s => s.log[userId]);
    if (!changes?.length) return null;

    const user = UserStore.getUser(userId);
    const label = user?.globalName ?? user?.username ?? userId;
    const handle = user?.username ?? "";

    return (
        <div className={cl("section")}>
            <div className={cl("title")}>Profil geçmişi</div>
            {changes.slice(0, 6).map(change => (
                change.field === "avatar"
                    ? <AvatarHistoryRow key={`${change.time}-${change.field}`} change={change} userId={userId} label={label} handle={handle} />
                    : (
                        <div key={`${change.time}-${change.field}`} className={cl("row")}>
                            <span className={cl("date")}>{moment(change.time).format("D MMM YYYY")}</span>
                            <span>{change.field === "username" ? `@${change.from} → @${change.to}` : `${change.from ?? "(yok)"} → ${change.to ?? "(yok)"}`}</span>
                        </div>
                    )
            ))}
        </div>
    );
}

export default definePlugin({
    name: "EProfileHistory",
    description: "Arkadaşlarının kullanıcı adı, görünen ad ve profil resmi değişikliklerini kaydeder, EInbox'a raporlar ve profillerinde geçmişini gösterir.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,

    renderProfileSection: {
        render: ErrorBoundary.wrap(HistorySection, { noop: true }),
        priority: 0
    },

    flux: {
        CONNECTION_OPEN: queueCompare
    },

    async start() {
        useHistory.setState({ log: trimLog(await DataStore.get<Log>(LOG_KEY) ?? {}) });
        UserStore.addChangeListener(onUsersChange);
        queueCompare();
    },

    stop() {
        UserStore.removeChangeListener(onUsersChange);
        onUsersChange.cancel();
        snapshot = undefined;
    }
});
