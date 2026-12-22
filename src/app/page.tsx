"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ShieldCheck,
  FileSearch,
  Globe,
  BookOpen,
  History,
  Sparkles,
  Database,
  Layers,
} from "lucide-react";
import type { ClinicAuditReport, LawPackId, ReviewResult } from "@/types/compliance";
import { CLIENT_ACTIVE_PACKS, TENANT_PACK_PRESETS } from "@/lib/pack-presets";
import { saveAuditToBrowser, saveReviewToBrowser } from "@/lib/client-history";
import { SingleReviewPanel } from "./components/SingleReviewPanel";
import { ClinicAuditPanel } from "./components/ClinicAuditPanel";
import { KnowledgePanel } from "./components/KnowledgePanel";
import { PrecedentEtlPanel } from "./components/PrecedentEtlPanel";
import { HistoryPanel } from "./components/HistoryPanel";

type ActiveTab = "single" | "audit" | "knowledge" | "etl" | "history";
type FontScale = "normal" | "large" | "xlarge";

const PRIMARY_TABS: Array<{ id: ActiveTab; label: string; Icon: typeof FileSearch }> = [
  { id: "single", label: "單篇文案／圖卡審查", Icon: FileSearch },
  { id: "audit", label: "同業檢舉模擬・官網排雷", Icon: Globe },
  { id: "knowledge", label: "台灣法源與 TFDA 庫", Icon: BookOpen },
];

const SECONDARY_TABS: Array<{ id: ActiveTab; label: string; Icon: typeof History }> = [
  { id: "history", label: "審查紀錄", Icon: History },
  { id: "etl", label: "內部維運 ETL", Icon: Database },
];

const ALL_TAB_ORDER: ActiveTab[] = ["single", "audit", "knowledge", "history", "etl"];

const FONT_SCALE_LABELS: Record<FontScale, string> = {
  normal: "標準（16px）",
  large: "大字（18px）",
  xlarge: "特大（20px）",
};

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("single");
  const [fontScale, setFontScale] = useState<FontScale>("normal");
  const [enabledPacks, setEnabledPacks] = useState<LawPackId[]>(
    CLIENT_ACTIVE_PACKS.map((p) => p.id)
  );
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);
  const [kbVersion, setKbVersion] = useState<string>("v2026.12-modular-lawpacks");
  const [selectedReview, setSelectedReview] = useState<ReviewResult | null>(null);
  const [selectedAudit, setSelectedAudit] = useState<ClinicAuditReport | null>(null);
  const [historyReviewLoad, setHistoryReviewLoad] = useState<{
    item: ReviewResult;
    token: number;
  } | null>(null);
  const [historyAuditLoad, setHistoryAuditLoad] = useState<{
    item: ClinicAuditReport;
    token: number;
  } | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [liveStatus, setLiveStatus] = useState("");
  const tabButtonRefs = useRef<Partial<Record<ActiveTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("dentguard_font_scale") as FontScale | null;
      if (saved === "normal" || saved === "large" || saved === "xlarge") {
        setFontScale(saved);
        document.documentElement.setAttribute("data-font-scale", saved);
      }
      const savedPacksRaw = window.localStorage.getItem("dentguard_enabled_packs");
      if (savedPacksRaw) {
        const parsedPacks = JSON.parse(savedPacksRaw) as unknown;
        const validIds = new Set<string>(CLIENT_ACTIVE_PACKS.map((p) => p.id));
        if (Array.isArray(parsedPacks)) {
          const valid = parsedPacks.filter(
            (id): id is LawPackId => typeof id === "string" && validIds.has(id)
          );
          if (valid.length > 0) setEnabledPacks(valid);
        }
      }
    } catch {
      // ignore storage errors
    }

    const controller = new AbortController();
    fetch("/api/knowledge", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setGeminiConfigured(Boolean(data.gemini_configured));
        if (data.kb_version) setKbVersion(data.kb_version);
      })
      .catch(() => {});

    return () => controller.abort();
  }, []);

  const updateEnabledPacks = (next: LawPackId[], announcement?: string) => {
    if (next.length === 0) return;
    setEnabledPacks(next);
    if (announcement) setLiveStatus(announcement);
    try {
      window.localStorage.setItem("dentguard_enabled_packs", JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const togglePack = (packId: LawPackId, packName: string) => {
    if (enabledPacks.includes(packId)) {
      if (enabledPacks.length <= 1) {
        setLiveStatus("至少須保留 1 個啟用中的法規包。");
        return;
      }
      updateEnabledPacks(
        enabledPacks.filter((id) => id !== packId),
        `已停用法規包：${packName}`
      );
    } else {
      updateEnabledPacks([...enabledPacks, packId], `已啟用法規包：${packName}`);
    }
  };

  const updateFontScale = (next: FontScale) => {
    setFontScale(next);
    document.documentElement.setAttribute("data-font-scale", next);
    setLiveStatus(`已切換閱讀字體為${FONT_SCALE_LABELS[next]}`);
    try {
      window.localStorage.setItem("dentguard_font_scale", next);
    } catch {
      // ignore
    }
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: ActiveTab) => {
    const idx = ALL_TAB_ORDER.indexOf(current);
    if (idx === -1) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % ALL_TAB_ORDER.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + ALL_TAB_ORDER.length) % ALL_TAB_ORDER.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = ALL_TAB_ORDER.length - 1;
    if (nextIdx === -1) return;

    e.preventDefault();
    const target = ALL_TAB_ORDER[nextIdx];
    setActiveTab(target);
    tabButtonRefs.current[target]?.focus();
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* 螢幕閱讀器即時狀態播報（A11Y-03） */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>

      {/* 頂部識別列（非固定，避免在手機或特大字模式下吃掉 40% 視窗高度 LAY-18 / RSP-09） */}
      <header className="no-print border-b border-[var(--rule)] bg-[var(--surface-raised)]">
        <div className="mx-auto max-w-6xl safe-px py-3.5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--on-accent)]"
              aria-hidden="true"
            >
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--ink)]">
                  DentGuard TW
                </h1>
                <span className="text-sm font-bold text-[var(--accent-ink)]">
                  牙科／醫美優先・零幻覺合規預篩系統
                </span>
              </div>
              <p className="prose-measure text-sm text-[var(--ink-2)] mt-0.5">
                專精台灣《醫療法》、《醫師法》第 28 條與 TFDA 仿單白名單核對（附食安／化粧品法域隔離），僅供風險定位與修改方向指引
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-sm shrink-0">
            {/* 護眼字體大小快速切換（全按鈕 >= 44x44px RSP-03） */}
            <div
              className="inline-flex items-center rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] p-1 gap-0.5"
              role="group"
              aria-label="調整全站閱讀字體大小"
            >
              <span className="px-2 text-xs sm:text-sm font-bold text-[var(--ink-2)]">字體</span>
              {(["normal", "large", "xlarge"] as const).map((id) => {
                const label = id === "normal" ? "標準" : id === "large" ? "大字" : "特大";
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={fontScale === id}
                    onClick={() => updateFontScale(id)}
                    className={`rounded-lg px-3 py-1.5 text-xs sm:text-sm font-bold transition-colors cursor-pointer min-h-[44px] min-w-[44px] ${
                      fontScale === id
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "text-[var(--ink)] hover:bg-[var(--surface-raised)]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {geminiConfigured !== null && (
              <span
                role="status"
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold border min-h-[44px] ${
                  geminiConfigured
                    ? "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-rule)]"
                    : "bg-[var(--warning-soft)] text-[var(--warning-ink)] border-[var(--warning-rule)]"
                }`}
              >
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                {geminiConfigured ? "Gemini AI 已連線" : "本地規則模式"}
              </span>
            )}
            <span className="hidden xl:inline-flex items-center rounded-xl bg-[var(--surface-subtle)] border border-[var(--rule)] px-3 py-2 text-xs text-[var(--ink-2)] font-medium tabular-nums min-h-[44px]">
              {kbVersion}
            </span>
          </div>
        </div>
      </header>

      {/* 精簡固定分頁導覽列（只固定單排頁籤，鍵盤支援左右箭頭與 Home/End 切換 INT-12 / RSP-03） */}
      <div className="no-print sticky top-0 z-[var(--z-sticky)] border-b border-[var(--rule)] bg-[var(--surface-raised)]">
        <div className="mx-auto max-w-6xl safe-px">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="主要與次要功能切換"
              className="flex flex-wrap items-center justify-between gap-2 w-full"
            >
              <div className="no-scrollbar flex gap-1 overflow-x-auto pb-px min-w-0">
                {PRIMARY_TABS.map(({ id, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      ref={(el) => {
                        tabButtonRefs.current[id] = el;
                      }}
                      id={`tab-${id}`}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      aria-controls={`panel-${id}`}
                      tabIndex={active ? 0 : -1}
                      onKeyDown={(e) => handleTabKeyDown(e, id)}
                      onClick={() => setActiveTab(id)}
                      className={`inline-flex items-center gap-2 whitespace-nowrap border-b-3 px-3.5 sm:px-4 py-3 text-sm sm:text-base font-bold transition-colors cursor-pointer min-h-[48px] shrink-0 ${
                        active
                          ? "border-[var(--accent)] text-[var(--accent-ink)] bg-[var(--accent-soft)] sm:bg-transparent"
                          : "border-transparent text-[var(--ink-2)] hover:border-[var(--rule-strong)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <Icon className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" aria-hidden="true" />
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 py-1.5 shrink-0">
                {SECONDARY_TABS.map(({ id, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      ref={(el) => {
                        tabButtonRefs.current[id] = el;
                      }}
                      id={`tab-${id}`}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      aria-controls={`panel-${id}`}
                      tabIndex={active ? 0 : -1}
                      onKeyDown={(e) => handleTabKeyDown(e, id)}
                      onClick={() => setActiveTab(id)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[44px] ${
                        active
                          ? "border-[var(--accent-rule)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                          : "border-[var(--rule)] bg-[var(--surface-subtle)] text-[var(--ink-2)] hover:text-[var(--ink)] hover:border-[var(--rule-strong)]"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 模組化產業法規包切換列（Layer 2 Law Packs 租戶訂閱邊界開關，全鈕 >= 44px RSP-03） */}
      {(activeTab === "single" || activeTab === "audit") && (
        <div className="no-print border-b border-[var(--rule)] bg-[var(--surface-subtle)]">
          <div className="mx-auto max-w-6xl safe-px py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="切換啟用之產業法規包">
              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[var(--ink)] shrink-0 tabular-nums">
                <Layers className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                已啟用法規包 ({enabledPacks.length}/{CLIENT_ACTIVE_PACKS.length})：
              </span>
              {CLIENT_ACTIVE_PACKS.map((pack) => {
                const isOn = enabledPacks.includes(pack.id);
                return (
                  <button
                    key={pack.id}
                    type="button"
                    aria-pressed={isOn}
                    onClick={() => togglePack(pack.id, pack.short_name)}
                    className={`rounded-xl border px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[44px] ${
                      isOn
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border-[var(--rule-strong)] bg-[var(--surface-raised)] text-[var(--ink-2)] hover:text-[var(--ink)] hover:border-[var(--accent)]"
                    }`}
                    title={`${pack.name}（v${pack.version}）`}
                  >
                    {isOn ? "✓ " : "+ "}
                    {pack.short_name}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm" role="group" aria-label="套用產業法規包快速方案">
              <span className="font-semibold text-[var(--ink-2)]">快速方案：</span>
              {TENANT_PACK_PRESETS.map((preset) => {
                const isMatched =
                  preset.enabled_packs.length === enabledPacks.length &&
                  preset.enabled_packs.every((id) => enabledPacks.includes(id));
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isMatched}
                    onClick={() =>
                      updateEnabledPacks(preset.enabled_packs, `已套用方案：${preset.name}`)
                    }
                    className={`rounded-xl border px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[44px] ${
                      isMatched
                        ? "border-[var(--neutral-strong)] bg-[var(--neutral-strong)] text-[var(--on-accent)]"
                        : "border-[var(--rule-strong)] bg-[var(--surface-raised)] text-[var(--ink-2)] hover:text-[var(--ink)] hover:border-[var(--accent)]"
                    }`}
                    title={preset.subtitle}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 主內容區（供 Skip Link 直接定位） */}
      <main
        id="content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 safe-px py-5 sm:py-6 focus:outline-none"
      >
        {activeTab === "single" && (
          <div id="panel-single" role="tabpanel" aria-labelledby="tab-single">
            <SingleReviewPanel
              initialResult={selectedReview}
              loadedFromHistory={historyReviewLoad}
              enabledPacks={enabledPacks}
              onReviewCompleted={(r) => {
                saveReviewToBrowser(r);
                setSelectedReview(r);
                setHistoryRefresh((n) => n + 1);
              }}
            />
          </div>
        )}

        {activeTab === "audit" && (
          <div id="panel-audit" role="tabpanel" aria-labelledby="tab-audit">
            <ClinicAuditPanel
              initialReport={selectedAudit}
              loadedFromHistory={historyAuditLoad}
              enabledPacks={enabledPacks}
              onAuditCompleted={(a) => {
                saveAuditToBrowser(a);
                setSelectedAudit(a);
                setHistoryRefresh((n) => n + 1);
              }}
            />
          </div>
        )}

        {activeTab === "knowledge" && (
          <div id="panel-knowledge" role="tabpanel" aria-labelledby="tab-knowledge">
            <KnowledgePanel />
          </div>
        )}

        {activeTab === "etl" && (
          <div id="panel-etl" role="tabpanel" aria-labelledby="tab-etl">
            <PrecedentEtlPanel />
          </div>
        )}

        {activeTab === "history" && (
          <div id="panel-history" role="tabpanel" aria-labelledby="tab-history">
            <HistoryPanel
              refreshTrigger={historyRefresh}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onSelectReview={(r) => {
                setSelectedReview(r);
                setHistoryReviewLoad({ item: r, token: Date.now() });
                setActiveTab("single");
              }}
              onSelectAudit={(a) => {
                setSelectedAudit(a);
                setHistoryAuditLoad({ item: a, token: Date.now() });
                setActiveTab("audit");
              }}
            />
          </div>
        )}
      </main>

      <footer className="no-print border-t border-[var(--rule)] bg-[var(--surface-raised)] safe-px py-5 text-center text-sm text-[var(--ink-2)]">
        <p className="mx-auto max-w-4xl">
          DentGuard TW｜依據台灣現行《醫療法》（含 2026 第 84 條修法）、《醫師法》第 28 條、《牙體技術師法》第 12／16／31 條、《再生醫療法》與 TFDA 仿單白名單進行上架前風險定位（不提供定稿代寫，非正式法律意見）
        </p>
      </footer>
    </div>
  );
}
