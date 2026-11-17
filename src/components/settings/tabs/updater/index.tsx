import { useSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { Card } from "@components/Card";
import { Divider } from "@components/Divider";
import { Flex } from "@components/Flex";
import { FormSwitch } from "@components/FormSwitch";
import { Heading } from "@components/Heading";
import { Link } from "@components/Link";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { Margins } from "@utils/margins";
import { useAwaiter } from "@utils/react";
import { getRepo, isNewer, UpdateLogger } from "@utils/updater";
import { React } from "@webpack/common";

import gitHash from "~git-hash";

import { HashLink, Newer, Updatable } from "./Components";

interface CommonProps {
    repo: string;
    repoPending: boolean;
}

function EwogDesktopSection() {
    if (!IS_EWOG_DESKTOP) return null;

    const [isEwogDesktopOutdated] = useAwaiter<boolean>(EwogDesktopNative.app.isOutdated, { fallbackValue: false });

    return (
        <Flex className={Margins.bottom20} flexDirection="column" gap="1em">
            <Card variant="brand">
                <Heading tag="h3" className={Margins.bottom8}>EwogDesktop & Ewog</Heading>
                <Paragraph>EwogDesktop and Ewog are two separate things. This updater is for Ewog.</Paragraph>
                <Paragraph className={Margins.top8}>
                    You receive separate popups for EwogDesktop updates. You can also manually update by installing the <Link href="https://equibop.org/install">latest version</Link>.
                </Paragraph>
            </Card>

            {isEwogDesktopOutdated && (
                <Card variant="warning">
                    <Heading tag="h3" className={Margins.bottom8}>EwogDesktop Outdated</Heading>
                    <Flex flexDirection="column" gap="0.5em">
                        <Paragraph>Your version of EwogDesktop is outdated!</Paragraph>
                        <Button variant="link" onClick={() => EwogDesktopNative.app.openUpdater()}>Open EwogDesktop Updater</Button>
                    </Flex>
                </Card>
            )}
        </Flex>
    );
}

function Updater() {
    const settings = useSettings(["autoUpdate", "autoUpdateNotification"]);

    const [repo, err, repoPending] = useAwaiter(getRepo, { fallbackValue: "Loading..." });

    React.useEffect(() => {
        if (err)
            UpdateLogger.error("Failed to retrieve repo", err);
    }, [err]);

    const commonProps: CommonProps = {
        repo,
        repoPending
    };

    return (
        <SettingsTab>
            <EwogDesktopSection />
            <Heading className={Margins.top16}>Update Preferences</Heading>
            <Paragraph className={Margins.bottom20}>
                Control how Ewog keeps itself up to date. You can choose to update automatically in the background or be notified when new updates are available.
            </Paragraph>

            <div className="vc-settings-switches">
                <FormSwitch
                    title="Automatically update"
                    description="When enabled, Ewog will automatically download and install updates in the background without asking for confirmation. You'll need to restart Discord to apply the changes."
                    value={settings.autoUpdate}
                    onChange={(v: boolean) => settings.autoUpdate = v}
                    hideBorder
                />
                <FormSwitch
                    title="Get notified when an automatic update completes"
                    description="Receive a notification when Ewog finishes downloading an update in the background, so you know when to restart Discord."
                    value={settings.autoUpdateNotification}
                    onChange={(v: boolean) => settings.autoUpdateNotification = v}
                    disabled={!settings.autoUpdate}
                    hideBorder
                />
            </div>

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>Repository</Heading>
            <Paragraph className={Margins.bottom8}>
                This is the GitHub repository where Ewog fetches updates from.
            </Paragraph>
            <Paragraph color="text-subtle">
                {repoPending
                    ? repo
                    : err
                        ? "Failed to retrieve - check console"
                        : (
                            <Link href={repo}>
                                {repo.split("/").slice(-2).join("/")}
                            </Link>
                        )
                }
                {" "}(<HashLink hash={gitHash} repo={repo} disabled={repoPending} />)
            </Paragraph>

            <Divider className={Margins.top20} />

            <Heading className={Margins.top20}>Updates</Heading>
            {isNewer ? <Newer {...commonProps} /> : <Updatable {...commonProps} />}
        </SettingsTab>
    );
}

export default IS_UPDATER_DISABLED
    ? null
    : wrapTab(Updater, "Updater");
