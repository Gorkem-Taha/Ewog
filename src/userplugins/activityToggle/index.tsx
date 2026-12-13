import { t, useEwogLanguage } from "@api/EwogI18n";
import type { UserAreaRenderProps } from "@api/UserArea";
import { getUserSettingLazy } from "@api/UserSettings";
import { EwogDevs } from "@utils/constants";
import definePlugin from "@utils/types";
import { findByPropsLazy, findComponentByCodeLazy } from "@webpack";
import { ConnectedAccountsStore, Menu, Popout, useRef, useState, useStateFromStores } from "@webpack/common";

const PanelButton = findComponentByCodeLazy(".GREEN,positionKeyStemOverride:");
const ConnectedAccountActions = findByPropsLazy("setShowActivity");
const ShowCurrentGame = getUserSettingLazy<boolean>("status", "showCurrentGame")!;

function ActivityShareIcon({ className }: { className?: string; }) {
    const showCurrentGame = ShowCurrentGame.useSetting();

    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            {!showCurrentGame ? (
                <defs>
                    <mask id="vc-eetkinlikpaylas-mask">
                        <rect fill="white" x="0" y="0" width="24" height="24" />
                        <path fill="black" d="M23.27 4.73 19.27 .73 -.27 20.27 3.73 24.27Z" />
                    </mask>
                </defs>
            ) : null}
            <path
                fill={!showCurrentGame ? "var(--status-danger)" : "currentColor"}
                mask={!showCurrentGame ? "url(#vc-eetkinlikpaylas-mask)" : undefined}
                d="M3.06 20.4q-1.53 0-2.37-1.065T.06 16.74l1.26-9q.27-1.8 1.605-2.97T6.06 3.6h11.88q1.8 0 3.135 1.17t1.605 2.97l1.26 9q.21 1.53-.63 2.595T20.94 20.4q-.63 0-1.17-.225T18.78 19.5l-2.7-2.7H7.92l-2.7 2.7q-.45.45-.99.675t-1.17.225Zm14.94-7.2q.51 0 .855-.345T19.2 12q0-.51-.345-.855T18 10.8q-.51 0-.855.345T16.8 12q0 .51.345.855T18 13.2Zm-2.4-3.6q.51 0 .855-.345T16.8 8.4q0-.51-.345-.855T15.6 7.2q-.51 0-.855.345T14.4 8.4q0 .51.345.855T15.6 9.6ZM6.9 13.2h1.8v-2.1h2.1v-1.8h-2.1v-2.1h-1.8v2.1h-2.1v1.8h2.1v2.1Z"
            />
            {!showCurrentGame ? (
                <path fill="var(--status-danger)" d="M22.7 2.7a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4Z" />
            ) : null}
        </svg>
    );
}

function ActivityShareButton(props: UserAreaRenderProps) {
    const lang = useEwogLanguage();
    const showCurrentGame = ShowCurrentGame.useSetting();
    const connectedAccounts = useStateFromStores([ConnectedAccountsStore], () => ConnectedAccountsStore.getAccounts());
    const spotifyAccounts = connectedAccounts.filter(account => account.type === "spotify" && !account.revoked);
    const [spotifyOverrides, setSpotifyOverrides] = useState<Record<string, boolean>>({});
    const buttonRef = useRef<HTMLButtonElement | null>(null);

    const buttonProps = {
        tooltipText: showCurrentGame
            ? t("Disable activity sharing", "Etkinlik paylaşımını kapat", lang)
            : t("Enable activity sharing", "Etkinlik paylaşımını aç", lang),
        icon: ActivityShareIcon,
        role: "switch",
        ariaChecked: showCurrentGame,
        redGlow: !showCurrentGame,
        plated: props?.nameplate != null,
        onClick: () => ShowCurrentGame.updateSetting(old => !old)
    };

    if (!spotifyAccounts.length) return <PanelButton {...buttonProps} />;

    return (
        <Popout
            position="top"
            align="left"
            targetElementRef={buttonRef}
            renderPopout={({ closePopout }) => (
                <Menu.Menu navId="vc-eetkinlikpaylas-menu" onClose={closePopout}>
                    {spotifyAccounts.map(account => {
                        const checked = spotifyOverrides[account.id] ?? account.showActivity;
                        return (
                            <Menu.MenuCheckboxItem
                                key={account.id}
                                id={`vc-eetkinlikpaylas-spotify-${account.id}`}
                                label={spotifyAccounts.length === 1
                                    ? t("Share Spotify activity", "Spotify etkinliğini paylaş", lang)
                                    : t(`Share Spotify activity (${account.name})`, `Spotify etkinliğini paylaş (${account.name})`, lang)}
                                checked={checked}
                                action={() => {
                                    ConnectedAccountActions.setShowActivity(account.type, account.id, !checked);
                                    setSpotifyOverrides(current => ({ ...current, [account.id]: !checked }));
                                }}
                            />
                        );
                    })}
                </Menu.Menu>
            )}
        >
            {popoutProps => (
                <PanelButton
                    ref={buttonRef}
                    onContextMenu={popoutProps.onClick}
                    {...buttonProps}
                />
            )}
        </Popout>
    );
}

export default definePlugin({
    name: "ActivityToggle",
    description: "Adds a quick activity sharing toggle next to the mute and deafen buttons in the user panel.",
    tags: ["Activity", "Shortcuts", "Privacy"],
    authors: [EwogDevs.OWog],
    dependencies: ["UserSettingsAPI", "UserAreaAPI"],
    enabledByDefault: true,

    userAreaButton: {
        icon: ActivityShareIcon,
        render: ActivityShareButton
    }
});
