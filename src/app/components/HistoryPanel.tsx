"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Trash2, FileText, Globe, ArrowUpRight, AlertCircle } from "lucide-react";
import type { ClinicAuditReport, ReviewResult } from "@/types/compliance";
import { clearBrowserHistory, readBrowserHistory } from "@/lib/client-history";

interface Props {
  onSelectReview: (r: ReviewResult) => void;
  onSelectAudit: (a: ClinicAuditReport) => void;
  onNavigateTab?: (tab: "single" | "audit") => void;
  refreshTrigger: number;
}

function mergeById<T>(primary: T[], secondary: T[], getId: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...primary, ...secondary]) {
    const id = getId(item);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(item);
    }
  }
  return out;
}

export function HistoryPanel({
  onSelectReview,
  onSelectAudit,
  onNavigateTab,
  refreshTrigger,
}: Props) {
  const [reviews, setReviews] = useState<ReviewResult[]>([]);
  const [audits, setAudits] = useState<ClinicAuditReport[]>([]);
  const [storageMode, setStorageMode] = useState<"local_disk" | "browser_local">("browser_local");
  const [loading, setLoading] = useState(true);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const loadHistory = useCallback((signal?: AbortSignal) => {
    setLoading(true);
    const localData = readBrowserHistory();
    fetch("/api/history", { signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) {
          setStorageMode("browser_local");
          setReviews(localData.reviews);
          setAudits(localData.audits);
          return;
        }
        const mode = data.storage_mode === "browser_local" ? "browser_local" : "local_disk";
        setStorageMode(mode);
        const remoteReviews: ReviewResult[] = Array.isArray(data.reviews) ? data.reviews : [];
        const remoteAudits: ClinicAuditReport[] = Array.isArray(data.audits) ? data.audits : [];
        setReviews(mergeById(localData.reviews, remoteReviews, (r) => r.review_id));
        setAudits(mergeById(localData.audits, remoteAudits, (a) => a.audit_id));
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setStorageMode("browser_local");
        setReviews(localData.reviews);
        setAudits(localData.audits);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadHistory(controller.signal);
    return () => controller.abort();
  }, [loadHistory, refreshTrigger]);

  const handleConfirmClear = async () => {
    setClearing(true);
    setClearError(null);
    try {
      clearBrowserHistory();
      if (storageMode === "local_disk") {
        const res = await fetch("/api/history", { method: "DELETE" });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          setClearError(
            err.error ||
              "清空本機磁碟紀錄失敗（若伺服器已啟用 ADMIN_API_TOKEN，請攜帶管理權杖操作）。"
          );
          return;
        }
      }
      setConfirmingClear(false);
      loadHistory();
    } catch {
      setClearError("清空紀錄時發生連線錯誤，請稍後再試。");
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="surface-card rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)] flex items-center gap-2">
              <History className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              本地審查與排雷體檢歷史紀錄
            </h2>
            <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1">
              {storageMode === "browser_local" ? (
                <>
                  紀錄僅保存於您的本機瀏覽器（<code className="font-mono">localStorage</code>），不上雲端資料庫（零 D1），確保診所文案隱私；點選即可重新檢視或列印 PDF。
                </>
              ) : (
                <>
                  紀錄保存於本機 <code className="font-mono">data/audit-history.json</code> 與瀏覽器本地，點選即可重新檢視或列印 PDF。
                </>
              )}
            </p>
          </div>

          {(reviews.length > 0 || audits.length > 0) && !confirmingClear && (
            <button
              type="button"
              onClick={() => {
                setConfirmingClear(true);
                setClearError(null);
              }}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--danger-ink)] hover:brightness-95 transition-colors cursor-pointer min-h-[44px]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              清空全部本機紀錄
            </button>
          )}
        </div>

        {/* UXW-03 / UXW-10: 明確具名待刪除筆數與不可復原後果，零原生 confirm() */}
        {confirmingClear && (
          <div
            role="region"
            aria-label="確認清空本機紀錄"
            className="rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-sm sm:text-base font-medium text-[var(--danger-ink)] tabular-nums">
              確定要永久清空全部 {reviews.length} 筆文案審查與 {audits.length} 筆官網體檢紀錄嗎？此操作無法復原。
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={clearing}
                onClick={handleConfirmClear}
                className="rounded-xl bg-[var(--danger)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)] hover:bg-[var(--danger-hover)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer min-h-[44px]"
              >
                {clearing ? "清空中…" : "確認永久清空"}
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmingClear(false)}
                className="rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer min-h-[44px]"
              >
                保留既有紀錄
              </button>
            </div>
          </div>
        )}

        {clearError && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] p-4 text-sm sm:text-base text-[var(--danger-ink)] flex items-center gap-2.5 font-medium"
          >
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{clearError}</span>
          </div>
        )}
      </section>

      {loading ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="載入歷史紀錄中"
          className="grid gap-6 grid-cols-1 lg:grid-cols-2"
        >
          {[0, 1].map((col) => (
            <div key={col} className="surface-card rounded-2xl p-5 space-y-4">
              <div className="skeleton-block h-6 w-44" />
              <div className="skeleton-block h-20 w-full" />
              <div className="skeleton-block h-20 w-full" />
            </div>
          ))}
          <span className="sr-only">載入本機審查歷史紀錄中…</span>
        </div>
      ) : reviews.length === 0 && audits.length === 0 ? (
        /* UXW-07: 可直接採取行動的空狀態 */
        <div className="surface-card rounded-2xl p-8 sm:p-10 text-center space-y-4">
          <div className="space-y-1.5">
            <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">
              尚未建立任何審查或體檢紀錄
            </h3>
            <p className="mx-auto prose-measure text-sm sm:text-base text-[var(--ink-2)]">
              完成單篇文案審查或診所官網排雷後，結果會自動保存在本機瀏覽器，方便隨時回看或列印 PDF。
            </p>
          </div>
          {onNavigateTab && (
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigateTab("single")}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer min-h-[44px]"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                開始單篇文案審查
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab("audit")}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-5 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[44px]"
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                開始診所官網排雷
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-6 grid-cols-1 lg:grid-cols-2">
          <section className="space-y-3 min-w-0">
            <h3 className="text-base font-bold text-[var(--ink)] flex items-center gap-2 tabular-nums">
              <FileText className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
              單篇圖文審查（{reviews.length}）
            </h3>
            {reviews.length === 0 ? (
              <div className="surface-card rounded-xl p-5 space-y-3">
                <p className="text-sm text-[var(--ink-2)]">尚無單篇審查紀錄</p>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("single")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer min-h-[44px]"
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    前往單篇文案審查
                  </button>
                )}
              </div>
            ) : (
              <div className="surface-card rounded-2xl overflow-hidden divide-y divide-[var(--rule)]">
                {reviews.map((r) => (
                  <button
                    key={r.review_id}
                    type="button"
                    onClick={() => onSelectReview(r)}
                    className="w-full text-left p-4 sm:p-5 hover:bg-[var(--accent-soft)] transition-colors cursor-pointer block"
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)] tabular-nums ${
                            r.overall_risk === "RED"
                              ? "bg-[var(--danger)]"
                              : r.overall_risk === "YELLOW"
                              ? "bg-[var(--warning)]"
                              : "bg-[var(--success)]"
                          }`}
                        >
                          {r.overall_risk} ({r.risk_score}分)
                        </span>
                        <span className="text-base font-bold text-[var(--ink)] truncate">
                          {r.context.clinic_name || "未命名診所"}
                        </span>
                      </div>
                      <ArrowUpRight className="h-5 w-5 text-[var(--ink-2)] shrink-0" aria-hidden="true" />
                    </div>
                    <p className="text-sm sm:text-base text-[var(--ink-2)] line-clamp-2 leading-relaxed">
                      {r.original_text || "（純圖片審查）"}
                    </p>
                    <div className="mt-2.5 text-sm text-[var(--ink-muted)] tabular-nums">
                      {new Date(r.created_at).toLocaleString("zh-TW")}・檢出 {r.findings.length} 項
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 min-w-0">
            <h3 className="text-base font-bold text-[var(--ink)] flex items-center gap-2 tabular-nums">
              <Globe className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
              診所官網體檢報告（{audits.length}）
            </h3>
            {audits.length === 0 ? (
              <div className="surface-card rounded-xl p-5 space-y-3">
                <p className="text-sm text-[var(--ink-2)]">尚無官網體檢紀錄</p>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("audit")}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer min-h-[44px]"
                  >
                    <Globe className="h-4 w-4" aria-hidden="true" />
                    前往診所官網排雷
                  </button>
                )}
              </div>
            ) : (
              <div className="surface-card rounded-2xl overflow-hidden divide-y divide-[var(--rule)]">
                {audits.map((a) => (
                  <button
                    key={a.audit_id}
                    type="button"
                    onClick={() => onSelectAudit(a)}
                    className="w-full text-left p-4 sm:p-5 hover:bg-[var(--accent-soft)] transition-colors cursor-pointer block"
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)] ${
                            a.overall_risk === "RED"
                              ? "bg-[var(--danger)]"
                              : a.overall_risk === "YELLOW"
                              ? "bg-[var(--warning)]"
                              : "bg-[var(--success)]"
                          }`}
                        >
                          {a.overall_risk}
                        </span>
                        <span className="text-base font-bold text-[var(--ink)] truncate">
                          {a.clinic_name}
                        </span>
                      </div>
                      <ArrowUpRight className="h-5 w-5 text-[var(--ink-2)] shrink-0" aria-hidden="true" />
                    </div>
                    <p className="text-sm font-medium text-[var(--accent-ink)] break-all">
                      {a.base_url}
                    </p>
                    <div className="mt-2.5 text-sm text-[var(--ink-muted)] tabular-nums">
                      {new Date(a.created_at).toLocaleString("zh-TW")}・掃描 {a.pages_scanned} 頁（紅燈{" "}
                      {a.total_red_findings} / 黃燈 {a.total_yellow_findings}）
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
