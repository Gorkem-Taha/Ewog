import { t, useEwogLanguage } from "@api/EwogI18n";
import { isPluginEnabled } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import ErrorBoundary from "@components/ErrorBoundary";
import { UnifiedSearchView } from "@userplugins/unifiedSearch";
import { UserSummaryPane } from "@userplugins/userSummary";
import { classNameFactory } from "@utils/css";
import { Clickable, React, useEffect, useState } from "@webpack/common";

import { consumePendingInboxTarget } from "./viewMeta";

const cl = classNameFactory("vc-einbox-");
const MERGED_SETTING_PATHS: Parameters<typeof useSettings>[0] = [
    "plugins.UnifiedSearch.enabled",
    "plugins.UserSummary.enabled"
];

type SearchTab = "search" | "user";

function SearchAndUserInner() {
    const lang = useEwogLanguage();
    useSettings(MERGED_SETTING_PATHS);
    const searchEnabled = isPluginEnabled("UnifiedSearch");
    const userEnabled = isPluginEnabled("UserSummary");

    const [tab, setTab] = useState<SearchTab>(() => {
        const pending = consumePendingInboxTarget();
        if (pending === "user") return "user";
        if (pending === "search") return "search";
        return searchEnabled ? "search" : "user";
    });

    useEffect(() => {
        const onSelect = (event: Event) => {
            const { detail } = event as CustomEvent<{ view?: unknown; target?: unknown; }>;
            if (detail?.view === "searchAndUsers" || detail?.view === "unifiedSearch" || detail?.view === "userDetails") {
                if (detail?.target === "user" || detail?.view === "userDetails") setTab("user");
                else if (detail?.target === "search" || detail?.view === "unifiedSearch") setTab("search");
            }
        };
        window.addEventListener("ewog:einbox-select", onSelect);
        return () => window.removeEventListener("ewog:einbox-select", onSelect);
    }, []);

    return (
        <div className={cl("merged-wrap")}>
            <div className={cl("merged-tabs")} role="tablist" aria-label={t("Search & User Lookup modes", "Arama ve kullanıcı özeti sekmeleri", lang)}>
                <Clickable
                    className={cl("merged-tab", { active: tab === "search" })}
                    onClick={() => setTab("search")}
                >
                    <span>⌕</span>
                    <span>{t("Unified Search", "Birleşik Arama", lang)}</span>
                </Clickable>
                <Clickable
                    className={cl("merged-tab", { active: tab === "user" })}
                    onClick={() => setTab("user")}
                >
                    <span>◎</span>
                    <span>{t("User Summary", "Kullanıcı Özeti", lang)}</span>
                </Clickable>
            </div>
            <div className={cl("merged-body")}>
                {tab === "search"
                    ? (searchEnabled
                        ? <UnifiedSearchView />
                        : <div className={cl("empty")}>{t("Enable the UnifiedSearch plugin in Ewog Settings to search reports and files.", "Raporlarda ve dosyalarda arama yapmak için Ewog Ayarları'ndan UnifiedSearch eklentisini etkinleştir.", lang)}</div>)
                    : (userEnabled
                        ? <UserSummaryPane />
                        : <div className={cl("empty")}>{t("Enable the UserSummary plugin in Ewog Settings to inspect user history.", "Kullanıcı geçmişi özeti görmek için Ewog Ayarları'ndan UserSummary eklentisini etkinleştir.", lang)}</div>)}
            </div>
        </div>
    );
}

export const SearchAndUserView = ErrorBoundary.wrap(SearchAndUserInner);
