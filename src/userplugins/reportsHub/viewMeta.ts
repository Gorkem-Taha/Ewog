export const VIEW_META = {
    daily: {
        plugin: "DailySummary",
        name: "Daily Summary",
        nameTr: "Günlük",
        icon: "📊",
        color: "#2ecc71",
        preview: "Today's summary and past days",
        previewTr: "Bugünün özeti ve geçmiş günler"
    },
    voiceLog: {
        plugin: "VoiceActivityLog",
        name: "Voice Log",
        nameTr: "Ses günlüğü",
        icon: "🎙",
        color: "#5865f2",
        preview: "Activity timeline per voice channel",
        previewTr: "Her ses kanalı için ayrı hareket sohbeti"
    },
    captures: {
        plugin: "ScreenRecorder",
        name: "Screenshots & Recordings",
        nameTr: "Ekran görüntüsü ve kayıt",
        icon: "🎬",
        color: "#e84393",
        preview: "Your saved screenshots and recordings",
        previewTr: "Aldığın ekran görüntüleri ve kayıtlar"
    },
    perf: {
        plugin: "PerformanceMonitor",
        name: "Performance & Plugins",
        nameTr: "Performans ve eklentiler",
        icon: "⚡",
        color: "#00b894",
        preview: "Plugin resource usage and settings hub",
        previewTr: "Eklenti kaynak tüketimi ve ayar merkezi"
    },
    files: {
        plugin: "MetadataGuard",
        name: "Sent Files",
        nameTr: "Gönderilen dosyalar",
        icon: "📁",
        color: "#e67e22",
        preview: "Archive of files you have sent",
        previewTr: "Kime ne gönderdiğinin arşivi"
    }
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
