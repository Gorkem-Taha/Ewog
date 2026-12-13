import "./style.css";

import { t, useEwogLanguage } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import type { Message } from "@ewog/discord-types";
import { ChannelType } from "@ewog/discord-types/enums";
import { EwogDevs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { Alerts, ChannelStore, RelationshipStore, SelectedChannelStore, UserStore } from "@webpack/common";

import { linkRisks, messageRisks, type Risk } from "./rules";

const cl = classNameFactory("vc-eshield-");

const settings = definePluginSettings({
    warnings: {
        type: OptionType.BOOLEAN,
        description: "Show warning cards beneath messages containing risky links or executable files.",
        default: true
    },
    confirmRisky: {
        type: OptionType.BOOLEAN,
        description: "Show the real destination and ask for confirmation before opening a risky link.",
        default: true
    },
    quarantine: {
        type: OptionType.BOOLEAN,
        description: "Ask for confirmation before opening links sent in DMs from non-friends.",
        default: true
    },
    trusted: {
        type: OptionType.CUSTOM,
        description: "Non-friend users whose DM links you trust.",
        default: [] as string[]
    }
});

const TRUSTED_KEY: ["trusted"] = ["trusted"];

function strangerOf(channelId: string | undefined) {
    const channel = channelId ? ChannelStore.getChannel(channelId) : undefined;
    if (channel?.type !== ChannelType.DM) return;
    const userId = channel.getRecipientId();
    if (!userId || RelationshipStore.isFriend(userId) || settings.store.trusted.includes(userId)) return;
    return UserStore.getUser(userId);
}

function trust(userId: string) {
    settings.store.trusted = [...settings.store.trusted, userId];
}

function openExternal(url: string) {
    void EwogNative.native.openExternal(url);
}

function RiskList({ risks }: { risks: Risk[]; }) {
    return (
        <ul className={cl("list")}>
            {risks.map(r => (
                <li key={`${r.target}${r.reason}`} className={cl(r.level)}>
                    <b>{r.target}</b>: {r.reason}
                </li>
            ))}
        </ul>
    );
}

function confirmOpen(url: string, risks: Risk[], strangerName: string | undefined) {
    Alerts.show({
        title: risks.some(r => r.level === "danger")
            ? t("This link may be dangerous", "Bu link tehlikeli olabilir")
            : t("Check this link before opening", "Linki açmadan önce kontrol et"),
        body: (
            <div className={cl("confirm")}>
                <div className={cl("url")}>{url}</div>
                {risks.length ? <RiskList risks={risks} /> : null}
                {strangerName ? (
                    <p>
                        {t("This link was sent by ", "Bu link arkadaşın olmayan ")}
                        <b>{strangerName}</b>
                        {t(", who is not on your friends list.", " tarafından gönderildi.")}
                    </p>
                ) : null}
            </div>
        ),
        confirmText: t("Open anyway", "Yine de aç"),
        cancelText: t("Cancel", "Vazgeç"),
        onConfirm: () => openExternal(url)
    });
}

const ShieldAccessory = ErrorBoundary.wrap(({ message }: { message: Message; }) => {
    const lang = useEwogLanguage();
    const { trusted } = settings.use(TRUSTED_KEY);
    if (message.author.id === UserStore.getCurrentUser().id) return null;

    const risks = settings.store.warnings ? messageRisks(message.content, message.attachments, lang) : [];
    const stranger = settings.store.quarantine && !trusted.includes(message.author.id) ? strangerOf(message.channel_id) : undefined;
    const hasLinks = /https?:\/\//.test(message.content) || message.attachments.length > 0;
    if (!risks.length && !(stranger && hasLinks)) return null;

    const danger = risks.some(r => r.level === "danger");
    const strangerName = stranger ? (stranger.globalName ?? stranger.username) : "";
    return (
        <div className={cl("card", danger ? "danger" : "warn")}>
            <div className={cl("title")}>
                {danger
                    ? t("⛔ This message contains dangerous content", "⛔ Bu mesajda tehlikeli içerik var", lang)
                    : t("⚠️ Caution", "⚠️ Dikkat", lang)}
            </div>
            {risks.length ? <RiskList risks={risks} /> : null}
            {stranger && hasLinks
                ? (
                    <div className={cl("stranger")}>
                        <span>
                            {t(
                                `${strangerName} is not your friend. You will be asked before opening links.`,
                                `${strangerName} arkadaşın değil. Linkleri açmadan önce sorulacak.`,
                                lang
                            )}
                        </span>
                        <Button size="small" variant="secondary" onClick={() => trust(stranger.id)}>
                            {t("Trust this user", "Bu kişiye güven", lang)}
                        </Button>
                    </div>
                )
                : null}
        </div>
    );
}, { noop: true });

export default definePlugin({
    name: "LinkShield",
    description: "Flags IP loggers, phishing lookalikes, shortened URLs, masked links, executable attachments, and links from non-friends with a confirmation prompt before opening.",
    tags: ["Privacy", "Chat"],
    authors: [EwogDevs.OWog],
    settings,

    patches: [
        {
            find: ".isTrustedProtocol(",
            replacement: {
                match: /if\(null!==\i\.isBlockedDomain\((\i)\)\){(\i)\?\.preventDefault\(\)/,
                replace: "if($self.intercept($1,$2))return;$&"
            }
        }
    ],

    renderMessageAccessory: props => <ShieldAccessory message={props.message} />,

    intercept(url: string, event: MouseEvent | undefined) {
        const risks = settings.store.confirmRisky ? linkRisks(url) : [];
        const stranger = settings.store.quarantine ? strangerOf(SelectedChannelStore.getChannelId()) : undefined;
        if (!risks.length && !stranger) return false;

        event?.preventDefault();
        confirmOpen(url, risks, stranger ? stranger.globalName ?? stranger.username : undefined);
        return true;
    }
});
