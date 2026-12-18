import { Settings } from "@api/Settings";
import { Queue } from "@utils/Queue";
import { createRoot, WindowStore } from "@webpack/common";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";

import NotificationComponent from "./NotificationComponent";
import { openNotificationLogModal, persistNotification } from "./notificationLog";

const NotificationQueue = new Queue();
const MAX_QUEUED_POPUPS = 4;
const MAX_ACTIVE_NATIVE = 4;

let reactRoot: Root;
let id = 42;
let missedCount = 0;
let queuedCount = 0;
let previewsHidden = false;
let previewVersion = 0;
let closeOnScreenPreview: (() => void) | undefined;
const nativePreviews = new Set<Notification>();

export const areNotificationPreviewsHidden = () => previewsHidden;

export function setNotificationPreviewsHidden(hidden: boolean) {
    if (previewsHidden === hidden) return;
    previewsHidden = hidden;
    if (!hidden) return;

    previewVersion++;
    closeOnScreenPreview?.();
    for (const notification of nativePreviews) {
        notification.onclick = null;
        notification.onclose = null;
        notification.close();
    }
    nativePreviews.clear();
}

window.addEventListener("focus", () => {
    if (previewsHidden) return;
    const { missed, timeout, useNative } = Settings.notifications;
    if (!missed) return;
    if (missedCount > 0 && timeout > 0 && useNative === "never") {
        showNotification({
            title: "While you were away",
            body: `${missedCount} notifications received`,
            onClick: () => openNotificationLogModal(),
        });
        missedCount = 0;
    }
});

function getRoot() {
    if (!reactRoot) {
        const container = document.createElement("div");
        container.id = "vc-notification-container";
        document.body.append(container);
        reactRoot = createRoot(container);
    }
    return reactRoot;
}

export interface NotificationData {
    title: string;
    body: string;
    /**
     * Same as body but can be a custom component.
     * Will be used over body if present.
     * Not supported on desktop notifications, those will fall back to body */
    richBody?: ReactNode;
    /** Small icon. This is for things like profile pictures and should be square */
    icon?: string;
    /** Large image. Optimally, this should be around 16x9 but it doesn't matter much. Desktop Notifications might not support this */
    image?: string;
    onClick?(): void;
    onClose?(): void;
    color?: string;
    /** Whether this notification should not have a timeout */
    permanent?: boolean;
    /** Whether this notification should not be persisted in the Notification Log */
    noPersist?: boolean;
    /** Whether this notification should be dismissed when clicked (defaults to true) */
    dismissOnClick?: boolean;
}

function _showNotification(notification: NotificationData, id: number) {
    const root = getRoot();
    return new Promise<void>(resolve => {
        const close = () => dismiss(false);
        const dismiss = (notify: boolean) => {
            if (closeOnScreenPreview !== close) return;
            closeOnScreenPreview = undefined;
            root.render(null);
            resolve();
            if (notify) notification.onClose?.();
        };
        closeOnScreenPreview = close;
        root.render(
            <NotificationComponent key={id} {...notification} onClose={() => dismiss(true)} />,
        );
    });
}

function shouldBeNative() {
    if (typeof Notification === "undefined") return false;

    const { useNative } = Settings.notifications;
    if (useNative === "always") return true;
    if (useNative === "not-focused") return !document.hasFocus();
    return false;
}

export async function requestPermission() {
    return (
        Notification.permission === "granted" ||
        (Notification.permission !== "denied" && (await Notification.requestPermission()) === "granted")
    );
}

export async function showNotification(data: NotificationData) {
    persistNotification(data);
    if (previewsHidden) return;
    const version = previewVersion;

    if (shouldBeNative() && await requestPermission()) {
        if (previewsHidden || version !== previewVersion) return;
        if (nativePreviews.size >= MAX_ACTIVE_NATIVE) {
            if (!WindowStore.isFocused()) missedCount++;
            return;
        }
        const { title, body, icon, image, onClick = null, onClose = null } = data;
        const n = new Notification(title, {
            body,
            icon,
            // @ts-expect-error ts is drunk
            image
        });
        nativePreviews.add(n);
        n.onclick = onClick;
        n.onclose = () => {
            nativePreviews.delete(n);
            onClose?.();
        };
        n.onerror = () => { nativePreviews.delete(n); };

        if (!WindowStore.isFocused()) missedCount++;
    } else {
        if (queuedCount >= MAX_QUEUED_POPUPS) {
            if (!WindowStore.isFocused()) missedCount++;
            return;
        }
        queuedCount++;
        NotificationQueue.push(async () => {
            try {
                if (previewsHidden || version !== previewVersion) return;
                await _showNotification({
                    ...data,
                    onClose: () => {
                        data.onClose?.();
                        if (!WindowStore.isFocused()) missedCount++;
                    }
                }, id++);
            } finally {
                queuedCount = Math.max(0, queuedCount - 1);
            }
        });
    }
}
