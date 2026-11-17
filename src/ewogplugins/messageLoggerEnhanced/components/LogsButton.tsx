import { HeaderBarButton } from "@api/HeaderBar";
import { LogsIcon } from "@components/Icons";
import { cl } from "@ewogplugins/messageLoggerEnhanced/index";

import { openLogModal } from "./LogsModal";

export function OpenLogsButton() {
    return (
        <HeaderBarButton
            className={cl("toolbox-btn")}
            onClick={() => openLogModal()}
            tooltip={"Open Logs"}
            icon={LogsIcon}
        />
    );
}
