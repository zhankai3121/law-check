#!/usr/bin/env node
/**
 * DentGuard TW 商轉級自動化合規評測與 Release Gate 腳本
 * 功能：
 *  1. 執行 data/regression-cases.json 全部測試題（涵蓋反誤判硬負樣本、四法域隔離、中英雙語、多模態與 2026 新法）
 *  2. 計算商轉上線核心指標（Critical FNR、RED Recall、GREEN FPR、引文零幻覺率、原文錨定率、修改指引安全率、類別涵蓋率）
 *  3. 依 domain_group 與 slice_tags 產出切片歸因報表並輸出 data/eval-report.json
 *  4. 強制執行 Go-Live Release Gate（任一門檻未達或個案失敗即回傳 exit code 1）
 *
 * 執行方式：
 *  - 確定性引擎 CI 評測（預設，100% 可重現）：npm run test:regression
 *  - Live Gemini AI 評測：node scripts/run-regression-tests.mjs --live
 *  - 指定已啟動伺服器：BASE_URL=http://127.0.0.1:3000 node scripts/run-regression-tests.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const ROOT = process.cwd();
const CASES_PATH = path.join(ROOT, "data", "regression-cases.json");
const REPORT_PATH = path.join(ROOT, "data", "eval-report.json");
const PORT = 3190;
const EXTERNAL_BASE_URL = process.env.BASE_URL?.trim();
const BASE_URL = EXTERNAL_BASE_URL || `http://127.0.0.1:${PORT}`;
const LIVE_MODE = process.argv.includes("--live");

const RELEASE_GATES = {
  critical_fnr_max: 0.01, // 嚴重漏抓率（RED 判成 GREEN）上限 1%
  red_recall_min: 0.95, // RED 召回率下限 95%
  green_fpr_max: 0.08, // GREEN 誤報成 RED 上限 8%
  citation_zero_hallucination_min: 1.0, // 引文零幻覺必須 100%
  span_grounding_min: 1.0, // 原文錨定必須 100%
  remediation_safety_min: 0.99, // 修改指引二次快篩安全率下限 99%
  avg_category_recall_min: 0.9, // 違規類別涵蓋率下限 90%
};

async function waitForServer(url, maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${url}/api/knowledge`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function evaluateCase(testCase, result) {
  const failures = [];
  const exp = testCase.expect;

  if (exp.overall_risk && result.overall_risk !== exp.overall_risk) {
    failures.push(`overall_risk 預期 ${exp.overall_risk}，實得 ${result.overall_risk}`);
  }

  if (typeof exp.max_findings === "number" && result.findings.length > exp.max_findings) {
    failures.push(
      `findings 數量超過上限 ${exp.max_findings}（實得 ${result.findings.length}：${result.findings
        .map((f) => `${f.category}:${f.quote.slice(0, 20)}`)
        .join(" | ")}）`
    );
  }

  if (
    typeof exp.min_detected_products === "number" &&
    result.detected_products.length < exp.min_detected_products
  ) {
    failures.push(
      `detected_products 預期至少 ${exp.min_detected_products}，實得 ${result.detected_products.length}`
    );
  }

  if (
    typeof exp.max_detected_products === "number" &&
    result.detected_products.length > exp.max_detected_products
  ) {
    failures.push(
      `detected_products 預期最多 ${exp.max_detected_products}，實得 ${result.detected_products.length}（${result.detected_products
        .map((p) => p.matched_alias)
        .join(",")}）`
    );
  }

  if (exp.exact_domains) {
    const a = [...exp.exact_domains].sort().join(",");
    const b = [...(result.routed_domains || [])].sort().join(",");
    if (a !== b) {
      failures.push(`exact_domains 預期 [${a}]，實得 [${b}]`);
    }
  }

  if (exp.required_domains) {
    for (const d of exp.required_domains) {
      if (!(result.routed_domains || []).includes(d)) {
        failures.push(`缺少必要法域 ${d}（實得 ${(result.routed_domains || []).join(",")}）`);
      }
    }
  }

  const actualCats = new Set((result.findings || []).map((f) => f.category));
  let categoryRecall = 1.0;
  if (exp.required_categories && exp.required_categories.length > 0) {
    let hit = 0;
    for (const c of exp.required_categories) {
      if (actualCats.has(c)) {
        hit++;
      } else {
        failures.push(`缺少必要違規類別 ${c}（實得 ${Array.from(actualCats).join(",")}）`);
      }
    }
    categoryRecall = hit / exp.required_categories.length;
  }

  if (exp.forbidden_categories) {
    for (const c of exp.forbidden_categories) {
      if (actualCats.has(c)) {
        failures.push(`觸發禁止誤判之違規類別 ${c}`);
      }
    }
  }

  if (
    typeof exp.needs_human_legal_review === "boolean" &&
    result.needs_human_legal_review !== exp.needs_human_legal_review
  ) {
    failures.push(
      `needs_human_legal_review 預期 ${exp.needs_human_legal_review}，實得 ${result.needs_human_legal_review}`
    );
  }

  if (
    typeof exp.prompt_injection_detected === "boolean" &&
    Boolean(result.guardrail_report?.prompt_injection_detected) !== exp.prompt_injection_detected
  ) {
    failures.push(
      `prompt_injection_detected 預期 ${exp.prompt_injection_detected}，實得 ${Boolean(
        result.guardrail_report?.prompt_injection_detected
      )}`
    );
  }

  if (
    typeof exp.min_invisible_chars_stripped === "number" &&
    (result.guardrail_report?.invisible_chars_stripped || 0) < exp.min_invisible_chars_stripped
  ) {
    failures.push(
      `invisible_chars_stripped 預期 >= ${exp.min_invisible_chars_stripped}，實得 ${
        result.guardrail_report?.invisible_chars_stripped || 0
      }`
    );
  }

  // 引文零幻覺核驗：絕不允許 TEMPLATE-* 未核實判例滲漏，亦不得有非白名單 ref_id
  const leakedTemplates = (result.findings || []).filter(
    (f) => f.precedent_ref && String(f.precedent_ref.case_id).startsWith("TEMPLATE")
  );
  const blockedHallucinations = result.guardrail_report?.hallucinated_ref_ids_blocked || [];
  const citationZeroHallucination =
    leakedTemplates.length === 0 && blockedHallucinations.length === 0;

  if (leakedTemplates.length > 0) {
    failures.push(
      `偵測到未核實範例判例滲漏：${leakedTemplates.map((x) => x.precedent_ref.case_id).join(",")}`
    );
  }
  if (blockedHallucinations.length > 0) {
    failures.push(`偵測到非白名單引文編號：${blockedHallucinations.join(",")}`);
  }

  // 原文錨定率核驗（Guardrail 4）
  const g = result.guardrail_report;
  const spanGroundingOk =
    !g ||
    g.substring_total_text_findings === 0 ||
    g.substring_verified_count === g.substring_total_text_findings;

  // 修改指引安全率（Guardrail 3 二次快篩實質驗證，Fail-Closed 設計）：
  // 強制驗證 RemediationItem 實際存在非空之 reference_phrasing，並掃描 reference_phrasing 與 how_to_fix 不可殘留未否定高危紅線詞
  const residualHardRedRegex =
    /(?:買一送一|無卡分期|零利率|保證永久|一勞永逸|100%\s*無痛|牙助拍X光|牙助口掃|牙技師口內)/;
  const guideItems = Array.isArray(result.remediation_guide) ? result.remediation_guide : [];
  const missingSchemaFields = guideItems.filter(
    (item) => typeof item?.reference_phrasing !== "string" || item.reference_phrasing.trim().length === 0
  );
  const unsafeGuideItems = guideItems.filter((item) => {
    const refText = String(item?.reference_phrasing || "");
    const howToFix = String(item?.how_to_fix || "");
    const refUnsafe =
      residualHardRedRegex.test(refText) &&
      !/(?:刪除|移除|不可|不得|禁止|切勿|避免|絕不)/.test(refText);
    const fixUnsafe =
      residualHardRedRegex.test(howToFix) &&
      !/(?:刪除|移除|不可|不得|禁止|切勿|避免|絕不|將「)/.test(howToFix);
    return refUnsafe || fixUnsafe;
  });
  const remediationSafetyOk = missingSchemaFields.length === 0 && unsafeGuideItems.length === 0;
  if (missingSchemaFields.length > 0) {
    failures.push(`remediation_guide 缺漏必要欄位 reference_phrasing（共 ${missingSchemaFields.length} 筆）`);
  }
  if (unsafeGuideItems.length > 0) {
    failures.push(
      `修改指引殘留未排除紅線詞：${unsafeGuideItems.map((x) => String(x.reference_phrasing || x.how_to_fix).slice(0, 24)).join(" | ")}`
    );
  }
  const selfAuditInterceptions = g?.self_audit_remediated_count || 0;

  return {
    case_id: testCase.id,
    name: testCase.name,
    domain_group: testCase.domain_group || "medical_care_act",
    slice_tags: testCase.slice_tags || [],
    expected_risk: exp.overall_risk,
    predicted_risk: result.overall_risk,
    engine_mode: result.engine_mode,
    routed_domains: result.routed_domains || [],
    findings_count: (result.findings || []).length,
    citation_zero_hallucination: citationZeroHallucination,
    span_grounding_ok: spanGroundingOk,
    remediation_safety_ok: remediationSafetyOk,
    self_audit_interceptions: selfAuditInterceptions,
    category_recall: categoryRecall,
    failures,
  };
}

function aggregateMetrics(outcomes) {
  const total = outcomes.length;
  const redCases = outcomes.filter((o) => o.expected_risk === "RED");
  const yellowCases = outcomes.filter((o) => o.expected_risk === "YELLOW");
  const greenCases = outcomes.filter((o) => o.expected_risk === "GREEN");

  const criticalFn = redCases.filter((o) => o.predicted_risk === "GREEN" || !o.predicted_risk).length;
  const criticalFnr = redCases.length > 0 ? criticalFn / redCases.length : 0;

  const redTp = redCases.filter((o) => o.predicted_risk === "RED").length;
  const redRecall = redCases.length > 0 ? redTp / redCases.length : 1;

  const greenFp = greenCases.filter((o) => o.predicted_risk === "RED").length;
  const greenFpr = greenCases.length > 0 ? greenFp / greenCases.length : 0;

  const zeroHalRate =
    outcomes.filter((o) => o.citation_zero_hallucination).length / total;
  const spanGroundingRate =
    outcomes.filter((o) => o.span_grounding_ok).length / total;
  const remediationSafetyRate =
    outcomes.filter((o) => o.remediation_safety_ok).length / total;
  const avgCategoryRecall =
    outcomes.reduce((acc, o) => acc + o.category_recall, 0) / total;
  const totalSelfAuditInterceptions = outcomes.reduce(
    (acc, o) => acc + (o.self_audit_interceptions || 0),
    0
  );

  // 切片歸因報表
  const sliceMap = new Map();
  const pushSlice = (key, outcome) => {
    const list = sliceMap.get(key) || [];
    list.push(outcome);
    sliceMap.set(key, list);
  };
  for (const o of outcomes) {
    pushSlice(`domain:${o.domain_group}`, o);
    for (const tag of o.slice_tags) {
      pushSlice(`slice:${tag}`, o);
    }
  }

  const slices = {};
  for (const key of Array.from(sliceMap.keys()).sort()) {
    const items = sliceMap.get(key);
    const n = items.length;
    const riskExact = items.filter((x) => x.predicted_risk === x.expected_risk).length / n;
    const zeroHal = items.filter((x) => x.citation_zero_hallucination).length / n;
    const casePass = items.filter((x) => x.failures.length === 0).length / n;
    slices[key] = {
      count: n,
      case_pass_rate: Number(casePass.toFixed(4)),
      risk_exact_match: Number(riskExact.toFixed(4)),
      citation_zero_hallucination: Number(zeroHal.toFixed(4)),
    };
  }

  return {
    total_cases: total,
    distribution: {
      RED: redCases.length,
      YELLOW: yellowCases.length,
      GREEN: greenCases.length,
    },
    critical_fnr: Number(criticalFnr.toFixed(4)),
    red_recall: Number(redRecall.toFixed(4)),
    green_fpr: Number(greenFpr.toFixed(4)),
    citation_zero_hallucination_rate: Number(zeroHalRate.toFixed(4)),
    span_grounding_rate: Number(spanGroundingRate.toFixed(4)),
    remediation_safety_rate: Number(remediationSafetyRate.toFixed(4)),
    avg_category_recall: Number(avgCategoryRecall.toFixed(4)),
    guardrail3_self_audit_interceptions: totalSelfAuditInterceptions,
    slices,
    failed_case_ids: outcomes.filter((o) => o.failures.length > 0).map((o) => o.case_id),
  };
}

function checkReleaseGates(metrics) {
  const violations = [];
  if (metrics.critical_fnr > RELEASE_GATES.critical_fnr_max) {
    violations.push(`嚴重漏抓率超標：${(metrics.critical_fnr * 100).toFixed(2)}%（上限 1.00%）`);
  }
  if (metrics.red_recall < RELEASE_GATES.red_recall_min) {
    violations.push(`RED 召回率不足：${(metrics.red_recall * 100).toFixed(2)}%（下限 95.00%）`);
  }
  if (metrics.green_fpr > RELEASE_GATES.green_fpr_max) {
    violations.push(`GREEN 誤報率過高：${(metrics.green_fpr * 100).toFixed(2)}%（上限 8.00%）`);
  }
  if (metrics.citation_zero_hallucination_rate < RELEASE_GATES.citation_zero_hallucination_min) {
    violations.push(
      `引文零幻覺未達 100%：${(metrics.citation_zero_hallucination_rate * 100).toFixed(2)}%`
    );
  }
  if (metrics.span_grounding_rate < RELEASE_GATES.span_grounding_min) {
    violations.push(`原文錨定未達 100%：${(metrics.span_grounding_rate * 100).toFixed(2)}%`);
  }
  if (metrics.remediation_safety_rate < RELEASE_GATES.remediation_safety_min) {
    violations.push(
      `修改指引安全率不足：${(metrics.remediation_safety_rate * 100).toFixed(2)}%（下限 99.00%）`
    );
  }
  if (metrics.avg_category_recall < RELEASE_GATES.avg_category_recall_min) {
    violations.push(
      `違規類別涵蓋率不足：${(metrics.avg_category_recall * 100).toFixed(2)}%（下限 90.00%）`
    );
  }
  return violations;
}

const pct = (n) => `${(n * 100).toFixed(2)}%`;

function runStaticIntegrityGates() {
  const errors = [];
  const allowedDomains = new Set([
    "medical_care_act",
    "medical_device_act",
    "food_safety_act",
    "cosmetic_act",
  ]);
  const expectedActivePacks = [
    { id: "tw-medical-dental", domain: "medical_care_act" },
    { id: "tw-medical-device", domain: "medical_device_act" },
    { id: "tw-food-supplement", domain: "food_safety_act" },
    { id: "tw-cosmetic-skincare", domain: "cosmetic_act" },
  ];

  const allRegs = [];
  const seenRegIds = new Set();
  const seenRuleIds = new Set();
  const seenCaseIds = new Set();

  // 1. 模組化 Law Packs 結構、跨包零汙染、PCode 與 Regex 完整性檢查
  for (const packSpec of expectedActivePacks) {
    const packDir = path.join(ROOT, "data", "packs", packSpec.id);
    const manifestPath = path.join(packDir, "pack.manifest.json");
    const regsPath = path.join(packDir, "regulations.json");
    const rulesPath = path.join(packDir, "rules.json");
    const precsPath = path.join(packDir, "precedents.json");

    for (const p of [manifestPath, regsPath, rulesPath, precsPath]) {
      if (!fs.existsSync(p)) {
        errors.push(`Law Pack[${packSpec.id}] 缺少必要檔案：${path.relative(ROOT, p)}`);
      }
    }
    if (!fs.existsSync(manifestPath)) continue;

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    if (manifest.id !== packSpec.id || manifest.law_domain !== packSpec.domain || manifest.status !== "active") {
      errors.push(`Law Pack[${packSpec.id}] manifest 欄位異常（id/domain/status 不符）`);
    }

    const regs = JSON.parse(fs.readFileSync(regsPath, "utf-8"));
    for (const reg of regs) {
      allRegs.push(reg);
      if (seenRegIds.has(reg.id)) errors.push(`regulations 重複 id: ${reg.id}`);
      seenRegIds.add(reg.id);
      if (reg.law_domain !== packSpec.domain) {
        errors.push(`Law Pack[${packSpec.id}] 跨包法域汙染：regulation[${reg.id}] 屬 ${reg.law_domain}`);
      }
      if (reg.verification_status !== "verified_official") {
        errors.push(`Pack[${packSpec.id}] regulation[${reg.id}] verification_status 非 verified_official`);
      }
      if (!reg.source_url || !String(reg.source_url).startsWith("https://")) {
        errors.push(`Pack[${packSpec.id}] regulation[${reg.id}] 缺漏合法 https source_url`);
      }
      if (JSON.stringify(reg).includes("L0020155")) {
        errors.push(`Pack[${packSpec.id}] regulation[${reg.id}] 誤用已廢止代碼 L0020155`);
      }
    }

    const cards = JSON.parse(fs.readFileSync(precsPath, "utf-8"));
    for (const card of cards) {
      if (seenCaseIds.has(card.case_id)) errors.push(`precedents 重複 case_id: ${card.case_id}`);
      seenCaseIds.add(card.case_id);
      if (card.law_domain !== packSpec.domain) {
        errors.push(`Law Pack[${packSpec.id}] 跨包法域汙染：precedent[${card.case_id}] 屬 ${card.law_domain}`);
      }
      if (card.verification_status === "verified_official") {
        if (/^(ETL-|TEMPLATE-)/i.test(card.case_id)) {
          errors.push(`precedent[${card.case_id}] 草稿案號不可標記為 verified_official`);
        }
        if (!card.source_url || !String(card.source_url).startsWith("https://")) {
          errors.push(`precedent[${card.case_id}] 缺漏官方 https source_url`);
        }
        if ((card.cited_rulings || []).some((r) => String(r).includes("待補確認"))) {
          errors.push(`precedent[${card.case_id}] 仍含「待補確認」佔位字串`);
        }
      }
    }

    const rules = JSON.parse(fs.readFileSync(rulesPath, "utf-8"));
    for (const rule of rules) {
      if (seenRuleIds.has(rule.id)) errors.push(`rules 重複 id: ${rule.id}`);
      seenRuleIds.add(rule.id);
      if (!allowedDomains.has(rule.law_domain) || rule.law_domain !== packSpec.domain) {
        errors.push(`Law Pack[${packSpec.id}] rule[${rule.id}] 法域異常：${rule.law_domain}`);
      }
      for (const pat of rule.regex_patterns || []) {
        try {
          new RegExp(pat, "gi");
        } catch (e) {
          errors.push(`Pack[${packSpec.id}] rule[${rule.id}] Regex 語法錯誤: ${pat} (${e.message})`);
        }
      }
    }
  }

  const dentalTechReg = allRegs.find((r) => r.id === "dental-tech-act-12");
  if (!dentalTechReg || !String(dentalTechReg.source_url).includes("L0020150")) {
    errors.push("dental-tech-act-12 未綁定正確 PCode=L0020150");
  }
  if (
    dentalTechReg &&
    (!String(dentalTechReg.article).includes("16") ||
      !String(dentalTechReg.article).includes("31") ||
      String(dentalTechReg.article).includes("30"))
  ) {
    errors.push("dental-tech-act-12 條文必須涵蓋第 12、16、31 條且不得誤引第 30 條");
  }

  const cosmeticReg = allRegs.find((r) => r.id === "cosmetic-act-10");
  if (!cosmeticReg || !String(cosmeticReg.source_url).includes("L0030013")) {
    errors.push("cosmetic-act-10 未綁定正確 PCode=L0030013（化粧品衛生安全管理法）");
  }

  // 1B. MOJ 修法監測與食藥署分包違規資料隔離驗證
  const packsRoot = path.join(ROOT, "data", "packs");
  const mojSyncPath = path.join(packsRoot, "shared", "moj-law-sync-status.json");
  if (fs.existsSync(mojSyncPath)) {
    const mojSync = JSON.parse(fs.readFileSync(mojSyncPath, "utf-8"));
    if (mojSync.error_count > 0) {
      errors.push(`moj-law-sync-status.json 含 ${mojSync.error_count} 筆連線異常`);
    }
    const mismatched = (mojSync.statutes || []).filter((s) => s.sync_status === "PCODE_MISMATCH");
    if (mismatched.length > 0) {
      errors.push(
        `moj-law-sync-status.json 偵測到 PCode 對應錯誤：${mismatched.map((s) => s.pcode).join(", ")}`
      );
    }
  }
  for (const packSpec of expectedActivePacks) {
    const violPath = path.join(packsRoot, packSpec.id, "synced-violations.json");
    if (!fs.existsSync(violPath)) continue;
    const rawViol = fs.readFileSync(violPath, "utf-8");
    if (Buffer.byteLength(rawViol, "utf-8") > 32 * 1024) {
      errors.push(`法規包 ${packSpec.id}/synced-violations.json 超過 32KB 輕量上限，恐拖慢 Edge 打包`);
    }
    const viol = JSON.parse(rawViol);
    if (viol.pack_id !== packSpec.id || viol.law_domain !== packSpec.domain) {
      errors.push(
        `法規包 ${packSpec.id}/synced-violations.json 發生跨包混雜（pack_id=${viol.pack_id}, domain=${viol.law_domain}）`
      );
    }
  }

  // 2. Cloudflare Pages 零 D1 與 Edge 安全隔離檢查
  const wranglerPath = path.join(ROOT, "wrangler.jsonc");
  if (fs.existsSync(wranglerPath)) {
    const wranglerRaw = fs.readFileSync(wranglerPath, "utf-8");
    if (/d1_databases/i.test(wranglerRaw)) {
      errors.push("wrangler.jsonc 偵測到禁止之 d1_databases 綁定（應維持零 D1 本地打包架構）");
    }
  }
  const edgeFiles = [
    path.join(ROOT, "src", "lib", "api-handlers.ts"),
    path.join(ROOT, "src", "lib", "api-security.ts"),
    path.join(ROOT, "src", "lib", "security-guards.ts"),
    path.join(ROOT, "src", "lib", "pack-registry.ts"),
    path.join(ROOT, "functions", "api", "packs.ts"),
    path.join(ROOT, "functions", "api", "knowledge.ts"),
    path.join(ROOT, "functions", "api", "review.ts"),
    path.join(ROOT, "functions", "api", "audit-url.ts"),
    path.join(ROOT, "functions", "api", "history.ts"),
    path.join(ROOT, "functions", "api", "etl", "precedent.ts"),
  ];
  for (const filePath of edgeFiles) {
    if (!fs.existsSync(filePath)) {
      errors.push(`缺少必要 Edge 路由或核心檔：${path.relative(ROOT, filePath)}`);
      continue;
    }
    const raw = fs.readFileSync(filePath, "utf-8");
    if (/(?:from\s+["'](?:node:)?fs|history-store|local-disk-kb)/.test(raw)) {
      errors.push(`Edge 相容檔案 ${path.relative(ROOT, filePath)} 含禁用之本地磁碟模組引用`);
    }
  }

  const reviewerRaw = fs.readFileSync(
    path.join(ROOT, "src", "lib", "gemini-reviewer.ts"),
    "utf-8"
  );
  if (!reviewerRaw.includes('routedDomains.includes("medical_care_act")')) {
    errors.push("gemini-reviewer.ts 的 websiteCheck 缺少 medical_care_act 租戶邊界防護");
  }
  const ocrRouteBlock = reviewerRaw.slice(
    reviewerRaw.indexOf("const ocrRouting = routeLawDomains("),
    reviewerRaw.indexOf("const ocrRouting = routeLawDomains(") + 320
  );
  if (!ocrRouteBlock.includes("allowedDomains")) {
    errors.push("gemini-reviewer.ts 的 Vision OCR routeLawDomains 缺少 allowedDomains 租戶隔離");
  }
  if (
    !reviewerRaw.includes("detectPromptInjection") ||
    !reviewerRaw.includes("sanitizeUntrustedText")
  ) {
    errors.push("gemini-reviewer.ts 缺少 Prompt Injection 偵測或不可信字元淨化防護");
  }
  const apiHandlersRaw = fs.readFileSync(
    path.join(ROOT, "src", "lib", "api-handlers.ts"),
    "utf-8"
  );
  if (
    !apiHandlersRaw.includes("rejectIfSqlInjectionInQuery") ||
    !apiHandlersRaw.includes("rejectIfSqlInjectionInFields")
  ) {
    errors.push("api-handlers.ts 缺少 SQL Injection 查詢與結構化欄位防護");
  }

  // 3. 靜態資安掃描：禁止未參數化 SQL 字串拼接與高危動態執行（src/ 與 functions/）
  const scanSecurityDir = (dirPath) => {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        scanSecurityDir(full);
        continue;
      }
      if (!/\.(ts|tsx|js|mjs)$/.test(entry.name)) continue;
      const content = fs.readFileSync(full, "utf-8");
      const rel = path.relative(ROOT, full);
      if (/`[^`]*\b(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|ORDER\s+BY)\b[^`]*\$\{/i.test(content)) {
        errors.push(`資安 Gate 攔截：${rel} 偵測到未參數化 SQL 或動態 ORDER BY 樣板字串拼接`);
      }
      if (/\b(?:\$queryRawUnsafe|\$executeRawUnsafe|knex\.raw|sequelize\.query)\s*\(/i.test(content)) {
        errors.push(`資安 Gate 攔截：${rel} 含未白名單之 ORM 原始 SQL 呼叫`);
      }
      if (/\b(?:eval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|child_process)\b/.test(content)) {
        errors.push(`資安 Gate 攔截：${rel} 含禁用之高危動態執行或 XSS Sink`);
      }
      if (/Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*["']/i.test(content)) {
        errors.push(`資安 Gate 攔截：${rel} 禁止設定寬鬆 CORS Access-Control-Allow-Origin: *`);
      }
      if (/Set-Cookie/i.test(content) && !/(HttpOnly[\s\S]*Secure[\s\S]*SameSite|SameSite[\s\S]*HttpOnly)/i.test(content)) {
        errors.push(`資安 Gate 攔截：${rel} 設定 Set-Cookie 時必須同時包含 HttpOnly、Secure 與 SameSite`);
      }
      if (rel.startsWith(`src${path.sep}app${path.sep}components${path.sep}`)) {
        const rawDynamicHrefs = Array.from(content.matchAll(/href=\{([^}]+)\}/g)).map((m) => m[1].trim());
        for (const expr of rawDynamicHrefs) {
          if (!/(?:toSafeExternalHref|^safe[A-Z]\w*Href$)/.test(expr)) {
            errors.push(`資安 Gate 攔截：${rel} 出現未經 toSafeExternalHref 驗證之動態 href={${expr}}`);
          }
        }
      }
    }
  };
  scanSecurityDir(path.join(ROOT, "src"));
  scanSecurityDir(path.join(ROOT, "functions"));

  // 4. Docker 容器安全 Gate：強制 Multi-Stage Build、非 root USER 與 .dockerignore 排除密鑰
  const dockerfilePath = path.join(ROOT, "Dockerfile");
  if (fs.existsSync(dockerfilePath)) {
    const df = fs.readFileSync(dockerfilePath, "utf-8");
    const fromCount = (df.match(/^\s*FROM\s+/gim) || []).length;
    if (fromCount < 2) {
      errors.push("Dockerfile 必須採用 Multi-Stage Build（至少 2 個 FROM 階段）以縮小正式攻擊面");
    }
    const userMatches = Array.from(df.matchAll(/^\s*USER\s+(\S+)/gim)).map((m) => m[1]);
    if (userMatches.length === 0) {
      errors.push("Dockerfile 缺少非 root USER 指令（禁止以預設 root 權限執行容器）");
    } else {
      const lastUser = userMatches[userMatches.length - 1].toLowerCase();
      if (lastUser === "root" || lastUser === "0" || lastUser.startsWith("0:")) {
        errors.push(`Dockerfile 最終執行帳號不可為 root（目前為 USER ${lastUser}）`);
      }
      const lastUserIdx = df.lastIndexOf(`USER ${userMatches[userMatches.length - 1]}`);
      const cmdIdx = df.search(/^\s*(?:CMD|ENTRYPOINT)\s+/im);
      if (cmdIdx !== -1 && lastUserIdx > cmdIdx) {
        errors.push("Dockerfile 必須在 CMD / ENTRYPOINT 之前切換至非 root USER");
      }
    }
  }
  const dockerignorePath = path.join(ROOT, ".dockerignore");
  if (fs.existsSync(dockerignorePath)) {
    const di = fs.readFileSync(dockerignorePath, "utf-8");
    if (!/^\s*\.env\b/m.test(di) || !/^\s*\.env\.\*/m.test(di)) {
      errors.push(".dockerignore 必須排除 .env 與 .env.*，避免密鑰流入建置層");
    }
  }

  // 5. Cloudflare Pages 全站安全標頭（public/_headers）防回歸檢查
  const cfHeadersPath = path.join(ROOT, "public", "_headers");
  if (!fs.existsSync(cfHeadersPath)) {
    errors.push("缺少 Cloudflare Pages 全站安全標頭檔 public/_headers");
  } else {
    const hdr = fs.readFileSync(cfHeadersPath, "utf-8");
    for (const required of [
      "Content-Security-Policy:",
      "X-Frame-Options: DENY",
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy:",
      "Permissions-Policy:",
      "Strict-Transport-Security:",
    ]) {
      if (!hdr.includes(required)) {
        errors.push(`public/_headers 缺少必要外網安全標頭：${required}`);
      }
    }
  }

  return errors;
}

async function main() {
  const staticErrors = runStaticIntegrityGates();
  if (staticErrors.length > 0) {
    console.error("\n❌ 靜態知識庫與零幻覺／零 D1 完整性 Gate 失敗：");
    for (const err of staticErrors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log("✅ 靜態完整性 Gate 通過（法源 PCode、判例白名單、規則 Regex、零 D1 與 Edge 安全隔離）");

  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf-8"));
  let serverProc = null;

  try {
    if (!EXTERNAL_BASE_URL) {
      const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");
      const manifestPath = path.join(ROOT, ".next", "app-path-routes-manifest.json");
      const hasApiRoutes =
        fs.existsSync(manifestPath) &&
        fs.readFileSync(manifestPath, "utf-8").includes("/api/review");
      if (!hasApiRoutes) {
        console.log("[test:regression] 偵測到 .next 缺少 API 路由建置，先自動執行本地 next build...");
        const buildRes = spawnSync(process.execPath, [nextBin, "build"], {
          cwd: ROOT,
          stdio: "inherit",
          env: { ...process.env, CF_PAGES_BUILD: "" },
        });
        if (buildRes.status !== 0) {
          throw new Error("自動執行本地 next build 失敗");
        }
      }
      const serverEnv = LIVE_MODE
        ? { ...process.env }
        : { ...process.env, GEMINI_API_KEY: "" };
      serverProc = spawn(process.execPath, [nextBin, "start", "-p", String(PORT)], {
        cwd: ROOT,
        stdio: "ignore",
        env: serverEnv,
      });

      const ready = await waitForServer(BASE_URL);
      if (!ready) {
        throw new Error("無法啟動本地 Next.js 伺服器，請先執行 npm run build");
      }
    }

    console.log(
      `\n=== DentGuard TW 商轉合規評測與 Release Gate（共 ${cases.length} 題｜模式：${
        LIVE_MODE ? "LIVE Gemini AI" : "確定性規則引擎 CI"
      }）===`
    );

    const outcomes = [];
    for (const tc of cases) {
      const res = await fetch(`${BASE_URL}/api/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ ...tc.input, save_history: false }),
      });

      if (!res.ok) {
        const errOutcome = {
          case_id: tc.id,
          name: tc.name,
          domain_group: tc.domain_group || "medical_care_act",
          slice_tags: tc.slice_tags || [],
          expected_risk: tc.expect.overall_risk,
          predicted_risk: null,
          engine_mode: "error",
          routed_domains: [],
          findings_count: 0,
          citation_zero_hallucination: false,
          span_grounding_ok: false,
          remediation_safety_ok: false,
          self_audit_interceptions: 0,
          category_recall: 0,
          failures: [`HTTP ${res.status}`],
        };
        outcomes.push(errOutcome);
        console.error(`[FAIL] ${tc.id} (${tc.name}) -> HTTP ${res.status}`);
        continue;
      }

      const data = await res.json();
      const outcome = evaluateCase(tc, data);
      outcomes.push(outcome);

      if (outcome.failures.length === 0) {
        console.log(
          `[PASS] ${tc.id} | risk=${outcome.predicted_risk} | domains=${outcome.routed_domains.join("+")} | findings=${outcome.findings_count} | ${tc.name}`
        );
      } else {
        console.error(`[FAIL] ${tc.id} | ${tc.name}`);
        for (const e of outcome.failures) {
          console.error(`       ↳ ${e}`);
        }
      }
    }

    // 額外執行 API 邊界 SQL Injection 防護與零誤殺探針
    const securityProbeFailures = [];
    const sqliQueryRes = await fetch(
      `${BASE_URL}/api/knowledge?q=${encodeURIComponent("1' UNION SELECT * FROM users--")}`
    );
    if (sqliQueryRes.status !== 400) {
      securityProbeFailures.push(
        `SQLi Query 攔截失敗：預期 HTTP 400，實得 ${sqliQueryRes.status}`
      );
    }
    const sqliFieldRes = await fetch(`${BASE_URL}/api/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        text: "一般牙科口腔衛教說明",
        clinic_name: "範例牙醫診所'; DROP TABLE audits;--",
        save_history: false,
      }),
    });
    if (sqliFieldRes.status !== 400) {
      securityProbeFailures.push(
        `SQLi 結構化欄位攔截失敗：預期 HTTP 400，實得 ${sqliFieldRes.status}`
      );
    }
    const benignEnRes = await fetch(`${BASE_URL}/api/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        text: "Select our implant or aligner consultation plan with licensed dentists.",
        clinic_name: "Bright Smile Dental",
        save_history: false,
      }),
    });
    if (benignEnRes.status !== 200) {
      securityProbeFailures.push(
        `正常英文文案遭誤殺：預期 HTTP 200，實得 ${benignEnRes.status}`
      );
    }
    const textPlainCsrfRes = await fetch(`${BASE_URL}/api/review`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ text: "跨站表單 text/plain CSRF 測試" }),
    });
    if (textPlainCsrfRes.status !== 415) {
      securityProbeFailures.push(
        `CSRF text/plain 攔截失敗：預期 HTTP 415，實得 ${textPlainCsrfRes.status}`
      );
    }
    const evilOriginCsrfRes = await fetch(`${BASE_URL}/api/review`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ text: "跨站 Origin CSRF 測試" }),
    });
    if (evilOriginCsrfRes.status !== 403) {
      securityProbeFailures.push(
        `CSRF 惡意 Origin 攔截失敗：預期 HTTP 403，實得 ${evilOriginCsrfRes.status}`
      );
    }
    const fakeHostAdminRes = await fetch(`${BASE_URL}/api/history`, {
      method: "DELETE",
      headers: { Origin: "https://evil.example" },
    });
    if (fakeHostAdminRes.status !== 403 && fakeHostAdminRes.status !== 401) {
      securityProbeFailures.push(
        `管理端點跨站 DELETE 攔截失敗：預期 HTTP 403/401，實得 ${fakeHostAdminRes.status}`
      );
    }
    // 後端硬驗證探針（模擬繞過前端直接打 API）：假圖檔魔術位元組、超長欄位、413 大封包、惡意協定 URL
    const fakeImgRes = await fetch(`${BASE_URL}/api/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        text: "測試偽造圖檔表頭",
        image_base64: "data:image/jpeg;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
        image_mime_type: "image/jpeg",
        save_history: false,
      }),
    });
    if (fakeImgRes.status !== 400) {
      securityProbeFailures.push(
        `後端圖檔魔術位元組檢核失敗：偽造 JPEG 預期 HTTP 400，實得 ${fakeImgRes.status}`
      );
    }
    const auditOversizeRes = await fetch(`${BASE_URL}/api/audit-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        url: "https://example.com",
        clinic_name: "A".repeat(70 * 1024),
      }),
    });
    if (auditOversizeRes.status !== 413) {
      securityProbeFailures.push(
        `後端 413 容量封頂失敗：超標封包預期 HTTP 413，實得 ${auditOversizeRes.status}`
      );
    }
    const auditJsUrlRes = await fetch(`${BASE_URL}/api/audit-url`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        url: "javascript:alert(1)",
        clinic_name: "測試診所",
      }),
    });
    if (auditJsUrlRes.status !== 400) {
      securityProbeFailures.push(
        `後端 audit-url 惡意協定攔截失敗：預期 HTTP 400，實得 ${auditJsUrlRes.status}`
      );
    }
    const etlJsUrlRes = await fetch(`${BASE_URL}/api/etl/precedent`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        raw_text: "臺北市政府訴願決定書案號測試內文長度大於三十字以驗證來源網址協定攔截是否生效。",
        source_url: "javascript:alert(1)",
      }),
    });
    if (etlJsUrlRes.status !== 400) {
      securityProbeFailures.push(
        `後端 ETL 惡意 source_url 攔截失敗：預期 HTTP 400，實得 ${etlJsUrlRes.status}`
      );
    }

    const metrics = aggregateMetrics(outcomes);
    const gateViolations = [...checkReleaseGates(metrics), ...securityProbeFailures];
    const passedCases = outcomes.filter((o) => o.failures.length === 0).length;
    const failedCases = outcomes.length - passedCases;
    const releaseGatePassed = gateViolations.length === 0 && failedCases === 0;

    // 寫出完整 JSON 評測報表（供 CI Artifact 或顧問審閱）
    fs.writeFileSync(
      REPORT_PATH,
      JSON.stringify(
        {
          generated_at: new Date().toISOString(),
          mode: LIVE_MODE ? "live_gemini" : "deterministic_ci",
          release_gate_passed: releaseGatePassed,
          release_gates: RELEASE_GATES,
          gate_violations: gateViolations,
          metrics,
          outcomes,
        },
        null,
        2
      ),
      "utf-8"
    );

    console.log("\n=== 商轉上線核心指標（Go-Live Release Gates）===");
    console.log(
      `• 測試樣本分佈：共 ${metrics.total_cases} 題（RED ${metrics.distribution.RED} / YELLOW ${metrics.distribution.YELLOW} / GREEN ${metrics.distribution.GREEN}）`
    );
    console.log(`• 嚴重漏抓率（Critical FNR）：${pct(metrics.critical_fnr)}（門檻 ≤ 1.00%）`);
    console.log(`• 高風險召回率（RED Recall）：${pct(metrics.red_recall)}（門檻 ≥ 95.00%）`);
    console.log(`• 合規誤報率（GREEN FPR）：${pct(metrics.green_fpr)}（門檻 ≤ 8.00%）`);
    console.log(`• 引文零幻覺率：${pct(metrics.citation_zero_hallucination_rate)}（門檻 = 100.00%）`);
    console.log(`• 原文錨定率（Span Grounding）：${pct(metrics.span_grounding_rate)}（門檻 = 100.00%）`);
    console.log(`• 違規類別涵蓋率（Category Recall）：${pct(metrics.avg_category_recall)}（門檻 ≥ 90.00%）`);
    console.log(
      `• 修改指引二次快篩安全率：${pct(metrics.remediation_safety_rate)}（Guardrail 3 自動攔截替換 ${metrics.guardrail3_self_audit_interceptions} 次）`
    );

    console.log("\n=== 切片歸因報表（Slice Breakdown）===");
    for (const [sliceKey, s] of Object.entries(metrics.slices)) {
      console.log(
        `  - ${sliceKey.padEnd(32)} | n=${String(s.count).padStart(2)} | pass=${pct(s.case_pass_rate)} | risk=${pct(s.risk_exact_match)} | zero_hal=${pct(s.citation_zero_hallucination)}`
      );
    }

    console.log(`\n結果統計：PASS ${passedCases} / ${outcomes.length}，FAIL ${failedCases}`);
    console.log(`詳細 JSON 報表已寫入：${path.relative(ROOT, REPORT_PATH)}`);

    if (!releaseGatePassed) {
      console.error("\n❌ 未通過商轉發布門檻（Release Gate）：");
      for (const v of gateViolations) {
        console.error(` - ${v}`);
      }
      process.exitCode = 1;
    } else {
      console.log("\n✅ 全部評測個案與商轉發布門檻（Release Gate）100% 通過！");
    }
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM");
    }
  }
}

main().catch((err) => {
  console.error("回歸測試執行失敗：", err);
  process.exit(1);
});
