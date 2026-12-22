import { handleEtlPrecedentPost } from "../../../src/lib/api-handlers";
import { setCloudflareRuntimeEnv } from "../../../src/lib/runtime-utils";

interface PagesContext {
  request: Request;
  env: Record<string, unknown>;
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  setCloudflareRuntimeEnv(context.env);
  return handleEtlPrecedentPost(context.request, { logPrefix: "[CF /api/etl/precedent]" });
}
