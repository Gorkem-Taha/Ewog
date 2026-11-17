import ErrorBoundary from "@components/ErrorBoundary";
import { ActivityTooltipProps } from "@ewogplugins/betterActivities/types";
import { ActivityView, cl } from "@ewogplugins/betterActivities/utils";
import { UserStore } from "@webpack/common";

export function ActivityTooltip({ activity, application, user }: Readonly<ActivityTooltipProps>) {
    const currentUser = UserStore.getCurrentUser();
    if (!currentUser) return null;
    return (
        <ErrorBoundary>
            <div className={cl("activity-tooltip")}>
                <ActivityView
                    activity={activity}
                    user={user}
                    application={application}
                    currentUser={currentUser}
                />
            </div>
        </ErrorBoundary>
    );
}
