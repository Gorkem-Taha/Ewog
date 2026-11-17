import { cl } from "@ewogplugins/songSpotlight.desktop/lib/utils";
import { AppleMusicIcon, SoundcloudIcon, SpotifyIcon, TidalIcon } from "@ewogplugins/songSpotlight.desktop/ui/common";
import { getServiceLabel } from "@song-spotlight/api/util";
import { Tooltip, useMemo } from "@webpack/common";
import { JSX } from "react";

const serviceIcons = {
    applemusic: AppleMusicIcon,
    soundcloud: SoundcloudIcon,
    spotify: SpotifyIcon,
    tidal: TidalIcon,
};

interface ServiceIconProps extends SvgProps {
    service: string;
}
type SvgProps = JSX.IntrinsicElements["svg"];

export default function ServiceIcon({ service, width, height, ...props }: ServiceIconProps) {
    const Icon: typeof SpotifyIcon = useMemo(() => serviceIcons[service], [service]);
    const label = useMemo(() => getServiceLabel(service), [service]);

    return Icon && label && (
        <Tooltip text={label}>
            {tooltipProps => (
                <Icon
                    {...tooltipProps}
                    {...props}
                    className={cl("icon")}
                    width={width ?? 20}
                    height={height ?? 20}
                />
            )}
        </Tooltip>
    );
}
