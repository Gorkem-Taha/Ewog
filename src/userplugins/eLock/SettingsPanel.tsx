import { Button } from "@components/Button";
import { classNameFactory } from "@utils/css";
import { ChannelStore, GuildStore, IconUtils, showToast, TextInput, UserStore, useState } from "@webpack/common";

import { lock, type SecretKind, toggleChannel, toggleGuild, toggleKind } from "./actions";
import { LockIcon } from "./LockLayer";
import { removePin, setPin, verifyPin } from "./pin";
import { settings, useLock } from "./state";

const cl = classNameFactory("vc-elock-");

const HIDDEN_KEYS: ["hiddenGuilds", "hiddenChannels"] = ["hiddenGuilds", "hiddenChannels"];

function channelMeta(id: string) {
    const channel = ChannelStore.getChannel(id);
    if (!channel) return { label: "Silinmiş sohbet", icon: undefined as string | undefined };
    if (channel.isDM()) {
        const recipientId = channel.getRecipientId();
        const user = recipientId ? UserStore.getUser(recipientId) : undefined;
        return {
            label: user ? `${user.globalName ?? user.username} (@${user.username})` : "DM",
            icon: user?.getAvatarURL(undefined, 40, false)
        };
    }
    return {
        label: channel.name || channel.rawRecipients.map(r => r.username).join(", ") || "Grup sohbeti",
        icon: channel.icon ? IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 40 }) : undefined
    };
}

function guildMeta(id: string) {
    const guild = GuildStore.getGuild(id);
    return {
        label: guild?.name ?? "Ayrıldığın sunucu",
        icon: guild?.icon ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 40, canAnimate: false }) : undefined
    };
}

function StatusHero() {
    const hasPin = useLock(s => s.hasPin);
    const { hiddenGuilds, hiddenChannels } = settings.use(HIDDEN_KEYS);

    return (
        <div className={cl("hero")}>
            <div className={cl("hero-icon", { inactive: !hasPin })}>
                <LockIcon open={!hasPin} size={22} />
            </div>
            <div className={cl("hero-body")}>
                <div className={cl("hero-title")}>{hasPin ? "ELock koruması etkin" : "Henüz PIN belirlenmedi"}</div>
                <div className={cl("hero-stats")}>
                    <span>{hiddenGuilds.length} gizli sunucu</span>
                    <span>·</span>
                    <span>{hiddenChannels.length} gizli DM/grup</span>
                </div>
            </div>
            {hasPin ? <Button size="small" onClick={lock}>Şimdi kilitle</Button> : null}
        </div>
    );
}

function PinSection() {
    const hasPin = useLock(s => s.hasPin);
    const [current, setCurrent] = useState("");
    const [next, setNext] = useState("");
    const [repeat, setRepeat] = useState("");

    const reset = () => {
        setCurrent("");
        setNext("");
        setRepeat("");
    };

    const save = async () => {
        if (next.length < 4) return showToast({ text: "PIN en az 4 karakter olmalı.", variant: "critical" });
        if (next !== repeat) return showToast({ text: "PIN'ler eşleşmiyor.", variant: "critical" });
        if (hasPin && !await verifyPin(current)) return showToast({ text: "Mevcut PIN yanlış.", variant: "critical" });
        await setPin(next);
        reset();
        showToast({ text: hasPin ? "PIN değiştirildi." : "PIN belirlendi. ELock artık etkin.", variant: "success" });
    };

    const remove = async () => {
        if (!await verifyPin(current)) return showToast({ text: "Mevcut PIN yanlış.", variant: "critical" });
        await removePin();
        reset();
        showToast({ text: "PIN kaldırıldı. Kilitler devre dışı.", variant: "success" });
    };

    return (
        <div className={cl("section")}>
            <div className={cl("section-head")}>
                <span className={cl("section-title")}>{hasPin ? "PIN Yönetimi" : "PIN Belirle"}</span>
            </div>
            <div className={cl("muted")}>
                {hasPin
                    ? "PIN'ini değiştirmek ya da kaldırmak için önce mevcut PIN'ini gir."
                    : "Kilitler bir PIN belirleyene kadar çalışmaz. PIN yalnızca cihazında şifrelenerek saklanır."}
            </div>
            <div className={cl("inputs")}>
                {hasPin ? <TextInput type="password" value={current} onChange={setCurrent} placeholder="Mevcut PIN" /> : null}
                <TextInput type="password" value={next} onChange={setNext} placeholder="Yeni PIN" />
                <TextInput type="password" value={repeat} onChange={setRepeat} placeholder="Yeni PIN (tekrar)" />
            </div>
            <div className={cl("row")}>
                <Button size="small" onClick={save}>{hasPin ? "PIN'i değiştir" : "PIN'i kaydet"}</Button>
                {hasPin ? <Button size="small" variant="dangerSecondary" onClick={remove}>PIN'i kaldır</Button> : null}
            </div>
        </div>
    );
}

function HiddenList({ kind }: { kind: SecretKind; }) {
    const open = useLock(s => kind === "guilds" ? s.guildsOpen : s.dmsOpen);
    const { hiddenGuilds, hiddenChannels } = settings.use(HIDDEN_KEYS);
    const ids = kind === "guilds" ? hiddenGuilds : hiddenChannels;
    const title = kind === "guilds" ? "Gizli Sunucular" : "Gizli DM'ler ve Gruplar";
    const unhide = (id: string) => kind === "guilds" ? toggleGuild(id) : toggleChannel(id);

    return (
        <div className={cl("section")}>
            <div className={cl("section-head")}>
                <span className={cl("section-title")}>{title}</span>
                <span className={cl("pill", { open: open && ids.length > 0 })}>
                    {ids.length ? `${ids.length} · ${open ? "Açık" : "Kilitli"}` : "0"}
                </span>
                {ids.length ? (
                    <div style={{ marginLeft: "auto" }}>
                        <Button size="small" variant="secondary" onClick={() => toggleKind(kind)}>
                            {open ? "Kilitle" : "Kilidi aç"}
                        </Button>
                    </div>
                ) : null}
            </div>
            {!ids.length
                ? <div className={cl("muted")}>{kind === "guilds" ? "Bir sunucuya sağ tıklayıp \"Gizle (ELock)\" seçeneğini işaretle." : "Bir kişiye ya da gruba sağ tıklayıp \"DM'i gizle (ELock)\" seçeneğini işaretle."}</div>
                : open
                    ? ids.map(id => {
                        const meta = kind === "guilds" ? guildMeta(id) : channelMeta(id);
                        return (
                            <div key={id} className={cl("item-row")}>
                                {meta.icon
                                    ? <img className={cl("item-avatar", { round: kind === "dms" })} src={meta.icon} alt="" />
                                    : <span className={cl("item-avatar", { round: kind === "dms" })}>{meta.label[0]?.toUpperCase() ?? "?"}</span>}
                                <span className={cl("row-name")}>{meta.label}</span>
                                <Button size="small" variant="secondary" onClick={() => unhide(id)}>Kaldır</Button>
                            </div>
                        );
                    })
                    : <div className={cl("muted")}>Kilitli. Listeyi görmek için kilidi aç.</div>}
        </div>
    );
}

export function SettingsPanel() {
    return (
        <div className={cl("panel")}>
            <StatusHero />
            <PinSection />
            <HiddenList kind="guilds" />
            <HiddenList kind="dms" />
            <div className={cl("muted")}>
                Üst çubukta üç ayrı kilit düğmesi bulunur: uygulamayı tamamen kilitleyen kilit, gizli sunucular kilidi ve gizli DM kilidi. PIN'ini unutursan Ewog'u kapatıp ~/.config/ewog/settings/settings.json dosyasında ELock'u kapatabilirsin.
            </div>
        </div>
    );
}
