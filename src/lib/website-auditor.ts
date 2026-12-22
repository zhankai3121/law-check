import * as cheerio from "cheerio";
import {
  CATEGORY_LABELS,
  type BoundCitation,
  type CityStrictness,
  type ClinicAuditIssue,
  type ClinicAuditReport,
  type ClinicPageAuditSummary,
  type LawPackId,
  type ReviewFinding,
  type RiskLevel,
  type WebsiteComplianceCheck,
} from "@/types/compliance";
import {
  KB_VERSION,
  SYSTEM_DISCLAIMER,
  findUpheldPrecedentForCategory,
  localKnowledgeBase,
} from "./knowledge-base";
import { resolveAppliedPacksForDomains } from "./pack-registry";
import { runComplianceReview } from "./gemini-reviewer";
import { sanitizeAdministrativeLegalTerms } from "./guardrails";
import { isCloudflareRuntime, randomHex } from "./runtime-utils";
import { sanitizeUntrustedText } from "./security-guards";

const FETCH_TIMEOUT_MS = 10000;
const MAX_REDIRECT_HOPS = 3;
const MAX_HTML_BYTES = 1024 * 1024; // 單頁上限 1MB，降低 Cloudflare Workers CPU 與記憶體耗用
const MAX_PARSE_HTML_CHARS = 420_000;
const FULL_CRAWL_TIME_BUDGET_MS = 22000; // 避免 Cloudflare Workers / 慢速主機逾時
const NON_CONTENT_PATH_REGEX =
  /(\/wp-login|\/wp-admin|\/wp-json|\/xmlrpc|\/cart|\/checkout|\/my-account|\/feed\/?$|\.(?:jpg|jpeg|png|gif|webp|pdf|zip|mp4|svg|css|js|ico|xml)$)/i;

/** 僅作為去重鍵使用（移除 hash 與末尾斜線差異）；實際抓取保留原 URL 避免 WordPress 301 重導向 */
function normalizeCrawlUrlKey(rawUrl: string): string {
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

/** 進入 cheerio 前先以輕量正規式剝離 script/style/svg/註解，大幅降低 Cloudflare Edge CPU 時間 */
function preCleanHtmlForFastParse(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|svg|noscript|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .slice(0, MAX_PARSE_HTML_CHARS);
}

interface FetchedPage {
  url: string;
  title: string;
  cleanText: string;
  rawHtmlText: string;
  internalLinks: string[];
  websiteCheck: WebsiteComplianceCheck;
  suspectedSpaEmpty: boolean;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 Docker / private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isIpv4Literal(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function isIpv6Literal(ip: string): boolean {
  return ip.includes(":") && /^[0-9a-f:.]+$/i.test(ip);
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.toLowerCase().trim();
  if (isIpv4Literal(clean)) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (isIpv6Literal(clean)) {
    if (clean === "::" || clean === "::1") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 或 ::ffff:169.254.169.254)
    const mappedV4 = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedV4) {
      return isPrivateOrReservedIpv4(mappedV4[1]);
    }
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA fc00::/7
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // link-local fe80::/10
    }
    if (clean.startsWith("ff")) return true; // multicast
    return false;
  }
  return true;
}

async function resolveHostnameIps(bareHost: string): Promise<string[]> {
  if (!isCloudflareRuntime()) {
    try {
      const dns = await import("dns/promises");
      const addresses = await dns.lookup(bareHost, { all: true });
      return addresses.map((a) => a.address);
    } catch {
      // Fallback to DoH below if system DNS unavailable
    }
  }

  // Cloudflare Edge / Workers 相容 DoH 解析（同步阻擋 nip.io 等指向私網之 DNS 重綁定）
  const ips: string[] = [];
  for (const rrtype of ["A", "AAAA"]) {
    try {
      const resp = await fetch(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(bareHost)}&type=${rrtype}`,
        { headers: { Accept: "application/dns-json" } }
      );
      if (!resp.ok) continue;
      const json = (await resp.json()) as { Answer?: Array<{ type: number; data: string }> };
      for (const ans of json.Answer || []) {
        if ((ans.type === 1 || ans.type === 28) && ans.data) {
          ips.push(ans.data);
        }
      }
    } catch {
      // ignore individual rrtype lookup error
    }
  }
  if (ips.length === 0) {
    throw new Error(`無法解析網域名稱：${bareHost}`);
  }
  return ips;
}

/**
 * 嚴格防禦 SSRF：驗證協定、拒絕本機／內網主機名，並解析目標所有 A / AAAA 紀錄確認皆為公網單播位址。
 */
async function assertSafePublicUrl(
  urlStr: string,
  verifiedHosts?: Set<string>
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error("無效的網址格式");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("僅支援 http:// 或 https:// 公開網頁");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("基於資安防護，禁止存取本機或區域網路位址");
  }

  // 若直接輸入 IP（含 IPv6 中括號移除後的純 IP）
  const bareHost = host.replace(/^\[|\]$/g, "");
  if (isIpv4Literal(bareHost) || isIpv6Literal(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new Error("基於資安防護，禁止存取私網或保留 IP 位址");
    }
    return parsed;
  }

  // 單次全站掃描內共用已通過 SSRF 驗證之同主機名（減少 Cloudflare Workers DoH 子請求數，跨網域重導向仍會重新驗證）
  if (verifiedHosts?.has(bareHost)) {
    return parsed;
  }

  const addresses = await resolveHostnameIps(bareHost);
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr)) {
      throw new Error("目標網域解析至內部或受保護網路位址，已由 SSRF 防護攔截");
    }
  }

  verifiedHosts?.add(bareHost);
  return parsed;
}

async function readStreamWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    return text.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        const overflow = total - maxBytes;
        chunks.push(value.subarray(0, value.byteLength - overflow));
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function safeFetchHtmlWithRedirects(
  initialUrl: string,
  verifiedHosts?: Set<string>
): Promise<{
  finalUrl: string;
  html: string;
}> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    await assertSafePublicUrl(currentUrl, verifiedHosts);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(currentUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
        },
        redirect: "manual",
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) {
          throw new Error(`重導向缺少 Location 標頭（HTTP ${res.status}）`);
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!res.ok) {
        throw new Error(`無法讀取網頁（HTTP ${res.status}）`);
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (
        contentType &&
        !contentType.includes("text/html") &&
        !contentType.includes("application/xhtml+xml")
      ) {
        throw new Error(`目標網址非 HTML 網頁（Content-Type: ${contentType}）`);
      }

      const html = await readStreamWithLimit(res, MAX_HTML_BYTES);
      return { finalUrl: currentUrl, html };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`重導向次數超過上限（最多 ${MAX_REDIRECT_HOPS} 跳）`);
}

function evaluateWebsiteObligations(
  url: string,
  title: string,
  fullPageText: string,
  isRootHomePage: boolean
): WebsiteComplianceCheck {
  // 支援西元年（2024-05、2025/08、2026.03）與民國年（114年5月、115/03）
  const hasUpdateDate =
    /(更新日期|最後更新|修訂日期|發布日期|製作日期|202[2-9][\-/.年]\d{1,2}|11[1-9][\-/.年]\d{1,2})/.test(
      fullPageText
    );
  // 排除單純醫師資歷中的「學會」「衛福部」，須出現明確文獻／資料來源標示
  const hasMedicalReference =
    /(參考文獻|文獻來源|資料來源|內容來源|科學文獻|Reference|PubMed|醫學期刊|DOI:|臨床研究來源)/i.test(
      fullPageText
    );
  const hasNoReprintNotice =
    /(禁止.*轉錄|不得.*轉錄|網際網路服務業者.*轉錄)/.test(fullPageText);
  const hasRiskDisclosureSection =
    /(適應症|禁忌症|副作用|醫療風險|因人而異|因個人體質|因個人條件)/.test(fullPageText);
  const hasClinicBasicInfo =
    /(診所|醫院)/.test(fullPageText) && /(電話|TEL|0[2-9]-?\d{6,8}|地址|市.*區|縣.*鄉)/i.test(fullPageText);

  const missing: string[] = [];
  if (isRootHomePage && !hasNoReprintNotice) {
    missing.push("首頁缺「禁止轉錄」聲明（網際網路辦法第 4 條）");
  }
  if (!isRootHomePage && !hasUpdateDate) {
    missing.push("衛教／療程頁缺「製作或更新日期」（第 7 條）");
  }
  if (!isRootHomePage && !hasMedicalReference) {
    missing.push("衛教文章缺「內容來源或參考文獻」（第 7 條）");
  }
  if (!hasRiskDisclosureSection) {
    missing.push("缺「適應症、禁忌症或副作用」風險警語");
  }
  if (!hasClinicBasicInfo) {
    missing.push("缺診所全名或聯絡電話／地址");
  }

  return {
    url,
    page_title: title,
    has_update_date: hasUpdateDate,
    has_medical_reference: hasMedicalReference,
    has_no_reprint_notice: hasNoReprintNotice,
    has_risk_disclosure_section: hasRiskDisclosureSection,
    has_clinic_basic_info: hasClinicBasicInfo,
    missing_items: missing,
  };
}

async function fetchAndParsePage(
  url: string,
  isRootHomePage: boolean,
  verifiedHosts?: Set<string>
): Promise<FetchedPage> {
  const { finalUrl, html } = await safeFetchHtmlWithRedirects(url, verifiedHosts);
  const $ = cheerio.load(preCleanHtmlForFastParse(html));
  const title = ($("title").first().text() || $("h1").first().text() || finalUrl).trim();

  const rawHtmlText = $("body").text().replace(/\s+/g, " ").trim();

  const base = new URL(finalUrl);
  const priorityKeywords =
    /(implant|ortho|invisalign|veneer|whiten|laser|treatment|service|blog|article|case|news|植牙|矯正|隱適美|貼片|美白|牙周|全瓷|衛教|療程|服務|案例|最新消息)/i;

  const finalKey = normalizeCrawlUrlKey(finalUrl);
  const scoredLinks = new Map<string, { url: string; score: number }>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    const linkText = $(el).text().trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) {
      return;
    }
    try {
      const resolved = new URL(href, base);
      if (resolved.origin !== base.origin) return;
      if (NON_CONTENT_PATH_REGEX.test(resolved.pathname)) return;
      if (/[?&](?:replytocom|share|add-to-cart|s)=/i.test(resolved.search)) return;
      resolved.hash = "";
      const originalHrefUrl = resolved.toString();
      const key = normalizeCrawlUrlKey(originalHrefUrl);
      if (key === finalKey) return;

      let score = 1;
      if (priorityKeywords.test(originalHrefUrl) || priorityKeywords.test(linkText)) {
        score += 5;
      }
      if (resolved.pathname.length > 2) score += 1;
      const prev = scoredLinks.get(key);
      if (!prev || score > prev.score) {
        scoredLinks.set(key, { url: originalHrefUrl, score });
      }
    } catch {
      // ignore invalid href
    }
  });

  const internalLinks = Array.from(scoredLinks.values())
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.url);

  const HIDDEN_STYLE_REGEX =
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?:\s*!important)?\s*(?:;|$)|font-size\s*:\s*0(?:px|em|rem|%)?(?:\s*!important)?\s*(?:;|$)|clip-path\s*:\s*inset\s*\(\s*100%\s*\))/i;

  $(
    'script, style, noscript, iframe, svg, template, [hidden], [aria-hidden="true"], header, footer, nav, aside, form, button, .navbar, .nav, .menu, .site-header, .site-footer, .footer, .sidebar, .widget, .breadcrumb, .breadcrumbs, .pagination, .cookie-banner, .social-links'
  ).remove();

  // 不分大小寫與空白剝除隱藏樣式節點（防止 DISPLAY : NONE / Visibility: Hidden 等間接 Prompt Injection 繞過）
  $("[style]").each((_, el) => {
    const styleAttr = $(el).attr("style") || "";
    if (HIDDEN_STYLE_REGEX.test(styleAttr)) {
      $(el).remove();
    }
  });

  const mainRoot = $("main, article, .entry-content, .post-content, #content").first();
  const scope = mainRoot.length > 0 ? mainRoot : $("body");

  const blockElements = scope.find("h1, h2, h3, h4, p, li, blockquote");
  const paragraphs: string[] = [];
  const seenParagraphs = new Set<string>();

  if (blockElements.length > 0) {
    blockElements.each((_, el) => {
      if ($(el).find("p, li").length > 0) return;
      const txt = $(el).text().replace(/\s+/g, " ").trim();
      if (txt.length < 6) return;
      if (seenParagraphs.has(txt)) return;
      seenParagraphs.add(txt);
      paragraphs.push(txt);
    });
  }

  const cleanText = sanitizeUntrustedText(
    paragraphs.length > 0
      ? paragraphs.join("\n")
      : scope.text().replace(/\s+/g, " ").trim()
  ).sanitized.slice(0, 4500);
  const sanitizedRawHtmlText = sanitizeUntrustedText(rawHtmlText).sanitized;

  const suspectedSpaEmpty = cleanText.length < 80;
  const websiteCheck = evaluateWebsiteObligations(
    finalUrl,
    title,
    sanitizedRawHtmlText,
    isRootHomePage
  );
  if (suspectedSpaEmpty) {
    websiteCheck.missing_items.unshift(
      "本頁可擷取正文極少（疑似 JS 動態渲染 SPA 或受防爬蟲保護），建議改複製內文至「五階段圖文審查」人工送審"
    );
  }

  return {
    url: finalUrl,
    title,
    cleanText,
    rawHtmlText: sanitizedRawHtmlText,
    internalLinks,
    websiteCheck,
    suspectedSpaEmpty,
  };
}

export async function auditClinicWebsite(params: {
  url: string;
  clinicName?: string;
  cityStrictness: CityStrictness;
  maxPages: number;
  crawlAll?: boolean;
  targetUrls?: string[];
  isSubpageBatch?: boolean;
  enabledPacks?: LawPackId[];
}): Promise<ClinicAuditReport> {
  const {
    url,
    cityStrictness,
    maxPages,
    crawlAll = false,
    targetUrls,
    isSubpageBatch = false,
    enabledPacks,
  } = params;
  const auditId = `audit-${Date.now()}-${randomHex(3)}`;
  const verifiedHosts = new Set<string>();
  const crawlStartMs = Date.now();
  const fullCrawlCap = isCloudflareRuntime() ? 25 : 30;
  const targetMaxPages = crawlAll
    ? fullCrawlCap
    : Math.max(1, Math.min(maxPages, fullCrawlCap));

  const fetchedPages: FetchedPage[] = [];
  const visitedKeys = new Set<string>();
  const discoveredByKey = new Map<string, string>();
  const queue: string[] = [];
  let baseOrigin = "";
  let baseUrl = url;
  let clinicName = params.clinicName?.trim() || "";
  let crawlTruncatedReason: string | undefined;

  const enqueueLinks = (links: string[]) => {
    for (const link of links) {
      const key = normalizeCrawlUrlKey(link);
      if (!discoveredByKey.has(key)) {
        discoveredByKey.set(key, link);
      }
      if (!visitedKeys.has(key) && !queue.some((q) => normalizeCrawlUrlKey(q) === key)) {
        queue.push(link);
      }
    }
  };

  // 模式 A：分批指定子頁掃描（由前端全抽檢逐批呼叫，每批 ≤ 4 頁，徹底避免 Cloudflare Worker 1102 超限）
  if (targetUrls && targetUrls.length > 0) {
    const safeRoot = await assertSafePublicUrl(url, verifiedHosts);
    baseOrigin = safeRoot.origin;
    baseUrl = safeRoot.toString();
    if (!clinicName) clinicName = safeRoot.hostname;

    const validTargets: string[] = [];
    for (const t of targetUrls.slice(0, 4)) {
      try {
        const parsedTarget = new URL(t);
        if (parsedTarget.origin !== baseOrigin) continue;
        const key = normalizeCrawlUrlKey(parsedTarget.toString());
        if (visitedKeys.has(key)) continue;
        visitedKeys.add(key);
        discoveredByKey.set(key, parsedTarget.toString());
        validTargets.push(parsedTarget.toString());
      } catch {
        // skip invalid target
      }
    }

    const settled = await Promise.allSettled(
      validTargets.map((subUrl) => fetchAndParsePage(subUrl, !isSubpageBatch && false, verifiedHosts))
    );
    for (const res of settled) {
      if (res.status === "fulfilled") {
        const page = res.value;
        visitedKeys.add(normalizeCrawlUrlKey(page.url));
        if (page.cleanText.length >= 40) {
          fetchedPages.push(page);
        }
        enqueueLinks(page.internalLinks);
      }
    }
  } else {
    // 模式 B：標準單次掃描（首頁＋最多 maxPages-1 個子頁）或單次 BFS 全抽檢
    const rootPage = await fetchAndParsePage(url, true, verifiedHosts);
    baseUrl = rootPage.url;
    baseOrigin = new URL(rootPage.url).origin;
    if (!clinicName) {
      clinicName =
        rootPage.title.split(/[-|｜_]/)[0]?.trim() || new URL(rootPage.url).hostname;
    }

    fetchedPages.push(rootPage);
    const rootKey = normalizeCrawlUrlKey(rootPage.url);
    visitedKeys.add(rootKey);
    discoveredByKey.set(rootKey, rootPage.url);
    enqueueLinks(rootPage.internalLinks);

    const chunkSize = crawlAll ? 4 : 3;
    const maxFetchAttempts = targetMaxPages + 6;
    let fetchAttempts = 1;
    let stoppedByTimeout = false;

    while (
      fetchedPages.length < targetMaxPages &&
      queue.length > 0 &&
      fetchAttempts < maxFetchAttempts
    ) {
      if (crawlAll && Date.now() - crawlStartMs >= FULL_CRAWL_TIME_BUDGET_MS) {
        stoppedByTimeout = true;
        break;
      }

      const remainingNeeded = targetMaxPages - fetchedPages.length;
      const remainingAttempts = maxFetchAttempts - fetchAttempts;
      const batchCount = Math.min(chunkSize, remainingNeeded, remainingAttempts, queue.length);
      const batch = queue.splice(0, batchCount);
      for (const u of batch) visitedKeys.add(normalizeCrawlUrlKey(u));
      fetchAttempts += batch.length;

      const settled = await Promise.allSettled(
        batch.map((subUrl) => fetchAndParsePage(subUrl, false, verifiedHosts))
      );
      for (const res of settled) {
        if (res.status === "fulfilled") {
          const page = res.value;
          visitedKeys.add(normalizeCrawlUrlKey(page.url));
          if (page.cleanText.length >= 40) {
            fetchedPages.push(page);
          }
          if (crawlAll) {
            enqueueLinks(page.internalLinks);
          }
        }
      }
    }

    if (crawlAll && queue.length > 0) {
      crawlTruncatedReason = stoppedByTimeout
        ? `站內共探索到 ${discoveredByKey.size} 個頁面，因連線時間保護已完成優先度最高之 ${fetchedPages.length} 頁掃描`
        : `站內共探索到 ${discoveredByKey.size} 個頁面，已優先完成 ${fetchedPages.length} 頁掃描（單次全抽檢上限 ${targetMaxPages} 頁）`;
    }
  }

  const includeMedicalWebObligations =
    !enabledPacks || enabledPacks.includes("tw-medical-dental");
  const pageSummaries: ClinicPageAuditSummary[] = [];
  let engineMode: "gemini_full" | "local_rule_fallback" = "local_rule_fallback";

  for (const page of fetchedPages) {
    const review = await runComplianceReview({
      text: page.cleanText,
      clinicName,
      publisherRole: "clinic_official",
      publishChannel: "clinic_website",
      cityStrictness,
      enabledPacks,
      websiteCheck: includeMedicalWebObligations ? page.websiteCheck : undefined,
    });

    if (review.engine_mode === "gemini_full") {
      engineMode = "gemini_full";
    }

    const redCount = review.findings.filter((f) => f.severity === "RED").length;
    const yellowCount = review.findings.filter((f) => f.severity === "YELLOW").length;

    pageSummaries.push({
      url: page.url,
      page_title: page.title,
      overall_risk: review.overall_risk,
      risk_score: review.risk_score,
      red_count: redCount,
      yellow_count: yellowCount,
      top_findings: review.findings.slice(0, 5),
      website_check: page.websiteCheck,
      full_review: review,
    });
  }

  const allFindingsWithPage = pageSummaries.flatMap((p) =>
    p.full_review.findings.map((f) => ({
      ...f,
      page_url: p.url,
      page_title: p.page_title,
    }))
  );

  const priorityScore = (cat: string, sev: string, source?: string) => {
    let s = sev === "RED" ? 100 : 30;
    if (cat === "UNLICENSED_MEDICAL_PRACTICE") s += 65;
    if (cat === "REGENERATIVE_MEDICINE") s += 50;
    if (cat === "PROMOTION_INDUCEMENT") s += 35;
    if (cat === "EXAGGERATION_SUPERLATIVE") s += 25;
    if (cat === "TFDA_OFF_LABEL") s += 20;
    if (cat === "BEFORE_AFTER_IMAGE") s += 15;
    if (cat === "KOL_OR_UNAUTHORIZED_PUBLISHER") s += 15;
    if (source === "website_check") s -= 25;
    return s;
  };

  const allRegulations = localKnowledgeBase.getRegulations();
  const webReg = allRegulations.find((r) => r.id === "internet-info-mgmt-104");
  const med86Reg = allRegulations.find((r) => r.id === "med-law-86-1051667434");
  const webCitation: BoundCitation[] = webReg
    ? [
        {
          ref_id: "STATUTE-WEB",
          citation_label: `${webReg.law_name} ${webReg.article}`,
          source_url: webReg.source_url,
          verified_by_whitelist: true,
        },
      ]
    : [];
  const riskDisclosureCitations: BoundCitation[] = [
    ...(med86Reg
      ? [
          {
            ref_id: "STATUTE-MED86",
            citation_label: `${med86Reg.law_name} ${med86Reg.article}`,
            source_url: med86Reg.source_url,
            verified_by_whitelist: true,
          },
        ]
      : []),
    ...webCitation,
  ];

  const resolveVerifiedPenaltyRange = (f: ReviewFinding): string => {
    if (f.category === "UNLICENSED_MEDICAL_PRACTICE") {
      const involvesTech =
        Boolean(f.legal_citations?.some((c) => c.citation_label.includes("牙體技術師法"))) ||
        f.legal_basis.includes("牙體技術師法") ||
        /(牙技師|牙體技術師|齒模師|駐院技師|dental\s+(?:lab\s+)?technician|lab\s+tech)/i.test(f.quote);
      return involvesTech
        ? "《牙體技術師法》第 31 條：行政罰鍰 NT$ 2 萬–10 萬元及停業／廢照；涉醫療業務另觸犯《醫師法》第 28 條：處 6 個月以上 5 年以下有期徒刑，得併科 NT$ 30 萬–150 萬元刑事罰金"
        : "《醫師法》第 28 條（刑事責任）：處 6 個月以上 5 年以下有期徒刑，得併科 NT$ 30 萬–150 萬元刑事罰金（有刑事前科）";
    }
    if (f.category === "REGENERATIVE_MEDICINE") {
      return "《再生醫療法》行政罰鍰：醫療機構 NT$ 20 萬–200 萬元；非醫療機構違法宣稱或執行最高 NT$ 2,000 萬元罰鍰";
    }
    if (f.law_domain === "food_safety_act") {
      return "《食品安全衛生管理法》第 45 條行政罰鍰：不實誇張 NT$ 4 萬–400 萬元；宣稱醫療效能 NT$ 60 萬–500 萬元";
    }
    if (f.law_domain === "cosmetic_act") {
      return "《化粧品衛生安全管理法》第 20 條行政罰鍰：虛偽誇大 NT$ 4 萬–20 萬元；宣稱醫療效能 NT$ 60 萬–500 萬元";
    }
    if (f.law_domain === "medical_care_act") {
      if (f.category === "PROMOTION_INDUCEMENT") {
        return "違反《醫療法》第 61 條第 1 項，依第 103 條處新臺幣 5 萬–25 萬元行政罰鍰；一年內受處罰達 3 次，得處 1 個月–1 年停業或廢止開業執照，並吊銷負責醫師證書 1 年";
      }
      if (f.category === "KOL_OR_UNAUTHORIZED_PUBLISHER") {
        return "違反《醫療法》第 84 條依第 104 條處新臺幣 5 萬–25 萬元行政罰鍰；若併涉第 86 條假借他人名義宣傳，依第 103 條處 5 萬–25 萬元行政罰鍰";
      }
      if (f.category === "EXAGGERATION_SUPERLATIVE" || f.category === "BEFORE_AFTER_IMAGE") {
        return "違反《醫療法》第 86 條，依第 103 條處新臺幣 5 萬–25 萬元行政罰鍰；內容虛偽誇張或一年內受處罰達 3 次，得處 1 個月–1 年停業或廢止開業執照，並吊銷負責醫師證書 1 年";
      }
      if (f.category === "MISSING_DISCLOSURE") {
        return "逾越客觀衛教範疇違反《醫療法》第 85、86 條或網際網路辦法者，依第 103 條處新臺幣 5 萬–25 萬元行政罰鍰";
      }
    }
    const matchedReg = allRegulations.find(
      (r) =>
        r.id !== "med-law-9-definition" &&
        !r.is_permissive_reference &&
        r.law_domain === f.law_domain &&
        r.categories.includes(f.category)
    );
    const raw =
      matchedReg?.penalty_range ||
      "《醫療法》第 103 條行政罰鍰：單次 NT$ 5 萬–25 萬元；一年內受處罰達 3 次，得處 1 個月–1 年停業或廢止開業執照，並吊銷負責醫師證書 1 年";
    return sanitizeAdministrativeLegalTerms(raw);
  };

  const resolveVerifiedPrecedentCase = (
    f: ReviewFinding
  ): ClinicAuditIssue["precedent_case"] => {
    if (f.precedent_ref && !/^(TEMPLATE-|ETL-)/i.test(f.precedent_ref.case_id)) {
      return {
        case_id: f.precedent_ref.case_id,
        jurisdiction: f.precedent_ref.jurisdiction,
        fine_amount_twd: f.precedent_ref.fine_amount_twd,
        fine_amount_note: f.precedent_ref.fine_amount_note,
        offending_summary: f.precedent_ref.offending_verbatim[0] || "",
        source_url: f.precedent_ref.source_url,
      };
    }
    const matched = findUpheldPrecedentForCategory(f.law_domain, f.category, f.quote);
    if (matched && !/^(TEMPLATE-|ETL-)/i.test(matched.case_id)) {
      return {
        case_id: matched.case_id,
        jurisdiction: matched.jurisdiction,
        fine_amount_twd: matched.fine_amount_twd,
        fine_amount_note: matched.fine_amount_note,
        offending_summary: matched.offending_verbatim[0] || "",
        source_url: matched.source_url,
      };
    }
    return null;
  };

  // 全站去重：同一違規話術或同一官網缺漏項，全站只列一次並彙整受影響頁面
  const issueMap = new Map<string, ClinicAuditIssue & { _priority: number }>();

  const addAffectedPage = (issue: ClinicAuditIssue, pageUrl: string, pageTitle: string) => {
    if (!issue.affected_pages.some((p) => p.url === pageUrl)) {
      issue.affected_pages.push({ url: pageUrl, title: pageTitle });
    }
  };

  // 1) 文案／TFDA 違規去重
  const pagesWithTfdaDisclosureGap = new Set<string>();
  for (const item of allFindingsWithPage) {
    if (item.source === "website_check") continue;

    if (item.source === "tfda_check" && item.category === "MISSING_DISCLOSURE") {
      pagesWithTfdaDisclosureGap.add(item.page_url);
    }

    const hitTermMatch = item.explanation.match(/偵測到高風險詞彙「([^」]+)」/);
    const canonicalSnippet = hitTermMatch
      ? hitTermMatch[1]
      : item.quote.replace(/[…\s]/g, "").slice(0, 26);
    const dedupKey =
      item.source === "tfda_check" && item.category === "MISSING_DISCLOSURE"
        ? `tfda_missing:${item.tfda_ref?.product_id || canonicalSnippet}`
        : `content:${item.category}:${canonicalSnippet}`;

    const existing = issueMap.get(dedupKey);
    if (existing) {
      addAffectedPage(existing, item.page_url, item.page_title);
      if (item.severity === "RED" && existing.severity !== "RED") {
        existing.severity = "RED";
        existing._priority = priorityScore(item.category, "RED", item.source);
      }
      continue;
    }

    const verifiedCits = (item.legal_citations || []).filter((c) => c.verified_by_whitelist);
    const shortReason = item.explanation.replace(/^偵測到高風險詞彙「[^」]+」。/, "").trim();

    issueMap.set(dedupKey, {
      issue_id: `iss-${randomHex(3)}`,
      dedup_key: dedupKey,
      severity: item.severity,
      category: item.category,
      category_label: item.category_label,
      problem_excerpt: item.quote,
      affected_pages: [{ url: item.page_url, title: item.page_title }],
      redline_reason: shortReason || item.explanation,
      legal_basis: item.legal_basis,
      legal_citations: verifiedCits.length > 0 ? verifiedCits : item.legal_citations || [],
      precedent_case: resolveVerifiedPrecedentCase(item),
      penalty_range: resolveVerifiedPenaltyRange(item),
      how_to_fix: item.suggestion,
      _priority: priorityScore(item.category, item.severity, item.source),
    });
  }

  // 2) 官網法定義務缺漏按「單項義務」全站去重（絕不重複洗版「禁止轉錄」等項目）
  const obligationSpecs: Array<{
    key: string;
    match: (p: ClinicPageAuditSummary, idx: number) => boolean;
    severity: "RED" | "YELLOW";
    excerpt: string;
    reason: string;
    legalBasis: string;
    citations: BoundCitation[];
    howToFix: string;
  }> = [
    {
      key: "web:no_reprint",
      match: (p, idx) => !isSubpageBatch && idx === 0 && !p.website_check.has_no_reprint_notice,
      severity: "YELLOW",
      excerpt: "官網首頁未標註「禁止任何網際網路服務業者轉錄本網站資訊」聲明",
      reason: "依法須於首頁明顯處登載禁止轉錄聲明（僅限首頁，子頁不重複計算）。",
      legalBasis: "醫療機構網際網路資訊管理辦法第 4 條",
      citations: webCitation,
      howToFix: "於首頁明顯處（建議置於全站頁尾）加入「禁止任何網際網路服務業者轉錄本網站資訊」文字。",
    },
    {
      key: "web:update_date",
      match: (p, idx) => (isSubpageBatch || idx > 0) && !p.website_check.has_update_date,
      severity: "YELLOW",
      excerpt: "衛教／療程介紹頁未標註「製作或更新日期」",
      reason: "醫療衛教文章依法應揭露製作或最新修訂日期，避免過時資訊誤導民眾。",
      legalBasis: "醫療機構網際網路資訊管理辦法第 7 條",
      citations: webCitation,
      howToFix: "在每篇衛教或療程頁標題下方或文末補註更新日期（例：最後更新：2026-12）。",
    },
    {
      key: "web:medical_ref",
      match: (p, idx) => (isSubpageBatch || idx > 0) && !p.website_check.has_medical_reference,
      severity: "YELLOW",
      excerpt: "衛教文章未標註「內容來源或參考文獻依據」",
      reason: "衛教頁面缺少出處或醫學文獻依據，實務上較易被認定為商業廣告而非客觀衛教。",
      legalBasis: "醫療機構網際網路資訊管理辦法第 7 條",
      citations: webCitation,
      howToFix: "於衛教頁文末註明撰文／審閱醫師姓名，或補充主要醫學學會／期刊參考來源。",
    },
    {
      key: "web:risk_disclosure",
      match: (p) =>
        !p.website_check.has_risk_disclosure_section &&
        !pagesWithTfdaDisclosureGap.has(p.url),
      severity: "YELLOW",
      excerpt: "頁面未見「適應症、禁忌症、副作用或個人差異」警語",
      reason: "只談療程優點而未揭露風險與個體差異，容易遭檢舉認定隱瞞風險或商業招攬。",
      legalBasis: "醫療法第 86 條、衛部醫字第 1051667434 號令",
      citations: riskDisclosureCitations,
      howToFix: "於療程介紹末端補上簡明警語，說明適應症、禁忌症、可能副作用及成效因人而異。",
    },
    {
      key: "web:clinic_info",
      match: (p) => !p.website_check.has_clinic_basic_info,
      severity: "YELLOW",
      excerpt: "部分頁面未顯示完整診所名稱或聯絡電話／地址",
      reason: "醫療機構網頁應清楚揭露執業登記機構全名與聯絡方式，且網址須向衛生局報備查。",
      legalBasis: "醫療機構網際網路資訊管理辦法第 3、6 條",
      citations: webCitation,
      howToFix: "於全站共用的頁尾補齊執業登記診所全名、聯絡電話與院址。",
    },
  ];

  const webPenaltyRange =
    webReg?.penalty_range ||
    "《醫療法》第 103 條行政罰鍰：NT$ 5 萬–25 萬元（涉網際網路辦法缺漏通常先限期改善或併同違規文案裁罰）";

  if (includeMedicalWebObligations) {
    for (const spec of obligationSpecs) {
      const affected = pageSummaries
        .map((p, idx) => ({ p, idx }))
        .filter(({ p, idx }) => spec.match(p, idx))
        .map(({ p }) => ({ url: p.url, title: p.page_title }));

      if (affected.length === 0) continue;

      issueMap.set(spec.key, {
        issue_id: `iss-${randomHex(3)}`,
        dedup_key: spec.key,
        severity: spec.severity,
        category: "MISSING_DISCLOSURE",
        category_label: CATEGORY_LABELS.MISSING_DISCLOSURE,
        problem_excerpt: spec.excerpt,
        affected_pages: affected,
        redline_reason: spec.reason,
        legal_basis: spec.legalBasis,
        legal_citations: spec.citations,
        precedent_case: null,
        penalty_range: sanitizeAdministrativeLegalTerms(webPenaltyRange),
        how_to_fix: spec.howToFix,
        _priority: priorityScore("MISSING_DISCLOSURE", spec.severity, "website_check"),
      });
    }
  }

  const deduplicatedIssues: ClinicAuditIssue[] = Array.from(issueMap.values())
    .sort((a, b) => b._priority - a._priority || b.affected_pages.length - a.affected_pages.length)
    .map(({ _priority: _ignored, ...rest }) => rest);

  const uniqueTop: typeof allFindingsWithPage = [];
  const seenQuotes = new Set<string>();
  for (const item of allFindingsWithPage.sort(
    (a, b) =>
      priorityScore(b.category, b.severity, b.source) -
      priorityScore(a.category, a.severity, a.source)
  )) {
    const key =
      item.source === "website_check"
        ? "website_check:summary"
        : `${item.category}:${item.quote.replace(/[…\s]/g, "").slice(0, 22)}`;
    if (!seenQuotes.has(key)) {
      seenQuotes.add(key);
      uniqueTop.push(item);
    }
    if (uniqueTop.length >= 3) break;
  }

  const dedupRedCount = deduplicatedIssues.filter((i) => i.severity === "RED").length;
  const dedupYellowCount = deduplicatedIssues.filter((i) => i.severity === "YELLOW").length;

  let resolvedOverallRisk: RiskLevel = "GREEN";
  if (dedupRedCount > 0) resolvedOverallRisk = "RED";
  else if (dedupYellowCount > 0) resolvedOverallRisk = "YELLOW";

  const hasUnlicensedPractice = deduplicatedIssues.some(
    (f) => f.category === "UNLICENSED_MEDICAL_PRACTICE"
  );
  const hasRegen = deduplicatedIssues.some((f) => f.category === "REGENERATIVE_MEDICINE");
  let penaltyExposure = "低風險：目前抽檢頁面未發現明顯紅線違規";
  if (hasUnlicensedPractice) {
    penaltyExposure =
      "極高刑事風險：疑涉《醫師法》第 28 條非醫師越界操作／密醫罪（處 6 月–5 年有期徒刑，得併科 NT$ 30 萬–150 萬元刑事罰金），請立即檢視下架";
  } else if (hasRegen) {
    penaltyExposure = "極高危：檢出再生醫療相關詞彙，行政罰鍰上看 NT$ 20 萬 – 2,000 萬元";
  } else if (!includeMedicalWebObligations) {
    if (dedupRedCount > 0) {
      penaltyExposure =
        "高風險：存在明確紅燈違規詞彙（依所啟用之食安／化粧品／醫材法規包，行政罰鍰最高可達 NT$ 4 萬–500 萬元）";
    } else if (dedupYellowCount > 0) {
      penaltyExposure = "中度灰區風險：發現疑似誇張或待補齊佐證之字眼，建議上架前修改";
    }
  } else if (dedupRedCount >= 3) {
    penaltyExposure =
      "極高風險：多項紅燈違規，單次行政罰鍰 NT$ 5 萬–25 萬元；一年內受處罰達 3 次，恐停業並吊銷負責醫師證書 1 年";
  } else if (dedupRedCount > 0) {
    penaltyExposure = "高風險：存在明確觸法字眼，單次行政罰鍰 NT$ 5 萬–25 萬元";
  } else if (dedupYellowCount > 0) {
    penaltyExposure = "中度灰區風險：僅發現官網標示義務缺漏或灰區字眼，建議儘速補齊";
  }

  const allRoutedDomains = Array.from(
    new Set(pageSummaries.flatMap((p) => p.full_review.routed_domains))
  );

  return {
    audit_id: auditId,
    created_at: new Date().toISOString(),
    clinic_name: clinicName,
    base_url: baseUrl,
    engine_mode: engineMode,
    kb_version: KB_VERSION,
    city_strictness: cityStrictness,
    pages_scanned: pageSummaries.length,
    crawl_all: crawlAll,
    discovered_links_count: discoveredByKey.size,
    discovered_links: Array.from(discoveredByKey.values()).slice(0, 80),
    crawl_truncated_reason: crawlTruncatedReason,
    enabled_packs: enabledPacks,
    applied_packs: resolveAppliedPacksForDomains(allRoutedDomains),
    overall_risk: resolvedOverallRisk,
    total_red_findings: dedupRedCount,
    total_yellow_findings: dedupYellowCount,
    estimated_penalty_exposure: penaltyExposure,
    deduplicated_issues: deduplicatedIssues,
    top_3_fatal_findings: uniqueTop,
    pages: pageSummaries,
    system_disclaimer: SYSTEM_DISCLAIMER,
  };
}
