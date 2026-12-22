"use client";

import { useState, type ChangeEvent, type DragEvent } from "react";
import {
  Database,
  Sparkles,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Save,
  Download,
  FileText,
  Upload,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  LAW_DOMAIN_LABELS,
  OUTCOME_LABELS,
  type PrecedentCard,
  type PrecedentSourceType,
} from "@/types/compliance";

const MAX_SINGLE_PDF_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_PDF_BYTES = 25 * 1024 * 1024;

const SAMPLE_BATCH_TEXT = `臺北市政府訴願決定書（範例一）
案號：府訴字第1136019822號
訴願人：○○牙醫診所負責醫師
原處分機關：臺北市政府衛生局

主文：訴願駁回。

事實及理由：
原處分機關查獲訴願人於診所 IG 官方帳號刊登「隱形矯正享零利率無卡分期、月付2,800元起」、「免費口掃評估再送潔牙旅行組」。原處分機關認違反醫療法第61條第1項、衛署醫字第0940203047號公告，依醫療法第103條處新臺幣5萬元罰鍰。訴願人主張係外包人員誤植，惟醫療機構對官方帳號負有法定監督義務，訴願駁回。
===
臺北市政府訴願決定書（範例二：撤銷邊界）
案號：府訴字第1136024511號
訴願人：○○聯合牙醫診所負責醫師
原處分機關：臺北市政府衛生局

主文：原處分撤銷，由原處分機關另為適法之處分。

理由：
原處分機關以訴願人官網衛教文章提及「牙周病治療並非一勞永逸，須定期追蹤」等語，籠統指稱涉違反醫療法第86條第7款，處新臺幣5萬元罰鍰。惟依行政程序法第5條行政處分明確性原則，原處分未具體指摘何段文句構成誇大或不正當招攬，故予撤銷。`;

interface StagedCard {
  card: PrecedentCard;
  selected: boolean;
  verifiedOfficial: boolean;
  sourceLabel?: string;
}

function canVerifyOfficial(c: PrecedentCard): { ok: boolean; reason?: string } {
  const id = c.case_id.trim();
  if (/^(ETL-|TEMPLATE-)/i.test(id) || /(範例|模擬|待補)/.test(id)) {
    return {
      ok: false,
      reason: "案號為臨時編號或範例，不得直接升級為 verified_official（僅可存為草稿）",
    };
  }
  if ((c.cited_rulings || []).some((r) => r.includes("待補確認"))) {
    return {
      ok: false,
      reason: "函釋／字號含「待補確認」，須先核實完整文號才可標記為 verified_official",
    };
  }
  if (!c.source_url.startsWith("https://")) {
    return {
      ok: false,
      reason: "原始官方連結必須為 https:// 網址",
    };
  }
  return { ok: true };
}

function validateSourceUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "請填寫原始官方公開連結（例如 https://laws.gov.taipei/）";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "官方連結僅支援 https:// 或 http:// 網址";
    }
    return null;
  } catch {
    return "官方連結格式無效，請輸入完整網址（例如 https://laws.gov.taipei/）";
  }
}

async function parseJsonResponseSafe(res: Response, fallbackMsg: string): Promise<Record<string, unknown>> {
  const raw = await res.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    throw new Error(`伺服器回應非 JSON 格式（HTTP ${res.status}），請稍後重試。`);
  }
  if (!res.ok) {
    throw new Error(
      typeof data?.error === "string" ? data.error : `${fallbackMsg}（HTTP ${res.status}）`
    );
  }
  return data || {};
}

export function PrecedentEtlPanel() {
  const [inputMode, setInputMode] = useState<"text_batch" | "pdf_upload">("text_batch");
  const [sourceType, setSourceType] = useState<PrecedentSourceType>("appeal_decision");
  const [sourceUrl, setSourceUrl] = useState("https://laws.gov.taipei/");
  const [sourceUrlError, setSourceUrlError] = useState<string | null>(null);
  const [rawText, setRawText] = useState("");
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stagedCards, setStagedCards] = useState<StagedCard[]>([]);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [etlSummary, setEtlSummary] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState("");

  const addPdfFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const oversized = incoming.find((f) => f.size > MAX_SINGLE_PDF_BYTES);
    if (oversized) {
      setError(`檔案「${oversized.name}」超過單檔上限 10MB，請壓縮或拆分後再上傳。`);
      return;
    }
    const merged = [...pdfFiles, ...incoming].slice(0, 8);
    const totalBytes = merged.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes > MAX_TOTAL_PDF_BYTES) {
      setError("所選 PDF 總容量超過上限 25MB，請減少份數或分批上傳。");
      return;
    }
    setPdfFiles(merged);
    setError(null);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    addPdfFiles(Array.from(e.target.files || []));
  };

  const handlePdfDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingPdf(false);
    const dropped = Array.from(e.dataTransfer.files || []).filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    if (dropped.length === 0) {
      setError("僅支援上傳 PDF 檔案（.pdf）。");
      return;
    }
    addPdfFiles(dropped);
  };

  const removePdfFile = (idx: number) => {
    setPdfFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleExtract = async () => {
    const urlErr = validateSourceUrl(sourceUrl);
    if (urlErr) {
      setSourceUrlError(urlErr);
      setError(urlErr);
      return;
    }

    setLoading(true);
    setSourceUrlError(null);
    setError(null);
    setSavedNotice(null);
    setEtlSummary(null);

    try {
      if (inputMode === "pdf_upload") {
        if (pdfFiles.length === 0) {
          throw new Error("請至少選擇 1 份官方訴願決定書或判決書 PDF 檔案。");
        }
        const fd = new FormData();
        fd.append("source_type", sourceType);
        fd.append("source_url", sourceUrl.trim());
        for (const f of pdfFiles) {
          fd.append("files", f);
        }

        const res = await fetch("/api/etl/precedent", {
          method: "POST",
          body: fd,
        });
        const data = await parseJsonResponseSafe(res, "PDF 批次萃取失敗");

        const fileResults = (data.file_results || []) as Array<{
          file_name: string;
          engine_mode: string;
          card?: PrecedentCard;
          error?: string;
        }>;
        const failedNotes = fileResults
          .filter((r) => r.error)
          .map((r) => `${r.file_name}：${r.error}`);

        const nextStaged: StagedCard[] = fileResults
          .filter((r) => r.card)
          .map((r) => ({
            card: r.card as PrecedentCard,
            selected: true,
            verifiedOfficial: false,
            sourceLabel: `${r.file_name} (${r.engine_mode})`,
          }));

        setStagedCards(nextStaged);
        setEtlSummary(
          `完成 ${data.total_files} 份 PDF 解析，成功萃取出 ${nextStaged.length} 張標準判例卡。${
            failedNotes.length > 0 ? `失敗項目：${failedNotes.join("；")}` : ""
          }`
        );
        if (nextStaged.length === 0 && failedNotes.length > 0) {
          setError(failedNotes.join("；"));
        }
      } else {
        if (rawText.trim().length < 30) {
          throw new Error("請貼上至少 30 字的訴願決定書、判決書或裁罰公告原文。");
        }
        const res = await fetch("/api/etl/precedent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            raw_text: rawText,
            source_url: sourceUrl.trim(),
            source_type: sourceType,
            batch_mode: true,
            save_to_kb: false,
          }),
        });
        const data = await parseJsonResponseSafe(res, "批次萃取失敗");

        const cards = (data.cards || (data.card ? [data.card] : [])) as PrecedentCard[];
        setStagedCards(
          cards.map((c, idx) => ({
            card: c,
            selected: true,
            verifiedOfficial: false,
            sourceLabel: `文件 #${idx + 1} (${String(data.engine_mode || "etl")})`,
          }))
        );
        setEtlSummary(
          `已自動切分並萃取出 ${cards.length} 張標準 PrecedentCard，請逐張檢核後再入庫。`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "萃取失敗");
    } finally {
      setLoading(false);
    }
  };

  const toggleAllVerified = (val: boolean) => {
    setStagedCards((prev) =>
      prev.map((item) => ({
        ...item,
        verifiedOfficial: val ? canVerifyOfficial(item.card).ok : false,
      }))
    );
  };

  const handleDownloadJson = () => {
    const toExport = stagedCards.filter((s) => s.selected);
    if (toExport.length === 0) {
      setError("請至少勾選 1 張要下載匯出的判例卡。");
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const payloadCards: PrecedentCard[] = toExport.map((item) => ({
      ...item.card,
      verification_status: item.verifiedOfficial ? "verified_official" : "template_unverified",
      verified_at: item.verifiedOfficial ? today : undefined,
    }));
    const blob = new Blob([JSON.stringify(payloadCards, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `precedent-cards-export-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBatchSave = async () => {
    const toSave = stagedCards.filter((s) => s.selected);
    if (toSave.length === 0) {
      setError("請至少勾選 1 張要寫入知識庫的判例卡。");
      return;
    }

    setSaving(true);
    setError(null);
    setSavedNotice(null);

    try {
      const today = new Date().toISOString().slice(0, 10);
      const payloadCards: PrecedentCard[] = toSave.map((item) => ({
        ...item.card,
        verification_status: item.verifiedOfficial ? "verified_official" : "template_unverified",
        verified_at: item.verifiedOfficial ? today : undefined,
      }));

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (adminToken.trim()) {
        headers["x-admin-token"] = adminToken.trim();
      }

      const res = await fetch("/api/etl/precedent", {
        method: "POST",
        headers,
        body: JSON.stringify({ cards: payloadCards }),
      });
      const data = await parseJsonResponseSafe(res, "批次入庫失敗");

      const verifiedCount = payloadCards.filter(
        (c) => c.verification_status === "verified_official"
      ).length;
      const draftCount = payloadCards.length - verifiedCount;

      setSavedNotice(
        `批次寫入完成！共入庫 ${data.saved_count} 張判例卡（其中 ${verifiedCount} 張標記為 verified_official 立即進入線上引文白名單，${draftCount} 張存為未核實草稿）。目前知識庫累計 ${data.total_precedents} 張。`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "入庫失敗");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 輸入區（移除 TYP-19 標題上方黑色藥丸徽章） */}
      <section className="surface-card rounded-2xl p-4 sm:p-6 space-y-5">
        <div>
          <p className="text-sm font-bold text-[var(--accent-ink)]">
            離線知識庫批次 ETL 管線｜支援多篇貼上與多 PDF 轉檔
          </p>
          <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)] flex items-center gap-2 mt-0.5">
            <Database className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            訴願決定書／行政判決書 → 結構化判例卡批次萃取入庫
          </h2>
          <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1.5 leading-relaxed">
            支援一次貼入最多 10 篇（以 <code className="font-mono">===</code> 分隔或自動辨識「訴願決定書」標題），或直接上傳最多 8 份官方 PDF 檔案。唯有勾選「已核對官方原文與真實案號」的卡片才會放行進入線上引文白名單。
          </p>
        </div>

        {/* 模式切換（全按鈕 >= 44px RSP-03） */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            className="flex flex-col sm:inline-flex sm:flex-row rounded-xl bg-[var(--surface-subtle)] border border-[var(--rule)] p-1 gap-1"
            role="group"
            aria-label="選擇判例語料匯入模式"
          >
            <button
              type="button"
              aria-pressed={inputMode === "text_batch"}
              onClick={() => setInputMode("text_batch")}
              className={`rounded-lg px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer min-h-[44px] ${
                inputMode === "text_batch"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--ink)] hover:bg-[var(--surface-raised)]"
              }`}
            >
              多篇文字批次貼入（支援 === 分隔）
            </button>
            <button
              type="button"
              aria-pressed={inputMode === "pdf_upload"}
              onClick={() => setInputMode("pdf_upload")}
              className={`rounded-lg px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer min-h-[44px] ${
                inputMode === "pdf_upload"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "text-[var(--ink)] hover:bg-[var(--surface-raised)]"
              }`}
            >
              PDF 檔案批次上傳（最多 8 份）
            </button>
          </div>

          {inputMode === "text_batch" && (
            <button
              type="button"
              onClick={() => {
                setRawText(SAMPLE_BATCH_TEXT);
                setSourceType("appeal_decision");
                setSourceUrl("https://laws.gov.taipei/");
                setSourceUrlError(null);
                setError(null);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors cursor-pointer min-h-[44px]"
            >
              <FileText className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              載入雙篇批次範例（1 駁回＋1 撤銷）
            </button>
          )}
        </div>

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
          <div className="min-w-0">
            <label
              htmlFor="etl-source-type"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              語料來源類型
            </label>
            <select
              id="etl-source-type"
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as PrecedentSourceType)}
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            >
              <option value="appeal_decision">訴願決定書（北市／衛福部／行政院）</option>
              <option value="administrative_court">行政法院判決書（司法院）</option>
              <option value="health_bureau_penalty">縣市衛生局違規公告／醫政案例</option>
              <option value="tfda_illegal_ad">食藥署違規廣告查詢系統</option>
            </select>
          </div>
          <div className="sm:col-span-2 min-w-0">
            <label
              htmlFor="etl-source-url"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              原始官方公開連結（供引文溯源查證）
            </label>
            <input
              id="etl-source-url"
              type="url"
              maxLength={2048}
              aria-invalid={Boolean(sourceUrlError)}
              aria-describedby={sourceUrlError ? "etl-source-url-error" : undefined}
              value={sourceUrl}
              onChange={(e) => {
                setSourceUrl(e.target.value);
                if (sourceUrlError) setSourceUrlError(null);
              }}
              onBlur={() => setSourceUrlError(validateSourceUrl(sourceUrl))}
              placeholder="https://laws.gov.taipei/..."
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            />
            {sourceUrlError && (
              <p
                id="etl-source-url-error"
                className="mt-1.5 text-sm font-medium text-[var(--danger-ink)]"
              >
                {sourceUrlError}
              </p>
            )}
          </div>
        </div>

        {inputMode === "text_batch" ? (
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
              <label
                htmlFor="etl-raw-text"
                className="block text-sm font-semibold text-[var(--ink)]"
              >
                貼上單篇或多篇訴願決定書／判決書原文（多篇請用獨立一行 === 分隔）
              </label>
              <span
                id="etl-raw-text-count"
                className="text-xs font-medium text-[var(--ink-muted)] tabular-nums"
              >
                {rawText.length.toLocaleString()} / 120,000 字
              </span>
            </div>
            <textarea
              id="etl-raw-text"
              rows={9}
              maxLength={120000}
              aria-describedby="etl-raw-text-count"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="貼上從 laws.gov.taipei、service.mohw.gov.tw/AppealSearch/ 或 appeal.ey.gov.tw 複製的一篇或多篇原文…"
              className="form-control w-full rounded-xl p-4 text-base leading-relaxed"
            />
          </div>
        ) : (
          <div className="space-y-3">
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingPdf(true);
              }}
              onDragLeave={() => setIsDraggingPdf(false)}
              onDrop={handlePdfDrop}
              className={`flex min-h-[170px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                isDraggingPdf
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-[var(--rule-strong)] bg-[var(--surface-subtle)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
              }`}
            >
              <Upload className="h-8 w-8 text-[var(--ink-2)] mb-2" aria-hidden="true" />
              <span className="text-base font-bold text-[var(--ink)]">
                點擊或拖曳選擇訴願決定書／判決書 PDF（支援多檔批次上傳）
              </span>
              <span className="text-sm text-[var(--ink-2)] mt-1.5 leading-relaxed">
                有設定 GEMINI_API_KEY 時支援掃描影本 PDF；離線模式自動使用 unpdf 抽取文字（單檔上限 10MB，總量 25MB，最多 8 份）
              </span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            {pdfFiles.length > 0 && (
              <div className="surface-subtle rounded-xl p-3.5 space-y-2">
                <div className="text-sm font-bold text-[var(--ink)] tabular-nums">
                  已選擇 {pdfFiles.length} 份 PDF：
                </div>
                <div className="flex flex-wrap gap-2">
                  {pdfFiles.map((file, idx) => (
                    <span
                      key={`${file.name}-${idx}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-[var(--surface-raised)] border border-[var(--rule)] pl-3 pr-1 py-0.5 text-sm text-[var(--ink)] min-h-[44px]"
                    >
                      <FileText className="h-4 w-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      <span className="break-all">{file.name}</span>
                      <span className="text-xs text-[var(--ink-2)] tabular-nums shrink-0">
                        ({(file.size / 1024).toFixed(0)} KB)
                      </span>
                      <button
                        type="button"
                        aria-label={`移除檔案 ${file.name}`}
                        onClick={() => removePdfFile(idx)}
                        className="inline-flex items-center justify-center rounded-lg text-[var(--ink-2)] hover:text-[var(--danger-ink)] hover:bg-[var(--danger-soft)] cursor-pointer min-h-[44px] min-w-[44px]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] p-4 text-sm sm:text-base text-[var(--danger-ink)] flex items-center gap-2.5 font-medium"
          >
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end pt-3 border-t border-[var(--rule)]">
          <button
            type="button"
            disabled={loading}
            onClick={handleExtract}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-base font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer min-h-[48px]"
          >
            {loading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                批次執行 ETL 結構化萃取中…
              </>
            ) : (
              <>
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                開始批次萃取判例卡
              </>
            )}
          </button>
        </div>
      </section>

      {/* 批次萃取結果檢核與入庫清單 */}
      <div aria-live="polite">
        {stagedCards.length > 0 && (
          <section className="surface-card rounded-2xl overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-[var(--rule)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-[var(--ink)] tabular-nums">
                  待審核判例卡清單（共 {stagedCards.length} 張）
                </h3>
                {etlSummary && (
                  <p className="text-sm text-[var(--ink-2)] mt-1">{etlSummary}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="password"
                  aria-label="管理寫入權杖"
                  value={adminToken}
                  onChange={(e) => setAdminToken(e.target.value)}
                  placeholder="管理寫入權杖（未設可留空）"
                  className="form-control w-full sm:w-60 min-h-[46px] rounded-xl px-3.5 py-2 text-base"
                />
                <button
                  type="button"
                  onClick={() => toggleAllVerified(true)}
                  className="w-full sm:w-auto rounded-xl border border-[var(--success-rule)] bg-[var(--success-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--success-ink)] hover:brightness-95 transition-colors cursor-pointer min-h-[44px]"
                >
                  標記合格卡片為已核實
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[44px]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  下載 JSON 回本地
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleBatchSave}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--neutral-strong)] px-5 py-2.5 text-sm font-bold text-[var(--on-accent)] hover:bg-[var(--neutral-strong-hover)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer min-h-[44px] tabular-nums"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )}
                  寫入已勾選卡片（{stagedCards.filter((s) => s.selected).length} 張）
                </button>
              </div>
            </div>

            {savedNotice && (
              <div
                role="status"
                className="border-b border-[var(--success-rule)] bg-[var(--success-soft)] px-4 sm:px-6 py-4 text-sm sm:text-base font-medium text-[var(--success-ink)] flex items-center gap-2.5"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{savedNotice}</span>
              </div>
            )}

            <div className="divide-y divide-[var(--rule)]">
              {stagedCards.map((item, idx) => {
                const c = item.card;
                const isExpanded = expandedCaseId === `${c.case_id}-${idx}`;
                const eligibility = canVerifyOfficial(c);
                return (
                  <article
                    key={`${c.case_id}-${idx}`}
                    className={`p-4 sm:p-5 space-y-3 ${item.selected ? "" : "opacity-60"}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`勾選判例卡 ${c.case_id} 納入批次入庫`}
                          checked={item.selected}
                          onChange={(e) =>
                            setStagedCards((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, selected: e.target.checked } : x
                              )
                            )
                          }
                          className="h-5 w-5 rounded border-[var(--rule-strong)] accent-[var(--accent)] cursor-pointer"
                        />
                        <span className="rounded-md bg-[var(--neutral-strong)] px-2.5 py-1 text-sm font-bold text-[var(--on-accent)] tabular-nums">
                          {c.case_id}
                        </span>
                        <span className="rounded-md bg-[var(--accent-soft)] border border-[var(--accent-rule)] px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--accent-ink)]">
                          {LAW_DOMAIN_LABELS[c.law_domain]}
                        </span>
                        <span
                          className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold border ${
                            c.outcome === "dismissed_upheld_fine"
                              ? "bg-[var(--danger-soft)] border-[var(--danger-rule)] text-[var(--danger-ink)]"
                              : "bg-[var(--info-soft)] border-[var(--info-rule)] text-[var(--info-ink)]"
                          }`}
                        >
                          {OUTCOME_LABELS[c.outcome]}
                        </span>
                        {item.sourceLabel && (
                          <span className="text-xs sm:text-sm text-[var(--ink-2)]">
                            {item.sourceLabel}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          title={eligibility.reason || "核對無誤後勾選，立即進入線上引文白名單"}
                          className={`inline-flex items-center gap-2 text-sm font-semibold min-h-[44px] ${
                            eligibility.ok
                              ? "text-[var(--success-ink)] cursor-pointer"
                              : "text-[var(--ink-muted)] cursor-not-allowed"
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!eligibility.ok}
                            checked={eligibility.ok && item.verifiedOfficial}
                            onChange={(e) =>
                              setStagedCards((prev) =>
                                prev.map((x, i) =>
                                  i === idx ? { ...x, verifiedOfficial: e.target.checked } : x
                                )
                              )
                            }
                            className="h-5 w-5 rounded border-[var(--success-rule)] accent-[var(--success)] disabled:opacity-40"
                          />
                          <span>
                            {eligibility.ok
                              ? "已核對官方原文與真實案號（verified_official）"
                              : "含臨時案號／待補欄位（僅可存草稿）"}
                          </span>
                        </label>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedCaseId(isExpanded ? null : `${c.case_id}-${idx}`)
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-3.5 py-2 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer min-h-[44px]"
                        >
                          {isExpanded ? (
                            <>
                              收合 JSON <ChevronUp className="h-4 w-4" aria-hidden="true" />
                            </>
                          ) : (
                            <>
                              檢視 JSON <ChevronDown className="h-4 w-4" aria-hidden="true" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-3 grid-cols-1 md:grid-cols-2 text-sm sm:text-base">
                      <div className="border-l-3 border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-3.5 py-2.5 leading-relaxed min-w-0">
                        <strong className="text-[var(--ink)]">違規逐字稿：</strong>
                        <span className="text-[var(--ink)]">{c.offending_verbatim.join("；")}</span>
                      </div>
                      <div className="border-l-3 border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-3.5 py-2.5 leading-relaxed min-w-0">
                        <strong className="text-[var(--ink)]">理由摘要：</strong>
                        <span className="text-[var(--ink)]">{c.defense_rejected_reason}</span>
                      </div>
                    </div>

                    {isExpanded && (
                      <pre className="max-h-[320px] overflow-auto rounded-xl bg-[var(--code-surface)] p-4 text-xs sm:text-sm leading-relaxed text-[var(--code-ink)] font-mono">
                        {JSON.stringify(c, null, 2)}
                      </pre>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
