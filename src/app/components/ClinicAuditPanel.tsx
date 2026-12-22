"use client";

import { useEffect, useRef, useState } from "react";
import {
  Globe,
  Loader2,
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Printer,
  Copy,
  Check,
  FileSearch,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Mail,
  ShieldAlert,
  Scale,
  Gavel,
  Banknote,
  Wrench,
} from "lucide-react";
import {
  STRICTNESS_LABELS,
  type CityStrictness,
  type ClinicAuditIssue,
  type ClinicAuditReport,
  type LawPackId,
} from "@/types/compliance";
import { toSafeExternalHref } from "@/lib/security-guards";
import { mergeClinicAuditBatches } from "@/lib/clinic-audit-merger";
import { ReviewResultView } from "./ReviewResultView";

function normalizeClientUrlKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function validateClinicUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname.includes(".")) {
      return "請輸入完整的診所官網網域（例如 https://your-dental-clinic.com.tw）";
    }
    return null;
  } catch {
    return "網址格式無效，請確認沒有多餘空白或特殊字元。";
  }
}

async function postAuditRequestSafe(
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<ClinicAuditReport> {
  const res = await fetch("/api/audit-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(payload),
  });
  const rawText = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
  } catch {
    throw new Error(
      `伺服器回應非 JSON 格式（HTTP ${res.status}，可能為目標網站回應過慢或雲端執行逾時），請稍後重試或減少抽檢頁數。`
    );
  }
  if (!res.ok) {
    const errMsg =
      typeof data?.error === "string" ? data.error : `診所官網排雷失敗（HTTP ${res.status}）`;
    throw new Error(errMsg);
  }
  return data as unknown as ClinicAuditReport;
}

interface Props {
  initialReport?: ClinicAuditReport | null;
  loadedFromHistory?: { item: ClinicAuditReport; token: number } | null;
  enabledPacks?: LawPackId[];
  onAuditCompleted?: (report: ClinicAuditReport) => void;
}

export function ClinicAuditPanel({
  initialReport = null,
  loadedFromHistory = null,
  enabledPacks,
  onAuditCompleted,
}: Props) {
  const [url, setUrl] = useState(initialReport?.base_url ?? "");
  const [urlFieldError, setUrlFieldError] = useState<string | null>(null);
  const [clinicName, setClinicName] = useState(initialReport?.clinic_name ?? "");
  const [cityStrictness, setCityStrictness] = useState<CityStrictness>(
    initialReport?.city_strictness ?? "taipei_strict"
  );
  const [maxPages, setMaxPages] = useState(4);
  const [loading, setLoading] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ClinicAuditReport | null>(initialReport);
  const [reportMode, setReportMode] = useState<"full" | "lead_magnet">("full");
  const [pitchStyle, setPitchStyle] = useState<"warm_intro" | "cold_outreach">("warm_intro");
  const [expandedPageUrls, setExpandedPageUrls] = useState<Set<string>>(new Set());
  const [copiedPitch, setCopiedPitch] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const getDisplayIssues = (r: ClinicAuditReport): ClinicAuditIssue[] => {
    if (r.deduplicated_issues) return r.deduplicated_issues;
    return (r.top_3_fatal_findings || []).map((f, idx) => ({
      issue_id: f.id || `legacy-${idx}`,
      severity: f.severity,
      category: f.category,
      category_label: f.category_label,
      problem_excerpt: f.quote,
      affected_pages: [{ url: f.page_url, title: f.page_title }],
      redline_reason: f.explanation,
      legal_basis: f.legal_basis,
      legal_citations: f.legal_citations || [],
      precedent_case:
        f.precedent_ref && !/^(TEMPLATE-|ETL-)/i.test(f.precedent_ref.case_id)
          ? {
              case_id: f.precedent_ref.case_id,
              jurisdiction: f.precedent_ref.jurisdiction,
              fine_amount_twd: f.precedent_ref.fine_amount_twd,
              fine_amount_note: f.precedent_ref.fine_amount_note,
              offending_summary: f.precedent_ref.offending_verbatim?.[0] || "",
              source_url: f.precedent_ref.source_url,
            }
          : null,
      penalty_range: r.estimated_penalty_exposure,
      how_to_fix: f.suggestion,
    }));
  };

  useEffect(() => {
    if (!loadedFromHistory) return;
    const item = loadedFromHistory.item;
    setReport(item);
    setUrl(item.base_url);
    setClinicName(item.clinic_name);
    setCityStrictness(item.city_strictness);
    setExpandedPageUrls(new Set());
    setUrlFieldError(null);
    setError(null);
  }, [loadedFromHistory?.token]);

  const togglePageExpanded = (pageUrl: string) => {
    setExpandedPageUrls((prev) => {
      const next = new Set(prev);
      if (next.has(pageUrl)) next.delete(pageUrl);
      else next.add(pageUrl);
      return next;
    });
  };

  const handleAudit = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      const msg = "請輸入牙醫診所官網網址（例如 https://example-dental.com.tw）";
      setUrlFieldError(msg);
      setError(msg);
      urlInputRef.current?.focus();
      return;
    }
    const formatErr = validateClinicUrlInput(trimmed);
    if (formatErr) {
      setUrlFieldError(formatErr);
      setError(formatErr);
      urlInputRef.current?.focus();
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setUrlFieldError(null);
    setError(null);
    setProgressText(null);
    setExpandedPageUrls(new Set());

    try {
      const isFullCrawl = maxPages === 0;
      const targetCap = isFullCrawl ? 25 : maxPages;

      if (!isFullCrawl && targetCap <= 3) {
        setProgressText(`正在掃描最多 ${targetCap} 個頁面…`);
        const singleReport = await postAuditRequestSafe(
          {
            url: normalizedUrl,
            clinic_name: clinicName.trim() || undefined,
            city_strictness: cityStrictness,
            max_pages: targetCap,
            crawl_all: false,
            enabled_packs: enabledPacks,
          },
          controller.signal
        );
        setReport(singleReport);
        onAuditCompleted?.(singleReport);
        return;
      }

      setProgressText(
        isFullCrawl ? "正在掃描首頁並探索全站頁面…" : `正在掃描第 1 / ${targetCap} 頁…`
      );
      const rootReport = await postAuditRequestSafe(
        {
          url: normalizedUrl,
          clinic_name: clinicName.trim() || undefined,
          city_strictness: cityStrictness,
          max_pages: 1,
          crawl_all: false,
          enabled_packs: enabledPacks,
        },
        controller.signal
      );

      const batchReports: ClinicAuditReport[] = [rootReport];
      const visitedKeys = new Set<string>([normalizeClientUrlKey(rootReport.base_url)]);
      const discoveredKeys = new Set<string>([normalizeClientUrlKey(rootReport.base_url)]);
      const queue: string[] = [];

      const enqueueLinks = (links?: string[]) => {
        for (const link of links || []) {
          const key = normalizeClientUrlKey(link);
          discoveredKeys.add(key);
          if (!visitedKeys.has(key) && !queue.some((q) => normalizeClientUrlKey(q) === key)) {
            queue.push(link);
          }
        }
      };
      enqueueLinks(rootReport.discovered_links);

      const BATCH_SIZE = 2;
      const maxBatches = Math.ceil((targetCap - 1) / BATCH_SIZE) + 2;
      let scannedPagesCount = rootReport.pages_scanned;
      let batchIndex = 0;
      let failedBatches = 0;

      while (scannedPagesCount < targetCap && queue.length > 0 && batchIndex < maxBatches) {
        if (controller.signal.aborted) return;
        const remaining = targetCap - scannedPagesCount;
        const batchUrls = queue.splice(0, Math.min(BATCH_SIZE, remaining));
        for (const u of batchUrls) visitedKeys.add(normalizeClientUrlKey(u));
        batchIndex++;

        setProgressText(
          `正在分批掃描：已完成 ${scannedPagesCount} / ${targetCap} 頁（站內共探索 ${discoveredKeys.size} 頁）…`
        );

        try {
          const subReport = await postAuditRequestSafe(
            {
              url: rootReport.base_url,
              clinic_name: rootReport.clinic_name,
              city_strictness: cityStrictness,
              max_pages: batchUrls.length,
              crawl_all: false,
              target_urls: batchUrls,
              is_subpage_batch: true,
              enabled_packs: enabledPacks,
            },
            controller.signal
          );
          batchReports.push(subReport);
          scannedPagesCount += subReport.pages_scanned;
          if (isFullCrawl) {
            enqueueLinks(subReport.discovered_links);
          }
        } catch (batchErr) {
          if (batchErr instanceof DOMException && batchErr.name === "AbortError") return;
          failedBatches++;
          if (failedBatches >= 3) break;
        }
      }

      let crawlTruncatedReason: string | undefined;
      if (isFullCrawl && queue.length > 0) {
        crawlTruncatedReason = `站內共探索到 ${discoveredKeys.size} 個頁面，已優先完成 ${scannedPagesCount} 頁掃描（單次全抽檢上限 ${targetCap} 頁）`;
      } else if (failedBatches > 0) {
        crawlTruncatedReason = `已完成 ${scannedPagesCount} 頁掃描（另有 ${failedBatches} 批頁面因目標網站回應逾時或阻擋略過）`;
      }

      const merged = mergeClinicAuditBatches(batchReports, {
        crawlAll: isFullCrawl,
        discoveredLinksCount: discoveredKeys.size,
        crawlTruncatedReason,
      });

      setReport(merged);
      onAuditCompleted?.(merged);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "官網掃描發生未知錯誤");
    } finally {
      setLoading(false);
      setProgressText(null);
    }
  };

  const buildOutreachPitch = (r: ClinicAuditReport, style: "warm_intro" | "cold_outreach") => {
    const topIssues = getDisplayIssues(r).slice(0, 3);
    const itemsText = topIssues
      .map((iss, i) => {
        const pageLabel =
          iss.affected_pages.length > 1
            ? `${iss.affected_pages[0]?.title.slice(0, 20)} 等 ${iss.affected_pages.length} 頁`
            : iss.affected_pages[0]?.title.slice(0, 24) || "官網";
        const precLine = iss.precedent_case
          ? `\n   → 真實裁罰案例：${iss.precedent_case.case_id}（${iss.precedent_case.jurisdiction}）`
          : "";
        return `${i + 1}. 【${iss.category_label}】「${iss.problem_excerpt}」（${pageLabel}）\n   → 法源與罰則：${iss.legal_basis}｜${iss.penalty_range}${precLine}\n   → 修改方向：${iss.how_to_fix}`;
      })
      .join("\n\n");

    const hasCriminalExposure = topIssues.some(
      (iss) => iss.category === "UNLICENSED_MEDICAL_PRACTICE"
    );
    const criminalAlertBlock = hasCriminalExposure
      ? "\n\n【緊急提醒】抽檢發現疑似非醫師執行口內／放射行為之描述（《醫師法》第 28 條屬刑事責任，非一般罰鍰），建議優先立即下架！"
      : "";

    if (style === "warm_intro") {
      return `${r.clinic_name} 院長您好：

剛幫貴院官網抽檢了 ${r.pages_scanned} 頁（去重後共檢出紅燈 ${r.total_red_findings} 項、黃燈 ${r.total_yellow_findings} 項），整理最容易被同業截圖檢舉的前 ${topIssues.length} 項重點給您優先排雷：

${itemsText || "（本次抽檢未發現明顯紅線字眼，整體合規度佳。）"}${criminalAlertBlock}

完整排雷清單（含每項法源連結與建議改法）我已存成 PDF，方便的話直接傳給您參考！`;
    }

    return `${r.clinic_name} 院長／執行長 您好：

我們針對貴院官網公開頁面抽檢 ${r.pages_scanned} 頁（去重後檢出紅燈 ${r.total_red_findings} 項、黃燈 ${r.total_yellow_findings} 項），先免費提供最容易遭同業截圖舉發的前 ${topIssues.length} 處高風險標的：

${itemsText || "（本次抽檢未命中明顯紅線詞，僅有部分官網法定標示可補強。）"}${criminalAlertBlock}

如需完整全站排雷報告或發稿前合規守門協助，歡迎直接回覆聯繫。`;
  };

  const handleCopyPitch = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(buildOutreachPitch(report, pitchStyle));
      setCopiedPitch(true);
      setTimeout(() => setCopiedPitch(false), 1800);
    } catch {
      // ignore
    }
  };

  const renderIssueCard = (issue: ClinicAuditIssue, idx: number) => {
    const isRed = issue.severity === "RED";
    const verifiedCits = issue.legal_citations.filter((c) => c.verified_by_whitelist);
    return (
      <article
        key={issue.issue_id}
        className={`p-4 sm:p-5 border-l-4 print-break-avoid space-y-4 ${
          isRed ? "border-l-[var(--danger)]" : "border-l-[var(--warning)]"
        }`}
      >
        {/* 頂部：問題編號＋紅黃燈＋類別＋影響頁數 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md px-2.5 py-1 text-sm font-bold text-[var(--on-accent)] tabular-nums ${
                isRed ? "bg-[var(--danger)]" : "bg-[var(--warning)]"
              }`}
            >
              #{idx + 1} {isRed ? "紅燈高危" : "黃燈提醒"}
            </span>
            <span className="rounded-md bg-[var(--surface-subtle)] px-2.5 py-1 text-sm font-bold text-[var(--ink)] border border-[var(--rule)]">
              {issue.category_label}
            </span>
          </div>
          <span className="text-xs sm:text-sm font-semibold text-[var(--ink-2)] tabular-nums">
            全站去重｜出現於 {issue.affected_pages.length} 頁
          </span>
        </div>

        {/* 1. 哪邊有問題（原文摘錄 ＋ 受影響頁面連結，移除 TYP-19 uppercase tracking-wider） */}
        <div className="space-y-2">
          <div className="text-sm font-bold text-[var(--ink)]">1. 哪邊有問題</div>
          <blockquote
            className={`border-l-3 px-4 py-2.5 text-base font-medium text-[var(--ink)] leading-relaxed ${
              isRed
                ? "border-[var(--danger-rule)] bg-[var(--danger-soft)]"
                : "border-[var(--warning-rule)] bg-[var(--warning-soft)]"
            }`}
          >
            「{issue.problem_excerpt}」
          </blockquote>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold text-[var(--ink-2)]">受影響頁面：</span>
            {issue.affected_pages.map((pg) => {
              const safePgHref = toSafeExternalHref(pg.url);
              return safePgHref ? (
                <a
                  key={pg.url}
                  href={safePgHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[var(--accent-ink)] hover:underline break-all"
                >
                  {pg.title.slice(0, 28)}
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </a>
              ) : (
                <span key={pg.url} className="font-semibold text-[var(--ink-2)] break-all">
                  {pg.title.slice(0, 28)}
                </span>
              );
            })}
          </div>
        </div>

        {/* 2–5. 單層分隔格線呈現四項核心情報（消除三層巢狀圓角框 LAY-08） */}
        <div className="grid grid-cols-1 md:grid-cols-2 border-y border-[var(--rule)] divide-y md:divide-y-0 divide-[var(--rule)] text-sm sm:text-base">
          {/* 2. 踩到啥紅線 */}
          <div className="py-3 md:pr-4 md:border-r md:border-b border-[var(--rule)] space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--danger-ink)]">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              2. 踩到啥紅線
            </div>
            <p className="prose-measure text-[var(--ink)] leading-relaxed">{issue.redline_reason}</p>
          </div>

          {/* 3. 法源 */}
          <div className="py-3 md:pl-4 md:border-b border-[var(--rule)] space-y-1.5 min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink-2)]">
              <Scale className="h-4 w-4 shrink-0" aria-hidden="true" />
              3. 法源依據
            </div>
            {verifiedCits.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {verifiedCits.map((cit, cIdx) => {
                  const safeCitHref = toSafeExternalHref(cit.source_url);
                  return safeCitHref ? (
                    <a
                      key={cIdx}
                      href={safeCitHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--success-rule)] bg-[var(--success-soft)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--success-ink)] hover:brightness-95"
                    >
                      <span>{cit.citation_label}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span
                      key={cIdx}
                      className="inline-flex items-center rounded-md border border-[var(--success-rule)] bg-[var(--success-soft)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--success-ink)]"
                    >
                      {cit.citation_label}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="font-semibold text-[var(--ink)]">{issue.legal_basis}</p>
            )}
          </div>

          {/* 4. 有誰被罰過 */}
          <div className="py-3 md:pr-4 md:border-r border-[var(--rule)] space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink-2)]">
              <Gavel className="h-4 w-4 shrink-0" aria-hidden="true" />
              4. 有誰被罰過（已核實公開案號）
            </div>
            {issue.precedent_case ? (
              <div className="space-y-1 text-[var(--ink)] leading-relaxed">
                <div className="font-bold tabular-nums">
                  {issue.precedent_case.case_id}（{issue.precedent_case.jurisdiction}）
                </div>
                {issue.precedent_case.offending_summary && (
                  <p className="text-sm text-[var(--ink-2)]">
                    違規態樣：{issue.precedent_case.offending_summary}
                  </p>
                )}
                {toSafeExternalHref(issue.precedent_case.source_url) && (
                  <a
                    href={toSafeExternalHref(issue.precedent_case.source_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[var(--accent-ink)] hover:underline"
                  >
                    前往官方訴願系統查核案號
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </a>
                )}
              </div>
            ) : (
              <p className="text-sm text-[var(--ink-2)] leading-relaxed">
                本庫尚無直接收錄之同類公開案號，依現行有效法條與函釋認定（絕不捏造案號）。
              </p>
            )}
          </div>

          {/* 5. 罰多少 */}
          <div className="py-3 md:pl-4 space-y-1 min-w-0 bg-[var(--danger-soft)] md:px-4">
            <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--danger-ink)]">
              <Banknote className="h-4 w-4 shrink-0" aria-hidden="true" />
              5. 罰多少（法定罰則／判例金額）
            </div>
            <p className="font-semibold text-[var(--danger-ink)] leading-relaxed tabular-nums">
              {issue.penalty_range}
            </p>
            {issue.precedent_case && (
              <p className="text-xs sm:text-sm text-[var(--ink)] tabular-nums">
                {issue.precedent_case.fine_amount_twd > 0
                  ? `上述判例實判：NT$ ${issue.precedent_case.fine_amount_twd.toLocaleString()}`
                  : issue.precedent_case.fine_amount_note || "訴願駁回維持裁處"}
              </p>
            )}
          </div>
        </div>

        {/* 6. 建議怎麼改（左色條提示帶，非巢狀圓角卡片 LAY-08） */}
        <div className="border-l-3 border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3 space-y-1 text-sm sm:text-base">
          <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--accent-ink)]">
            <Wrench className="h-4 w-4 shrink-0" aria-hidden="true" />
            6. 建議怎麼改（修改方向指引，請由院方確認後自行修訂）
          </div>
          <p className="prose-measure font-medium text-[var(--ink)] leading-relaxed">
            {issue.how_to_fix}
          </p>
        </div>
      </article>
    );
  };

  const allIssues = report ? getDisplayIssues(report) : [];
  const visibleIssues = reportMode === "lead_magnet" ? allIssues.slice(0, 3) : allIssues;

  return (
    <div className="space-y-6">
      {/* 官網排雷輸入表單 */}
      <section className="no-print surface-card rounded-2xl p-4 sm:p-6 space-y-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)]">
            官網排雷體檢（全站去重・直列六大核心情報）
          </h2>
          <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1 leading-relaxed">
            自動抽檢診所官網頁面並合併重複項目，直接告訴院長：<strong>哪邊有問題、踩到啥紅線、法源、有誰被罰過、罰多少、建議怎麼改</strong>。
          </p>
        </div>

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 min-w-0">
            <label
              htmlFor="audit-clinic-url"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              診所官網網址（URL）
            </label>
            <input
              ref={urlInputRef}
              id="audit-clinic-url"
              type="url"
              maxLength={2048}
              aria-invalid={Boolean(urlFieldError)}
              aria-describedby={urlFieldError ? "audit-url-field-error" : undefined}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (urlFieldError) setUrlFieldError(null);
              }}
              onBlur={() => setUrlFieldError(validateClinicUrlInput(url))}
              placeholder="https://your-dental-clinic.com.tw"
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            />
            {urlFieldError && (
              <p
                id="audit-url-field-error"
                className="mt-1.5 text-sm font-medium text-[var(--danger-ink)]"
              >
                {urlFieldError}
              </p>
            )}
          </div>

          <div className="min-w-0">
            <label
              htmlFor="audit-clinic-name"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              診所名稱（選填，留空自動擷取）
            </label>
            <input
              id="audit-clinic-name"
              type="text"
              maxLength={120}
              value={clinicName}
              onChange={(e) => setClinicName(e.target.value)}
              placeholder="例如：○○牙醫診所"
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 min-w-0">
            <div className="min-w-0">
              <label
                htmlFor="audit-max-pages"
                className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
              >
                抽檢頁數
              </label>
              <select
                id="audit-max-pages"
                value={maxPages}
                onChange={(e) => setMaxPages(Number(e.target.value))}
                className="form-control w-full min-h-[46px] rounded-xl px-3 py-2.5 text-base"
              >
                <option value={1}>僅首頁／單頁</option>
                <option value={3}>最多 3 頁</option>
                <option value={4}>最多 4 頁</option>
                <option value={6}>最多 6 頁</option>
                <option value={0}>全抽檢（上限 25 頁）</option>
              </select>
            </div>
            <div className="min-w-0">
              <label
                htmlFor="audit-strictness"
                className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
              >
                執法尺度
              </label>
              <select
                id="audit-strictness"
                value={cityStrictness}
                onChange={(e) => setCityStrictness(e.target.value as CityStrictness)}
                className="form-control w-full min-h-[46px] rounded-xl px-3 py-2.5 text-base"
              >
                <option value="taipei_strict">台北市極嚴格</option>
                <option value="six_municipalities">六都標準</option>
                <option value="general_county">一般縣市</option>
              </select>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] p-4 text-sm sm:text-base text-[var(--danger-ink)] flex items-center gap-2.5 font-medium"
          >
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[var(--rule)]">
          <p className="prose-measure text-sm text-[var(--ink-2)] leading-relaxed">
            支援公開靜態／SSR 官網；若遇防爬蟲保護，可直接貼內文至「單篇文案／圖卡審查」。
          </p>
          <button
            type="button"
            disabled={loading}
            onClick={handleAudit}
            className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-base font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer min-h-[48px]"
          >
            {loading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                {progressText || "正在爬取並去重分析中…"}
              </>
            ) : (
              <>
                <Globe className="h-5 w-5" aria-hidden="true" />
                {maxPages === 0 ? "開始全站抽檢排雷" : "開始官網排雷體檢"}
              </>
            )}
          </button>
        </div>
      </section>

      {/* 體檢報告輸出區 */}
      <div aria-live="polite">
        {report && (
          <div className="space-y-5">
            {/* 模式切換與列印列（全鈕 >= 44px RSP-03） */}
            <div className="no-print surface-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl p-3">
              <div
                className="flex flex-col sm:inline-flex sm:flex-row rounded-xl bg-[var(--surface-subtle)] p-1 gap-1 border border-[var(--rule)]"
                role="group"
                aria-label="切換報告顯示模式"
              >
                <button
                  type="button"
                  aria-pressed={reportMode === "full"}
                  onClick={() => setReportMode("full")}
                  className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors cursor-pointer min-h-[44px] tabular-nums ${
                    reportMode === "full"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "text-[var(--ink)] hover:bg-[var(--surface-raised)]"
                  }`}
                >
                  完整去重清單（共 {allIssues.length} 項）
                </button>
                <button
                  type="button"
                  aria-pressed={reportMode === "lead_magnet"}
                  onClick={() => setReportMode("lead_magnet")}
                  className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors cursor-pointer min-h-[44px] ${
                    reportMode === "lead_magnet"
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "text-[var(--ink)] hover:bg-[var(--surface-raised)]"
                  }`}
                >
                  Top 3 重點預覽＋通知話術
                </button>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[44px]"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                列印或另存 PDF 報告
              </button>
            </div>

            {/* 精簡總覽（零重複廢話） */}
            <section className="surface-card rounded-2xl overflow-hidden print-break-avoid">
              <div className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[var(--rule)]">
                <div className="min-w-0">
                  <h3 className="text-xl font-extrabold text-[var(--ink)] leading-snug">
                    {report.clinic_name} — 官網合規排雷報告
                  </h3>
                  <p className="text-sm text-[var(--ink-2)] mt-1 break-all tabular-nums">
                    {report.base_url} ｜ {STRICTNESS_LABELS[report.city_strictness]} ｜{" "}
                    {new Date(report.created_at).toLocaleString("zh-TW")}
                  </p>
                  {report.applied_packs && report.applied_packs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <span className="text-xs font-semibold text-[var(--ink-2)]">套用法規包：</span>
                      {report.applied_packs.map((pack) => (
                        <span
                          key={pack.pack_id}
                          className="inline-flex items-center rounded-md border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-mono font-semibold text-[var(--ink)] tabular-nums"
                        >
                          {pack.pack_id}@{pack.version}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="shrink-0">
                  {report.overall_risk === "RED" && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--danger)] px-4 py-2 text-base font-bold text-[var(--on-accent)]">
                      <AlertOctagon className="h-5 w-5" aria-hidden="true" />
                      高危紅燈（優先修正）
                    </span>
                  )}
                  {report.overall_risk === "YELLOW" && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--warning)] px-4 py-2 text-base font-bold text-[var(--on-accent)]">
                      <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                      中度提醒（建議補齊）
                    </span>
                  )}
                  {report.overall_risk === "GREEN" && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--success)] px-4 py-2 text-base font-bold text-[var(--on-accent)]">
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      低風險（未檢出紅線）
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--rule)]">
                <div className="p-4 bg-[var(--surface-raised)]">
                  <div className="text-sm font-semibold text-[var(--ink-2)]">
                    {report.crawl_all ? "全抽檢掃描頁面" : "已抽檢頁面"}
                  </div>
                  <div className="text-2xl font-extrabold text-[var(--ink)] mt-1 tabular-nums">
                    {report.pages_scanned} <span className="text-sm font-normal">頁</span>
                  </div>
                  {report.crawl_truncated_reason && (
                    <p className="text-xs text-[var(--ink-2)] mt-1 leading-snug">
                      {report.crawl_truncated_reason}
                    </p>
                  )}
                </div>
                <div className="p-4 bg-[var(--danger-soft)]">
                  <div className="text-sm font-semibold text-[var(--danger-ink)]">去重後紅燈項目</div>
                  <div className="text-2xl font-extrabold text-[var(--danger-ink)] mt-1 tabular-nums">
                    {report.total_red_findings} <span className="text-sm font-normal">項</span>
                  </div>
                </div>
                <div className="p-4 bg-[var(--warning-soft)]">
                  <div className="text-sm font-semibold text-[var(--warning-ink)]">去重後黃燈項目</div>
                  <div className="text-2xl font-extrabold text-[var(--warning-ink)] mt-1 tabular-nums">
                    {report.total_yellow_findings} <span className="text-sm font-normal">項</span>
                  </div>
                </div>
                <div className="p-4 bg-[var(--neutral-strong)] text-[var(--on-accent)]">
                  <div className="text-sm text-[var(--neutral-on-dark-muted)] font-semibold">
                    最高風險暴露
                  </div>
                  <div className="text-sm font-semibold leading-relaxed mt-1 text-[var(--neutral-on-dark-warn)]">
                    {report.estimated_penalty_exposure}
                  </div>
                </div>
              </div>
            </section>

            {/* 核心主體：全站去重六大情報清單 */}
            <section className="surface-card rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-base sm:text-lg font-bold text-[var(--ink)] flex items-center gap-2 tabular-nums">
                  <FileSearch className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                  {reportMode === "lead_magnet"
                    ? `優先排雷 Top ${visibleIssues.length} 問題（已去重）`
                    : `全站去重問題清單（共 ${visibleIssues.length} 項｜紅燈優先）`}
                </h4>
                <span className="text-xs sm:text-sm text-[var(--ink-2)]">
                  重複出現於多頁之相同問題已合併為 1 筆
                </span>
              </div>

              {visibleIssues.length === 0 ? (
                <div className="bg-[var(--success-soft)] p-5 text-base text-[var(--success-ink)] leading-relaxed prose-measure">
                  本次抽檢之 {report.pages_scanned} 個頁面未發現紅線詞或法定義務缺漏。仍建議定期盤點社群貼文（IG／FB／Threads）與受僱醫師個人帳號。
                </div>
              ) : (
                <div className="divide-y divide-[var(--rule)]">
                  {visibleIssues.map((issue, idx) => renderIssueCard(issue, idx))}
                </div>
              )}
            </section>

            {/* Top 3 預覽模式專屬：簡短通知院長話術 */}
            {reportMode === "lead_magnet" && (
              <section className="no-print rounded-2xl border border-[var(--accent-rule)] bg-[var(--accent-soft)] p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-base font-bold text-[var(--accent-ink)] flex items-center gap-1.5">
                    <Mail className="h-5 w-5 shrink-0" aria-hidden="true" />
                    給院長的精簡通知範本
                  </h4>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={pitchStyle === "warm_intro"}
                      onClick={() => setPitchStyle("warm_intro")}
                      className={`rounded-xl px-3.5 py-2 text-sm font-bold transition-colors cursor-pointer min-h-[44px] ${
                        pitchStyle === "warm_intro"
                          ? "bg-[var(--neutral-strong)] text-[var(--on-accent)]"
                          : "bg-[var(--surface-raised)] text-[var(--ink)] border border-[var(--rule-strong)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      熟識院長版
                    </button>
                    <button
                      type="button"
                      aria-pressed={pitchStyle === "cold_outreach"}
                      onClick={() => setPitchStyle("cold_outreach")}
                      className={`rounded-xl px-3.5 py-2 text-sm font-bold transition-colors cursor-pointer min-h-[44px] ${
                        pitchStyle === "cold_outreach"
                          ? "bg-[var(--neutral-strong)] text-[var(--on-accent)]"
                          : "bg-[var(--surface-raised)] text-[var(--ink)] border border-[var(--rule-strong)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      陌生開發版
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyPitch}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer min-h-[44px]"
                    >
                      {copiedPitch ? (
                        <>
                          <Check className="h-4 w-4" aria-hidden="true" />
                          已複製話術
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" aria-hidden="true" />
                          複製通知話術
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <pre className="whitespace-pre-wrap break-words rounded-xl bg-[var(--surface-raised)] border border-[var(--accent-rule)] p-4 text-sm sm:text-base leading-relaxed text-[var(--ink)] font-sans">
                  {buildOutreachPitch(report, pitchStyle)}
                </pre>
              </section>
            )}

            {/* 完整模式專屬：1 頁 1 行精簡掃描頁面表（不再重複洗版大卡片） */}
            {reportMode === "full" && (
              <section className="surface-card rounded-2xl overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--rule)] bg-[var(--surface-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-base font-bold text-[var(--ink)] tabular-nums">
                    已掃描頁面一覽（共 {report.pages.length} 頁｜僅需追查細節時展開）
                  </h4>
                </div>
                <div className="divide-y divide-[var(--rule)]">
                  {report.pages.map((page, pageIdx) => {
                    const isExpanded = expandedPageUrls.has(page.url);
                    const contentFindingsCount = page.full_review.findings.filter(
                      (f) => f.source !== "website_check"
                    ).length;
                    return (
                      <div key={page.url} className="p-3.5 sm:px-5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0 flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-md px-2.5 py-0.5 text-xs font-bold text-[var(--on-accent)] shrink-0 tabular-nums ${
                                contentFindingsCount > 0 && page.overall_risk === "RED"
                                  ? "bg-[var(--danger)]"
                                  : page.overall_risk === "GREEN"
                                  ? "bg-[var(--success)]"
                                  : "bg-[var(--warning)]"
                              }`}
                            >
                              {pageIdx === 0 ? "首頁" : `子頁 ${pageIdx}`}
                            </span>
                            {toSafeExternalHref(page.url) ? (
                              <a
                                href={toSafeExternalHref(page.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-sm sm:text-base font-bold text-[var(--ink)] hover:text-[var(--accent-ink)] hover:underline inline-flex items-center gap-1 truncate max-w-full"
                              >
                                {page.page_title}
                                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="text-sm sm:text-base font-bold text-[var(--ink)] truncate max-w-full">
                                {page.page_title}
                              </span>
                            )}
                            <span className="text-xs sm:text-sm text-[var(--ink-2)] tabular-nums">
                              文案風險 {contentFindingsCount} 項
                              {page.website_check.missing_items.length > 0
                                ? `・標示缺漏 ${page.website_check.missing_items.length} 項`
                                : "・標示完備"}
                            </span>
                          </div>

                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => togglePageExpanded(page.url)}
                            className="no-print shrink-0 inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer min-h-[44px]"
                          >
                            {isExpanded ? (
                              <>
                                收合原頁明細
                                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                              </>
                            ) : (
                              <>
                                查看原頁明細
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                              </>
                            )}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="mt-4 pt-4 border-t border-[var(--rule)]">
                            <ReviewResultView result={page.full_review} hidePrintButton />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* 次要提醒改收合，不佔主視覺 */}
            <details className="no-print surface-subtle rounded-xl border border-[var(--rule)] px-4 py-2 text-sm text-[var(--ink-2)]">
              <summary className="cursor-pointer font-semibold text-[var(--ink)] select-none min-h-[44px] flex items-center">
                額外合規提醒：2026《醫療法》第 84 條醫師個人社群監督與官網報備查（點此展開）
              </summary>
              <ul className="mt-2 pb-2 list-disc pl-5 space-y-1.5 leading-relaxed">
                <li>
                  官網網址須向所在地衛生局完成<strong>報備查</strong>（網際網路辦法第 3 條）；本系統僅能檢查網頁公開文字，無法查詢衛生局內部備查紀錄。
                </li>
                <li>
                  2026 年修法後執業醫師可於個人 IG／Threads／Reels 宣傳所屬診所，但診所負連帶監督責任；網紅 KOL 仍全面禁止為醫療廣告。
                </li>
                <li>
                  保留本報告稽核編號{" "}
                  <code className="font-mono font-bold text-[var(--ink)] break-all">
                    {report.audit_id}
                  </code>{" "}
                  作為發稿前自主檢核存證。
                </li>
              </ul>
            </details>

            {/* 報告免責聲明 */}
            <div className="surface-subtle rounded-xl p-4 text-sm leading-relaxed text-[var(--ink-2)]">
              {report.system_disclaimer}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
