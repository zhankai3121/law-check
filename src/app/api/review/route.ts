import { handleReviewPost } from "@/lib/api-handlers";
import { saveReviewRecord } from "@/lib/history-store";

export async function POST(request: Request): Promise<Response> {
  return handleReviewPost(request, {
    onSaveReview: saveReviewRecord,
    logPrefix: "[API /api/review]",
  });
}
