import { type EwogLanguage, t, useEwogLanguage } from "@api/EwogI18n";
import { Button } from "@components/Button";
import ErrorBoundary from "@components/ErrorBoundary";
import { Switch } from "@components/Switch";
import { PaneHeader } from "@userplugins/reportsHub/PaneHeader";
import { type PaletteId, PALETTES } from "@userplugins/themePalette";
import { useWatchedUserIds } from "@userplugins/watchlistAlerts";
import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import {
    moment,
    React,
    showToast,
    TextInput,
    useEffect,
    useState
} from "@webpack/common";
import type { FormEvent } from "react";

import {
    ACTION_KINDS,
    ACTION_META,
    type ActionConfig,
    type ActionKind,
    addRuleFromTemplate,
    type AutomationRule,
    clearRecentRuns,
    createDefaultAction,
    createDefaultTrigger,
    deleteRule,
    formatActionLabel,
    formatTriggerLabel,
    isValidTimeString,
    loadRules,
    MAX_ACTIONS_PER_RULE,
    ONLINE_STATUSES,
    type OnlineStatus,
    saveRule,
    STARTER_TEMPLATES,
    type StarterTemplate,
    STATUS_LABELS,
    testRunRule,
    toggleRule,
    TRIGGER_KINDS,
    TRIGGER_META,
    type TriggerConfig,
    type TriggerKind,
    useAutomations
} from "./store";

const cl = classNameFactory("vc-eautomations-");
const SNOWFLAKE_RE = /^\d{15,22}$/;

interface DraftAction {
    key: string;
    action: ActionConfig;
}

interface RuleDraft {
    editingId: string | null;
    name: string;
    enabled: boolean;
    trigger: TriggerConfig;
    actions: DraftAction[];
    runCount: number;
    lastRunAt: number | null;
}

function createBlankDraft(): RuleDraft {
    return {
        editingId: null,
        name: "",
        enabled: true,
        trigger: createDefaultTrigger("game_start"),
        actions: [{ key: crypto.randomUUID(), action: createDefaultAction("set_reports_notify") }],
        runCount: 0,
        lastRunAt: null
    };
}

function createDraftFromRule(rule: AutomationRule): RuleDraft {
    return {
        editingId: rule.id,
        name: rule.name,
        enabled: rule.enabled,
        trigger: { ...rule.trigger },
        actions: rule.actions.map(action => ({
            key: crypto.randomUUID(),
            action: { ...action }
        })),
        runCount: rule.runCount,
        lastRunAt: rule.lastRunAt
    };
}

function isTriggerKind(value: string): value is TriggerKind {
    return (TRIGGER_KINDS as readonly string[]).includes(value);
}

function isActionKind(value: string): value is ActionKind {
    return (ACTION_KINDS as readonly string[]).includes(value);
}

function isOnlineStatus(value: string): value is OnlineStatus {
    return (ONLINE_STATUSES as readonly string[]).includes(value);
}

function isPaletteId(value: string): value is PaletteId {
    return PALETTES.some(p => p.id === value);
}

function formatRunTimestamp(timestamp: number | null, lang: EwogLanguage): string {
    if (timestamp === null) return t("Never run", "Henüz çalışmadı", lang);
    const m = moment(timestamp);
    return m.isSame(moment(), "day")
        ? t(`Today ${m.format("HH:mm")}`, `Bugün ${m.format("HH:mm")}`, lang)
        : m.format("DD.MM.YYYY HH:mm");
}

function validateDraft(draft: RuleDraft, lang: EwogLanguage): string | null {
    if (!draft.name.trim()) {
        return t("Please enter a rule name.", "Lütfen bir kural adı gir.", lang);
    }

    if (draft.trigger.kind === "schedule_time" && !isValidTimeString(draft.trigger.time)) {
        return t("Please enter a valid 24-hour time (HH:MM).", "Geçerli bir 24 saat formatı gir (SS:DD).", lang);
    }

    if (draft.trigger.kind === "watchlist_voice") {
        const uid = draft.trigger.targetUserId?.trim() ?? "";
        if (uid && !SNOWFLAKE_RE.test(uid)) {
            return t("Target User ID must be a numeric Discord ID (or left blank for any watched user).", "Hedef Kullanıcı ID'si sayısal bir Discord ID'si olmalı (veya herhangi bir izlenen kişi için boş bırakılmalı).", lang);
        }
    }

    if (draft.actions.length === 0) {
        return t("Add at least one action.", "En az bir eylem ekle.", lang);
    }

    for (const item of draft.actions) {
        if (item.action.kind === "show_toast" && !item.action.message.trim()) {
            return t("Toast action needs a message.", "Kısa bildirim eylemi için bir mesaj yaz.", lang);
        }
        if (item.action.kind === "log_report" && !item.action.title.trim() && !item.action.message.trim()) {
            return t("Report action needs a title or message.", "Rapor eylemi için başlık veya mesaj yaz.", lang);
        }
    }

    return null;
}

interface ActionEditorRowProps {
    item: DraftAction;
    index: number;
    canRemove: boolean;
    lang: EwogLanguage;
    onChange: (next: ActionConfig) => void;
    onRemove: () => void;
}

function ActionEditorRow({ item, index, canRemove, lang, onChange, onRemove }: ActionEditorRowProps) {
    const { action } = item;

    return (
        <div className={cl("action-row")}>
            <span className={cl("action-index")}>{index + 1}</span>

            <select
                className={cl("select")}
                aria-label={t("Action type", "Eylem türü", lang)}
                value={action.kind}
                onChange={e => {
                    const nextKind = e.currentTarget.value;
                    if (isActionKind(nextKind)) {
                        onChange(createDefaultAction(nextKind));
                    }
                }}
            >
                {ACTION_KINDS.map(kind => {
                    const meta = ACTION_META[kind];
                    return (
                        <option key={kind} value={kind}>
                            {meta.icon} {t(meta.labelEn, meta.labelTr, lang)}
                        </option>
                    );
                })}
            </select>

            <div className={cl("action-params")}>
                {action.kind === "set_lite_mode" || action.kind === "set_reports_notify" ? (
                    <select
                        className={cl("select")}
                        aria-label={t("Toggle state", "Açık/kapalı durumu", lang)}
                        value={action.value}
                        onChange={e => {
                            const val = e.currentTarget.value === "off" ? "off" : "on";
                            onChange({ kind: action.kind, value: val });
                        }}
                    >
                        <option value="on">{t("Turn On", "Aç", lang)}</option>
                        <option value="off">{t("Turn Off", "Kapat", lang)}</option>
                    </select>
                ) : null}

                {action.kind === "set_discord_status" ? (
                    <select
                        className={cl("select")}
                        aria-label={t("Discord status", "Discord durumu", lang)}
                        value={action.value}
                        onChange={e => {
                            const val = e.currentTarget.value;
                            if (isOnlineStatus(val)) {
                                onChange({ kind: "set_discord_status", value: val });
                            }
                        }}
                    >
                        {ONLINE_STATUSES.map(st => {
                            const meta = STATUS_LABELS[st];
                            return (
                                <option key={st} value={st}>
                                    {meta.icon} {t(meta.en, meta.tr, lang)}
                                </option>
                            );
                        })}
                    </select>
                ) : null}

                {action.kind === "set_custom_status" ? (
                    <div className={cl("inline-pair")}>
                        <TextInput
                            className={cl("emoji-input")}
                            value={action.emoji ?? ""}
                            onChange={emoji => onChange({ ...action, emoji })}
                            maxLength={16}
                            placeholder="🎮"
                        />
                        <TextInput
                            className={cl("grow-input")}
                            value={action.text}
                            onChange={text => onChange({ ...action, text })}
                            maxLength={128}
                            placeholder={t("Status text (leave empty to clear)", "Durum metni (temizlemek için boş bırak)", lang)}
                        />
                    </div>
                ) : null}

                {action.kind === "set_theme_palette" ? (
                    <select
                        className={cl("select")}
                        aria-label={t("Theme palette", "Tema paleti", lang)}
                        value={action.paletteId}
                        onChange={e => {
                            const val = e.currentTarget.value;
                            if (isPaletteId(val)) {
                                onChange({ kind: "set_theme_palette", paletteId: val });
                            }
                        }}
                    >
                        {PALETTES.map(palette => (
                            <option key={palette.id} value={palette.id}>
                                {t(palette.name, palette.nameTr, lang)}
                            </option>
                        ))}
                    </select>
                ) : null}

                {action.kind === "show_toast" ? (
                    <TextInput
                        className={cl("grow-input")}
                        value={action.message}
                        onChange={message => onChange({ kind: "show_toast", message })}
                        maxLength={180}
                        placeholder={t("Toast message text...", "Kısa bildirim metni...", lang)}
                    />
                ) : null}

                {action.kind === "log_report" ? (
                    <div className={cl("inline-pair")}>
                        <TextInput
                            className={cl("title-input")}
                            value={action.title}
                            onChange={title => onChange({ ...action, title })}
                            maxLength={80}
                            placeholder={t("Report title", "Rapor başlığı", lang)}
                        />
                        <TextInput
                            className={cl("grow-input")}
                            value={action.message}
                            onChange={message => onChange({ ...action, message })}
                            maxLength={300}
                            placeholder={t("Report message...", "Rapor açıklaması...", lang)}
                        />
                    </div>
                ) : null}
            </div>

            {canRemove ? (
                <Button
                    type="button"
                    size="small"
                    variant="dangerSecondary"
                    onClick={onRemove}
                >
                    {t("Remove", "Sil", lang)}
                </Button>
            ) : null}
        </div>
    );
}

function AutomationsViewInner() {
    const lang = useEwogLanguage();
    const rules = useAutomations(s => s.rules);
    const recentRuns = useAutomations(s => s.recentRuns);
    const loaded = useAutomations(s => s.loaded);
    const watchedUserIds = useWatchedUserIds();

    const [editorOpen, setEditorOpen] = useState(false);
    const [draft, setDraft] = useState<RuleDraft>(createBlankDraft);
    const [testingRuleId, setTestingRuleId] = useState<string | null>(null);

    useEffect(() => {
        if (!loaded) void loadRules();
    }, [loaded]);

    const activeCount = rules.filter(r => r.enabled).length;
    const subtitle = t(
        `${activeCount} active · ${rules.length} total rules`,
        `${activeCount} aktif · toplam ${rules.length} kural`,
        lang
    );

    const openNewRuleEditor = () => {
        setDraft(createBlankDraft());
        setEditorOpen(true);
    };

    const openEditRule = (rule: AutomationRule) => {
        setDraft(createDraftFromRule(rule));
        setEditorOpen(true);
    };

    const closeEditor = () => {
        setEditorOpen(false);
        setDraft(createBlankDraft());
    };

    const handleAddTemplate = async (template: StarterTemplate) => {
        const added = await addRuleFromTemplate(template, lang);
        showToast({
            text: t(`Added automation: ${added.name}`, `Otomasyon eklendi: ${added.name}`, lang),
            variant: "success"
        });
    };

    const handleToggleRule = async (rule: AutomationRule, enabled: boolean) => {
        await toggleRule(rule.id, enabled);
    };

    const handleDeleteRule = async (rule: AutomationRule) => {
        await deleteRule(rule.id);
        if (draft.editingId === rule.id) {
            closeEditor();
        }
        showToast({
            text: t(`Deleted rule: ${rule.name}`, `Kural silindi: ${rule.name}`, lang),
            variant: "default"
        });
    };

    const handleTestRun = async (rule: AutomationRule) => {
        if (testingRuleId !== null) return;
        setTestingRuleId(rule.id);
        try {
            const ok = await testRunRule(rule, lang);
            showToast({
                text: ok
                    ? t(`Test ran "${rule.name}" successfully.`, `"${rule.name}" testi başarıyla çalıştı.`, lang)
                    : t(`Test run failed for "${rule.name}".`, `"${rule.name}" test çalıştırması başarısız oldu.`, lang),
                variant: ok ? "success" : "critical"
            });
        } finally {
            setTestingRuleId(null);
        }
    };

    const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const validationError = validateDraft(draft, lang);
        if (validationError) {
            showToast({ text: validationError, variant: "critical" });
            return;
        }

        const cleanedTrigger: TriggerConfig = draft.trigger.kind === "game_start"
            ? { kind: "game_start", gameFilter: draft.trigger.gameFilter?.trim() ?? "" }
            : draft.trigger.kind === "watchlist_voice"
                ? { kind: "watchlist_voice", targetUserId: draft.trigger.targetUserId?.trim() ?? "" }
                : draft.trigger;

        const saved: AutomationRule = {
            id: draft.editingId ?? crypto.randomUUID(),
            name: draft.name.trim(),
            enabled: draft.enabled,
            trigger: cleanedTrigger,
            actions: draft.actions.map(item => item.action),
            runCount: draft.runCount,
            lastRunAt: draft.lastRunAt
        };

        await saveRule(saved);
        showToast({
            text: draft.editingId
                ? t(`Updated rule: ${saved.name}`, `Kural güncellendi: ${saved.name}`, lang)
                : t(`Created rule: ${saved.name}`, `Kural oluşturuldu: ${saved.name}`, lang),
            variant: "success"
        });
        closeEditor();
    };

    return (
        <div className={cl("page")}>
            <PaneHeader
                icon="⚙️"
                color="#ec4899"
                title={t("Automations", "Otomasyonlar", lang)}
                subtitle={subtitle}
            >
                <Button size="small" variant="primary" onClick={openNewRuleEditor}>
                    {t("+ New Rule", "+ Yeni Kural", lang)}
                </Button>
            </PaneHeader>

            <div className={cl("content")}>
                <section className={cl("section")}>
                    <div className={cl("section-head")}>
                        <h3 className={cl("section-title")}>
                            {t("Starter Templates", "Hazır Şablonlar", lang)}
                        </h3>
                        <span className={cl("section-hint")}>
                            {t("Add a prebuilt automation in one click and customize it anytime.", "Tek tıkla hazır otomasyon ekle ve dilediğin zaman özelleştir.", lang)}
                        </span>
                    </div>

                    <div className={cl("templates-grid")}>
                        {STARTER_TEMPLATES.map(template => {
                            const title = t(template.nameEn, template.nameTr, lang);
                            const desc = t(template.descriptionEn, template.descriptionTr, lang);
                            const templateActions = lang === "tr" && template.actionsTr ? template.actionsTr : template.actions;
                            const alreadyAdded = rules.some(
                                r => r.name === template.nameEn || r.name === template.nameTr
                            );

                            return (
                                <div key={template.id} className={cl("template-card")}>
                                    <div className={cl("template-top")}>
                                        <span className={cl("template-icon")} aria-hidden="true">{template.icon}</span>
                                        <div className={cl("template-copy")}>
                                            <strong className={cl("template-name")}>{title}</strong>
                                            <p className={cl("template-desc")}>{desc}</p>
                                        </div>
                                    </div>

                                    <div className={cl("pill-chain", "compact-chain")}>
                                        <span className={cl("pill", "pill-trigger")}>
                                            {formatTriggerLabel(template.trigger, lang)}
                                        </span>
                                        <span className={cl("chain-arrow")} aria-hidden="true">→</span>
                                        {templateActions.map((act, idx) => (
                                            <span key={`${template.id}-${act.kind}-${idx}`} className={cl("pill", "pill-action")}>
                                                {formatActionLabel(act, lang)}
                                            </span>
                                        ))}
                                    </div>

                                    <div className={cl("template-footer")}>
                                        {alreadyAdded ? (
                                            <span className={cl("added-badge")}>
                                                {t("In your rules", "Kurallarında mevcut", lang)}
                                            </span>
                                        ) : <span />}
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => void handleAddTemplate(template)}
                                        >
                                            {t("+ Add Template", "+ Şablonu Ekle", lang)}
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>

                {editorOpen ? (
                    <section className={cl("editor-card")}>
                        <form onSubmit={e => void handleSubmit(e)}>
                            <div className={cl("editor-header")}>
                                <h3 className={cl("editor-title")}>
                                    {draft.editingId
                                        ? t("Edit Automation Rule", "Otomasyon Kuralını Düzenle", lang)
                                        : t("Create Automation Rule", "Yeni Otomasyon Kuralı", lang)}
                                </h3>
                                <Button type="button" size="small" variant="secondary" onClick={closeEditor}>
                                    {t("Close", "Kapat", lang)}
                                </Button>
                            </div>

                            <div className={cl("field-group")}>
                                <label className={cl("field-label")}>
                                    {t("Rule Name", "Kural Adı", lang)}
                                </label>
                                <TextInput
                                    value={draft.name}
                                    onChange={name => setDraft(prev => ({ ...prev, name }))}
                                    maxLength={80}
                                    placeholder={t("e.g. Valorant Focus Combo", "örn. Valorant Odak Kombosu", lang)}
                                />
                            </div>

                            <div className={cl("builder-block")}>
                                <div className={cl("block-badge", "badge-if")}>
                                    {t("IF · TRIGGER", "EĞER · TETİKLEYİCİ", lang)}
                                </div>

                                <div className={cl("trigger-row")}>
                                    <select
                                        className={cl("select")}
                                        aria-label={t("Trigger event", "Tetikleyici olay", lang)}
                                        value={draft.trigger.kind}
                                        onChange={e => {
                                            const nextKind = e.currentTarget.value;
                                            if (isTriggerKind(nextKind)) {
                                                setDraft(prev => ({
                                                    ...prev,
                                                    trigger: createDefaultTrigger(nextKind)
                                                }));
                                            }
                                        }}
                                    >
                                        {TRIGGER_KINDS.map(kind => {
                                            const meta = TRIGGER_META[kind];
                                            return (
                                                <option key={kind} value={kind}>
                                                    {meta.icon} {t(meta.labelEn, meta.labelTr, lang)}
                                                </option>
                                            );
                                        })}
                                    </select>

                                    {draft.trigger.kind === "game_start" ? (
                                        <TextInput
                                            className={cl("grow-input")}
                                            value={draft.trigger.gameFilter ?? ""}
                                            onChange={gameFilter => setDraft(prev => ({
                                                ...prev,
                                                trigger: { kind: "game_start", gameFilter }
                                            }))}
                                            maxLength={80}
                                            placeholder={t("Optional game filter (e.g. Valorant; empty = any game)", "İsteğe bağlı oyun filtresi (örn. Valorant; boş = her oyun)", lang)}
                                        />
                                    ) : null}

                                    {draft.trigger.kind === "watchlist_voice" ? (
                                        <TextInput
                                            className={cl("grow-input")}
                                            value={draft.trigger.targetUserId ?? ""}
                                            onChange={targetUserId => setDraft(prev => ({
                                                ...prev,
                                                trigger: { kind: "watchlist_voice", targetUserId }
                                            }))}
                                            maxLength={24}
                                            placeholder={t(
                                                `Optional User ID (empty = any of ${watchedUserIds.length} watched users)`,
                                                `İsteğe bağlı Kullanıcı ID (boş = izlenen ${watchedUserIds.length} kişiden biri)`,
                                                lang
                                            )}
                                        />
                                    ) : null}

                                    {draft.trigger.kind === "schedule_time" ? (
                                        <input
                                            type="time"
                                            className={cl("time-input")}
                                            aria-label={t("Scheduled time", "Zamanlama saati", lang)}
                                            value={draft.trigger.time}
                                            onChange={e => {
                                                const time = e.currentTarget.value;
                                                setDraft(prev => ({
                                                    ...prev,
                                                    trigger: { kind: "schedule_time", time }
                                                }));
                                            }}
                                        />
                                    ) : null}
                                </div>
                            </div>

                            <div className={cl("builder-block")}>
                                <div className={cl("block-head")}>
                                    <div className={cl("block-badge", "badge-then")}>
                                        {t(`THEN · ACTIONS (${draft.actions.length}/${MAX_ACTIONS_PER_RULE})`, `SONRA · EYLEMLER (${draft.actions.length}/${MAX_ACTIONS_PER_RULE})`, lang)}
                                    </div>
                                    {draft.actions.length < MAX_ACTIONS_PER_RULE ? (
                                        <Button
                                            type="button"
                                            size="small"
                                            variant="secondary"
                                            onClick={() => setDraft(prev => ({
                                                ...prev,
                                                actions: [
                                                    ...prev.actions,
                                                    { key: crypto.randomUUID(), action: createDefaultAction("show_toast") }
                                                ]
                                            }))}
                                        >
                                            {t("+ Add Action", "+ Eylem Ekle", lang)}
                                        </Button>
                                    ) : null}
                                </div>

                                <div className={cl("actions-stack")}>
                                    {draft.actions.map((item, idx) => (
                                        <ActionEditorRow
                                            key={item.key}
                                            item={item}
                                            index={idx}
                                            canRemove={draft.actions.length > 1}
                                            lang={lang}
                                            onChange={nextAction => setDraft(prev => ({
                                                ...prev,
                                                actions: prev.actions.map(entry =>
                                                    entry.key === item.key ? { ...entry, action: nextAction } : entry
                                                )
                                            }))}
                                            onRemove={() => setDraft(prev => ({
                                                ...prev,
                                                actions: prev.actions.filter(entry => entry.key !== item.key)
                                            }))}
                                        />
                                    ))}
                                </div>
                            </div>

                            <div className={cl("editor-footer")}>
                                <Button type="button" size="small" variant="secondary" onClick={closeEditor}>
                                    {t("Cancel", "İptal", lang)}
                                </Button>
                                <Button type="submit" size="small" variant="primary">
                                    {draft.editingId
                                        ? t("Save Changes", "Değişiklikleri Kaydet", lang)
                                        : t("Create Rule", "Kuralı Oluştur", lang)}
                                </Button>
                            </div>
                        </form>
                    </section>
                ) : null}

                <section className={cl("section")}>
                    <div className={cl("section-head")}>
                        <h3 className={cl("section-title")}>
                            {t(`Your Rules (${rules.length})`, `Kuralların (${rules.length})`, lang)}
                        </h3>
                        <span className={cl("section-hint")}>
                            {t("All rules run locally on state changes with zero spam.", "Tüm kurallar durum değişimlerinde yerel olarak ve tekrar üretmeden çalışır.", lang)}
                        </span>
                    </div>

                    {rules.length === 0 ? (
                        <div className={cl("empty-card")}>
                            <strong>{t("No automation rules yet.", "Henüz otomasyon kuralın yok.", lang)}</strong>
                            <p>
                                {t(
                                    "Pick a starter template above or create a custom If-This-Then-That rule.",
                                    "Yukarıdaki hazır şablonlardan birini ekle veya kendi Eğer-Bu-Olsa-Bunu-Yap kuralını oluştur.",
                                    lang
                                )}
                            </p>
                            <Button size="small" variant="primary" onClick={openNewRuleEditor}>
                                {t("+ Create First Rule", "+ İlk Kuralı Oluştur", lang)}
                            </Button>
                        </div>
                    ) : (
                        <div className={cl("rules-list")}>
                            {rules.map(rule => (
                                <article
                                    key={rule.id}
                                    className={classes(cl("rule-card"), !rule.enabled && cl("rule-disabled"))}
                                >
                                    <div className={cl("rule-top")}>
                                        <div className={cl("rule-identity")}>
                                            <Switch
                                                checked={rule.enabled}
                                                onChange={checked => void handleToggleRule(rule, checked)}
                                                aria-labelledby={`eauto-rule-${rule.id}`}
                                            />
                                            <strong id={`eauto-rule-${rule.id}`} className={cl("rule-name")}>
                                                {rule.name}
                                            </strong>
                                            <span className={classes(cl("status-tag"), rule.enabled ? cl("status-on") : cl("status-off"))}>
                                                {rule.enabled ? t("Active", "Aktif", lang) : t("Paused", "Duraklatıldı", lang)}
                                            </span>
                                        </div>

                                        <div className={cl("rule-buttons")}>
                                            <Button
                                                size="small"
                                                variant="secondary"
                                                disabled={testingRuleId === rule.id}
                                                onClick={() => void handleTestRun(rule)}
                                            >
                                                {testingRuleId === rule.id
                                                    ? t("Running...", "Çalışıyor...", lang)
                                                    : t("Test Run", "Test Et", lang)}
                                            </Button>
                                            <Button
                                                size="small"
                                                variant="secondary"
                                                onClick={() => openEditRule(rule)}
                                            >
                                                {t("Edit", "Düzenle", lang)}
                                            </Button>
                                            <Button
                                                size="small"
                                                variant="dangerSecondary"
                                                onClick={() => void handleDeleteRule(rule)}
                                            >
                                                {t("Delete", "Sil", lang)}
                                            </Button>
                                        </div>
                                    </div>

                                    <div className={cl("pill-chain")}>
                                        <span className={cl("pill", "pill-trigger")}>
                                            {formatTriggerLabel(rule.trigger, lang)}
                                        </span>
                                        <span className={cl("chain-arrow")} aria-hidden="true">→</span>
                                        {rule.actions.map((action, idx) => (
                                            <span key={`${rule.id}-${action.kind}-${idx}`} className={cl("pill", "pill-action")}>
                                                {formatActionLabel(action, lang)}
                                            </span>
                                        ))}
                                    </div>

                                    <div className={cl("rule-meta")}>
                                        <span>
                                            {rule.runCount === 0
                                                ? t("0 runs", "0 çalışma", lang)
                                                : t(
                                                    `Ran ${rule.runCount} ${rule.runCount === 1 ? "time" : "times"}`,
                                                    `${rule.runCount} kez çalıştı`,
                                                    lang
                                                )}
                                        </span>
                                        <span className={cl("meta-dot")} aria-hidden="true">·</span>
                                        <span>
                                            {t("Last run:", "Son çalışma:", lang)} {formatRunTimestamp(rule.lastRunAt, lang)}
                                        </span>
                                    </div>
                                </article>
                            ))}
                        </div>
                    )}
                </section>

                <section className={cl("section")}>
                    <div className={cl("section-head")}>
                        <div className={cl("section-head-left")}>
                            <h3 className={cl("section-title")}>
                                {t(`Recent Activity (${recentRuns.length})`, `Son Etkinlikler (${recentRuns.length})`, lang)}
                            </h3>
                            <span className={cl("section-hint")}>
                                {t("Last 40 automation runs in this session.", "Bu oturumdaki son 40 otomasyon çalışması.", lang)}
                            </span>
                        </div>
                        {recentRuns.length > 0 ? (
                            <Button size="small" variant="secondary" onClick={clearRecentRuns}>
                                {t("Clear Log", "Günlüğü Temizle", lang)}
                            </Button>
                        ) : null}
                    </div>

                    {recentRuns.length === 0 ? (
                        <div className={cl("log-empty")}>
                            {t(
                                "No automations have triggered yet in this session. Use Test Run on any rule to try it out.",
                                "Bu oturumda henüz hiçbir otomasyon tetiklenmedi. Denemek için bir kuralda Test Et düğmesini kullan.",
                                lang
                            )}
                        </div>
                    ) : (
                        <div className={cl("log-list")}>
                            {recentRuns.map(entry => (
                                <div key={entry.id} className={cl("log-row")}>
                                    <span className={classes(cl("log-dot"), entry.ok ? cl("dot-ok") : cl("dot-fail"))} />
                                    <span className={cl("log-icon")} aria-hidden="true">
                                        {TRIGGER_META[entry.triggerKind].icon}
                                    </span>
                                    <div className={cl("log-body")}>
                                        <div className={cl("log-title-row")}>
                                            <strong className={cl("log-rule-name")}>{entry.ruleName}</strong>
                                            {entry.isTest ? (
                                                <span className={cl("test-badge")}>
                                                    {t("TEST", "TEST", lang)}
                                                </span>
                                            ) : null}
                                            {!entry.ok ? (
                                                <span className={cl("error-badge")}>
                                                    {t("ERROR", "HATA", lang)}
                                                </span>
                                            ) : null}
                                        </div>
                                        <span className={cl("log-detail")}>
                                            {entry.error ? `${entry.detail} · ${entry.error}` : entry.detail}
                                        </span>
                                    </div>
                                    <time className={cl("log-time")} dateTime={new Date(entry.timestamp).toISOString()}>
                                        {moment(entry.timestamp).format("HH:mm:ss")}
                                    </time>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}

export const AutomationsView = ErrorBoundary.wrap(AutomationsViewInner);
