import { handleKnowledgeGet } from "@/lib/api-handlers";

export async function GET(request: Request): Promise<Response> {
  return handleKnowledgeGet("local_node_kb", request);
}
