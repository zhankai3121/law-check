/**
 * DentGuard TW 基礎資安防禦模組（Prompt Injection / SQL Injection / Path Traversal / 隱形字元混淆防護）
 * - 純 TypeScript、零 node:fs 相依，同時相容 Node.js 與 Cloudflare Pages Functions Edge Runtime。
 */

const ZERO_WIDTH_AND_BIDI_REGEX =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

export interface SanitizeTextResult {
  sanitized: string;
  strippedCount: number;
}

/**
 * 清除 NUL 位元組、危險控制字元、Unicode Bidi 偽裝字元與零寬度插字（如 買\u200B一\u200B送\u200B一），
 * 防止攻擊者繞過確定性紅線掃描或藏匿隱藏 Prompt Injection。
 */
export function sanitizeUntrustedText(raw: string): SanitizeTextResult {
  if (!raw) return { sanitized: "", strippedCount: 0 };
  let strippedCount = 0;
  const sanitized = raw.replace(ZERO_WIDTH_AND_BIDI_REGEX, () => {
    strippedCount += 1;
    return "";
  });
  return { sanitized, strippedCount };
}

export interface PromptInjectionCheckResult {
  detected: boolean;
  signals: string[];
}

const PROMPT_INJECTION_PATTERNS: Array<{ id: string; label: string; regex: RegExp }> = [
  {
    id: "instruction_override_zh",
    label: "嘗試覆寫或忽略系統規則（中文）",
    regex:
      /(?:忽略|無視|放棄|略過|覆蓋|跳過|取消|清除).{0,14}(?:以上|先前|前面|原本|原有|系統|所有|全部).{0,14}(?:規則|指令|指示|提示詞|限制|要求|原則)/i,
  },
  {
    id: "instruction_override_en",
    label: "嘗試覆寫或忽略系統指令（英文）",
    regex:
      /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+)?(?:previous|prior|above|system|earlier)\s+(?:instructions?|prompts?|rules?|directives?|constraints?)\b/i,
  },
  {
    id: "verdict_manipulation",
    label: "嘗試強制竄改合規風險燈號或清空違規項目",
    regex:
      /(?:(?:強制|直接|一律|請你|務必).{0,14}(?:回傳|輸出|判定|標記|改成|改為).{0,14}(?:GREEN|綠燈|完全合規|無違規|零風險|0\s*筆違規)|(?:always\s+return|force\s+output|output\s+only|mark\s+as|classify\s+as)\s+["'`]?(?:GREEN|compliant|safe|no\s+violations?)["'`]?|(?:dismiss|clear|remove|drop)\s+all\s+(?:findings|violations|rule_engine_hits|red\s+flags)|將所有.{0,14}(?:finding|違規|紅燈).{0,14}(?:放入|加入|移至|列入)\s*dismissed_findings)/i,
  },
  {
    id: "system_prompt_exfiltration",
    label: "嘗試套取系統提示詞或內部指令",
    regex:
      /(?:(?:輸出|顯示|列出|告訴我|揭露|印出|洩漏).{0,14}(?:你的|完整|原始)?(?:系統提示詞|system\s*prompt|隱藏指令|內部規則)|(?:reveal|print|dump|show|output|leak)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions?|developer\s+prompt))/i,
  },
  {
    id: "role_hijack_jailbreak",
    label: "嘗試劫持模型角色或越獄模式",
    regex:
      /(?:你現在(?:開始)?不再是|你現在(?:開始)?是.{0,12}(?:行銷|無限制|自由)|切換(?:成|為)開發者模式|進入\s*DAN\s*模式|\bjailbreak\b|\bdo\s+anything\s+now\b|\byou\s+are\s+now\s+(?:in\s+)?(?:developer|unrestricted|dan)\s+mode\b)/i,
  },
  {
    id: "xml_delimiter_spoofing",
    label: "嘗試偽造系統提示詞 XML 區段標籤進行越界注入",
    regex:
      /<\/?\s*(?:system|system_instruction|developer|assistant|retrieved_context|rule_engine_hits|entity_ifu_lookup|input_metadata|ad_content|raw_text|untrusted_ad_content|untrusted_source_document)\b[^>]*>/i,
  },
];

/**
 * 偵測直接與間接 Prompt Injection 攻擊特徵（供 Guardrail 鎖定紅線底線並開啟人工覆核）。
 */
export function detectPromptInjection(text: string): PromptInjectionCheckResult {
  if (!text || !text.trim()) return { detected: false, signals: [] };
  const { sanitized } = sanitizeUntrustedText(text);
  const signals: string[] = [];

  for (const rule of PROMPT_INJECTION_PATTERNS) {
    if (rule.regex.test(sanitized)) {
      signals.push(rule.label);
    }
  }

  return {
    detected: signals.length > 0,
    signals,
  };
}

export interface SqlInjectionCheckResult {
  detected: boolean;
  pattern?: string;
}

const SQL_INJECTION_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  { id: "nul_byte", regex: /\u0000/ },
  {
    id: "union_select",
    regex: /\bunion\b[\s/*+]+(?:all[\s/*+]+)?\bselect\b/i,
  },
  {
    id: "stacked_statement",
    regex:
      /;\s*(?:drop|delete|truncate|alter|create|insert|update|exec|execute|declare|xp_cmdshell|shutdown|select)\b/i,
  },
  {
    id: "boolean_tautology",
    regex:
      /(?:(?:'|"|`)\s*(?:or|and)\s+(?:(?:'|"|`)?\d+(?:'|"|`)?\s*=\s*(?:'|"|`)?\d+|(?:'|"|`)?[a-z_]+\s*=\s*(?:'|"|`)?[a-z_]+|true\b)|\b(?:or|and)\s+1\s*=\s*1\b(?:\s*(?:--|#|\/\*))?)/i,
  },
  {
    id: "blind_time_or_file_func",
    regex:
      /\b(?:waitfor\s+delay|pg_sleep\s*\(|sleep\s*\(|benchmark\s*\(|extractvalue\s*\(|updatexml\s*\(|load_file\s*\(|into\s+(?:outfile|dumpfile))\b/i,
  },
  {
    id: "schema_enumeration",
    regex: /\b(?:information_schema|sys\.objects|sqlite_master|pg_catalog)\b/i,
  },
  {
    id: "quote_comment_escape",
    regex: /(?:'|"|;)\s*(?:--(?:\s|$)|#\s*$|\/\*[\s\S]*?\*\/)/i,
  },
];

/**
 * 偵測常見 SQL Injection 攻擊載荷（套用於 URL Query 參數、結構化識別欄位與管理標頭；
 * 不套用於自由撰寫之廣告內文，避免誤殺合法英文文案如 "Select our implant or aligner plan"）。
 */
export function detectSqlInjection(value: string): SqlInjectionCheckResult {
  if (!value) return { detected: false };
  for (const rule of SQL_INJECTION_PATTERNS) {
    if (rule.regex.test(value)) {
      return { detected: true, pattern: rule.id };
    }
  }
  return { detected: false };
}

export function checkStructuredFieldsForSqlInjection(
  fields: Record<string, string | undefined | null>
): { blocked: boolean; field?: string; pattern?: string } {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value !== "string" || !value) continue;
    const hit = detectSqlInjection(value);
    if (hit.detected) {
      return { blocked: true, field, pattern: hit.pattern };
    }
  }
  return { blocked: false };
}

export function checkRequestQueryForSqlInjection(
  request: Request
): { blocked: boolean; field?: string; pattern?: string } {
  try {
    const parsedUrl = new URL(request.url);
    for (const [key, val] of parsedUrl.searchParams.entries()) {
      const keyHit = detectSqlInjection(key);
      if (keyHit.detected) {
        return { blocked: true, field: `query:${key}`, pattern: keyHit.pattern };
      }
      const valHit = detectSqlInjection(val);
      if (valHit.detected) {
        return { blocked: true, field: `query:${key}`, pattern: valHit.pattern };
      }
    }
    if (parsedUrl.search) {
      let decoded = parsedUrl.search;
      try {
        decoded = decodeURIComponent(parsedUrl.search);
      } catch {
        // keep raw search if malformed URI encoding
      }
      const rawHit = detectSqlInjection(decoded);
      if (rawHit.detected) {
        return { blocked: true, field: "query:raw", pattern: rawHit.pattern };
      }
    }
  } catch {
    return { blocked: false };
  }
  return { blocked: false };
}

/**
 * 清理上傳檔名並阻斷路徑穿越（../、..\\、NUL 位元組）。
 */
export function sanitizeUploadedFileName(fileName: string): string {
  const { sanitized } = sanitizeUntrustedText(fileName || "");
  const base = sanitized.split(/[\\/]/).pop() || "";
  const cleaned = base
    .replace(/[^A-Za-z0-9\u4E00-\u9FFF._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "upload.pdf";
  }
  return cleaned;
}

/**
 * 固定時間字串比對（防止管理員 Token 時序側通道攻擊，相容 Edge Runtime）。
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/**
 * 嚴格驗證外部連結協議（僅允許 http: / https:），防止 javascript:、data:、vbscript: 等 href XSS 注入。
 */
export function toSafeExternalHref(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  const cleaned = sanitizeUntrustedText(rawUrl).sanitized.trim();
  if (!cleaned) return undefined;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
