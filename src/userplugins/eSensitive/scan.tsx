import { definePluginSettings } from "@api/Settings";
import { isProtocolText } from "@userplugins/eEncrypt/crypto";
import { OptionType } from "@utils/types";
import { Alerts } from "@webpack/common";

import { findSensitive } from "./detect";

export const settings = definePluginSettings({
    contacts: {
        type: OptionType.BOOLEAN,
        description: "Telefon numarası ve e-posta adresi için de sor.",
        default: true
    },
    edits: {
        type: OptionType.BOOLEAN,
        description: "Düzenlenen mesajları da kontrol et.",
        default: true
    }
});

export function confirmSensitive(content: string) {
    const hits = isProtocolText(content) ? [] : findSensitive(content, settings.store.contacts);
    if (!hits.length) return Promise.resolve(true);

    return new Promise<boolean>(resolve => Alerts.show({
        title: hits.some(h => h.critical) ? "Bu mesajda hassas bilgi var" : "Bu mesajda kişisel bilgi var",
        body: (
            <div className="vc-esensitive-confirm">
                <p>Göndermeden önce bir bak:</p>
                <ul>{hits.map((h, i) => <li key={i}><b>{h.label}</b>: {h.sample}</li>)}</ul>
                <p>Doğru kişiye ve doğru kanala gönderdiğinden emin misin?</p>
            </div>
        ),
        confirmText: "Yine de gönder",
        cancelText: "Vazgeç",
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false)
    }));
}
