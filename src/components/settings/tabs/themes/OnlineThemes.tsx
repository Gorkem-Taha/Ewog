import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Link } from "@components/Link";
import { Notice } from "@components/Notice";
import { Paragraph } from "@components/Paragraph";
import { classNameFactory } from "@utils/css";
import { Margins } from "@utils/margins";
import { useAwaiter } from "@utils/react";
import { React, TextInput } from "@webpack/common";

const cl = classNameFactory("vc-settings-theme-");

export function Validator({ link, onValidate }: { link: string; onValidate: (valid: boolean) => void; }) {
    const lang = useEwogLanguage();
    const [, err, pending] = useAwaiter(() => fetch(link).then(res => {
        if (res.status > 300) throw `${res.status} ${res.statusText}`;
        const contentType = res.headers.get("Content-Type");
        if (!contentType?.startsWith("text/css") && !contentType?.startsWith("text/plain")) {
            onValidate(false);
            throw t("Not a CSS file. Remember to use the raw link!", "Bir CSS dosyası değil. Ham (raw) bağlantıyı kullanmayı unutmayın!", getEwogLanguage());
        }

        onValidate(true);
        return "Okay!";
    }));

    const text = pending
        ? t("Checking...", "Kontrol ediliyor...", lang)
        : err
            ? t(
                `Error: ${err instanceof Error ? err.message : String(err)}`,
                `Hata: ${err instanceof Error ? err.message : String(err)}`,
                lang
            )
            : t("Valid!", "Geçerli!", lang);

    return <Paragraph style={{
        color: pending ? "var(--text-muted)" : err ? "var(--text-feedback-critical)" : "var(--status-positive)"
    }}>{text}</Paragraph>;
}

export interface OnlineThemesSectionProps {
    enableOnlineThemes: boolean;
    setEnableOnlineThemes: (value: boolean) => void;
    currentThemeLink: string;
    setCurrentThemeLink: (value: string) => void;
    themeLinkValid: boolean;
    setThemeLinkValid: (value: boolean) => void;
    addThemeLink: (link: string) => void;
}

export function OnlineThemesSection({
    enableOnlineThemes,
    setEnableOnlineThemes,
    currentThemeLink,
    setCurrentThemeLink,
    themeLinkValid,
    setThemeLinkValid,
    addThemeLink
}: OnlineThemesSectionProps) {
    const lang = useEwogLanguage();

    return (
        <>
            <Heading className={Margins.top20}>{t("Online Themes", "Çevrimiçi Temalar", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t(
                    "Load themes directly from URLs instead of local files. Online themes auto-update when the source changes, so you always have the latest version without manual downloads.",
                    "Yerel dosyalar yerine temaları doğrudan URL'lerden yükleyin. Çevrimiçi temalar kaynak değiştiğinde otomatik güncellenir, böylece elle indirmeye gerek kalmadan her zaman en son sürüme sahip olursunuz.",
                    lang
                )}
            </Paragraph>
            <FormSwitch
                title={t("Enable Online Themes", "Çevrimiçi Temaları Etkinleştir", lang)}
                description={t(
                    "Toggle online theme loading. When disabled, all online themes will be turned off and you won't be able to add new ones.",
                    "Çevrimiçi tema yüklemeyi açıp kapatın. Devre dışı bırakıldığında tüm çevrimiçi temalar kapatılır ve yenilerini ekleyemezsiniz.",
                    lang
                )}
                value={enableOnlineThemes}
                onChange={setEnableOnlineThemes}
            />

            <Notice.Info className={Margins.bottom16} style={{ width: "100%" }}>
                {lang === "tr" ? (
                    <>Tema mı arıyorsunuz? <Link href="https://betterdiscord.app/themes">BetterDiscord Temaları</Link> sayfasına göz atın veya <Link href="https://github.com/search?q=discord+theme">GitHub</Link> üzerinde arayın. BetterDiscord'dan indirirken "Download" düğmesine tıklayın ve .theme.css dosyasını tema klasörünüze yerleştirin.</>
                ) : (
                    <>Looking for themes? Check out <Link href="https://betterdiscord.app/themes">BetterDiscord Themes</Link> or search on <Link href="https://github.com/search?q=discord+theme">GitHub</Link>. When downloading from BetterDiscord, click "Download" and place the .theme.css file into your themes folder.</>
                )}
            </Notice.Info>

            <div className={cl("link-row")}>
                <TextInput
                    placeholder="https://example.com/theme.css"
                    value={currentThemeLink}
                    onChange={setCurrentThemeLink}
                    disabled={!enableOnlineThemes}
                />
                <Button onClick={() => addThemeLink(currentThemeLink)} disabled={!themeLinkValid || !enableOnlineThemes}>
                    {t("Add", "Ekle", lang)}
                </Button>
            </div>
            {currentThemeLink && (
                <div className={Margins.top8}>
                    <Validator link={currentThemeLink} onValidate={setThemeLinkValid} />
                </div>
            )}
        </>
    );
}
