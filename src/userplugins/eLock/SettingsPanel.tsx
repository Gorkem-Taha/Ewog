import { Button } from "@components/Button";
import { classNameFactory } from "@utils/css";
import { ChannelStore, GuildStore, showToast, TextInput, UserStore, useState } from "@webpack/common";

import { lock, type SecretKind, toggleChannel, toggleGuild, toggleKind } from "./actions";
import { removePin, setPin, verifyPin } from "./pin";
import { settings, useLock } from "./state";

const cl = classNameFactory("vc-elock-");

const HIDDEN_KEYS: ["hiddenGuilds", "hiddenChannels"] = ["hiddenGuilds", "hiddenChannels"];

function channelName(id: string) {
    const channel = ChannelStore.getChannel(id);
    if (!channel) return "Silinmiş sohbet";
    if (channel.isDM()) {
        const recipientId = channel.getRecipientId();
        const user = recipientId ? UserStore.getUser(recipientId) : undefined;
        return user ? `${user.globalName ?? user.username} (@${user.username})` : "DM";
    }
    return channel.name || channel.rawRecipients.map(r => r.username).join(", ");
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
            <div className={cl("section-title")}>{hasPin ? "PIN" : "PIN belirle"}</div>
            <div className={cl("muted")}>
                {hasPin
                    ? "PIN'ini değiştirmek ya da kaldırmak için önce mevcut PIN'ini gir."
                    : "Kilitler bir PIN belirleyene kadar çalışmaz. PIN cihazında şifrelenmiş olarak saklanır ve hiçbir yere gönderilmez."}
            </div>
            <div className={cl("inputs")}>
                {hasPin ? <TextInput type="password" value={current} onChange={setCurrent} placeholder="Mevcut PIN" /> : null}
                <TextInput type="password" value={next} onChange={setNext} placeholder="Yeni PIN" />
                <TextInput type="password" value={repeat} onChange={setRepeat} placeholder="Yeni PIN (tekrar)" />
            </div>
            <div className={cl("row")}>
                <Button size="small" onClick={save}>{hasPin ? "PIN'i değiştir" : "PIN'i kaydet"}</Button>
                {hasPin ? <Button size="small" variant="dangerSecondary" onClick={remove}>PIN'i kaldır</Button> : null}
                {hasPin ? <Button size="small" variant="secondary" onClick={lock}>Şimdi kilitle</Button> : null}
            </div>
        </div>
    );
}

function HiddenList({ kind }: { kind: SecretKind; }) {
    const open = useLock(s => kind === "guilds" ? s.guildsOpen : s.dmsOpen);
    const { hiddenGuilds, hiddenChannels } = settings.use(HIDDEN_KEYS);
    const ids = kind === "guilds" ? hiddenGuilds : hiddenChannels;
    const title = kind === "guilds" ? "Gizli sunucular" : "Gizli DM'ler ve gruplar";
    const name = (id: string) => kind === "guilds" ? `🏠 ${GuildStore.getGuild(id)?.name ?? "Ayrıldığın sunucu"}` : `💬 ${channelName(id)}`;
    const unhide = (id: string) => kind === "guilds" ? toggleGuild(id) : toggleChannel(id);

    return (
        <div className={cl("section")}>
            <div className={cl("row")}>
                <span className={cl("row-name", "section-title")}>{title} ({ids.length})</span>
                {ids.length
                    ? <Button size="small" variant="secondary" onClick={() => toggleKind(kind)}>{open ? "Kilitle" : "Kilidi aç"}</Button>
                    : null}
            </div>
            {!ids.length
                ? <div className={cl("muted")}>{kind === "guilds" ? "Bir sunucuya sağ tıklayıp \"Gizle (ELock)\" seçeneğini işaretle." : "Bir kişiye ya da gruba sağ tıklayıp \"DM'i gizle (ELock)\" ya da \"Grubu gizle (ELock)\" seçeneğini işaretle."}</div>
                : open
                    ? ids.map(id => (
                        <div key={id} className={cl("row")}>
                            <span className={cl("row-name")}>{name(id)}</span>
                            <Button size="small" variant="secondary" onClick={() => unhide(id)}>Gizlemeyi kaldır</Button>
                        </div>
                    ))
                    : <div className={cl("muted")}>Kilitli. Listeyi görmek için kilidi aç.</div>}
        </div>
    );
}

export function SettingsPanel() {
    return (
        <div className={cl("panel")}>
            <PinSection />
            <div className={cl("muted")}>
                Üst çubukta üç ayrı kilit düğmesi var: Ewog'u tamamen kilitleyen kilit, gizli sunucuları açıp kapatan sunucu kilidi ve gizli DM'leri açıp kapatan DM kilidi. Gizli olanlar kilitliyken listelerden, hızlı geçişten, bildirimlerden ve Ewog raporlarından kaybolur.
            </div>
            <HiddenList kind="guilds" />
            <HiddenList kind="dms" />
            <div className={cl("muted")}>
                ELock, bilgisayarını kullanan birinin sohbetlerini görmesini engeller. Bilgisayarın dosyalarına erişebilen birine karşı tam koruma sağlamaz. PIN'ini unutursan Ewog'u kapatıp ~/.config/ewog/settings/settings.json dosyasında ELock'u devre dışı bırakabilirsin.
            </div>
        </div>
    );
}
