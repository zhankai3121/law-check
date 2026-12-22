import { z } from "zod";
import {
  AuditUrlRequestSchema,
  PrecedentCardSchema,
  PrecedentEtlRequestSchema,
  PrecedentSourceTypeSchema,
  ReviewRequestSchema,
  type ClinicAuditReport,
  type PrecedentCard,
  type ReviewResult,
} from "@/types/compliance";
import { KB_VERSION, localKnowledgeBase } from "./knowledge-base";
import {
  MOJ_LAW_SYNC_STATUS,
  buildPackCatalog,
  getPackViolationsTelemetry,
} from "./pack-registry";
import { runComplianceReview } from "./gemini-reviewer";
import { auditClinicWebsite } from "./website-auditor";
import {
  extractPrecedentCard,
  extractPrecedentCardFromPdf,
  splitBatchAppealTexts,
} from "./precedent-etl";
import {
  checkAdminAuth,
  checkCrossOriginCsrf,
  checkRateLimit,
  hasValidImageMagicBytes,
  jsonResponse,
  parseJsonBodySafe,
  rejectIfSqlInjectionInFields,
  rejectIfSqlInjectionInQuery,
} from "./api-security";
import { getRuntimeEnv } from "./runtime-utils";
import { sanitizeUploadedFileName, toSafeExternalHref } from "./security-guards";

const MAX_SINGLE_PDF_BYTES = 10 * 1024 * 1024; // 單份 PDF 上限 10MB
const MAX_TOTAL_PDF_BYTES = 25 * 1024 * 1024; // 單次批次 PDF 總上限 25MB
const MAX_REVIEW_JSON_BYTES = 9 * 1024 * 1024; // 單篇審查 JSON 上限 9MB（含 6MB Base64 圖卡）
const MAX_AUDIT_URL_JSON_BYTES = 64 * 1024; // 官網體檢 JSON 上限 64KB
const MAX_ETL_JSON_BYTES = 512 * 1024; // 判例 ETL JSON 上限 512KB

const AUDIT_URL_CLIENT_BLOCKED_REGEX =
  /(基於資安防護|SSRF 防護攔截|僅支援 http|無效(?:的)?網址|無法解析目標網域|無法解析網域名稱|不允許存取)/;

function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

function validateOfficialCardIntegrity(card: PrecedentCard): string | null {
  if (card.verification_status !== "verified_official") return null;
  if (/^(ETL-|TEMPLATE-)/i.test(card.case_id)) {
    return `案號「${card.case_id}」屬草稿編號，不可標記為 verified_official 進入線上引文白名單。`;
  }
  if (card.cited_rulings.some((r) => r.includes("待補確認"))) {
    return `案號「${card.case_id}」仍含「待補確認引用函釋字號」，請先補齊真實函釋字號後再核准入庫。`;
  }
  return null;
}

export function handlePacksGet(
  runtimeMode: "local_node_kb" | "cloudflare_pages_local_kb",
  request?: Request
): Response {
  const sqliBlocked = rejectIfSqlInjectionInQuery(request);
  if (sqliBlocked) return sqliBlocked;
  const precedentCards = localKnowledgeBase.getPrecedentCards();
  return jsonResponse({
    kb_version: KB_VERSION,
    runtime_mode: runtimeMode,
    ...buildPackCatalog(precedentCards),
  });
}

export function handleKnowledgeGet(
  runtimeMode: "local_node_kb" | "cloudflare_pages_local_kb",
  request?: Request
): Response {
  const sqliBlocked = rejectIfSqlInjectionInQuery(request);
  if (sqliBlocked) return sqliBlocked;
  const regulations = localKnowledgeBase.getRegulations();
  const products = localKnowledgeBase.getTfdaProducts();
  const precedentCards = localKnowledgeBase.getPrecedentCards();
  const rules = localKnowledgeBase.getDeterministicRules();
  const officialSources = localKnowledgeBase.getOfficialSources();
  const packCatalog = buildPackCatalog(precedentCards);

  return jsonResponse({
    kb_version: KB_VERSION,
    gemini_configured: Boolean(getRuntimeEnv("GEMINI_API_KEY")?.trim()),
    runtime_mode: runtimeMode,
    counts: {
      regulations: regulations.length,
      tfda_products: products.length,
      precedent_cards: precedentCards.length,
      upheld_precedents: precedentCards.filter((c) => c.outcome === "dismissed_upheld_fine").length,
      revoked_precedents: precedentCards.filter((c) => c.outcome !== "dismissed_upheld_fine").length,
      deterministic_rules: rules.length,
      official_sources: officialSources.length,
      active_packs: packCatalog.active_packs.length,
      roadmap_packs: packCatalog.roadmap_packs.length,
    },
    pack_catalog: packCatalog,
    moj_law_sync: MOJ_LAW_SYNC_STATUS,
    pack_violations_telemetry: getPackViolationsTelemetry(),
    regulations,
    tfda_products: products,
    precedent_cards: precedentCards,
    deterministic_rules: rules,
    official_sources: officialSources,
  });
}

export async function handleReviewPost(
  request: Request,
  options?: {
    onSaveReview?: (result: ReviewResult) => Promise<void>;
    logPrefix?: string;
  }
): Promise<Response> {
  const csrfBlocked = checkCrossOriginCsrf(request);
  if (csrfBlocked) return csrfBlocked;

  const rateBlocked = checkRateLimit(request, "review", 60);
  if (rateBlocked) return rateBlocked;

  const queryBlocked = rejectIfSqlInjectionInQuery(request);
  if (queryBlocked) return queryBlocked;

  const { data: body, errorResponse } = await parseJsonBodySafe(request, MAX_REVIEW_JSON_BYTES);
  if (errorResponse) return errorResponse;

  try {
    const parsed = ReviewRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message || "輸入參數格式錯誤",
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const {
      text,
      multimodal_description,
      clinic_name,
      publisher_role,
      publish_channel,
      city_strictness,
      law_domains,
      enabled_packs,
      image_base64,
      image_mime_type,
      save_history,
    } = parsed.data;

    const metaBlocked = rejectIfSqlInjectionInFields({
      clinic_name,
      image_mime_type,
    });
    if (metaBlocked) return metaBlocked;

    if (!text.trim() && !multimodal_description?.trim() && !image_base64) {
      return jsonResponse(
        { error: "請至少輸入待審查文案、畫面描述，或上傳一張待檢核圖卡素材。" },
        400
      );
    }

    if (image_base64 && !hasValidImageMagicBytes(image_base64, image_mime_type)) {
      return jsonResponse(
        { error: "上傳圖檔格式驗證失敗（檔案表頭非合法 JPG / PNG / WebP 影像，已拒絕處理）。" },
        400
      );
    }

    const result = await runComplianceReview({
      text,
      multimodalDescription: multimodal_description,
      clinicName: clinic_name,
      publisherRole: publisher_role,
      publishChannel: publish_channel,
      cityStrictness: city_strictness,
      requestedDomains: law_domains,
      enabledPacks: enabled_packs,
      imageBase64: image_base64,
      imageMimeType: image_mime_type,
    });

    if (save_history && options?.onSaveReview) {
      await options.onSaveReview(result).catch((err) =>
        console.error("[History] Failed to save review record:", err)
      );
    }

    return jsonResponse(result);
  } catch (error) {
    console.error(`${options?.logPrefix || "[API /api/review]"} Error:`, error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : "審查引擎執行失敗" },
      500
    );
  }
}

export async function handleAuditUrlPost(
  request: Request,
  options?: {
    onSaveAudit?: (report: ClinicAuditReport) => Promise<void>;
    logPrefix?: string;
  }
): Promise<Response> {
  const csrfBlocked = checkCrossOriginCsrf(request);
  if (csrfBlocked) return csrfBlocked;

  const rateBlocked = checkRateLimit(request, "audit-url", 40);
  if (rateBlocked) return rateBlocked;

  const queryBlocked = rejectIfSqlInjectionInQuery(request);
  if (queryBlocked) return queryBlocked;

  const { data: body, errorResponse } = await parseJsonBodySafe(request, MAX_AUDIT_URL_JSON_BYTES);
  if (errorResponse) return errorResponse;

  try {
    const parsed = AuditUrlRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message || "請輸入正確的診所官網網址",
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const {
      url,
      clinic_name,
      city_strictness,
      max_pages,
      crawl_all,
      target_urls,
      is_subpage_batch,
      enabled_packs,
    } = parsed.data;

    const auditMetaBlocked = rejectIfSqlInjectionInFields({
      clinic_name,
      url,
    });
    if (auditMetaBlocked) return auditMetaBlocked;

    const report = await auditClinicWebsite({
      url,
      clinicName: clinic_name,
      cityStrictness: city_strictness,
      maxPages: max_pages,
      crawlAll: crawl_all,
      targetUrls: target_urls,
      isSubpageBatch: is_subpage_batch,
      enabledPacks: enabled_packs,
    });

    if (options?.onSaveAudit && !is_subpage_batch) {
      await options.onSaveAudit(report).catch((err) =>
        console.error("[History] Failed to save audit record:", err)
      );
    }

    return jsonResponse(report);
  } catch (error) {
    console.error(`${options?.logPrefix || "[API /api/audit-url]"} Error:`, error);
    const msg = error instanceof Error ? error.message : "";
    const isClientBlocked = AUDIT_URL_CLIENT_BLOCKED_REGEX.test(msg);
    return jsonResponse(
      {
        error: msg
          ? `官網爬取或排雷失敗：${msg}`
          : "官網爬取失敗，請確認網址可公開存取",
      },
      isClientBlocked ? 400 : 500
    );
  }
}

export async function handleEtlPrecedentPost(
  request: Request,
  options?: {
    persistSingle?: (card: PrecedentCard) => PrecedentCard[];
    persistBatch?: (cards: PrecedentCard[]) => PrecedentCard[];
    logPrefix?: string;
  }
): Promise<Response> {
  const csrfBlocked = checkCrossOriginCsrf(request);
  if (csrfBlocked) return csrfBlocked;

  const rateBlocked = checkRateLimit(request, "etl", 20);
  if (rateBlocked) return rateBlocked;

  const queryBlocked = rejectIfSqlInjectionInQuery(request);
  if (queryBlocked) return queryBlocked;

  try {
    const contentType = request.headers.get("content-type") || "";

    // 模式 1：PDF 檔案批次上傳萃取
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const sourceTypeRaw = String(formData.get("source_type") || "appeal_decision");
      const sourceUrl = String(formData.get("source_url") || "").trim() || undefined;
      const multipartMetaBlocked = rejectIfSqlInjectionInFields({
        source_type: sourceTypeRaw,
        source_url: sourceUrl,
      });
      if (multipartMetaBlocked) return multipartMetaBlocked;
      if (sourceUrl && !toSafeExternalHref(sourceUrl)) {
        return jsonResponse(
          { error: "來源網址僅允許有效的 http:// 或 https:// 連結。" },
          400
        );
      }
      const sourceTypeParsed = PrecedentSourceTypeSchema.safeParse(sourceTypeRaw);
      const sourceType = sourceTypeParsed.success ? sourceTypeParsed.data : "appeal_decision";

      const uploadedFiles = formData
        .getAll("files")
        .filter((entry): entry is File => entry instanceof File && entry.size > 0);

      if (uploadedFiles.length === 0) {
        return jsonResponse({ error: "請至少選擇一份 PDF 檔案上傳。" }, 400);
      }
      if (uploadedFiles.length > 8) {
        return jsonResponse({ error: "單次批次最多支援上傳 8 份 PDF 檔案。" }, 400);
      }

      const totalBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
      if (totalBytes > MAX_TOTAL_PDF_BYTES) {
        return jsonResponse({ error: "單次批次上傳之 PDF 總容量上限為 25MB。" }, 400);
      }

      const results: Array<{
        file_name: string;
        engine_mode: string;
        card?: PrecedentCard;
        error?: string;
      }> = [];

      for (const file of uploadedFiles) {
        const safeFileName = sanitizeUploadedFileName(file.name);
        if (!safeFileName.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
          results.push({
            file_name: safeFileName,
            engine_mode: "skipped",
            error: "僅支援 PDF 檔案格式",
          });
          continue;
        }

        if (file.size > MAX_SINGLE_PDF_BYTES) {
          results.push({
            file_name: safeFileName,
            engine_mode: "skipped",
            error: "單份 PDF 檔案超過 10MB 上限，已拒絕解析",
          });
          continue;
        }

        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!hasPdfMagicBytes(bytes)) {
            results.push({
              file_name: safeFileName,
              engine_mode: "skipped",
              error: "檔案表頭非合法 PDF（%PDF-），已拒絕解析",
            });
            continue;
          }

          const extracted = await extractPrecedentCardFromPdf({
            pdfBuffer: bytes,
            fileName: safeFileName,
            sourceUrl,
            sourceType,
          });
          results.push({
            file_name: safeFileName,
            engine_mode: extracted.engine_mode,
            card: extracted.card,
          });
        } catch (err) {
          results.push({
            file_name: safeFileName,
            engine_mode: "error",
            error: err instanceof Error ? err.message : "PDF 解析失敗",
          });
        }
      }

      const cards = results.filter((r) => r.card).map((r) => r.card as PrecedentCard);
      return jsonResponse({
        mode: "pdf_batch",
        total_files: uploadedFiles.length,
        succeeded: cards.length,
        cards,
        file_results: results,
      });
    }

    const { data: rawBody, errorResponse } = await parseJsonBodySafe(request, MAX_ETL_JSON_BYTES);
    if (errorResponse) return errorResponse;
    const body = rawBody as Record<string, unknown>;

    // 模式 4A／4B：寫入已審核判例卡（僅本地 Node.js 寫檔模式支援；雲端零 D1 模式回傳下載提示）
    if ((body && Array.isArray(body.cards)) || (body && body.card)) {
      if (!options?.persistSingle || !options?.persistBatch) {
        return jsonResponse(
          {
            error:
              "目前為 Cloudflare Pages 無資料庫（零 D1）版本，知識庫採本地模組化 Law Pack 靜態打包；請點選「下載 JSON 回本地」將判例卡併入對應之 data/packs/<pack_id>/precedents.json 後重新部署，或於本機 npm run dev 執行寫入。",
          },
          400
        );
      }

      const authBlocked = checkAdminAuth(request);
      if (authBlocked) return authBlocked;

      if (Array.isArray(body.cards)) {
        const validated = z.array(PrecedentCardSchema).min(1).max(20).safeParse(body.cards);
        if (!validated.success) {
          return jsonResponse(
            {
              error: validated.error.issues[0]?.message || "批次判例卡 JSON 格式驗證失敗",
              details: validated.error.flatten(),
            },
            400
          );
        }
        for (const card of validated.data) {
          const cardSqliBlocked = rejectIfSqlInjectionInFields({
            case_id: card.case_id,
            jurisdiction: card.jurisdiction,
            sub_category: card.sub_category,
            media_channel: card.media_channel,
            source_url: card.source_url,
          });
          if (cardSqliBlocked) return cardSqliBlocked;
          const integrityErr = validateOfficialCardIntegrity(card);
          if (integrityErr) return jsonResponse({ error: integrityErr }, 400);
        }
        const updated = options.persistBatch(validated.data);
        return jsonResponse({
          saved: true,
          saved_count: validated.data.length,
          total_precedents: updated.length,
        });
      }

      const validated = PrecedentCardSchema.safeParse(body.card);
      if (!validated.success) {
        return jsonResponse(
          {
            error: validated.error.issues[0]?.message || "判例卡 JSON 格式驗證失敗",
            details: validated.error.flatten(),
          },
          400
        );
      }
      const singleCardSqliBlocked = rejectIfSqlInjectionInFields({
        case_id: validated.data.case_id,
        jurisdiction: validated.data.jurisdiction,
        sub_category: validated.data.sub_category,
        media_channel: validated.data.media_channel,
        source_url: validated.data.source_url,
      });
      if (singleCardSqliBlocked) return singleCardSqliBlocked;
      const integrityErr = validateOfficialCardIntegrity(validated.data);
      if (integrityErr) return jsonResponse({ error: integrityErr }, 400);

      const updated = options.persistSingle(validated.data);
      return jsonResponse({
        saved: true,
        saved_count: 1,
        card: validated.data,
        total_precedents: updated.length,
      });
    }

    // 模式 2 & 3：單篇或多篇文字批次萃取
    const parsed = PrecedentEtlRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message || "請提供有效的訴願書或判決書原文",
          details: parsed.error.flatten(),
        },
        400
      );
    }

    const { raw_text, source_url, source_type, save_to_kb } = parsed.data;
    const etlMetaBlocked = rejectIfSqlInjectionInFields({ source_url });
    if (etlMetaBlocked) return etlMetaBlocked;
    const canPersist = Boolean(save_to_kb && options?.persistSingle && options?.persistBatch);
    if (canPersist) {
      const authBlocked = checkAdminAuth(request);
      if (authBlocked) return authBlocked;
    }

    const isBatchMode = Boolean(body.batch_mode);
    const chunks = isBatchMode ? splitBatchAppealTexts(raw_text) : [raw_text];

    if (chunks.length > 1 || isBatchMode) {
      const cards: PrecedentCard[] = [];
      let lastEngineMode = "heuristic_etl";
      for (const chunk of chunks) {
        const res = await extractPrecedentCard({
          rawText: chunk,
          sourceUrl: source_url,
          sourceType: source_type,
        });
        cards.push(res.card);
        lastEngineMode = res.engine_mode;
      }

      let totalPrecedents: number | undefined;
      if (canPersist && cards.length > 0 && options?.persistBatch) {
        const updated = options.persistBatch(cards);
        totalPrecedents = updated.length;
      }

      return jsonResponse({
        mode: "text_batch",
        engine_mode: lastEngineMode,
        saved: canPersist,
        cards,
        card: cards[0],
        total_precedents: totalPrecedents,
      });
    }

    const { card, engine_mode } = await extractPrecedentCard({
      rawText: raw_text,
      sourceUrl: source_url,
      sourceType: source_type,
    });

    let totalPrecedents: number | undefined;
    if (canPersist && options?.persistSingle) {
      const updated = options.persistSingle(card);
      totalPrecedents = updated.length;
    }

    return jsonResponse({
      mode: "single",
      engine_mode,
      saved: canPersist,
      card,
      cards: [card],
      total_precedents: totalPrecedents,
    });
  } catch (error) {
    console.error(`${options?.logPrefix || "[API /api/etl/precedent]"} Error:`, error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : "判例卡 ETL 萃取失敗" },
      500
    );
  }
}
