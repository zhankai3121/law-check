import type {
  ClinicAuditIssue,
  ClinicAuditReport,
  ClinicPageAuditSummary,
  RiskLevel,
} from "@/types/compliance";

export function auditIssuePriorityScore(
  cat: string,
  sev: string,
  isWebsiteObligation = false
): number {
  let s = sev === "RED" ? 100 : 30;
  if (cat === "UNLICENSED_MEDICAL_PRACTICE") s += 65;
  if (cat === "REGENERATIVE_MEDICINE") s += 50;
  if (cat === "PROMOTION_INDUCEMENT") s += 35;
  if (cat === "EXAGGERATION_SUPERLATIVE") s += 25;
  if (cat === "TFDA_OFF_LABEL") s += 20;
  if (cat === "BEFORE_AFTER_IMAGE") s += 15;
  if (cat === "KOL_OR_UNAUTHORIZED_PUBLISHER") s += 15;
  if (isWebsiteObligation) s -= 25;
  return s;
}

/**
 * 將多批分頁掃描產出之 ClinicAuditReport 合併為單一去重報告（純函式，前後端共用）。
 * 用於「全抽檢」分批掃描模式，避免單次 Cloudflare Worker 呼叫超過 10ms CPU 或 50 次子請求上限。
 */
export function mergeClinicAuditBatches(
  batches: ClinicAuditReport[],
  meta?: {
    crawlAll?: boolean;
    discoveredLinksCount?: number;
    crawlTruncatedReason?: string;
  }
): ClinicAuditReport {
  if (batches.length === 0) {
    throw new Error("無可合併之掃描批次資料");
  }

  const root = batches[0];
  const mergedPages: ClinicPageAuditSummary[] = [];
  const seenPageUrls = new Set<string>();

  for (const batch of batches) {
    for (const p of batch.pages) {
      if (!seenPageUrls.has(p.url)) {
        seenPageUrls.add(p.url);
        mergedPages.push(p);
      }
    }
  }

  // 合併並跨批次去重 deduplicated_issues
  const issueMap = new Map<string, ClinicAuditIssue & { _priority: number }>();

  for (const batch of batches) {
    for (const iss of batch.deduplicated_issues || []) {
      const isWebObl =
        iss.category === "MISSING_DISCLOSURE" &&
        /(禁止任何網際網路|製作或更新日期|內容來源或參考文獻|適應症、禁忌症、副作用|聯絡電話／地址)/.test(
          iss.problem_excerpt
        );
      const dedupKey =
        iss.dedup_key ||
        `${iss.category}:${iss.problem_excerpt.replace(/[…\s]/g, "").slice(0, 32)}`;

      const existing = issueMap.get(dedupKey);
      if (existing) {
        for (const pg of iss.affected_pages) {
          if (!existing.affected_pages.some((p) => p.url === pg.url)) {
            existing.affected_pages.push(pg);
          }
        }
        if (iss.severity === "RED" && existing.severity !== "RED") {
          existing.severity = "RED";
          existing._priority = auditIssuePriorityScore(iss.category, "RED", isWebObl);
        }
        if (!existing.precedent_case && iss.precedent_case) {
          existing.precedent_case = iss.precedent_case;
        }
        continue;
      }

      issueMap.set(dedupKey, {
        ...iss,
        affected_pages: [...iss.affected_pages],
        _priority: auditIssuePriorityScore(iss.category, iss.severity, isWebObl),
      });
    }
  }

  const mergedIssues: ClinicAuditIssue[] = Array.from(issueMap.values())
    .sort((a, b) => b._priority - a._priority || b.affected_pages.length - a.affected_pages.length)
    .map(({ _priority: _ignored, ...rest }) => rest);

  // 合併 top_3_fatal_findings（相容舊欄位）
  const allTop = batches.flatMap((b) => b.top_3_fatal_findings || []);
  const uniqueTop: ClinicAuditReport["top_3_fatal_findings"] = [];
  const seenTopKeys = new Set<string>();
  for (const item of allTop.sort(
    (a, b) =>
      auditIssuePriorityScore(b.category, b.severity, b.source === "website_check") -
      auditIssuePriorityScore(a.category, a.severity, a.source === "website_check")
  )) {
    const key =
      item.source === "website_check"
        ? "website_check:summary"
        : `${item.category}:${item.quote.replace(/[…\s]/g, "").slice(0, 22)}`;
    if (!seenTopKeys.has(key)) {
      seenTopKeys.add(key);
      uniqueTop.push(item);
    }
    if (uniqueTop.length >= 3) break;
  }

  const redCount = mergedIssues.filter((i) => i.severity === "RED").length;
  const yellowCount = mergedIssues.filter((i) => i.severity === "YELLOW").length;

  let overallRisk: RiskLevel = "GREEN";
  if (redCount > 0) overallRisk = "RED";
  else if (yellowCount > 0) overallRisk = "YELLOW";

  const hasUnlicensedPractice = mergedIssues.some(
    (f) => f.category === "UNLICENSED_MEDICAL_PRACTICE"
  );
  const hasRegen = mergedIssues.some((f) => f.category === "REGENERATIVE_MEDICINE");
  const includesMedicalPack =
    !root.enabled_packs || root.enabled_packs.includes("tw-medical-dental");
  let penaltyExposure = "低風險：目前抽檢頁面未發現明顯紅線違規";
  if (hasUnlicensedPractice) {
    penaltyExposure =
      "極高刑事風險：疑涉《醫師法》第 28 條非醫師越界操作／密醫罪（處 6 月–5 年有期徒刑，得併科 NT$ 30 萬–150 萬元刑事罰金），請立即檢視下架";
  } else if (hasRegen) {
    penaltyExposure = "極高危：檢出再生醫療相關詞彙，行政罰鍰上看 NT$ 20 萬 – 2,000 萬元";
  } else if (!includesMedicalPack) {
    if (redCount > 0) {
      penaltyExposure =
        "高風險：存在明確紅燈違規詞彙（依所啟用之食安／化粧品／醫材法規包，行政罰鍰最高可達 NT$ 4 萬–500 萬元）";
    } else if (yellowCount > 0) {
      penaltyExposure = "中度灰區風險：發現疑似誇張或待補齊佐證之字眼，建議上架前修改";
    }
  } else if (redCount >= 3) {
    penaltyExposure =
      "極高風險：多項紅燈違規，單次行政罰鍰 NT$ 5 萬–25 萬元；一年內受處罰達 3 次，恐停業並吊銷負責醫師證書 1 年";
  } else if (redCount > 0) {
    penaltyExposure = "高風險：存在明確觸法字眼，單次行政罰鍰 NT$ 5 萬–25 萬元";
  } else if (yellowCount > 0) {
    penaltyExposure = "中度灰區風險：僅發現官網標示義務缺漏或灰區字眼，建議儘速補齊";
  }

  const engineMode = batches.some((b) => b.engine_mode === "gemini_full")
    ? "gemini_full"
    : "local_rule_fallback";

  const appliedPackMap = new Map<string, NonNullable<ClinicAuditReport["applied_packs"]>[number]>();
  for (const b of batches) {
    for (const ap of b.applied_packs || []) {
      appliedPackMap.set(ap.pack_id, ap);
    }
  }

  return {
    audit_id: root.audit_id,
    created_at: root.created_at,
    clinic_name: root.clinic_name,
    base_url: root.base_url,
    engine_mode: engineMode,
    kb_version: root.kb_version,
    city_strictness: root.city_strictness,
    pages_scanned: mergedPages.length,
    crawl_all: meta?.crawlAll ?? root.crawl_all,
    discovered_links_count: meta?.discoveredLinksCount ?? root.discovered_links_count,
    crawl_truncated_reason: meta?.crawlTruncatedReason ?? root.crawl_truncated_reason,
    enabled_packs: root.enabled_packs,
    applied_packs: Array.from(appliedPackMap.values()),
    overall_risk: overallRisk,
    total_red_findings: redCount,
    total_yellow_findings: yellowCount,
    estimated_penalty_exposure: penaltyExposure,
    deduplicated_issues: mergedIssues,
    top_3_fatal_findings: uniqueTop,
    pages: mergedPages,
    system_disclaimer: root.system_disclaimer,
  };
}
