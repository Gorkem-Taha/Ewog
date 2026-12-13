import { t } from "@api/EwogI18n";
import { definePluginSettings } from "@api/Settings";
import { isProtocolText } from "@userplugins/endToEndEncryption/crypto";
import { OptionType } from "@utils/types";
import { Alerts } from "@webpack/common";

import { findSensitive } from "./detect";

export const settings = definePluginSettings({
    contacts: {
        type: OptionType.BOOLEAN,
        description: "Also warn about phone numbers and email addresses.",
        default: true
    },
    edits: {
        type: OptionType.BOOLEAN,
        description: "Also scan messages when editing them.",
        default: true
    }
});

export function confirmSensitive(content: string) {
    const hits = isProtocolText(content) ? [] : findSensitive(content, settings.store.contacts);
    if (!hits.length) return Promise.resolve(true);

    return new Promise<boolean>(resolve => Alerts.show({
        title: hits.some(h => h.critical)
            ? t("This message contains sensitive data", "Bu mesajda hassas bilgi var")
            : t("This message contains personal info", "Bu mesajda kişisel bilgi var"),
        body: (
            <div className="vc-esensitive-confirm">
                <p>{t("Review before sending:", "Göndermeden önce bir bak:")}</p>
                <ul>{hits.map((h, i) => <li key={i}><b>{h.label}</b>: {h.sample}</li>)}</ul>
                <p>{t("Are you sure you are sending this to the right person and channel?", "Doğru kişiye ve doğru kanala gönderdiğinden emin misin?")}</p>
            </div>
        ),
        confirmText: t("Send anyway", "Yine de gönder"),
        cancelText: t("Cancel", "Vazgeç"),
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false)
    }));
}
