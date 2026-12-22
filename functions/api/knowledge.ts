import { handleKnowledgeGet } from "../../src/lib/api-handlers";
import { setCloudflareRuntimeEnv } from "../../src/lib/runtime-utils";

interface PagesContext {
  request: Request;
  env: Record<string, unknown>;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  setCloudflareRuntimeEnv(context.env);
  return handleKnowledgeGet("cloudflare_pages_local_kb", context.request);
}
