import "./PluginModal.css";

import { generateId } from "@api/Commands";
import { type EwogLanguage, getEwogLanguage, getLocalizedPluginDescription, getLocalizedPluginTitle, t, useEwogLanguage } from "@api/EwogI18n";
import { hasAnyVisibleSettings, isSettingHidden } from "@api/PluginManager";
import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { Text } from "@components/Text";
import { RenderModalProps, User } from "@ewog/discord-types";
import { debounce } from "@shared/debounce";
import { gitRemote } from "@shared/ewogUserAgent";
import { classNameFactory } from "@utils/css";
import { proxyLazy } from "@utils/lazy";
import { Margins } from "@utils/margins";
import { classes, isObjectEmpty } from "@utils/misc";
import { OptionType, Plugin, PluginTag } from "@utils/types";
import { findComponentByCodeLazy, findCssClassesLazy } from "@webpack";
import { Clickable, FluxDispatcher, Modal, openModal, React, showToast, Tooltip, useEffect, useMemo, UserStore, UserSummaryItem, UserUtils, useState } from "@webpack/common";
import { Constructor } from "type-fest";

import { PluginMeta } from "~plugins";

import { OptionComponentMap } from "./components";
import { openContributorModal } from "./ContributorModal";
import { FavoriteButton, GithubButton } from "./PluginModalButtons";

const cl = classNameFactory("vc-plugin-modal-");

const AvatarStyles = findCssClassesLazy("moreUsers", "avatar", "clickableAvatar");
const ConfirmModal = findComponentByCodeLazy('parentComponent:"ConfirmModal"');
const WarningIcon = findComponentByCodeLazy("3.15H3.29c-1.74");
const UserRecord: Constructor<Partial<User>> = proxyLazy(() => UserStore.getCurrentUser().constructor) as any;

interface PluginModalProps extends RenderModalProps {
    plugin: Plugin;
    onRestartNeeded(key: string): void;
}

export function makeDummyUser(user: { username: string; id?: string; avatar?: string; }) {
    const newUser = new UserRecord({
        username: user.username,
        id: user.id ?? generateId(),
        avatar: user.avatar,
        /** To stop discord making unwanted requests... */
        bot: true,
    });

    FluxDispatcher.dispatch({
        type: "USER_UPDATE",
        user: newUser,
    });

    return newUser;
}

const PLUGIN_TAG_TR: Record<PluginTag, string> = {
    Accessibility: "Erişilebilirlik",
    Activity: "Etkinlik",
    Appearance: "Görünüm",
    Chat: "Sohbet",
    Commands: "Komutlar",
    Console: "Konsol",
    Customisation: "Özelleştirme",
    Developers: "Geliştiriciler",
    Emotes: "İfadeler",
    Friends: "Arkadaşlar",
    Fun: "Eğlence",
    Media: "Medya",
    Notifications: "Bildirimler",
    Organisation: "Düzenleme",
    Privacy: "Gizlilik",
    Reactions: "Tepkiler",
    Roles: "Roller",
    Servers: "Sunucular",
    Shortcuts: "Kısayollar",
    Utility: "Araçlar",
    Voice: "Ses"
};

export function getLocalizedPluginTag(tag: PluginTag, lang?: EwogLanguage): string {
    return t(tag, PLUGIN_TAG_TR[tag], lang);
}

function PluginTags({ tags }: { tags: PluginTag[]; }) {
    const lang = useEwogLanguage();

    return (
        <div className={cl("tags")}>
            {tags.map(tag => (
                <div key={tag} className={cl("tag")}>{getLocalizedPluginTag(tag, lang)}</div>
            ))}
        </div>
    );
}

export default function PluginModal({ plugin, onRestartNeeded, onClose, transitionState }: PluginModalProps) {
    const lang = useEwogLanguage();
    const pluginSettings = useSettings([`plugins.${plugin.name}.*`]).plugins[plugin.name];
    const hasSettings = hasAnyVisibleSettings(plugin);

    // avoid layout shift by showing dummy users while loading users
    const fallbackAuthors = useMemo(() => [makeDummyUser({ username: t("Loading...", "Yükleniyor...", lang), id: "-1465912127305809920" })], [lang]);
    const [authors, setAuthors] = useState<Partial<User>[]>([]);

    useEffect(() => {
        (async () => {
            for (const user of plugin.authors.slice(0, 6)) {
                try {
                    const author = user.id
                        ? await UserUtils.getUser(String(user.id))
                            .catch(() => makeDummyUser({ username: user.name }))
                        : makeDummyUser({ username: user.name });

                    setAuthors(a => [...a, author]);
                } catch (e) {
                    continue;
                }
            }
        })();
    }, [plugin.authors]);

    function handleResetClick() {
        openWarningModal(plugin, onRestartNeeded);
    }

    function renderSettings() {
        const { settings } = plugin;
        if (!hasSettings || !settings)
            return <Paragraph>{t("There are no settings for this plugin.", "Bu eklenti için ayar bulunmuyor.", lang)}</Paragraph>;

        const options = Object.entries(settings.def).map(([key, setting]) => {
            if (setting.type === OptionType.CUSTOM) return null;

            if (isSettingHidden(settings, setting)) return null;

            function onChange(newValue: any) {
                const option = plugin.settings!.def[key];
                if (!option || option.type === OptionType.CUSTOM) return;

                pluginSettings[key] = newValue;

                if (option.restartNeeded) onRestartNeeded(key);
            }

            const Component = OptionComponentMap[setting.type];
            return (
                <ErrorBoundary noop key={key}>
                    <Component
                        id={key}
                        setting={setting}
                        onChange={debounce(onChange)}
                        pluginSettings={pluginSettings}
                        definedSettings={settings}
                        closePluginSettings={onClose}
                    />
                </ErrorBoundary>
            );
        });

        return (
            <div className="vc-plugins-settings">
                {options}
            </div>
        );
    }

    function renderMoreUsers(_label: string) {
        const remainingAuthors = plugin.authors.slice(6);

        return (
            <Tooltip text={remainingAuthors.map(u => u.name).join(", ")}>
                {({ onMouseEnter, onMouseLeave }) => (
                    <div
                        className={AvatarStyles.moreUsers}
                        onMouseEnter={onMouseEnter}
                        onMouseLeave={onMouseLeave}
                    >
                        +{remainingAuthors.length}
                    </div>
                )}
            </Tooltip>
        );
    }

    const pluginMeta = PluginMeta[plugin.name];
    const localizedTitle = getLocalizedPluginTitle(plugin.name, lang);
    const localizedDescription = getLocalizedPluginDescription(plugin.name, plugin.description, lang);

    return (
        <Modal
            transitionState={transitionState}
            onClose={onClose}
            size="lg"
            title={
                <div className={cl("header")}>
                    <Text tag="h1" weight="semibold" size="lg">{localizedTitle}</Text>
                </div>
            }
            subtitle={
                <div className={cl("info")}>
                    <div>
                        <Paragraph size="md">{localizedDescription}</Paragraph>
                        {!!plugin.tags?.length && <PluginTags tags={plugin.tags} />}
                    </div>
                </div>
            }
        >
            {!!plugin.settingsAboutComponent && (
                <div className={classes(Margins.top16, cl("about-box"))}>
                    <section>
                        <ErrorBoundary message={t("An error occurred while rendering this plugin's custom Info Component", "Bu eklentinin özel bilgi bileşeni oluşturulurken bir hata oluştu", lang)}>
                            <plugin.settingsAboutComponent />
                        </ErrorBoundary>
                    </section>
                </div>
            )}
            <div className={"vc-settings-modal-content"}>
                <section>
                    <Heading tag="h3" className={classes(Margins.top8, Margins.bottom8)}>{t("Authors", "Geliştirici", lang)}</Heading>
                    <div style={{ width: "fit-content" }}>
                        <ErrorBoundary noop>
                            <UserSummaryItem
                                users={authors.length ? authors : fallbackAuthors}
                                guildId={undefined}
                                renderIcon={false}
                                showDefaultAvatarsForNullUsers
                                renderMoreUsers={renderMoreUsers}
                                renderUser={(user: User) => (
                                    <Clickable
                                        className={AvatarStyles.clickableAvatar}
                                        onClick={() => openContributorModal(user)}
                                    >
                                        <img
                                            className={AvatarStyles.avatar}
                                            src={user.getAvatarURL(void 0, 80, true)}
                                            alt={user.username}
                                            title={user.username}
                                        />
                                    </Clickable>
                                )}
                            />
                        </ErrorBoundary>
                    </div>
                </section>

                <section>
                    <Text size="lg" weight="semibold" color="text-strong" className={classes(Margins.top16, Margins.bottom8)}>{t("Settings", "Ayarlar", lang)}</Text>
                    {renderSettings()}
                </section>
            </div>
            <div>
                <Flex flexDirection="column" style={{ width: "100%" }}>
                    <Flex style={{ justifyContent: "space-between", alignItems: "center" }}>
                        {hasSettings ? (
                            <Tooltip text={t("Reset to default settings", "Varsayılan ayarlara sıfırla", lang)} shouldShow={!isObjectEmpty(pluginSettings)}>
                                {({ onMouseEnter, onMouseLeave }) => (
                                    <Button
                                        variant="dangerPrimary"
                                        size="small"
                                        onClick={handleResetClick}
                                        onMouseEnter={onMouseEnter}
                                        onMouseLeave={onMouseLeave}
                                    >
                                        {t("Reset", "Sıfırla", lang)}
                                    </Button>
                                )}
                            </Tooltip>
                        ) : <div />}
                        <div className={cl("links")}>
                            <FavoriteButton
                                isFavorite={pluginSettings.isFavorite ?? false}
                                onClick={() => pluginSettings.isFavorite = !pluginSettings.isFavorite}
                            />
                            {!pluginMeta.userPlugin && (
                                <GithubButton
                                    text={t("Source Code", "Kaynak Kodu", lang)}
                                    href={`https://github.com/${gitRemote}/tree/main/${pluginMeta.folderName}`}
                                />
                            )}
                        </div>
                    </Flex>
                </Flex>
            </div>
        </Modal >
    );
}

export function openPluginModal(plugin: Plugin, onRestartNeeded?: (pluginName: string, key: string) => void) {
    openModal(modalProps => (
        <PluginModal
            {...modalProps}
            plugin={plugin}
            onRestartNeeded={(key: string) => onRestartNeeded?.(plugin.name, key)}
        />
    ));
}

function resetSettings(plugin: Plugin, onRestartNeeded?: (pluginName: string) => void) {
    const defaultSettings = plugin.settings?.def;
    const pluginName = plugin.name;

    if (!defaultSettings) return;

    const newSettings: Record<string, any> = {};
    let restartNeeded = false;

    for (const key in defaultSettings) {
        if (key === "enabled") continue;

        const setting = defaultSettings[key];
        setting.type = setting.type ?? OptionType.STRING;

        if (setting.type === OptionType.STRING) {
            newSettings[key] = setting.default !== undefined && setting.default !== "" ? setting.default : "";
        } else if ("default" in setting && setting.default !== undefined) {
            newSettings[key] = setting.default;
        }

        if (setting?.restartNeeded) {
            restartNeeded = true;
        }
    }

    const currentSettings = plugin.settings?.store;
    if (currentSettings) {
        Object.assign(currentSettings, newSettings);
    }

    if (restartNeeded) {
        onRestartNeeded?.(plugin.name);
    }

    const activeLang = getEwogLanguage();
    const localizedName = getLocalizedPluginTitle(pluginName, activeLang);

    showToast({
        text: t(`Settings for ${localizedName} have been reset.`, `${localizedName} eklentisinin ayarları sıfırlandı.`, activeLang),
        variant: "success",
        position: "top"
    });
}

function WarningModal({
    modalProps,
    plugin,
    onRestartNeeded,
    isPlugin,
    enabledPlugins,
    reset
}: {
    modalProps: RenderModalProps;
    plugin?: Plugin | null;
    onRestartNeeded?: (pluginName: string) => void;
    isPlugin: boolean;
    enabledPlugins?: number | null;
    reset?: () => void;
}) {
    const lang = useEwogLanguage();
    const pluginTitle = plugin ? getLocalizedPluginTitle(plugin.name, lang) : "";

    return (
        <ConfirmModal
            {...modalProps}
            className={cl("confirm")}
            header={isPlugin
                ? t("Reset Settings", "Ayarları Sıfırla", lang)
                : t("Disable Plugins", "Eklentileri Kapat", lang)
            }
            confirmText={isPlugin
                ? t("Reset", "Sıfırla", lang)
                : t("Disable All", "Tümünü Kapat", lang)
            }
            cancelText={t("Cancel", "Vazgeç", lang)}
            onConfirm={() => {
                if (isPlugin && plugin) {
                    resetSettings(plugin, onRestartNeeded);
                } else {
                    reset?.();
                }
            }}
            onCancel={modalProps.onClose}
        >
            <Paragraph>
                {isPlugin
                    ? lang === "tr"
                        ? <><strong>{pluginTitle}</strong> eklentisinin tüm ayarlarını varsayılan değerlere sıfırlamak istediğine emin misin?</>
                        : <>Are you sure you want to reset all settings for <strong>{pluginTitle}</strong> to their default values?</>
                    : t(
                        `Are you sure you want to disable ${enabledPlugins} plugins?`,
                        `${enabledPlugins} eklentiyi kapatmak istediğine emin misin?`,
                        lang
                    )
                }
            </Paragraph>
            <div className={classes(Margins.top16, cl("warning"))}>
                <WarningIcon color="var(--text-feedback-critical)" />
                <span>{t("This action cannot be undone.", "Bu işlem geri alınamaz.", lang)}</span>
            </div>
        </ConfirmModal>
    );
}

export function openWarningModal(plugin?: Plugin | null, onRestartNeeded?: (pluginName: string) => void, isPlugin = true, enabledPlugins?: number | null, reset?: () => void) {
    openModal(props => (
        <WarningModal
            modalProps={props}
            plugin={plugin}
            onRestartNeeded={onRestartNeeded}
            isPlugin={isPlugin}
            enabledPlugins={enabledPlugins}
            reset={reset}
        />
    ));
}
