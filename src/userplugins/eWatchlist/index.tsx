import "./style.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import type { User } from "@ewog/discord-types";
import { addReport } from "@userplugins/eInbox";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { ChannelStore, GuildStore, Menu, PresenceStore, UserStore, VoiceStateStore } from "@webpack/common";

const cl = classNameFactory("vc-ewatchlist-");

const settings = definePluginSettings({
    voice: { type: OptionType.BOOLEAN, description: "Sesli kanala girince raporla.", default: true },
    stream: { type: OptionType.BOOLEAN, description: "Yayın açınca raporla.", default: true },
    games: { type: OptionType.BOOLEAN, description: "Bir oyuna başlayınca raporla.", default: true },
    online: { type: OptionType.BOOLEAN, description: "Çevrimiçi olunca raporla.", default: false },
    users: { type: OptionType.CUSTOM, description: "İzlenen kullanıcılar.", default: [] as string[] }
});

const USERS_KEY: ["users"] = ["users"];
const REPEAT_AFTER = 10 * 60_000;
const PLAYING = 0;

interface VoiceInfo {
    channelId?: string | null;
    stream: boolean;
}

interface Activity {
    type: number;
    name: string;
}

const voiceOf = new Map<string, VoiceInfo>();
const gamesOf = new Map<string, string[]>();
const statusOf = new Map<string, string>();
const lastReport = new Map<string, number>();

const isWatched = (id: string) => settings.store.users.includes(id);
const gameNames = (activities: Activity[] | undefined) => activities?.filter(a => a.type === PLAYING).map(a => a.name) ?? [];

function baseline(id: string) {
    const state = VoiceStateStore.getVoiceStateForUser(id);
    voiceOf.set(id, { channelId: state?.channelId, stream: Boolean(state?.selfStream) });
    gamesOf.set(id, gameNames(PresenceStore.getActivities(id)));
    statusOf.set(id, PresenceStore.getStatus(id));
}

async function report(id: string, key: string, action: string, jump?: string) {
    const now = Date.now();
    if (now - (lastReport.get(`${id}:${key}`) ?? 0) < REPEAT_AFTER) return;
    lastReport.set(`${id}:${key}`, now);

    const user = UserStore.getUser(id);
    await addReport({
        text: `**${user.globalName ?? user.username}** (@${user.username}) ${action}`,
        category: "watch",
        userId: id,
        avatarUrl: user.getAvatarURL(undefined, 64, false),
        jump
    });
}

function place(channelId: string) {
    const channel = ChannelStore.getChannel(channelId);
    const guild = channel?.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined;
    return `**${guild ?? "bir sunucu"}** › **🔊 ${channel?.name ?? "kanal"}**`;
}

function toggleUser(id: string) {
    const { users } = settings.store;
    settings.store.users = users.includes(id) ? users.filter(u => u !== id) : [...users, id];
    if (isWatched(id)) baseline(id);
}

const userMenu: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.id === UserStore.getCurrentUser().id) return;
    children.push(
        <Menu.MenuCheckboxItem
            id="vc-ewatchlist-toggle"
            label="İzleme listesi"
            checked={isWatched(user.id)}
            action={() => toggleUser(user.id)}
        />
    );
};

function WatchedList() {
    const { users } = settings.use(USERS_KEY);

    if (!users.length) return <div className={cl("hint")}>İzleme listen boş. Bir kullanıcıya sağ tıklayıp "İzleme listesi" seçeneğini işaretle.</div>;

    return (
        <div className={cl("list")}>
            {users.map(id => {
                const user = UserStore.getUser(id);
                return (
                    <div key={id} className={cl("item")}>
                        <img className={cl("avatar")} src={user?.getAvatarURL(undefined, 32, false)} alt="" />
                        <span className={cl("name")}>{user ? user.globalName ?? user.username : id}</span>
                        <Button variant="dangerSecondary" size="small" onClick={() => toggleUser(id)}>Çıkar</Button>
                    </div>
                );
            })}
        </div>
    );
}

interface RawVoiceState {
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    selfStream?: boolean;
}

interface PresenceUpdate {
    user: { id: string; };
    status: string;
    activities?: Activity[];
}

export default definePlugin({
    name: "EWatchlist",
    description: "Seçtiğin kişiler sese girince, yayın açınca, oyuna başlayınca ya da çevrimiçi olunca EInbox'a raporlar.",
    tags: ["Friends", "Notifications"],
    authors: [EwogDevs.OWog],
    dependencies: ["EInbox"],
    settings,
    settingsAboutComponent: WatchedList,

    contextMenus: {
        "user-context": userMenu
    },

    flux: {
        async VOICE_STATE_UPDATES({ voiceStates }: { voiceStates: RawVoiceState[]; }) {
            for (const { userId, guildId, channelId, selfStream } of voiceStates) {
                if (!isWatched(userId)) continue;
                const prev = voiceOf.get(userId) ?? { stream: false };
                const stream = Boolean(selfStream);
                voiceOf.set(userId, { channelId, stream });
                if (!guildId || !channelId) continue;

                const jump = `/channels/${guildId}/${channelId}`;
                if (settings.store.voice && channelId !== prev.channelId) await report(userId, `voice:${channelId}`, `${place(channelId)} kanalına girdi.`, jump);
                if (settings.store.stream && stream && !prev.stream) await report(userId, "stream", `${place(channelId)} kanalında yayın açtı.`, jump);
            }
        },

        async PRESENCE_UPDATES({ updates }: { updates: PresenceUpdate[]; }) {
            for (const { user: { id }, status, activities } of updates) {
                if (!isWatched(id)) continue;
                const games = gameNames(activities);
                const prevGames = gamesOf.get(id) ?? [];
                const prevStatus = statusOf.get(id);
                gamesOf.set(id, games);
                statusOf.set(id, status);

                if (settings.store.games) {
                    for (const game of games.filter(g => !prevGames.includes(g))) await report(id, `game:${game}`, `**${game}** oynamaya başladı.`);
                }
                if (settings.store.online && prevStatus === "offline" && status !== "offline") await report(id, "online", "çevrimiçi oldu.");
            }
        },

        CONNECTION_OPEN() {
            settings.store.users.forEach(baseline);
        }
    },

    start() {
        if (UserStore.getCurrentUser()) settings.store.users.forEach(baseline);
    },

    stop() {
        voiceOf.clear();
        gamesOf.clear();
        statusOf.clear();
        lastReport.clear();
    }
});
