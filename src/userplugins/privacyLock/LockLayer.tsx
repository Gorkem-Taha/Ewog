import { t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import { useEffect, useRef, useState } from "@webpack/common";

import { unlock } from "./actions";
import { blockedSeconds, verifyPin } from "./pin";
import { useLock } from "./state";

const cl = classNameFactory("vc-elock-");

export const LOCK_PATHS = {
    open: "M17 8h-1V6a4 4 0 0 0-7.9-.9l1.95.45A2 2 0 0 1 14 6v2H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Zm-5 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z",
    closed: "M17 8h-1V6a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Zm-7-2a2 2 0 0 1 4 0v2h-4V6Zm2 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z"
};

export function LockIcon({ open = false, size = 20 }: { open?: boolean; size?: number; }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
            <path d={open ? LOCK_PATHS.open : LOCK_PATHS.closed} />
        </svg>
    );
}

interface PinFormProps {
    submitText: string;
    onSuccess(): void;
    onCancel?(): void;
    onFail?(): void;
}

function PinForm({ submitText, onSuccess, onCancel, onFail }: PinFormProps) {
    const lang = useEwogLanguage();
    const [pin, setPin] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        const keepFocus = () => setTimeout(() => input.isConnected && input.focus());
        input.addEventListener("blur", keepFocus);
        return () => input.removeEventListener("blur", keepFocus);
    }, []);

    useEffect(() => {
        if (!onCancel) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") onCancel();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onCancel]);

    const submit = async () => {
        if (!pin || busy) return;
        setBusy(true);
        const ok = await verifyPin(pin);
        setBusy(false);
        setPin("");
        if (ok) return onSuccess();
        onFail?.();
        const wait = blockedSeconds();
        setError(wait
            ? t(`Too many failed attempts. Try again in ${wait} seconds.`, `Çok fazla yanlış deneme. ${wait} saniye sonra tekrar dene.`, lang)
            : t("Incorrect PIN.", "PIN yanlış.", lang));
    };

    return (
        <form className={cl("form")} onSubmit={e => { e.preventDefault(); void submit(); }}>
            <input
                ref={inputRef}
                className={cl("input")}
                type="password"
                autoComplete="off"
                value={pin}
                onChange={e => { setPin(e.currentTarget.value); if (error) setError(""); }}
                placeholder={t("Enter your PIN", "PIN kodunu gir", lang)}
                maxLength={32}
            />
            {error ? <div className={cl("error")} role="alert">{error}</div> : null}
            <div className={cl("buttons")}>
                {onCancel ? <Button variant="secondary" type="button" onClick={onCancel}>{t("Cancel", "Vazgeç", lang)}</Button> : null}
                <Button type="submit" disabled={!pin || busy}>{submitText}</Button>
            </div>
        </form>
    );
}

function LockScreen() {
    const lang = useEwogLanguage();
    const [shaking, setShaking] = useState(false);
    const triggerShake = () => {
        setShaking(false);
        requestAnimationFrame(() => setShaking(true));
    };

    return (
        <div className={cl("screen")}>
            <div className={cl("card", { shake: shaking })} onAnimationEnd={() => setShaking(false)}>
                <div className={cl("badge")}><LockIcon size={34} /></div>
                <div className={cl("title")}>{t("Ewog is locked", "Ewog kilitli", lang)}</div>
                <div className={cl("subtitle")}>{t("Enter your PIN to continue.", "Devam etmek için PIN kodunu gir.", lang)}</div>
                <PinForm submitText={t("Unlock", "Kilidi aç", lang)} onSuccess={unlock} onFail={triggerShake} />
                <div className={cl("hint")}>{t(
                    "If you forgot your PIN, close Ewog and disable PrivacyLock in your settings file.",
                    "PIN'ini unuttuysan Ewog'u kapatıp ayar dosyasından PrivacyLock'u devre dışı bırakabilirsin.",
                    lang
                )}</div>
            </div>
        </div>
    );
}

function PromptScreen() {
    const lang = useEwogLanguage();
    const prompt = useLock(s => s.prompt);
    const [shaking, setShaking] = useState(false);
    if (!prompt) return null;

    const finish = (ok: boolean) => {
        useLock.setState({ prompt: undefined });
        prompt.resolve(ok);
    };

    const triggerShake = () => {
        setShaking(false);
        requestAnimationFrame(() => setShaking(true));
    };

    return (
        <div className={cl("screen", "dim")} onClick={e => e.target === e.currentTarget && finish(false)}>
            <div className={cl("card", { shake: shaking })} onAnimationEnd={() => setShaking(false)}>
                <div className={cl("badge")}><LockIcon size={28} /></div>
                <div className={cl("title")}>{prompt.title}</div>
                <div className={cl("subtitle")}>{prompt.body}</div>
                <PinForm submitText={t("Confirm", "Onayla", lang)} onSuccess={() => finish(true)} onCancel={() => finish(false)} onFail={triggerShake} />
            </div>
        </div>
    );
}

export const LockLayer = ErrorBoundary.wrap(() => {
    const locked = useLock(s => s.locked && s.hasPin);
    return locked ? <LockScreen /> : <PromptScreen />;
}, { noop: true });
