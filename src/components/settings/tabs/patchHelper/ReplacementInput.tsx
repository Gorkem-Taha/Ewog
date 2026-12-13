import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Margins } from "@utils/margins";
import { classes } from "@utils/misc";
import { Parser, TextInput, useEffect, useState } from "@webpack/common";

export function ReplacementInput({ replacement, setReplacement, replacementError }) {
    const lang = useEwogLanguage();
    const [isFunc, setIsFunc] = useState(false);
    const [error, setError] = useState<string>();

    const regexGuide = [
        ["\\i", t("Special regex escape sequence that matches identifiers (varnames, classnames, etc.)", "Tanımlayıcılarla (değişken adları, sınıf adları vb.) eşleşen özel regex kaçış dizisi", lang)],
        ["$$", t("Insert a $", "$ karakteri ekler", lang)],
        ["$&", t("Insert the entire match", "Tüm eşleşmeyi ekler", lang)],
        ["$`\u200b", t("Insert the substring before the match", "Eşleşmeden önceki alt dizeyi ekler", lang)],
        ["$'", t("Insert the substring after the match", "Eşleşmeden sonraki alt dizeyi ekler", lang)],
        ["$n", t("Insert the nth capturing group ($1, $2...)", "n. yakalama grubunu ekler ($1, $2...)", lang)],
        ["$self", t("Insert the plugin instance", "Eklenti örneğini ekler", lang)],
    ] as const;

    function onChange(v: string) {
        setError(void 0);

        if (isFunc) {
            try {
                const func = (0, eval)(v);
                if (typeof func === "function")
                    setReplacement(() => func);

                else
                    setError(t("Replacement must be a function", "Değiştirme (Replacement) bir fonksiyon olmalıdır", getEwogLanguage()));
            } catch (e) {
                setReplacement(v);
                setError((e as Error).message);
            }
        } else {
            setReplacement(v);
        }
    }

    useEffect(() => {
        if (isFunc)
            onChange(replacement);
        else
            setError(void 0);
    }, [isFunc]);

    return (
        <>
            <Heading className={Margins.bottom8}>{t("Replacement", "Değiştirme", lang)}</Heading>
            <TextInput
                value={replacement?.toString()}
                onChange={onChange}
                error={error ?? replacementError}
            />
            {!isFunc && (
                <div>
                    <Heading className={classes(Margins.top8, Margins.bottom8)}>{t("Cheat Sheet", "Hızlı Başvuru", lang)}</Heading>

                    {regexGuide.map(([placeholder, desc]) => (
                        <Paragraph key={placeholder}>
                            {Parser.parse("`" + placeholder + "`")}: {desc}
                        </Paragraph>
                    ))}
                </div>
            )}

            <FormSwitch
                className={Margins.top16}
                value={isFunc}
                onChange={setIsFunc}
                title={t('Treat "Replacement" as a function', '"Değiştirme" alanını fonksiyon olarak değerlendir', lang)}
                description={t('"Replacement" will be evaluated as a function if this is enabled', 'Bu seçenek etkinleştirilirse "Değiştirme" alanı bir fonksiyon olarak çalıştırılır', lang)}
                hideBorder
            />
        </>
    );
}
