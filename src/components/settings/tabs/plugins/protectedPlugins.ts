import { Alerts } from "@webpack/common";

export interface ProtectedPluginInfo {
    title: string;
    body: string;
    coreUi?: boolean;
}

export const PROTECTED_EWOG_PLUGINS: Record<string, ProtectedPluginInfo> = {
    EDock: {
        title: "EDock kapatılsın mı?",
        body: "EDock, alt sunucu çubuğunu, klasörleri ve geniş sol alt profil düzenini yönetir. Kapatırsan Ewog'un arayüz yerleşimi bozulabilir veya standart Discord görünümüne döner. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    EDmUi: {
        title: "EDmUi kapatılsın mı?",
        body: "EDmUi, yenilenmiş DM kenar çubuğunu, favorileri ve arama/filtreleri yönetir. Kapatırsan DM listesi varsayılan Discord görünümüne döner. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    EInbox: {
        title: "EInbox (Ewog Raporları) kapatılsın mı?",
        body: "EInbox, tüm Ewog Raporları merkezini barındırır. Ses günlüğü, performans ekranı, rol değişimleri ve bildirim raporları bu eklentiye bağlıdır. Yine de kapatmak istediğine emin misin?",
        coreUi: true
    },
    ELock: {
        title: "ELock (Gizlilik Kilidi) kapatılsın mı?",
        body: "ELock, PIN kilidini ve gizlediğin sunucu, DM ve kişileri korur. Kapatırsan gizlediğin öğeler görünür hâle gelebilir. Yine de kapatmak istediğine emin misin?"
    },
    EGuncelleme: {
        title: "EGuncelleme kapatılsın mı?",
        body: "EGuncelleme, yeni Ewog sürümlerini otomatik kontrol edip tek tıkla güncellemeni sağlar. Kapatırsan yeni güncellemelerden otomatik haberdar olmazsın. Yine de kapatmak istediğine emin misin?"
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
        title: info.title,
        body: info.body,
        confirmText: "Yine de Kapat",
        cancelText: "Vazgeç",
        confirmColor: "vc-danger-btn",
        onConfirm: onProceed
    });
}
