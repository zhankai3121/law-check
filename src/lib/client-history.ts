import type { ClinicAuditReport, ReviewResult } from "@/types/compliance";

export interface LocalBrowserHistory {
  reviews: ReviewResult[];
  audits: ClinicAuditReport[];
}

const STORAGE_KEY = "dentguard_local_history_v1";
const MAX_LOCAL_RECORDS = 20;

function slimReview(r: ReviewResult): ReviewResult {
  return {
    ...r,
    original_text: r.original_text.slice(0, 5000),
    detected_products: r.detected_products.map((p) => ({
      ...p,
      verified_permits: p.verified_permits?.slice(0, 2),
    })),
  };
}

function slimAudit(a: ClinicAuditReport): ClinicAuditReport {
  return {
    ...a,
    pages: a.pages.map((p) => ({
      ...p,
      full_review: slimReview(p.full_review),
    })),
  };
}

export function readBrowserHistory(): LocalBrowserHistory {
  if (typeof window === "undefined") return { reviews: [], audits: [] };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { reviews: [], audits: [] };
    const parsed = JSON.parse(raw) as Partial<LocalBrowserHistory>;
    return {
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      audits: Array.isArray(parsed.audits) ? parsed.audits : [],
    };
  } catch {
    return { reviews: [], audits: [] };
  }
}

function writeBrowserHistory(data: LocalBrowserHistory): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // 若容量滿，嘗試縮減筆數重寫
    try {
      const compact: LocalBrowserHistory = {
        reviews: data.reviews.slice(0, 8),
        audits: data.audits.slice(0, 5),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }
}

export function saveReviewToBrowser(review: ReviewResult): void {
  const current = readBrowserHistory();
  const deduped = current.reviews.filter((x) => x.review_id !== review.review_id);
  writeBrowserHistory({
    ...current,
    reviews: [slimReview(review), ...deduped].slice(0, MAX_LOCAL_RECORDS),
  });
}

export function saveAuditToBrowser(audit: ClinicAuditReport): void {
  const current = readBrowserHistory();
  const deduped = current.audits.filter((x) => x.audit_id !== audit.audit_id);
  writeBrowserHistory({
    ...current,
    audits: [slimAudit(audit), ...deduped].slice(0, MAX_LOCAL_RECORDS),
  });
}

export function clearBrowserHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
