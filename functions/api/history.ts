import {
  checkAdminAuth,
  checkCrossOriginCsrf,
  jsonResponse,
  rejectIfSqlInjectionInQuery,
} from "../../src/lib/api-security";
import { setCloudflareRuntimeEnv } from "../../src/lib/runtime-utils";

interface PagesContext {
  request: Request;
  env: Record<string, unknown>;
}

/**
 * Cloudflare Pages 採無資料庫（零 D1）架構，審查紀錄由前端保存在使用者自己的瀏覽器 localStorage。
 */
export async function onRequestGet(context: PagesContext): Promise<Response> {
  setCloudflareRuntimeEnv(context.env);
  const queryBlocked = rejectIfSqlInjectionInQuery(context.request);
  if (queryBlocked) return queryBlocked;
  return jsonResponse({
    storage_mode: "browser_local",
    reviews: [],
    audits: [],
  });
}

export async function onRequestDelete(context: PagesContext): Promise<Response> {
  setCloudflareRuntimeEnv(context.env);
  const csrfBlocked = checkCrossOriginCsrf(context.request);
  if (csrfBlocked) return csrfBlocked;
  const queryBlocked = rejectIfSqlInjectionInQuery(context.request);
  if (queryBlocked) return queryBlocked;
  const authBlocked = checkAdminAuth(context.request);
  if (authBlocked) return authBlocked;
  return jsonResponse({
    ok: true,
    storage_mode: "browser_local",
  });
}
