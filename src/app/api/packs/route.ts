import { handlePacksGet } from "@/lib/api-handlers";

export async function GET(request: Request): Promise<Response> {
  return handlePacksGet("local_node_kb", request);
}
