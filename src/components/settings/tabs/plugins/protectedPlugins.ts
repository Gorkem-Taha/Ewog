import { t } from "@api/EwogI18n";
import { Alerts } from "@webpack/common";

export interface ProtectedPluginInfo {
    titleEn: string;
    titleTr: string;
    bodyEn: string;
    bodyTr: string;
    coreUi?: boolean;
}

export const PROTECTED_EWOG_PLUGINS: Record<string, ProtectedPluginInfo> = {
    ServerDock: {
        titleEn: "Disable ServerDock?",
        titleTr: "Sunucu Dock kapatılsın mı?",
        bodyEn: "ServerDock manages the bottom macOS-style server dock, folders, and expanded profile bar. Disabling it reverts the server rail to the standard Discord layout. Are you sure you want to disable it?",
        bodyTr: "Sunucu Dock, alt sunucu çubuğunu, klasörleri ve geniş sol alt profil düzenini yönetir. Kapatırsan standart Discord görünümüne döner. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    DirectMessageUI: {
        titleEn: "Disable DirectMessageUI?",
        titleTr: "Gelişmiş DM Arayüzü kapatılsın mı?",
        bodyEn: "DirectMessageUI manages the redesigned DM sidebar, favorites, and instant filters. Disabling it returns to the default Discord DM list. Are you sure you want to disable it?",
        bodyTr: "Gelişmiş DM Arayüzü, yenilenmiş DM kenar çubuğunu, favorileri ve arama/filtreleri yönetir. Kapatırsan varsayılan Discord DM listesine döner. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    ReportsHub: {
        titleEn: "Disable ReportsHub?",
        titleTr: "Raporlar Merkezi kapatılsın mı?",
        bodyEn: "ReportsHub hosts the local reports center used by Voice Activity Log, Performance Monitor, Role Changes, and Moderation Radar. Are you sure you want to disable it?",
        bodyTr: "Raporlar Merkezi; Ses Günlüğü, Performans İzleyici, Rol Değişimleri ve Moderasyon Radarı ekranlarını barındırır. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    PrivacyLock: {
        titleEn: "Disable PrivacyLock?",
        titleTr: "Gizlilik Kilidi kapatılsın mı?",
        bodyEn: "PrivacyLock protects your PIN lock and hidden servers, channels, and DMs. Disabling it may make hidden items visible again. Are you sure you want to disable it?",
        bodyTr: "Gizlilik Kilidi, PIN kilidini ve gizlediğin sunucu, kanal ve DM'leri korur. Kapatırsan gizlediğin öğeler görünür hâle gelebilir. Yine de kapatmak istediğine emin misin?"
    },
    AutoUpdater: {
        titleEn: "Disable AutoUpdater?",
        titleTr: "Otomatik Güncelleyici kapatılsın mı?",
        bodyEn: "AutoUpdater checks for new Ewog releases on startup and provides one-click updates. Are you sure you want to disable it?",
        bodyTr: "Otomatik Güncelleyici, yeni Ewog sürümlerini açılışta kontrol edip tek tıkla güncellemeni sağlar. Yine de kapatmak istediğine emin misin?"
    }
};

export const CORE_UI_PLUGIN_NAMES = Object.entries(PROTECTED_EWOG_PLUGINS)
    .filter(([, info]) => info.coreUi)
    .map(([name]) => name);

export function isProtectedEwogPlugin(pluginName: string): boolean {
    return Object.hasOwn(PROTECTED_EWOG_PLUGINS, pluginName);
}

/**
 * Prompts the user before disabling a core/protected Ewog plugin.
 * Calls `onProceed` immediately for non-protected plugins, or after explicit confirmation.
 */
export function confirmDisablePlugin(pluginName: string, onProceed: () => void): void {
    const info = PROTECTED_EWOG_PLUGINS[pluginName];
    if (!info) {
        onProceed();
        return;
    }

    Alerts.show({
        title: t(info.titleEn, info.titleTr),
        body: t(info.bodyEn, info.bodyTr),
        confirmText: t("Disable Anyway", "Yine de Kapat"),
        cancelText: t("Cancel", "Vazgeç"),
        confirmColor: "vc-danger-btn",
        onConfirm: onProceed
    });
}
