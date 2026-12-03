import "./style.css";

import * as DataStore from "@api/DataStore";
import { definePluginSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";
import { lodash, moment, RelationshipStore, UserStore, zustandCreate } from "@webpack/common";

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
const FIELDS: Field[] = ["username", "globalName", "avatar"];

const useHistory: HistoryHook = proxyLazy(() => zustandCreate(() => ({ log: {} })));
const snapshotKey = () => `EProfileHistory_snapshot_${UserStore.getCurrentUser().id}`;

let snapshot: Record<string, Snap> | undefined;
let chain = Promise.resolve();

function currentFriends() {
    const snap: Record<string, Snap> = {};
    for (const id of RelationshipStore.getFriendIDs()) {
        const user = UserStore.getUser(id);
        if (user) snap[id] = { username: user.username, globalName: user.globalName ?? null, avatar: user.avatar ?? null, avatarUrl: user.getAvatarURL(undefined, 40, false) };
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

    for (const id of RelationshipStore.getFriendIDs()) {
        const user = UserStore.getUser(id);
        if (!user) continue;
        const globalName = user.globalName ?? null;
        const avatar = user.avatar ?? null;
        const prev = snapshot[id];
        if (!prev) {
            updated[id] = { username: user.username, globalName, avatar, avatarUrl: user.getAvatarURL(undefined, 40, false) };
            hasUpdates = true;
            continue;
        }
        if (prev.username === user.username && prev.globalName === globalName && prev.avatar === avatar) continue;
        const next: Snap = { username: user.username, globalName, avatar, avatarUrl: user.getAvatarURL(undefined, 40, false) };
        updated[id] = next;
        hasUpdates = true;
        for (const field of FIELDS) {
            if (prev[field] === next[field]) continue;
            const [from, to] = field === "avatar" ? [prev.avatarUrl, next.avatarUrl] : [prev[field], next[field]];
            found.push([id, { time, field, from, to }]);
        }
    }

    if (!hasUpdates) return;
    snapshot = { ...snapshot, ...updated };
    await DataStore.set(snapshotKey(), snapshot);
    if (!found.length) return;

    const log = { ...useHistory.getState().log };
    for (const [id, change] of found) log[id] = [change, ...log[id] ?? []].slice(0, MAX_CHANGES);
    useHistory.setState({ log });
    await DataStore.set(LOG_KEY, log);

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
            avatarUrl: user.getAvatarURL(undefined, 64, false)
        });
    }
}

function queueCompare() {
    chain = chain.then(compare).catch(e => logger.error("Profiller karşılaştırılamadı.", e));
}

const onUsersChange = proxyLazy(() => lodash.debounce(queueCompare, 3000));

function HistorySection({ userId }: { userId: string; isSideBar: boolean; }) {
    const changes = useHistory(s => s.log[userId]);
    if (!changes?.length) return null;

    return (
        <div className={cl("section")}>
            <div className={cl("title")}>Profil geçmişi</div>
            {changes.slice(0, 6).map(change => (
                <div key={`${change.time}-${change.field}`} className={cl("row")}>
                    <span className={cl("date")}>{moment(change.time).format("D MMM YYYY")}</span>
                    {change.field === "avatar"
                        ? (
                            <span className={cl("avatars")}>
                                <img src={change.from ?? ""} alt="" />
                                →
                                <img src={change.to ?? ""} alt="" />
                            </span>
                        )
                        : <span>{change.field === "username" ? `@${change.from} → @${change.to}` : `${change.from ?? "(yok)"} → ${change.to ?? "(yok)"}`}</span>}
                </div>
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
        useHistory.setState({ log: await DataStore.get<Log>(LOG_KEY) ?? {} });
        UserStore.addChangeListener(onUsersChange);
        queueCompare();
    },

    stop() {
        UserStore.removeChangeListener(onUsersChange);
        onUsersChange.cancel();
        snapshot = undefined;
    }
});
