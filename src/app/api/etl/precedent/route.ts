import { handleEtlPrecedentPost } from "@/lib/api-handlers";
import {
  persistPrecedentCardLocal,
  persistPrecedentCardsBatchLocal,
} from "@/lib/local-disk-kb";

export async function POST(request: Request): Promise<Response> {
  return handleEtlPrecedentPost(request, {
    persistSingle: persistPrecedentCardLocal,
    persistBatch: persistPrecedentCardsBatchLocal,
    logPrefix: "[API /api/etl/precedent]",
  });
}
