import { getEwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import { CodeBlock } from "@components/CodeBlock";
import { Divider } from "@components/Divider";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { Span } from "@components/Span";
import { debounce } from "@shared/debounce";
import { copyWithToast } from "@utils/discord";
import { Margins } from "@utils/margins";
import { stripIndent } from "@utils/text";
import { ReplaceFn } from "@utils/types";
import { search } from "@webpack";
import { React, TextInput, useMemo, useState } from "@webpack/common";

import { FullPatchInput } from "./FullPatchInput";
import { PatchPreview } from "./PatchPreview";
import { ReplacementInput } from "./ReplacementInput";

const findCandidates = debounce(function ({ find, setModule, setError }) {
    const candidates = search(find);
    const keys = Object.keys(candidates);
    const len = keys.length;

    if (len === 0)
        setError(t("No match. Perhaps that module is lazy loaded?", "Eşleşme bulunamadı. Bu modül tembel (lazy) yükleniyor olabilir mi?", getEwogLanguage()));
    else if (len !== 1)
        setError(t("Multiple matches. Please refine your filter", "Birden fazla eşleşme bulundu. Lütfen filtrenizi daraltın", getEwogLanguage()));
    else
        setModule([keys[0], candidates[keys[0]]]);
});

function PatchHelper() {
    const lang = useEwogLanguage();
    const [find, setFind] = useState("");
    const [match, setMatch] = useState("");
    const [replacement, setReplacement] = useState<string | ReplaceFn>("");

    const [parsedFind, setParsedFind] = useState<string | RegExp>("");

    const [findError, setFindError] = useState<string>();
    const [matchError, setMatchError] = useState<string>();
    const [replacementError, setReplacementError] = useState<string>();

    const [module, setModule] = useState<[number, Function]>();

    const code = useMemo(() => {
        const find = parsedFind instanceof RegExp ? parsedFind.toString() : JSON.stringify(parsedFind);
        const replace = typeof replacement === "function" ? replacement.toString() : JSON.stringify(replacement);

        return stripIndent`
            {
                find: ${find},
                replacement: {
                    match: /${match.replace(/(?<!\\)\//g, "\\/")}/,
                    replace: ${replace}
                }
            }
        `;
    }, [parsedFind, match, replacement]);

    function onFindChange(v: string) {
        setFind(v);

        try {
            let parsedFind = v as string | RegExp;
            if (/^\/.+?\/$/.test(v)) parsedFind = new RegExp(v.slice(1, -1));

            setFindError(void 0);
            setParsedFind(parsedFind);

            if (v.length) {
                findCandidates({ find: parsedFind, setModule, setError: setFindError });
            }
        } catch (e: any) {
            setFindError((e as Error).message);
        }
    }

    function onMatchChange(v: string) {
        setMatch(v);

        try {
            new RegExp(v);
            setMatchError(void 0);
        } catch (e: any) {
            setMatchError((e as Error).message);
        }
    }

    return (
        <SettingsTab>
            <Heading className={Margins.top16}>{t("Patch Helper", "Yama Yardımcısı", lang)}</Heading>
            <Paragraph className={Margins.bottom16}>
                {t("A developer tool to help you create patches for Ewog plugins.", "Ewog eklentileri için yama oluşturmanıza yardımcı olan bir geliştirici aracı.", lang)}
            </Paragraph>

            <Heading className={Margins.bottom8}>{t("Full Patch", "Tam Yama", lang)}</Heading>
            <Paragraph className={Margins.bottom8}>{t("Paste your full JSON patch here to fill out the fields", "Alanları doldurmak için tam JSON yamanızı buraya yapıştırın", lang)}</Paragraph>
            <FullPatchInput
                setFind={onFindChange}
                setParsedFind={setParsedFind}
                setMatch={onMatchChange}
                setReplacement={setReplacement}
            />

            <div className={Margins.top20}>
                <Heading className={Margins.bottom8}>{t("Find", "Bul", lang)}</Heading>
                <TextInput
                    type="text"
                    value={find}
                    onChange={onFindChange}
                    error={findError}
                />
            </div>
            <div className={Margins.top20}>
                <Heading className={Margins.bottom8}>{t("Match", "Eşleştir", lang)}</Heading>
                <TextInput
                    type="text"
                    value={match}
                    onChange={onMatchChange}
                    error={matchError}
                />
            </div>

            <div className={Margins.top20}>
                <ReplacementInput
                    replacement={replacement}
                    setReplacement={setReplacement}
                    replacementError={replacementError}
                />
            </div>

            {module && (
                <>
                    <Divider className={Margins.top16 + " " + Margins.bottom16} />
                    <Span size="md" weight="medium" color="text-strong">{t("Preview", "Önizleme", lang)}</Span>
                    <PatchPreview
                        module={module}
                        match={match}
                        replacement={replacement}
                        setReplacementError={setReplacementError}
                    />
                </>
            )}

            {!!(find && match && replacement) && (
                <>
                    <Divider className={Margins.top16 + " " + Margins.bottom16} />
                    <Span size="md" weight="medium" color="text-strong">{t("Generated Code", "Oluşturulan Kod", lang)}</Span>
                    <div style={{ width: "100%", marginTop: 8 }}>
                        <CodeBlock lang="js" content={code} />
                    </div>
                    <Flex className={Margins.top8} gap="8px">
                        <Button size="small" onClick={() => copyWithToast(code)}>
                            {t("Copy to Clipboard", "Panoya Kopyala", lang)}
                        </Button>
                        <Button size="small" onClick={() => copyWithToast("```ts\n" + code + "\n```")}>
                            {t("Copy as Codeblock", "Kod Bloğu Olarak Kopyala", lang)}
                        </Button>
                    </Flex>
                </>
            )}
        </SettingsTab>
    );
}

export default !IS_STANDALONE ? wrapTab(PatchHelper, "PatchHelper") : null;
