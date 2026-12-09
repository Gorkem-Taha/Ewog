export const VIEW_META = {
    daily: { plugin: "EDaily", name: "Günlük", icon: "📊", color: "#2ecc71", preview: "Bugünün özeti ve geçmiş günler" },
    voiceLog: { plugin: "ESesGunlugu", name: "Ses günlüğü", icon: "🎙", color: "#5865f2", preview: "Her ses kanalı için ayrı hareket sohbeti" },
    captures: { plugin: "ESesKayit", name: "Ekran görüntüsü ve kayıt", icon: "🎬", color: "#e84393", preview: "Aldığın ekran görüntüleri ve kayıtlar" },
    perf: { plugin: "EPerformans", name: "Performans ve eklentiler", icon: "⚡", color: "#00b894", preview: "Eklenti kaynak tüketimi ve ayar merkezi" },
    files: { plugin: "EMetadata", name: "Gönderilen dosyalar", icon: "📁", color: "#e67e22", preview: "Kime ne gönderdiğinin arşivi" }
};

let pendingInboxView: string | null = null;

export function requestInboxView(view: string) {
    pendingInboxView = view;
    window.dispatchEvent(new CustomEvent("ewog:einbox-select", { detail: { view } }));
}

export function consumePendingInboxView(): string | null {
    const next = pendingInboxView;
    pendingInboxView = null;
    return next;
}
