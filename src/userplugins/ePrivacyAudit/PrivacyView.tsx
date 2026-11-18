import { Button } from "@components/Button";
import { PaneHeader } from "@userplugins/eInbox/PaneHeader";
import { VIEW_META } from "@userplugins/eInbox/viewMeta";
import { classNameFactory } from "@utils/css";
import { Alerts, moment, showToast } from "@webpack/common";

import { type AuditApp, type Level, revokeApp, runAudit, SCOPE_NAMES, useAudit } from "./audit";

const cl = classNameFactory("vc-eprivacy-");

const LEVELS: Record<Level, { name: string; icon: string; }> = {
    risk: { name: "Risk", icon: "⛔" },
    warn: { name: "Uyarı", icon: "⚠️" },
    info: { name: "Bilgi", icon: "ℹ️" }
};

function confirmRevoke(app: AuditApp) {
    Alerts.show({
        title: `${app.name} erişimi kaldırılsın mı?`,
        body: "Uygulama hesabına artık erişemez. Tekrar kullanmak istersen yeniden izin vermen gerekir.",
        confirmText: "Erişimi kaldır",
        cancelText: "Vazgeç",
        onConfirm: () => revokeApp(app)
            .then(() => showToast({ text: `${app.name} erişimi kaldırıldı.`, variant: "success" }))
            .catch(() => showToast({ text: "Erişim kaldırılamadı. Ayarlar > Yetkili Uygulamalar bölümünden deneyebilirsin.", variant: "critical" }))
    });
}

function scoreClass(score: number) {
    return score >= 80 ? "good" : score >= 50 ? "mid" : "bad";
}

export default function PrivacyView() {
    const history = useAudit(s => s.history);
    const running = useAudit(s => s.running);
    const error = useAudit(s => s.error);
    const audit = history.at(-1);

    return (
        <div className={cl("page")}>
            <PaneHeader icon={VIEW_META.audit.icon} color={VIEW_META.audit.color} title={VIEW_META.audit.name} subtitle={audit ? `Son denetim ${moment(audit.time).format("D MMMM HH:mm")} · her gün kendiliğinden yapılır` : "Henüz denetim yapılmadı"}>
                <Button size="small" disabled={running} onClick={() => void runAudit().catch(() => showToast({ text: "Denetim yapılamadı. Ayrıntı sayfada.", variant: "critical" }))}>{running ? "Denetleniyor…" : "Şimdi denetle"}</Button>
            </PaneHeader>
            {error ? <div className={cl("error")}>Son denetim yapılamadı: {error}</div> : null}
            {audit
                ? (
                    <div className={cl("content")}>
                        <div className={cl("summary")}>
                            <div className={cl("score", scoreClass(audit.score))}>
                                <b>{audit.score}</b>
                                <span>/ 100</span>
                            </div>
                            <div className={cl("counts")}>
                                {(Object.keys(LEVELS) as Level[]).map(level => (
                                    <span key={level}>{LEVELS[level].icon} {audit.findings.filter(f => f.level === level).length} {LEVELS[level].name.toLocaleLowerCase("tr")}</span>
                                ))}
                                {audit.failed.length ? <span>Alınamayanlar: {audit.failed.join(", ")}</span> : null}
                            </div>
                        </div>

                        <div className={cl("card")}>
                            <div className={cl("card-title")}>Bulgular</div>
                            {audit.findings.length
                                ? audit.findings.map((f, i) => (
                                    <div key={i} className={cl("finding", f.level)}>
                                        <span className={cl("finding-icon")}>{LEVELS[f.level].icon}</span>
                                        <div>
                                            <b>{f.title}</b>
                                            <p>{f.detail}</p>
                                        </div>
                                    </div>
                                ))
                                : <div className={cl("empty")}>Her şey yolunda görünüyor.</div>}
                        </div>

                        <div className={cl("grid")}>
                            <div className={cl("card")}>
                                <div className={cl("card-title")}>Oturum açık cihazlar ({audit.sessions.length})</div>
                                {audit.sessions.map(s => (
                                    <div key={s.id} className={cl("row")}>
                                        <span className={cl("row-main")}>{s.os} · {s.platform}</span>
                                        <span className={cl("row-sub")}>{s.location}{s.lastUsed ? ` · ${moment(s.lastUsed).fromNow()}` : ""}</span>
                                    </div>
                                ))}
                            </div>
                            <div className={cl("card")}>
                                <div className={cl("card-title")}>Gizlilik ayarların</div>
                                {audit.settings.map(([label, value]) => (
                                    <div key={label} className={cl("row", "setting")}>
                                        <span className={cl("row-main")}>{label}</span>
                                        <span className={cl("row-sub")}>{value}</span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className={cl("card")}>
                            <div className={cl("card-title")}>Yetkili uygulamalar ({audit.apps.length})</div>
                            {audit.apps.length
                                ? audit.apps.map(app => (
                                    <div key={app.tokenId} className={cl("row", "app")}>
                                        <div className={cl("app-text")}>
                                            <span className={cl("row-main")}>{app.name}</span>
                                            <span className={cl("row-sub")}>{app.scopes.map(s => SCOPE_NAMES[s] ?? s).join(", ")}</span>
                                        </div>
                                        <Button variant="dangerSecondary" size="small" onClick={() => confirmRevoke(app)}>Erişimi kaldır</Button>
                                    </div>
                                ))
                                : <div className={cl("empty")}>Hesabına erişimi olan uygulama yok.</div>}
                        </div>

                        <div className={cl("card")}>
                            <div className={cl("card-title")}>Bağlı hesaplar ({audit.connections.length})</div>
                            {audit.connections.length
                                ? audit.connections.map(c => (
                                    <div key={`${c.type}-${c.name}`} className={cl("row", "setting")}>
                                        <span className={cl("row-main")}>{c.type}: {c.name}</span>
                                        <span className={cl("row-sub")}>{c.visible ? "Profilde görünüyor" : "Gizli"}{c.verified ? " · Doğrulanmış" : ""}</span>
                                    </div>
                                ))
                                : <div className={cl("empty")}>Bağlı hesap yok.</div>}
                        </div>

                        <div className={cl("card")}>
                            <div className={cl("card-title")}>Geçmiş</div>
                            <div className={cl("history")}>
                                {history.slice(-30).map(a => (
                                    <div key={a.time} className={cl("history-col")} title={`${moment(a.time).format("D MMMM")}: ${a.score}/100`}>
                                        <div className={cl("history-bar", scoreClass(a.score))} style={{ height: `${Math.max(a.score, 3)}%` }} />
                                        <span>{moment(a.time).format("D")}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )
                : <div className={cl("empty")}>{running ? "İlk denetim yapılıyor…" : "\"Şimdi denetle\" ile ilk denetimi başlatabilirsin."}</div>}
        </div>
    );
}
