import { clearHistory, getHistory } from "@/lib/history-store";
import {
  checkAdminAuth,
  checkCrossOriginCsrf,
  jsonResponse,
  rejectIfSqlInjectionInQuery,
} from "@/lib/api-security";

export async function GET(request: Request) {
  const queryBlocked = rejectIfSqlInjectionInQuery(request);
  if (queryBlocked) return queryBlocked;
  const data = await getHistory();
  return jsonResponse(data);
}

export async function DELETE(request: Request) {
  const csrfBlocked = checkCrossOriginCsrf(request);
  if (csrfBlocked) return csrfBlocked;
  const queryBlocked = rejectIfSqlInjectionInQuery(request);
  if (queryBlocked) return queryBlocked;
  const authBlocked = checkAdminAuth(request);
  if (authBlocked) return authBlocked;

  await clearHistory();
  return jsonResponse({ ok: true });
}
