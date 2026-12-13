import "./UIElements.css";

import { ChatBarButtonMap } from "@api/ChatButtons";
import { type EwogLanguage, getLocalizedPluginTitle, t, useEwogLanguage } from "@api/EwogI18n";
import { ChannelToolbarButtonMap, HeaderBarButtonMap, subscribeChannelToolbarButtons, subscribeHeaderBarButtons } from "@api/HeaderBar";
import { MessagePopoverButtonMap } from "@api/MessagePopover";
import { type Settings, useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { Heading } from "@components/Heading";
import { PlaceholderIcon } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { Switch } from "@components/Switch";
import { RenderModalProps } from "@ewog/discord-types";
import { classNameFactory } from "@utils/css";
import { Margins } from "@utils/margins";
import { classes } from "@utils/misc";
import { Clickable, Modal, openModal, useEffect, useState } from "@webpack/common";
import type { ComponentType } from "react";

const cl = classNameFactory("vc-plugin-ui-elements-");
const UI_ELEMENTS_KEYS: Parameters<typeof useSettings>[0] = ["uiElements.*"];

type UiElementSectionKey = keyof Settings["uiElements"];

const CUSTOM_BUTTON_LABELS: Record<string, { en: string; tr: string; }> = {
    "vc-elock-dms": { en: "PrivacyLock — Hidden DMs", tr: "Gizlilik Kilidi — Gizli DM'ler" },
    "vc-elock-guilds": { en: "PrivacyLock — Hidden Servers", tr: "Gizlilik Kilidi — Gizli Sunucular" },
    "vc-elock-app": { en: "PrivacyLock — Lock Ewog", tr: "Gizlilik Kilidi — Ewog'u Kilitle" }
};

function getDisplayButtonName(id: string, lang: EwogLanguage): string {
    const custom = CUSTOM_BUTTON_LABELS[id];
    if (custom) return lang === "tr" ? custom.tr : custom.en;
    return getLocalizedPluginTitle(id, lang);
}

export function openUIElementsModal() {
    openModal(modalProps => <UIElementsModal {...modalProps} />);
}

export function UIElementsButton() {
    const lang = useEwogLanguage();

    return (
        <Clickable onClick={openUIElementsModal}>
            <Card className={cl("button")} defaultPadding>
                <div className={cl("button-description")}>
                    <Paragraph size="md" weight="semibold">
                        {t("Manage plugin UI elements", "Eklenti arayüz öğelerini yönet", lang)}
                    </Paragraph>
                    <Paragraph size="xs">
                        {t("Show or hide top bar, chat bar, and message buttons", "Üst çubuk, sohbet çubuğu ve mesaj butonlarını aç/kapat", lang)}
                    </Paragraph>
                </div>
                <svg
                    className={cl("button-arrow")}
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                >
                    <path fill="currentColor" d="M9.3 5.3a1 1 0 0 0 0 1.4l5.29 5.3-5.3 5.3a1 1 0 1 0 1.42 1.4l6-6a1 1 0 0 0 0-1.4l-6-6a1 1 0 0 0-1.42 0Z" />
                </svg>
            </Card>
        </Clickable >
    );
}

function Section(props: {
    title: string;
    description: string;
    uiElements: Settings["uiElements"];
    sectionKey: UiElementSectionKey;
    buttonMap: Map<string, { icon?: ComponentType<any>; }>;
    showBulkActions?: boolean;
}) {
    const lang = useEwogLanguage();
    const { buttonMap, description, title, uiElements, sectionKey, showBulkActions } = props;
    const sectionSettings = uiElements?.[sectionKey];

    const entries = Array.from(buttonMap.entries()).sort(([a], [b]) =>
        getDisplayButtonName(a, lang).localeCompare(getDisplayButtonName(b, lang))
    );

    const setButtonEnabled = (id: string, enabled: boolean) => {
        const group = uiElements[sectionKey] ?? (uiElements[sectionKey] = {});
        const existing = group[id];
        if (existing) {
            existing.enabled = enabled;
        } else {
            group[id] = { enabled };
        }
    };

    const setAll = (enabled: boolean) => {
        for (const [id] of entries) {
            setButtonEnabled(id, enabled);
        }
    };

    const switches = entries.map(([name, { icon }]) => {
        const Icon = icon ?? PlaceholderIcon;
        const displayName = getDisplayButtonName(name, lang);
        return (
            <Paragraph size="md" weight="semibold" key={name} className={cl("switches-row")}>
                <Icon height={20} width={20} />
                <span>{displayName}</span>
                <Switch
                    checked={sectionSettings?.[name]?.enabled ?? true}
                    onChange={v => setButtonEnabled(name, v)}
                />
            </Paragraph>
        );
    });

    return (
        <section>
            <div className={cl("section-head")}>
                <Heading tag="h3" className={Margins.bottom8}>{title}</Heading>
                {showBulkActions && entries.length > 1 && (
                    <div className={cl("bulk-actions")}>
                        <Button size="xs" variant="secondary" onClick={() => setAll(true)}>
                            {t("Show All", "Hepsini Göster", lang)}
                        </Button>
                        <Button size="xs" variant="secondary" onClick={() => setAll(false)}>
                            {t("Hide All", "Hepsini Gizle", lang)}
                        </Button>
                    </div>
                )}
            </div>
            <Paragraph size="sm" className={classes(Margins.top8, Margins.bottom20, cl("description"))}>{description}</Paragraph>

            <div className={cl("switches")}>
                {switches.length === 0 && (
                    <Paragraph weight="medium" className={cl("switches-row")} style={{ color: "var(--text-muted)" }}>
                        {t("Buttons of enabled plugins will appear here.", "Etkin eklentilerin butonları burada görünür.", lang)}
                    </Paragraph>
                )}
                {switches}
            </div>
        </section>
    );
}

function UIElementsModal(props: RenderModalProps) {
    const lang = useEwogLanguage();
    const { uiElements } = useSettings(UI_ELEMENTS_KEYS);
    const [, forceUpdate] = useState(0);

    useEffect(() => {
        const bump = () => forceUpdate(n => n + 1);
        const unsubHeader = subscribeHeaderBarButtons(bump);
        const unsubChannel = subscribeChannelToolbarButtons(bump);
        return () => {
            unsubHeader();
            unsubChannel();
        };
    }, []);

    return (
        <Modal {...props} size="md" title={t("Manage plugin UI elements", "Eklenti arayüz öğelerini yönet", lang)}>
            <div className={cl("modal-content")}>
                <Section
                    title={t("Header Bar Buttons", "Üst Çubuk Butonları", lang)}
                    description={t(
                        "Buttons displayed in the top header bar. Toggle any button on or off without disabling its plugin.",
                        "Uygulamanın en üst çubuğunda görünen butonlar. Eklentiyi kapatmadan istediğin butonu gizleyip açabilirsin.",
                        lang
                    )}
                    buttonMap={HeaderBarButtonMap}
                    uiElements={uiElements}
                    sectionKey="headerBarButtons"
                    showBulkActions
                />
                {ChannelToolbarButtonMap.size > 0 && (
                    <Section
                        title={t("Channel Toolbar Buttons", "Kanal Araç Çubuğu Butonları", lang)}
                        description={t(
                            "Buttons shown next to pins and member list inside channel headers",
                            "Kanal başlığında sabitlenenler ve üye listesinin yanında görünen butonlar",
                            lang
                        )}
                        buttonMap={ChannelToolbarButtonMap}
                        uiElements={uiElements}
                        sectionKey="channelToolbarButtons"
                        showBulkActions
                    />
                )}
                <Section
                    title={t("Chatbar Buttons", "Sohbet Çubuğu Butonları", lang)}
                    description={t("These are the buttons on the right side of the chat input bar", "Sohbet giriş çubuğunun sağ tarafında yer alan butonlar", lang)}
                    buttonMap={ChatBarButtonMap}
                    uiElements={uiElements}
                    sectionKey="chatBarButtons"
                />
                <Section
                    title={t("Message Popover Buttons", "Mesaj Üzeri Butonlar", lang)}
                    description={t("These are the floating buttons on the right when you hover over a message", "Bir mesajın üzerine geldiğinde sağda açılan butonlar", lang)}
                    buttonMap={MessagePopoverButtonMap}
                    uiElements={uiElements}
                    sectionKey="messagePopoverButtons"
                />
            </div>
        </Modal>
    );
}
