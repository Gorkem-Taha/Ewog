import "./style.css";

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
        description: "Riskli link ve dosya içeren mesajların altında uyarı göster.",
        default: true
    },
    confirmRisky: {
        type: OptionType.BOOLEAN,
        description: "Riskli bir linke tıklayınca açmadan önce gerçek adresi göster ve onay iste.",
        default: true
    },
    quarantine: {
        type: OptionType.BOOLEAN,
        description: "Arkadaşın olmayan birinin DM'indeki linkleri açmadan önce onay iste.",
        default: true
    },
    trusted: {
        type: OptionType.CUSTOM,
        description: "Arkadaşın olmasa da güvendiğin kişiler.",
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
        title: risks.some(r => r.level === "danger") ? "Bu link tehlikeli olabilir" : "Linki açmadan önce kontrol et",
        body: (
            <div className={cl("confirm")}>
                <div className={cl("url")}>{url}</div>
                {risks.length ? <RiskList risks={risks} /> : null}
                {strangerName ? <p>Bu link arkadaşın olmayan <b>{strangerName}</b> tarafından gönderildi.</p> : null}
            </div>
        ),
        confirmText: "Yine de aç",
        cancelText: "Vazgeç",
        onConfirm: () => openExternal(url)
    });
}

const ShieldAccessory = ErrorBoundary.wrap(({ message }: { message: Message; }) => {
    const { trusted } = settings.use(TRUSTED_KEY);
    if (message.author.id === UserStore.getCurrentUser().id) return null;

    const risks = settings.store.warnings ? messageRisks(message.content, message.attachments) : [];
    const stranger = settings.store.quarantine && !trusted.includes(message.author.id) ? strangerOf(message.channel_id) : undefined;
    const hasLinks = /https?:\/\//.test(message.content) || message.attachments.length > 0;
    if (!risks.length && !(stranger && hasLinks)) return null;

    const danger = risks.some(r => r.level === "danger");
    return (
        <div className={cl("card", danger ? "danger" : "warn")}>
            <div className={cl("title")}>{danger ? "⛔ Bu mesajda tehlikeli içerik var" : "⚠️ Dikkat"}</div>
            {risks.length ? <RiskList risks={risks} /> : null}
            {stranger && hasLinks
                ? (
                    <div className={cl("stranger")}>
                        <span>{stranger.globalName ?? stranger.username} arkadaşın değil. Linkleri açmadan önce sorulacak.</span>
                        <Button size="small" variant="secondary" onClick={() => trust(stranger.id)}>Bu kişiye güven</Button>
                    </div>
                )
                : null}
        </div>
    );
}, { noop: true });

export default definePlugin({
    name: "EShield",
    description: "IP toplayan, sahte Discord ve Steam adresleri ile kısaltılmış ve maskelenmiş linkleri işaretler, tıklayınca gerçek adresi gösterip onay ister. Çalıştırılabilir dosyalar ve arkadaşın olmayan kişilerden gelen linkler için de uyarır.",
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
