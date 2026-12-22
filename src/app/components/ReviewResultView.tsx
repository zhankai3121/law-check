"use client";

import type { ReactNode } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Printer,
  ShieldAlert,
  ShieldCheck,
  BookOpen,
  Sparkles,
  ExternalLink,
  Image as ImageIcon,
  FileCheck2,
  Scale,
  Layers,
  ListChecks,
  ArrowRight,
  Info,
  Highlighter,
  UserCheck,
} from "lucide-react";
import {
  CHANNEL_LABELS,
  LAW_DOMAIN_SHORT,
  OUTCOME_LABELS,
  ROLE_LABELS,
  STRICTNESS_LABELS,
  type ReviewFinding,
  type ReviewResult,
} from "@/types/compliance";
import { toSafeExternalHref } from "@/lib/security-guards";

interface Props {
  result: ReviewResult;
  hidePrintButton?: boolean;
}

interface HighlightSpan {
  start: number;
  end: number;
  severity: "RED" | "YELLOW";
}

function computeHighlightSpans(text: string, findings: ReviewFinding[]): HighlightSpan[] {
  if (!text.trim()) return [];
  const spans: HighlightSpan[] = [];
  const lowerText = text.toLowerCase();

  for (const f of findings) {
    if (!f.substring_verified) continue;

    if (
      typeof f.char_start === "number" &&
      typeof f.char_end === "number" &&
      f.char_start >= 0 &&
      f.char_end <= text.length &&
      f.char_end > f.char_start
    ) {
      spans.push({ start: f.char_start, end: f.char_end, severity: f.severity });
      continue;
    }

    const cleaned = f.quote.replace(/^[…\.]+/, "").replace(/[…\.]+$/, "").trim();
    if (cleaned.length < 2 || cleaned.startsWith("【")) continue;

    const idx = lowerText.indexOf(cleaned.toLowerCase());
    if (idx !== -1) {
      spans.push({ start: idx, end: idx + cleaned.length, severity: f.severity });
    }
  }

  if (spans.length === 0) return [];

  spans.sort((a, b) => a.start - b.start || (a.severity === "RED" ? -1 : 1));
  const merged: HighlightSpan[] = [];
  for (const s of spans) {
    const prev = merged[merged.length - 1];
    if (!prev || s.start >= prev.end) {
      merged.push({ ...s });
    } else if (s.end > prev.end) {
      if (s.severity === "RED") prev.severity = "RED";
      prev.end = s.end;
    }
  }
  return merged;
}

function renderHighlightedOriginalText(text: string, merged: HighlightSpan[]): ReactNode {
  if (!text.trim()) return null;
  if (merged.length === 0) {
    return <span className="whitespace-pre-wrap">{text}</span>;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  merged.forEach((span, idx) => {
    if (span.start > cursor) {
      nodes.push(<span key={`t-${idx}`}>{text.slice(cursor, span.start)}</span>);
    }
    nodes.push(
      <mark
        key={`m-${idx}`}
        className={`rounded px-1 py-0.5 font-semibold text-[var(--ink)] underline decoration-2 underline-offset-2 ${
          span.severity === "RED"
            ? "bg-[var(--highlight-red-bg)] decoration-[var(--highlight-red-line)]"
            : "bg-[var(--highlight-amber-bg)] decoration-[var(--highlight-amber-line)]"
        }`}
      >
        {text.slice(span.start, span.end)}
      </mark>
    );
    cursor = span.end;
  });
  if (cursor < text.length) {
    nodes.push(<span key="tail">{text.slice(cursor)}</span>);
  }

  return <div className="whitespace-pre-wrap leading-8">{nodes}</div>;
}

export function ReviewResultView({ result, hidePrintButton = false }: Props) {
  const riskConfig = {
    RED: {
      bg: "bg-[var(--danger-soft)] border-[var(--danger-rule)]",
      badge: "bg-[var(--danger)] text-[var(--on-accent)]",
      text: "text-[var(--danger-ink)]",
      subtext: "text-[var(--ink)]",
      label: "紅燈｜高危禁發",
      bar: "bg-[var(--danger)]",
      Icon: AlertOctagon,
    },
    YELLOW: {
      bg: "bg-[var(--warning-soft)] border-[var(--warning-rule)]",
      badge: "bg-[var(--warning)] text-[var(--on-accent)]",
      text: "text-[var(--warning-ink)]",
      subtext: "text-[var(--ink)]",
      label: "黃燈｜灰區建議修正",
      bar: "bg-[var(--warning)]",
      Icon: AlertTriangle,
    },
    GREEN: {
      bg: "bg-[var(--success-soft)] border-[var(--success-rule)]",
      badge: "bg-[var(--success)] text-[var(--on-accent)]",
      text: "text-[var(--success-ink)]",
      subtext: "text-[var(--ink)]",
      label: "綠燈｜低風險可發布",
      bar: "bg-[var(--success)]",
      Icon: CheckCircle2,
    },
  }[result.overall_risk];

  const RiskIcon = riskConfig.Icon;
  const redCount = result.findings.filter((f) => f.severity === "RED").length;
  const yellowCount = result.findings.filter((f) => f.severity === "YELLOW").length;
  const routedDomains = result.routed_domains || ["medical_care_act"];
  const trace = result.pipeline_trace;
  const guard = result.guardrail_report;
  const highlightSpans =
    result.original_text.trim().length > 0 && result.original_text.length <= 1800
      ? computeHighlightSpans(result.original_text, result.findings)
      : [];
  const hasVerifiedHighlights = highlightSpans.length > 0;

  return (
    <div className="space-y-6">
      {/* 頂部風險總覽（攤平雙欄底列，不套多層白卡 LAY-08 / COL-12） */}
      <section className={`rounded-2xl border p-4 sm:p-6 print-break-avoid ${riskConfig.bg}`}>
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
          <div className="space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-base font-bold ${riskConfig.badge}`}
              >
                <RiskIcon className="h-5 w-5" aria-hidden="true" />
                {riskConfig.label}
              </span>
              {routedDomains.map((d) => (
                <span
                  key={d}
                  className="rounded-lg bg-[var(--neutral-strong)] px-3 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)]"
                >
                  法域：{LAW_DOMAIN_SHORT[d]}
                </span>
              ))}
              <span className="rounded-lg bg-[var(--surface-raised)] px-3 py-1 text-sm font-semibold text-[var(--ink)] border border-[var(--rule)]">
                {result.engine_mode === "gemini_full"
                  ? "Closed-World AI 證據裁決"
                  : "本地四法域規則引擎預覽"}
              </span>
            </div>

            {result.applied_packs && result.applied_packs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--ink-2)]">
                <span className="font-semibold">存證法規包版本：</span>
                {result.applied_packs.map((ap) => (
                  <span
                    key={ap.pack_id}
                    className="rounded-md bg-[var(--surface-raised)] border border-[var(--rule)] px-2 py-0.5 font-mono text-[var(--ink)] tabular-nums"
                  >
                    {ap.pack_id}@{ap.version}
                  </span>
                ))}
              </div>
            )}

            {result.guardrail_report?.prompt_injection_detected && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--warning-rule)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-sm text-[var(--warning-ink)] font-medium"
              >
                <span className="font-bold">資安防禦已觸發（指令注入隔離）：</span>
                偵測到疑似試圖覆寫審查規則或竄改燈號之指令片段（
                {(result.guardrail_report.prompt_injection_signals || []).join("；") ||
                  "嘗試覆寫系統指令"}
                ），系統已自動隔離並鎖定紅線底線、強制標記人工覆核。
              </div>
            )}

            <h3 className={`text-lg sm:text-xl font-extrabold ${riskConfig.text}`}>
              {result.context.clinic_name ? `${result.context.clinic_name}｜` : ""}
              醫療與食藥粧廣告合規審查總評
            </h3>
            <p className={`prose-measure text-base leading-relaxed ${riskConfig.subtext}`}>
              {result.executive_summary}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center md:items-end gap-3 shrink-0">
            <div className="surface-card rounded-xl px-5 py-3.5 text-left md:text-right min-w-[190px]">
              <div className="text-sm font-semibold text-[var(--ink-2)]">風險指數</div>
              <div className="text-3xl sm:text-4xl font-extrabold text-[var(--ink)] tabular-nums">
                {result.risk_score}
                <span className="text-base font-normal text-[var(--ink-muted)]"> / 100</span>
              </div>
              <div className="mt-2 h-2.5 w-full rounded-full bg-[var(--surface-subtle)] overflow-hidden">
                <div
                  className={`h-full rounded-full ${riskConfig.bar}`}
                  style={{ width: `${result.risk_score}%` }}
                />
              </div>
              <div className="mt-2 text-sm text-[var(--ink-2)] tabular-nums">
                紅燈 <strong className="text-[var(--danger-ink)]">{redCount}</strong>・黃燈{" "}
                <strong className="text-[var(--warning-ink)]">{yellowCount}</strong>
              </div>
            </div>

            {!hidePrintButton && (
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[44px]"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                列印或另存 PDF 報告
              </button>
            )}
          </div>
        </div>

        {/* 罰則風險與發布脈絡（直接以語意分隔線區分，取代內層白框 LAY-08） */}
        <div className="mt-5 grid gap-5 border-t border-[var(--rule)] pt-4 grid-cols-1 sm:grid-cols-2 text-sm sm:text-base">
          <div className="min-w-0">
            <div className="font-bold text-[var(--ink)] flex items-center gap-1.5">
              <ShieldAlert className="h-5 w-5 text-[var(--danger-ink)] shrink-0" aria-hidden="true" />
              潛在裁罰與執照風險評估
            </div>
            <p className="prose-measure mt-1.5 text-[var(--ink)] leading-relaxed">
              {result.estimated_penalty_exposure}
            </p>
          </div>
          <dl className="space-y-1.5 text-[var(--ink)] sm:border-l sm:border-[var(--rule)] sm:pl-5 min-w-0">
            <div>
              <dt className="inline font-bold text-[var(--ink)]">發布主體：</dt>
              <dd className="inline">{ROLE_LABELS[result.context.publisher_role]}</dd>
            </div>
            <div>
              <dt className="inline font-bold text-[var(--ink)]">發布場域：</dt>
              <dd className="inline">{CHANNEL_LABELS[result.context.publish_channel]}</dd>
            </div>
            <div>
              <dt className="inline font-bold text-[var(--ink)]">審查尺度：</dt>
              <dd className="inline">{STRICTNESS_LABELS[result.context.city_strictness]}</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* 需人工／醫療法律師覆核警示條（UXW-02 去除程式碼變數名稱） */}
      {result.needs_human_legal_review && (
        <section className="rounded-2xl border border-[var(--review-rule)] bg-[var(--review-soft)] p-4 sm:p-5 print-break-avoid">
          <div className="flex items-start gap-3">
            <UserCheck className="h-6 w-6 text-[var(--review-ink)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1.5 text-sm sm:text-base text-[var(--review-ink)] min-w-0">
              <h4 className="font-bold text-base">
                建議升級「人工／醫療專業律師複核」
              </h4>
              <ul className="prose-measure list-disc pl-5 space-y-1 leading-relaxed">
                {(result.human_review_reasons || []).map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}

      {/* 四道確定性防幻覺守門程式校驗報告（單一容器＋內部分隔線 LAY-08） */}
      {guard && (
        <section className="rounded-2xl border border-[var(--success-rule)] bg-[var(--success-soft)] overflow-hidden print-break-avoid">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--success-rule)] text-sm sm:text-base font-bold text-[var(--success-ink)] flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
            四道後端「零幻覺防呆守門程式」校驗狀態
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--success-rule)] bg-[var(--surface-raised)] text-sm">
            <div className="p-3.5">
              <div className="font-bold text-[var(--ink)]">① 引文白名單校驗</div>
              <div className="text-[var(--ink-2)] mt-1 tabular-nums">
                核驗 {guard.whitelist_citations_checked} 筆・攔截捏造{" "}
                <strong
                  className={
                    guard.hallucinated_ref_ids_blocked.length > 0
                      ? "text-[var(--danger-ink)]"
                      : "text-[var(--success-ink)]"
                  }
                >
                  {guard.hallucinated_ref_ids_blocked.length}
                </strong>{" "}
                筆
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--ink)]">② 規則底線強制保護</div>
              <div className="text-[var(--ink-2)] mt-1 tabular-nums">
                {guard.floor_enforcement_triggered
                  ? `已強制還原 ${guard.floor_restored_count} 筆高危紅線`
                  : "底線完整繼承（無誤降級）"}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--ink)]">③ 修改句型二次快篩</div>
              <div className="text-[var(--ink-2)] mt-1 tabular-nums">
                複掃 {guard.self_audit_checked_count} 條・攔截修正{" "}
                <strong
                  className={
                    guard.self_audit_remediated_count > 0
                      ? "text-[var(--warning-ink)]"
                      : "text-[var(--success-ink)]"
                  }
                >
                  {guard.self_audit_remediated_count}
                </strong>{" "}
                條
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--ink)]">④ 逐字引用校對</div>
              <div className="text-[var(--ink-2)] mt-1 tabular-nums">
                原文核實 {guard.substring_verified_count} / {guard.substring_total_text_findings} 句
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 五階段推論管線追蹤摘要（分段條，非五張巢狀小卡 LAY-08） */}
      {trace && (
        <section className="surface-card rounded-2xl overflow-hidden print-break-avoid">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--rule)] text-sm sm:text-base font-bold text-[var(--ink)] flex items-center gap-2">
            <Layers className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            五階段法域隔離審查管線追蹤
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)] text-sm">
            <div className="p-3.5">
              <div className="font-bold text-[var(--accent-ink)]">① 法域路由</div>
              <div className="text-[var(--ink)] mt-1">
                {trace.stage1_routed_domains.map((d) => LAW_DOMAIN_SHORT[d]).join(" + ")}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--accent-ink)]">② 多模態展開</div>
              <div className="text-[var(--ink)] mt-1">
                {trace.stage2_multimodal_cues[0] || "純文字"}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--accent-ink)]">③ 規則快篩</div>
              <div className="text-[var(--ink)] mt-1 tabular-nums">
                掃描 {trace.stage3_rules_evaluated} 條・命中 {trace.stage3_rules_matched} 條
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--accent-ink)]">④ 過濾檢索</div>
              <div className="text-[var(--ink)] mt-1 tabular-nums">
                法條 {trace.stage4_regulations_retrieved}・維持判例 {trace.stage4_upheld_precedents_matched}・撤銷邊界 {trace.stage4_revoked_boundary_cases}
              </div>
            </div>
            <div className="p-3.5">
              <div className="font-bold text-[var(--accent-ink)]">⑤ 證據裁決</div>
              <div className="text-[var(--ink)] mt-1">
                {trace.stage5_engine === "gemini_full" ? "Gemini + 守門校驗" : "本地規則 + 守門校驗"}
              </div>
            </div>
          </div>
          {trace.stage1_routing_reasons.length > 0 && (
            <div className="border-t border-[var(--rule)] bg-[var(--surface-subtle)] px-4 sm:px-5 py-2.5 text-sm text-[var(--ink-2)] leading-relaxed">
              路由依據：{trace.stage1_routing_reasons.join("；")}
            </div>
          )}
        </section>
      )}

      {/* 原文逐字紅黃線高亮檢視 */}
      {hasVerifiedHighlights && (
        <section className="surface-card rounded-2xl p-4 sm:p-5 print-break-avoid">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--rule)]">
            <h4 className="text-base font-bold text-[var(--ink)] flex items-center gap-2">
              <Highlighter className="h-5 w-5 text-[var(--danger-ink)] shrink-0" aria-hidden="true" />
              原文高風險位置標記（僅標記通過逐字校對之風險片段）
            </h4>
            <div className="flex items-center gap-4 text-sm text-[var(--ink-2)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-3 w-3 rounded bg-[var(--highlight-red-bg)] border border-[var(--highlight-red-line)]"
                  aria-hidden="true"
                />
                紅燈高危
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-3 w-3 rounded bg-[var(--highlight-amber-bg)] border border-[var(--highlight-amber-line)]"
                  aria-hidden="true"
                />
                黃燈灰區
              </span>
            </div>
          </div>
          <div className="pt-4 text-base text-[var(--ink)] leading-8 prose-measure">
            {renderHighlightedOriginalText(result.original_text, highlightSpans)}
          </div>
        </section>
      )}

      {/* 降級至本地規則引擎提示 */}
      {result.engine_mode === "local_rule_fallback" && (
        <section
          className={`no-print rounded-xl border p-4 text-sm sm:text-base flex items-start gap-3 leading-relaxed ${
            result.fallback_reason === "ai_call_failed"
              ? "border-[var(--warning-rule)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
              : "border-[var(--accent-rule)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
          }`}
        >
          <Sparkles className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          {result.fallback_reason === "ai_call_failed" ? (
            <div className="prose-measure">
              <strong>Gemini AI 呼叫暫時失敗，已自動降級為本地規則引擎：</strong>
              本次結果仍完整執行四法域隔離、否定句防誤判與四道防幻覺守門程式；惟因 AI 語意／視覺展開暫時不可用（可能為網路逾時、金鑰額度限制或模型端錯誤），針對隱喻影射或圖卡內容建議稍後重試或由人工複核。
            </div>
          ) : (
            <div className="prose-measure">
              <strong>目前為確定性硬紅線預篩模式（未啟用 AI 語意／圖卡視覺複審）：</strong>
              本次已完整執行台灣四法域硬紅線規則、否定句防誤判、TFDA 醫材核對、Citation-ID 白名單綁定與四道防幻覺守門程式；惟對於<strong>未列名之隱喻影射、諧音變體或圖片視覺（BA 對比照／白袍意象）</strong>尚未進行 AI 語意展開，<strong>綠燈亦不構成 100% 免罰保證</strong>。若於環境變數設定{" "}
              <code className="rounded bg-[var(--surface-raised)] border border-[var(--accent-rule)] px-1.5 py-0.5 font-mono">
                GEMINI_API_KEY
              </code>
              ，即可啟用深度語意與圖卡視覺複審。
            </div>
          )}
        </section>
      )}

      {/* 辨識到的牙科 TFDA 醫材／療程 */}
      {result.detected_products.length > 0 && (
        <section className="surface-card rounded-2xl overflow-hidden print-break-avoid">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[var(--rule)]">
            <h4 className="text-base font-bold text-[var(--ink)] flex items-center gap-2">
              <FileCheck2 className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              偵測到的牙科醫材／療程與 TFDA 仿單核對
            </h4>
            <a
              href="https://lmspiq.fda.gov.tw/web/"
              target="_blank"
              rel="noreferrer"
              className="no-print inline-flex items-center gap-1 text-sm font-bold text-[var(--accent-ink)] hover:underline"
            >
              前往食藥署許可證系統核對
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)]">
            {result.detected_products.map((prod) => {
              const activePermits = (prod.verified_permits || []).filter((pm) => !pm.is_expired);
              return (
                <div key={prod.id} className="p-4 sm:p-5 text-sm space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-base text-[var(--ink)]">
                      {prod.official_name_zh}
                    </span>
                    <span className="rounded-md bg-[var(--accent-soft)] border border-[var(--accent-rule)] px-2.5 py-0.5 text-xs font-bold text-[var(--accent-ink)]">
                      命中詞：{prod.matched_alias}
                    </span>
                  </div>
                  <p className="text-[var(--ink-2)]">{prod.tfda_classification}</p>
                  {activePermits.length > 0 ? (
                    <div className="pt-1 space-y-1.5">
                      <div className="text-xs sm:text-sm font-bold text-[var(--success-ink)]">
                        已同步 TFDA 有效許可證（資料集 68）：
                      </div>
                      {activePermits.slice(0, 2).map((pm) => (
                        <div
                          key={`${prod.id}-${pm.permit_no}`}
                          className="border-l-3 border-[var(--success)] bg-[var(--success-soft)] px-3 py-1.5 text-sm text-[var(--success-ink)] break-words tabular-nums"
                        >
                          <strong className="font-mono">{pm.permit_no}</strong>｜
                          {pm.official_name_zh}
                          {pm.valid_until ? `（效期：${pm.valid_until}）` : ""}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[var(--ink-2)]">
                      TFDA 查詢關鍵字：
                      <code className="font-mono text-[var(--ink)]">{prod.tfda_search_keyword}</code>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 圖片多模態視覺檢測 */}
      {result.image_analysis && (
        <section className="surface-card rounded-2xl p-4 sm:p-5 print-break-avoid space-y-3">
          <h4 className="text-base font-bold text-[var(--ink)] flex items-center gap-2 pb-2.5 border-b border-[var(--rule)]">
            <ImageIcon className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            多模態圖卡展開（BA 對比照／白袍權威暗示／壓字 OCR）
          </h4>
          <div className="space-y-3 text-sm sm:text-base">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[var(--ink)]">BA 對比照：</span>
                <span
                  className={`rounded-md px-3 py-1 text-sm font-bold ${
                    result.image_analysis.ba_photo_detected
                      ? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-rule)]"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-2)] border border-[var(--rule)]"
                  }`}
                >
                  {result.image_analysis.ba_photo_detected ? "偵測到前後對比構圖" : "未偵測到"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-[var(--ink)]">白袍權威背書：</span>
                <span
                  className={`rounded-md px-3 py-1 text-sm font-bold ${
                    result.image_analysis.white_coat_authority_detected
                      ? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-rule)]"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-2)] border border-[var(--rule)]"
                  }`}
                >
                  {result.image_analysis.white_coat_authority_detected
                    ? "偵測到白袍專業暗示"
                    : "未偵測到"}
                </span>
              </div>
            </div>
            {result.image_analysis.extracted_text && (
              <blockquote className="border-l-3 border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-4 py-3">
                <div className="font-bold text-[var(--ink)] mb-1">擷取到的圖卡壓字：</div>
                <p className="text-[var(--ink-2)] whitespace-pre-wrap leading-relaxed">
                  {result.image_analysis.extracted_text}
                </p>
              </blockquote>
            )}
            {result.image_analysis.visual_risk_notes.length > 0 && (
              <ul className="prose-measure list-disc pl-5 space-y-1.5 text-[var(--ink)] leading-relaxed">
                {result.image_analysis.visual_risk_notes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {/* 逐條違規地雷明細（攤平三層套框：外層單一卡片＋左色條＋水平分隔線 LAY-08） */}
      <section className="surface-card rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--rule)] flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base sm:text-lg font-bold text-[var(--ink)] flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            逐項證據導向違規明細
          </h4>
          <span className="text-sm font-semibold text-[var(--ink-2)] tabular-nums">
            共 {result.findings.length} 項
          </span>
        </div>

        {result.findings.length === 0 ? (
          <div className="bg-[var(--success-soft)] p-5 text-base text-[var(--success-ink)] leading-relaxed prose-measure">
            未檢出違規項目！建議上架前再次確認文末是否附有適當的衛教警語，以及所引述之醫師經歷與執業診所名稱皆屬實。
          </div>
        ) : (
          <div className="divide-y divide-[var(--rule)]">
            {result.findings.map((finding, idx) => {
              const isRed = finding.severity === "RED";
              return (
                <article
                  key={finding.id}
                  className={`p-4 sm:p-5 border-l-4 print-break-avoid space-y-3 ${
                    isRed ? "border-l-[var(--danger)]" : "border-l-[var(--warning)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2.5 py-1 text-sm font-bold tabular-nums text-[var(--on-accent)] ${
                        isRed ? "bg-[var(--danger)]" : "bg-[var(--warning)]"
                      }`}
                    >
                      #{idx + 1} {isRed ? "紅燈高危" : "黃燈提醒"}
                    </span>
                    {finding.law_domain && (
                      <span className="rounded-md bg-[var(--neutral-strong)] px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)]">
                        {LAW_DOMAIN_SHORT[finding.law_domain]}
                      </span>
                    )}
                    <span className="rounded-md bg-[var(--surface-subtle)] px-2.5 py-1 text-sm font-semibold text-[var(--ink)] border border-[var(--rule)]">
                      {finding.category_label}
                    </span>
                    {finding.substring_verified === false && (
                      <span className="rounded-md bg-[var(--warning-soft)] border border-[var(--warning-rule)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--warning-ink)]">
                        綜合語意判讀（非逐字摘錄）
                      </span>
                    )}
                  </div>

                  {/* 綁定之白名單引文 ID 標籤 */}
                  {finding.legal_citations && finding.legal_citations.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {finding.legal_citations.map((cit, cIdx) => {
                        const badgeClass = `inline-flex flex-wrap items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs sm:text-sm font-medium border transition-colors ${
                          cit.verified_by_whitelist
                            ? "bg-[var(--success-soft)] border-[var(--success-rule)] text-[var(--success-ink)] hover:brightness-95"
                            : "bg-[var(--review-soft)] border-[var(--review-rule)] text-[var(--review-ink)]"
                        }`;
                        const canOpenOfficialLink = Boolean(cit.verified_by_whitelist && cit.source_url);
                        const inner = (
                          <>
                            <code className="font-mono font-bold tabular-nums">
                              {cit.ref_id ? `[${cit.ref_id} ✓]` : "[無直接字號 ⚠]"}
                            </code>
                            <span>{cit.citation_label}</span>
                            {canOpenOfficialLink && (
                              <ExternalLink className="h-3.5 w-3.5 opacity-80 shrink-0" aria-hidden="true" />
                            )}
                          </>
                        );
                        const safeCitHref = toSafeExternalHref(cit.source_url);
                        return canOpenOfficialLink && safeCitHref ? (
                          <a
                            key={cIdx}
                            href={safeCitHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={badgeClass}
                            title="開啟官方原始法源查證"
                          >
                            {inner}
                          </a>
                        ) : (
                          <span key={cIdx} className={badgeClass}>
                            {inner}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* 原文摘錄：以左色條 blockquote 呈現，不加套框 */}
                  <blockquote
                    className={`border-l-3 px-4 py-2.5 text-base font-medium text-[var(--ink)] leading-relaxed ${
                      isRed
                        ? "border-[var(--danger-rule)] bg-[var(--danger-soft)]"
                        : "border-[var(--warning-rule)] bg-[var(--warning-soft)]"
                    }`}
                  >
                    「{finding.quote}」
                  </blockquote>

                  <div className="prose-measure space-y-2 text-sm sm:text-base text-[var(--ink)] leading-relaxed">
                    <p>
                      <strong className="text-[var(--ink)]">違規解析：</strong>
                      {finding.explanation}
                    </p>
                    <p>
                      <strong className="text-[var(--accent-ink)]">合規修正方向：</strong>
                      {finding.suggestion}
                    </p>
                  </div>

                  {finding.tfda_ref && (
                    <div className="border-t border-[var(--rule)] pt-3 text-sm sm:text-base text-[var(--accent-ink)] leading-relaxed prose-measure">
                      <strong>TFDA 仿單核對（{finding.tfda_ref.official_name}）：</strong>
                      核准適應症為「{finding.tfda_ref.approved_indications.join("；")}」
                    </div>
                  )}

                  {finding.precedent_ref && (
                    <div className="border-t border-[var(--rule)] bg-[var(--surface-subtle)] -mx-4 sm:-mx-5 px-4 sm:px-5 py-3.5 mt-3 text-sm sm:text-base text-[var(--ink)] space-y-1.5 leading-relaxed">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[var(--ink)] tabular-nums">
                          {finding.precedent_ref.ref_id ? `[${finding.precedent_ref.ref_id}] ` : ""}
                          已核實訴願判例佐證：{finding.precedent_ref.case_id}（
                          {finding.precedent_ref.jurisdiction}｜
                          {finding.precedent_ref.fine_amount_twd > 0
                            ? `罰鍰 NT$${finding.precedent_ref.fine_amount_twd.toLocaleString()}`
                            : finding.precedent_ref.fine_amount_note || "訴願駁回維持裁處"}
                          ）
                        </span>
                        {toSafeExternalHref(finding.precedent_ref.source_url) && (
                          <a
                            href={toSafeExternalHref(finding.precedent_ref.source_url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="no-print inline-flex items-center gap-1 text-sm font-bold text-[var(--accent-ink)] hover:underline"
                          >
                            開啟公開來源
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                      <p className="prose-measure">
                        <strong>類似違規原文：</strong>
                        {finding.precedent_ref.offending_verbatim.join("；")}
                      </p>
                      <p className="prose-measure">
                        <strong className="text-[var(--danger-ink)]">為何抗辯遭駁回：</strong>
                        {finding.precedent_ref.defense_rejected_reason}
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 原處分撤銷與合規舉證邊界參考 */}
      {result.boundary_reference_precedents && result.boundary_reference_precedents.length > 0 && (
        <section className="rounded-2xl border border-[var(--info-rule)] bg-[var(--info-soft)] overflow-hidden print-break-avoid">
          <div className="p-4 sm:p-5 border-b border-[var(--info-rule)]">
            <h4 className="text-base sm:text-lg font-bold text-[var(--info-ink)] flex items-center gap-2">
              <Scale className="h-5 w-5 shrink-0" aria-hidden="true" />
              合規舉證與原處分撤銷邊界參考（與違規罰鍰判例嚴格隔離）
            </h4>
            <p className="prose-measure text-sm sm:text-base text-[var(--info-ink)] mt-1 leading-relaxed">
              以下判例屬訴願或行政法院「撤銷原處分」案例，用於界定客觀衛教、仿單引述與行政明確性之合法邊界，僅供合規規劃與答辯參考。
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--info-rule)] bg-[var(--surface-raised)]">
            {result.boundary_reference_precedents.map((card) => (
              <div key={card.case_id} className="p-4 sm:p-5 text-sm sm:text-base space-y-2 leading-relaxed min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-bold text-[var(--ink)] tabular-nums">{card.case_id}</span>
                  <span className="rounded-md bg-[var(--info-soft)] border border-[var(--info-rule)] px-2.5 py-0.5 text-xs sm:text-sm font-bold text-[var(--info-ink)]">
                    {OUTCOME_LABELS[card.outcome]}
                  </span>
                </div>
                <p className="text-[var(--ink)]">{card.defense_rejected_reason}</p>
                <p className="text-[var(--accent-ink)] font-medium">{card.safe_rewrite_guidance}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 逐點風險修改行動清單（攤平為單一容器＋雙欄對照 LAY-08） */}
      {result.remediation_guide && result.remediation_guide.length > 0 && (
        <section className="surface-card rounded-2xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-[var(--rule)]">
            <h4 className="text-base sm:text-lg font-bold text-[var(--ink)] flex items-center gap-2">
              <ListChecks className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              逐點風險修改行動清單（已通過二次紅線快篩・不代寫整篇定稿）
            </h4>
            <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1 leading-relaxed">
              為避免直接套用全文產生臨床事實錯誤或衍生連帶責任，系統僅針對有風險的局部句子提供「修改原則」與「簡短參考說法」，請由院方核對臨床事實後自行修訂。
            </p>
          </div>

          <div className="divide-y divide-[var(--rule)]">
            {result.remediation_guide.map((item, idx) => {
              const isMust = item.priority === "MUST_FIX";
              return (
                <div key={idx} className="p-4 sm:p-5 space-y-3 print-break-avoid">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)] tabular-nums ${
                        isMust ? "bg-[var(--danger)]" : "bg-[var(--warning)]"
                      }`}
                    >
                      {isMust ? "必須修正" : "建議調整"} #{idx + 1}
                    </span>
                    <span className="text-sm sm:text-base font-bold text-[var(--ink)]">
                      {item.issue_summary}
                    </span>
                  </div>

                  <div className="grid gap-4 grid-cols-1 md:grid-cols-2 text-sm sm:text-base">
                    <div className="border-l-3 border-[var(--danger-rule)] bg-[var(--danger-soft)] px-4 py-3 space-y-1 min-w-0">
                      <div className="font-bold text-[var(--danger-ink)]">
                        原文風險片段（請檢視／刪除）
                      </div>
                      <p className="text-[var(--ink)] leading-relaxed">「{item.risk_phrase}」</p>
                    </div>

                    <div className="border-l-3 border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3 space-y-2 min-w-0">
                      <div className="font-bold text-[var(--accent-ink)] flex items-center gap-1.5">
                        <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                        修改原則與局部參考方向
                      </div>
                      <p className="text-[var(--ink)] leading-relaxed">
                        <strong>怎麼改：</strong>
                        {item.how_to_fix}
                      </p>
                      <p className="text-[var(--accent-ink)] leading-relaxed border-t border-[var(--accent-rule)] pt-2">
                        <strong>參考方向（請依實際臨床微調）：</strong>
                        {item.reference_phrasing}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-[var(--rule)] bg-[var(--surface-subtle)] p-4 text-sm text-[var(--ink-2)] flex items-start gap-2.5 leading-relaxed">
            <Info className="h-5 w-5 text-[var(--ink-2)] shrink-0 mt-0.5" aria-hidden="true" />
            <span className="prose-measure">
              <strong className="text-[var(--ink)]">院方最終審核責任提醒：</strong>
              以上修改方向僅針對法規風險字眼提出調整原則，所有醫療適應症、儀器規格、醫師專科字號與實際收費方式，上架前務必由負責醫師或院方授權人員親自核實。
            </span>
          </div>
        </section>
      )}

      {/* 法定風險揭露補齊檢核要點（單一容器＋列表分隔線） */}
      {result.required_disclosures.length > 0 && (
        <section className="surface-card rounded-2xl overflow-hidden print-break-avoid">
          <div className="p-4 sm:p-5 border-b border-[var(--rule)]">
            <h4 className="text-base sm:text-lg font-bold text-[var(--ink)]">
              建議補齊之法定風險揭露要點（請由醫師核對臨床事實後自行置入頁面末端）
            </h4>
            <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1">
              下列要點依偵測到之療程與醫材仿單整理，請勿未經醫師核閱即直接全文貼上。
            </p>
          </div>
          <ul className="divide-y divide-[var(--rule)]">
            {result.required_disclosures.map((d, idx) => (
              <li
                key={idx}
                className="px-4 sm:px-5 py-3.5 text-sm sm:text-base leading-relaxed text-[var(--ink)]"
              >
                {d}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 負責醫師上架前最終核實責任邊界（不代寫定稿，切清責任歸屬） */}
      <section className="surface-card rounded-2xl overflow-hidden print-break-avoid">
        <div className="p-4 sm:p-5 border-b border-[var(--rule)] flex items-center gap-2">
          <UserCheck className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <h4 className="text-base font-bold text-[var(--ink)]">
            負責醫師／院方上架前最終核實清單（法定責任歸屬提醒）
          </h4>
        </div>
        <ol className="divide-y divide-[var(--rule)] text-sm sm:text-base text-[var(--ink)]">
          <li className="px-4 sm:px-5 py-3 leading-relaxed">
            <strong>1. 核對醫材與藥品許可證：</strong>
            確認文內所有儀器、植體與藥劑皆使用 TFDA 核准中文品名，且未宣稱核准仿單外適應症。
          </li>
          <li className="px-4 sm:px-5 py-3 leading-relaxed">
            <strong>2. 核對院內執業分工（防刑事紅線）：</strong>
            確認文案未暗示由牙助、諮詢師、美容師、美齒師或牙體技術師執行口內醫療／放射行為（《醫師法》第 28 條）。
          </li>
          <li className="px-4 sm:px-5 py-3 leading-relaxed">
            <strong>3. 核對刊登身分與官網義務：</strong>
            確認由診所官方或執業登記醫師本人刊登（《醫療法》第 84 條），並符合《醫療機構網際網路資訊管理辦法》揭露義務；高危或灰區案請洽醫療專業律師複核。
          </li>
        </ol>
      </section>

      {/* 固定免責聲明 */}
      <div className="surface-subtle rounded-xl p-4 text-sm leading-relaxed text-[var(--ink-2)]">
        {result.system_disclaimer}
      </div>
    </div>
  );
}
