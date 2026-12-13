import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { classNameFactory } from "@utils/css";
import { ChannelStore, GuildStore, IconUtils, showToast, TextInput, UserStore, useState } from "@webpack/common";

import { lock, type SecretKind, toggleChannel, toggleGuild, toggleKind } from "./actions";
import { LockIcon } from "./LockLayer";
import { removePin, setPin, verifyPin } from "./pin";
import { settings, useLock } from "./state";

const cl = classNameFactory("vc-elock-");

const HIDDEN_KEYS: ["hiddenGuilds", "hiddenChannels"] = ["hiddenGuilds", "hiddenChannels"];

function channelMeta(id: string, lang: EwogLanguage) {
    const channel = ChannelStore.getChannel(id);
    if (!channel) return { label: t("Deleted chat", "Silinmiş sohbet", lang), icon: undefined as string | undefined };
    if (channel.isDM()) {
        const recipientId = channel.getRecipientId();
        const user = recipientId ? UserStore.getUser(recipientId) : undefined;
        return {
            label: user ? `${user.globalName ?? user.username} (@${user.username})` : "DM",
            icon: user?.getAvatarURL(undefined, 40, false)
        };
    }
    return {
        label: channel.name || channel.rawRecipients.map(r => r.username).join(", ") || t("Group chat", "Grup sohbeti", lang),
        icon: channel.icon ? IconUtils.getChannelIconURL({ id: channel.id, icon: channel.icon, size: 40 }) : undefined
    };
}

function guildMeta(id: string, lang: EwogLanguage) {
    const guild = GuildStore.getGuild(id);
    return {
        label: guild?.name ?? t("Left server", "Ayrıldığın sunucu", lang),
        icon: guild?.icon ? IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon, size: 40, canAnimate: false }) : undefined
    };
}

function StatusHero() {
    const lang = useEwogLanguage();
    const hasPin = useLock(s => s.hasPin);
    const { hiddenGuilds, hiddenChannels } = settings.use(HIDDEN_KEYS);

    return (
        <div className={cl("hero")}>
            <div className={cl("hero-icon", { inactive: !hasPin })}>
                <LockIcon open={!hasPin} size={22} />
            </div>
            <div className={cl("hero-body")}>
                <div className={cl("hero-title")}>
                    {hasPin
                        ? t("PrivacyLock protection active", "PrivacyLock koruması etkin", lang)
                        : t("No PIN configured yet", "Henüz PIN belirlenmedi", lang)}
                </div>
                <div className={cl("hero-stats")}>
                    <span>{t(`${hiddenGuilds.length} hidden servers`, `${hiddenGuilds.length} gizli sunucu`, lang)}</span>
                    <span>·</span>
                    <span>{t(`${hiddenChannels.length} hidden DMs/groups`, `${hiddenChannels.length} gizli DM/grup`, lang)}</span>
                </div>
            </div>
            {hasPin ? <Button size="small" onClick={lock}>{t("Lock now", "Şimdi kilitle", lang)}</Button> : null}
        </div>
    );
}

function PinSection() {
    const lang = useEwogLanguage();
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
        if (next.length < 4) return showToast({ text: t("PIN must be at least 4 characters.", "PIN en az 4 karakter olmalı.", lang), variant: "critical" });
        if (next !== repeat) return showToast({ text: t("PINs do not match.", "PIN'ler eşleşmiyor.", lang), variant: "critical" });
        if (hasPin && !await verifyPin(current)) return showToast({ text: t("Current PIN is incorrect.", "Mevcut PIN yanlış.", lang), variant: "critical" });
        await setPin(next);
        reset();
        showToast({
            text: hasPin
                ? t("PIN updated.", "PIN değiştirildi.", lang)
                : t("PIN saved. PrivacyLock is now active.", "PIN belirlendi. PrivacyLock artık etkin.", lang),
            variant: "success"
        });
    };

    const remove = async () => {
        if (!await verifyPin(current)) return showToast({ text: t("Current PIN is incorrect.", "Mevcut PIN yanlış.", lang), variant: "critical" });
        await removePin();
        reset();
        showToast({ text: t("PIN removed. Locks are disabled.", "PIN kaldırıldı. Kilitler devre dışı.", lang), variant: "success" });
    };

    return (
        <div className={cl("section")}>
            <div className={cl("section-head")}>
                <span className={cl("section-title")}>{hasPin ? t("PIN Management", "PIN Yönetimi", lang) : t("Set PIN", "PIN Belirle", lang)}</span>
            </div>
            <div className={cl("muted")}>
                {hasPin
                    ? t("Enter your current PIN first to change or remove it.", "PIN'ini değiştirmek ya da kaldırmak için önce mevcut PIN'ini gir.", lang)
                    : t("Locks remain inactive until you set a PIN. Your PIN is stored locally in hashed form.", "Kilitler bir PIN belirleyene kadar çalışmaz. PIN yalnızca cihazında şifrelenerek saklanır.", lang)}
            </div>
            <div className={cl("inputs")}>
                {hasPin ? <TextInput type="password" value={current} onChange={setCurrent} placeholder={t("Current PIN", "Mevcut PIN", lang)} /> : null}
                <TextInput type="password" value={next} onChange={setNext} placeholder={t("New PIN", "Yeni PIN", lang)} />
                <TextInput type="password" value={repeat} onChange={setRepeat} placeholder={t("Confirm new PIN", "Yeni PIN (tekrar)", lang)} />
            </div>
            <div className={cl("row")}>
                <Button size="small" onClick={save}>{hasPin ? t("Change PIN", "PIN'i değiştir", lang) : t("Save PIN", "PIN'i kaydet", lang)}</Button>
                {hasPin ? <Button size="small" variant="dangerSecondary" onClick={remove}>{t("Remove PIN", "PIN'i kaldır", lang)}</Button> : null}
            </div>
        </div>
    );
}

function HiddenList({ kind }: { kind: SecretKind; }) {
    const lang = useEwogLanguage();
    const open = useLock(s => kind === "guilds" ? s.guildsOpen : s.dmsOpen);
    const { hiddenGuilds, hiddenChannels } = settings.use(HIDDEN_KEYS);
    const ids = kind === "guilds" ? hiddenGuilds : hiddenChannels;
    const title = kind === "guilds"
        ? t("Hidden Servers", "Gizli Sunucular", lang)
        : t("Hidden DMs & Groups", "Gizli DM'ler ve Gruplar", lang);
    const unhide = (id: string) => kind === "guilds" ? toggleGuild(id) : toggleChannel(id);

    return (
        <div className={cl("section")}>
            <div className={cl("section-head")}>
                <span className={cl("section-title")}>{title}</span>
                <span className={cl("pill", { open: open && ids.length > 0 })}>
                    {ids.length ? `${ids.length} · ${open ? t("Unlocked", "Açık", lang) : t("Locked", "Kilitli", lang)}` : "0"}
                </span>
                {ids.length ? (
                    <div style={{ marginLeft: "auto" }}>
                        <Button size="small" variant="secondary" onClick={() => toggleKind(kind)}>
                            {open ? t("Lock", "Kilitle", lang) : t("Unlock", "Kilidi aç", lang)}
                        </Button>
                    </div>
                ) : null}
            </div>
            {!ids.length
                ? <div className={cl("muted")}>{kind === "guilds"
                    ? t('Right-click a server and select "Hide (PrivacyLock)".', 'Bir sunucuya sağ tıklayıp "Gizle (PrivacyLock)" seçeneğini işaretle.', lang)
                    : t('Right-click a user or group and select "Hide DM (PrivacyLock)".', 'Bir kişiye ya da gruba sağ tıklayıp "DM\'i gizle (PrivacyLock)" seçeneğini işaretle.', lang)}</div>
                : open
                    ? ids.map(id => {
                        const meta = kind === "guilds" ? guildMeta(id, lang) : channelMeta(id, lang);
                        return (
                            <div key={id} className={cl("item-row")}>
                                {meta.icon
                                    ? <img className={cl("item-avatar", { round: kind === "dms" })} src={meta.icon} alt="" />
                                    : <span className={cl("item-avatar", { round: kind === "dms" })}>{meta.label[0]?.toUpperCase() ?? "?"}</span>}
                                <span className={cl("row-name")}>{meta.label}</span>
                                <Button size="small" variant="secondary" onClick={() => unhide(id)}>{t("Remove", "Kaldır", lang)}</Button>
                            </div>
                        );
                    })
                    : <div className={cl("muted")}>{t("Locked. Unlock to view this list.", "Kilitli. Listeyi görmek için kilidi aç.", lang)}</div>}
        </div>
    );
}

export function SettingsPanel() {
    const lang = useEwogLanguage();
    return (
        <div className={cl("panel")}>
            <StatusHero />
            <PinSection />
            <HiddenList kind="guilds" />
            <HiddenList kind="dms" />
            <div className={cl("muted")}>
                {t(
                    "Three lock buttons appear in the header bar: full app lock, hidden servers lock, and hidden DMs lock. If you forget your PIN, close Ewog and disable PrivacyLock in your settings file.",
                    "Üst çubukta üç ayrı kilit düğmesi bulunur: uygulamayı tamamen kilitleyen kilit, gizli sunucular kilidi ve gizli DM kilidi. PIN'ini unutursan Ewog'u kapatıp ayar dosyasından PrivacyLock'u devre dışı bırakabilirsin.",
                    lang
                )}
            </div>
        </div>
    );
}
