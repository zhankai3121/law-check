import { handleAuditUrlPost } from "@/lib/api-handlers";
import { saveAuditRecord } from "@/lib/history-store";

export async function POST(request: Request): Promise<Response> {
  return handleAuditUrlPost(request, {
    onSaveAudit: saveAuditRecord,
    logPrefix: "[API /api/audit-url]",
  });
}
