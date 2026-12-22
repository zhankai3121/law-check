import { getRuntimeEnv, isCloudflareRuntime } from "./runtime-utils";
import {
  checkRequestQueryForSqlInjection,
  checkStructuredFieldsForSqlInjection,
  constantTimeEqual,
} from "./security-guards";

const rateBuckets = new Map<string, number[]>();

const LOCALHOST_EXACT_REGEX = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

function getAllowedCorsOrigins(): Set<string> {
  const raw = getRuntimeEnv("ALLOWED_CORS_ORIGINS")?.trim() || "";
  const allowed = new Set<string>();
  for (const part of raw.split(",")) {
    const item = part.trim();
    if (!item || item === "*") continue; // 嚴禁星號萬用字元
    try {
      const parsed = new URL(item);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowed.add(parsed.origin);
      }
    } catch {
      // ignore invalid origin config
    }
  }
  return allowed;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "no-store",
    },
  });
}

export function rejectIfSqlInjectionInQuery(request?: Request): Response | null {
  if (!request) return null;
  const hit = checkRequestQueryForSqlInjection(request);
  if (!hit.blocked) return null;
  return jsonResponse(
    {
      error: "偵測到不安全之查詢參數或 SQL 注入特徵，請求已攔截。",
      blocked_field: hit.field,
    },
    400
  );
}

export function rejectIfSqlInjectionInFields(
  fields: Record<string, string | undefined | null>
): Response | null {
  const hit = checkStructuredFieldsForSqlInjection(fields);
  if (!hit.blocked) return null;
  return jsonResponse(
    {
      error: "偵測到不安全之欄位字元或 SQL 注入特徵，請求已攔截。",
      blocked_field: hit.field,
    },
    400
  );
}

/**
 * 防止跨站 CSRF 與未授權跨網域呼叫：
 * - 瀏覽器送出跨站 POST/DELETE 時會夾帶 Origin 或 Sec-Fetch-Site: cross-site。
 * - 僅允許同源請求或明確列於 ALLOWED_CORS_ORIGINS 白名單之精確 Origin（嚴禁 * 或任意反射）。
 */
export function checkCrossOriginCsrf(request: Request): Response | null {
  const originHeader = request.headers.get("origin")?.trim();
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();

  let requestOrigin = "";
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    requestOrigin = "";
  }

  const allowedOrigins = getAllowedCorsOrigins();

  if (originHeader) {
    if (originHeader === "null") {
      return jsonResponse({ error: "已攔截不明來源（Origin: null）之跨站請求。" }, 403);
    }
    const isSameOrigin = Boolean(requestOrigin && originHeader === requestOrigin);
    if (!isSameOrigin && !allowedOrigins.has(originHeader)) {
      return jsonResponse({ error: "跨站來源未列於允許白名單，已依 CSRF 防護攔截請求。" }, 403);
    }
  } else if (secFetchSite === "cross-site") {
    return jsonResponse({ error: "偵測到跨站寫入請求（Sec-Fetch-Site: cross-site），已攔截。" }, 403);
  }

  return null;
}

/**
 * 取得可信之客戶端限流識別鍵：
 * - Cloudflare Pages Edge：僅信任 Cloudflare 邊緣強制寫入之 cf-connecting-ip（絕不回退到可偽造之 X-Forwarded-For）。
 * - 自託管 Node.js / Docker：預設 TRUSTED_PROXY_HOPS=0（不信任客戶端自行夾帶之 X-Forwarded-For，防偽造 IP 繞過限流）；
 *   若前方確有 Nginx / LB 並設定 TRUSTED_PROXY_HOPS=N，則自右向左取第 N 個代理附加之 IP（絕不取最左側 ips[0]）。
 */
export function getClientKey(request: Request): string {
  if (isCloudflareRuntime()) {
    return request.headers.get("cf-connecting-ip")?.trim() || "cf-unknown";
  }

  const hopsRaw = Number(getRuntimeEnv("TRUSTED_PROXY_HOPS") || "0");
  const trustedHops = Number.isFinite(hopsRaw) && hopsRaw > 0 ? Math.floor(hopsRaw) : 0;

  if (trustedHops > 0) {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const ips = xff
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (ips.length > 0) {
        const idx = Math.max(0, ips.length - trustedHops);
        return ips[idx];
      }
    }
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }

  return "direct-client";
}

/**
 * 輕量記憶體內滑動視窗速率限制（防止未授權狂刷 Gemini API 或官網爬蟲）
 */
export function checkRateLimit(
  request: Request,
  bucketName: string,
  maxRequestsPerMinute: number
): Response | null {
  const now = Date.now();
  const windowMs = 60_000;
  const key = `${bucketName}:${getClientKey(request)}`;
  const timestamps = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);

  if (timestamps.length >= maxRequestsPerMinute) {
    return jsonResponse({ error: "請求過於頻繁，請於 1 分鐘後再試。" }, 429);
  }

  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return null;
}

/**
 * 管理員寫入／刪除端點鑑權（Fail-Closed 原則）：
 * - 正式環境（NODE_ENV=production）或 Cloudflare Pages 未設定 ADMIN_API_TOKEN 時一律 403 封鎖，絕不因 Host 標頭放行。
 * - 本機開發模式未設定 Token 時，僅精確放行 localhost / 127.0.0.1 / [::1]（阻斷 localhost.evil.com 繞過）。
 */
export function checkAdminAuth(request: Request): Response | null {
  const configuredToken = getRuntimeEnv("ADMIN_API_TOKEN")?.trim();

  if (!configuredToken) {
    const nodeEnv = getRuntimeEnv("NODE_ENV");
    const host = (request.headers.get("host") || "").trim();
    const isExactLocalHost = LOCALHOST_EXACT_REGEX.test(host);

    if (nodeEnv === "production" || isCloudflareRuntime() || !isExactLocalHost) {
      return jsonResponse(
        { error: "系統處於正式環境且未設定 ADMIN_API_TOKEN，已封鎖管理員寫入操作。" },
        403
      );
    }
    return null;
  }

  const headerToken =
    request.headers.get("x-admin-token")?.trim() ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

  if (!headerToken || !constantTimeEqual(headerToken, configuredToken)) {
    return jsonResponse(
      { error: "管理員驗證失敗，請提供有效的 x-admin-token 或 Authorization Bearer 憑證。" },
      401
    );
  }

  return null;
}

/**
 * 嚴格檢核 JSON Content-Type、請求容量硬上限（防大封包 OOM）並安全解析請求本文：
 * - 拒絕 text/plain 或 application/x-www-form-urlencoded 偷渡 JSON（防跨站 HTML Form 免 Preflight CSRF 攻擊）。
 * - 透過 Content-Length 預檢與串流位元組計數雙重限流，超過 maxBytes 立即回傳 HTTP 413。
 */
export async function parseJsonBodySafe(
  request: Request,
  maxBytes = 512 * 1024
): Promise<{ data?: unknown; errorResponse?: Response }> {
  const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return {
      errorResponse: jsonResponse(
        {
          error:
            "請求 Content-Type 必須為 application/json（已拒收 text/plain 等非 JSON 類型以防禦跨站 CSRF）。",
        },
        415
      ),
    };
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return {
        errorResponse: jsonResponse(
          { error: `請求內容超過後端容量上限（最大 ${Math.round(maxBytes / 1024)} KB）。` },
          413
        ),
      };
    }
  }

  try {
    let rawText: string;
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return {
              errorResponse: jsonResponse(
                { error: `請求內容超過後端容量上限（最大 ${Math.round(maxBytes / 1024)} KB）。` },
                413
              ),
            };
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      rawText = new TextDecoder("utf-8").decode(merged);
    } else {
      rawText = await request.text();
      if (new TextEncoder().encode(rawText).byteLength > maxBytes) {
        return {
          errorResponse: jsonResponse(
            { error: `請求內容超過後端容量上限（最大 ${Math.round(maxBytes / 1024)} KB）。` },
            413
          ),
        };
      }
    }

    const data = JSON.parse(rawText);
    return { data };
  } catch {
    return {
      errorResponse: jsonResponse({ error: "請求內容非有效 JSON 格式" }, 400),
    };
  }
}

/**
 * 後端實際驗證上傳圖檔 Base64 魔術位元組（JPEG / PNG / WebP），防止偽造 MIME 夾帶腳本或非圖檔內容。
 */
export function hasValidImageMagicBytes(
  base64Input: string,
  declaredMime?: "image/jpeg" | "image/png" | "image/webp"
): boolean {
  const trimmed = base64Input.trim();
  const dataUrlMatch = trimmed.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  const effectiveMime = (dataUrlMatch?.[1]?.toLowerCase() || declaredMime || "") as
    | "image/jpeg"
    | "image/png"
    | "image/webp"
    | "";
  const rawBase64 = (dataUrlMatch ? dataUrlMatch[2] : trimmed).replace(/\s+/g, "");

  if (rawBase64.length < 16 || !/^[A-Za-z0-9+/]+=*$/.test(rawBase64)) {
    return false;
  }

  try {
    // 僅解碼前 24 個 Base64 字元（約 18 bytes）即可核對完整檔頭，避免整張圖重新解碼耗費 CPU
    const headBase64 = rawBase64.slice(0, 24);
    const padded = headBase64 + "=".repeat((4 - (headBase64.length % 4)) % 4);
    const binary = atob(padded);
    if (binary.length < 12) return false;
    const b = Array.from(binary, (ch) => ch.charCodeAt(0));

    const isJpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const isPng =
      b[0] === 0x89 &&
      b[1] === 0x50 &&
      b[2] === 0x4e &&
      b[3] === 0x47 &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a;
    const isWebp =
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50;

    if (effectiveMime === "image/jpeg") return isJpeg;
    if (effectiveMime === "image/png") return isPng;
    if (effectiveMime === "image/webp") return isWebp;
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  }
}
