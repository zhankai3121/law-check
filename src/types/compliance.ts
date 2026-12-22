import { z } from "zod";

export const LawDomainSchema = z.enum([
  "medical_care_act", // 醫療法（含再生醫療法、網際網路資訊管理辦法）
  "medical_device_act", // 醫療器材管理法（含第一等級醫材詞句例示、TFDA 仿單）
  "food_safety_act", // 食品安全衛生管理法（含 2026.05 FDA企字第1151201169號輔導指引）
  "cosmetic_act", // 化粧品衛生安全管理法
]);
export type LawDomain = z.infer<typeof LawDomainSchema>;

export const PublisherRoleSchema = z.enum([
  "clinic_official", // 診所官方帳號 / 官網
  "registered_dentist", // 執業登記牙醫師個人帳號（2026 醫療法第84條修法適用）
  "kol_or_agency", // 非醫療機構 / 網紅 KOL / 行銷公司 / 品牌電商
]);
export type PublisherRole = z.infer<typeof PublisherRoleSchema>;

export const PublishChannelSchema = z.enum([
  "clinic_website", // 診所官網衛教 / 療程頁（須符合網際網路資訊管理辦法）
  "social_organic", // IG / FB / Threads 自然貼文
  "paid_ad", // FB / IG / Google 付費廣告素材（最嚴格）
  "private_line_or_dm", // LINE 群發 / 會員社團 / 封閉群組 / 私訊客服腳本（仍屬「使多數人知悉」廣告）
  "google_business", // Google 商家簡介 / 貼文
  "short_video_script", // Reels / Shorts / TikTok 短影音腳本
  "clinic_offline", // 院內文宣 / 診療衛教單張
]);
export type PublishChannel = z.infer<typeof PublishChannelSchema>;

export const CityStrictnessSchema = z.enum([
  "taipei_strict", // 台北市（實務極嚴格，灰區一律標黃/紅）
  "six_municipalities", // 新北、桃園、台中、台南、高雄（六都標準）
  "general_county", // 其他縣市標準
]);
export type CityStrictness = z.infer<typeof CityStrictnessSchema>;

export const RiskLevelSchema = z.enum(["RED", "YELLOW", "GREEN"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const LawPackIdSchema = z.enum([
  "tw-medical-dental",
  "tw-medical-device",
  "tw-food-supplement",
  "tw-cosmetic-skincare",
]);
export type LawPackId = z.infer<typeof LawPackIdSchema>;

export interface LawPackManifest {
  id: string;
  name: string;
  short_name: string;
  version: string;
  law_domain: LawDomain | "planned_future";
  tier: "T0" | "T1" | "T2";
  status: "active" | "coming_soon";
  pricing_hint: string;
  verified_at: string | null;
  target_customers: string[];
  statutes_summary: string[];
  description: string;
}

export interface PackSyncedViolationSample {
  product: string;
  agency: string;
  date_iso: string;
  article: string;
  detail: string;
  media_type: string;
  media_name: string;
  disposition: string;
}

export interface PackSyncedViolationsSummary {
  synced_at: string;
  pack_id: LawPackId;
  law_domain: LawDomain;
  dataset_info_id: number;
  dataset_name: string;
  source_url: string;
  total_raw_records: number;
  confirmed_violation_records: number;
  latest_record_date: string;
  top_agencies: Array<{ label: string; count: number }>;
  top_media_channels: Array<{ label: string; count: number }>;
  top_cited_articles: Array<{ label: string; count: number }>;
  recent_samples: PackSyncedViolationSample[];
}

export interface MojLawSyncItem {
  pcode: string;
  law_name: string;
  law_domain: LawDomain;
  pack_ids: LawPackId[];
  regulation_ids: string[];
  source_url: string;
  official_title: string;
  official_modified_date: string;
  official_status: string;
  article_count: number;
  content_sha256: string;
  previous_modified_date: string | null;
  sync_status: string;
  checked_at: string;
}

export interface MojLawSyncStatus {
  checked_at: string;
  source: string;
  total_tracked: number;
  amended_count: number;
  error_count: number;
  statutes: MojLawSyncItem[];
}

export interface LawPackCatalogItem extends LawPackManifest {
  counts: {
    regulations: number;
    rules: number;
    entities: number;
    verified_precedents: number;
  };
  synced_violations?: {
    dataset_info_id: number;
    dataset_name: string;
    source_url: string;
    synced_at: string;
    total_raw_records: number;
    confirmed_violation_records: number;
    latest_record_date: string;
    top_agencies: Array<{ label: string; count: number }>;
    top_cited_articles: Array<{ label: string; count: number }>;
  };
}

export interface AppliedPackSummary {
  pack_id: LawPackId;
  name: string;
  version: string;
  law_domain: LawDomain;
}

export interface TenantPackPreset {
  id: string;
  name: string;
  subtitle: string;
  enabled_packs: LawPackId[];
}

export const ViolationCategorySchema = z.enum([
  "PROMOTION_INDUCEMENT", // 促銷、分期、免費諮詢、贈品（第61條、第86條）
  "EXAGGERATION_SUPERLATIVE", // 誇大、最高級、保證效果、無痛絕對詞（第86條第7款）
  "TFDA_OFF_LABEL", // 儀器／藥品／植體仿單越界或第一等級醫材超範圍宣稱
  "BEFORE_AFTER_IMAGE", // 術前術後對比照（BA照）或白袍權威暗示違規
  "MISSING_DISCLOSURE", // 風險揭露缺失（缺適應症、禁忌症、副作用或官網法定義務）
  "KOL_OR_UNAUTHORIZED_PUBLISHER", // 非醫療機構／KOL 廣告或白袍見證食品（第84條、指引）
  "REGENERATIVE_MEDICINE", // 2026 再生醫療法高危宣稱（外泌體、幹細胞、未核准細胞治療等）
  "IMPLICIT_METAPHOR_OR_TYPO", // 諧音、錯別字與意象影射（如管路、壞東西、紅變黑、中藥效能詞）
  "FOOD_COSMETIC_MEDICAL_CLAIM", // 食品／口腔保健品／化粧品宣稱醫療效能或誇大生理功能
  "UNLICENSED_MEDICAL_PRACTICE", // 非醫師人員越界口內操作／密醫風險（醫師法第28條刑事紅線、牙體技術師法第12條）
]);
export type ViolationCategory = z.infer<typeof ViolationCategorySchema>;

export const RecordStatusSchema = z.enum(["active", "superseded", "draft"]);
export type RecordStatus = z.infer<typeof RecordStatusSchema>;

export const VerificationStatusSchema = z.enum([
  "verified_official", // 已核對官方原始法源／真實案號，允許納入線上引文白名單
  "template_unverified", // 範例結構／待補真實案號，嚴禁作為線上判例證據引用
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const PrecedentSourceTypeSchema = z.enum([
  "appeal_decision", // 訴願決定書（北市／衛福部／行政院）
  "administrative_court", // 行政法院判決
  "health_bureau_penalty", // 縣市衛生局違規公告／醫政裁罰案例
  "tfda_illegal_ad", // 食藥署違規廣告查詢系統／Open Data
]);
export type PrecedentSourceType = z.infer<typeof PrecedentSourceTypeSchema>;

export const PrecedentOutcomeSchema = z.enum([
  "dismissed_upheld_fine", // 訴願駁回／裁罰維持（違規負面教材）
  "revoked_clarity_defect", // 原處分撤銷—處分不明確性瑕疵（答辯／舉證邊界參考）
  "revoked_not_violation", // 原處分撤銷—認定未違規（合規邊界參考）
]);
export type PrecedentOutcome = z.infer<typeof PrecedentOutcomeSchema>;

export interface RegulationItem {
  id: string;
  law_domain: LawDomain;
  law_name: string;
  article: string;
  ruling_no?: string; // 函釋／公告發文字號，如 衛署醫字第0940203047號、FDA企字第1151201169號
  title: string;
  summary: string;
  source_url: string;
  verification_status: VerificationStatus;
  verified_at: string;
  effective_from: string;
  superseded_by: string | null;
  status: RecordStatus;
  is_permissive_reference?: boolean; // 白名單容許詞句條目，禁止作為違規罰則引文
  effective_note: string;
  penalty_range: string;
  categories: ViolationCategory[];
  applies_to_roles: PublisherRole[];
  applies_to_channels: PublishChannel[];
  keywords: string[];
}

export interface SyncedTfdaPermit {
  permit_no: string;
  official_name_zh: string;
  official_name_en?: string;
  applicant?: string;
  valid_until?: string;
  is_expired: boolean;
  source: string;
  synced_at: string;
}

export interface TfdaDentalProduct {
  id: string;
  law_domain: LawDomain;
  category: string;
  official_name_zh: string;
  official_name_en: string;
  tfda_classification: string;
  tfda_search_keyword: string;
  market_aliases: string[];
  approved_indications: string[];
  prohibited_off_label_claims: string[];
  contraindications: string[];
  side_effects: string[];
  standard_disclosure: string;
  verified_permits?: SyncedTfdaPermit[];
  notes?: string;
}

export interface FalsePositiveWhitelist {
  version: string;
  description: string;
  nhi_public_subsidy_contexts: string[];
  official_specialty_titles: string[];
  notes: string;
}

/**
 * 標準化訴願／裁罰判例卡（PrecedentCard）
 * 嚴格區分 outcome：dismissed_upheld_fine（違規教材） vs revoked_*（答辯與舉證邊界參考）
 */
const SafeHttpUrlSchema = z
  .string()
  .max(2048, "網址長度上限為 2,048 字元")
  .url("請輸入有效的網址（需包含 http:// 或 https://）")
  .refine((val) => /^https?:\/\//i.test(val), "僅允許 http:// 或 https:// 協定網址");

export const PrecedentCardSchema = z.object({
  case_id: z.string().min(2).max(120),
  source_type: PrecedentSourceTypeSchema,
  source_url: z
    .string()
    .max(2048, "source_url 長度上限為 2,048 字元")
    .url("source_url 須為有效網址")
    .refine((val) => val.startsWith("https://"), "基於資安考量，source_url 僅允許 https:// 網址"),
  jurisdiction: z.string().min(2).max(120),
  law_domain: LawDomainSchema,
  applicable_articles: z.array(z.string().max(120)).max(20),
  cited_rulings: z.array(z.string().max(200)).max(20),
  decision_date: z.string().max(40),
  status: RecordStatusSchema,
  verification_status: VerificationStatusSchema.default("template_unverified"),
  verified_at: z.string().max(40).optional(),
  media_channel: z.string().max(120),
  sub_category: z.string().max(120),
  offending_verbatim: z.array(z.string().max(2000)).min(1).max(20),
  visual_or_context_cues: z.array(z.string().max(300)).max(20),
  violation_patterns: z.array(z.string().max(300)).max(20),
  violation_category: ViolationCategorySchema,
  defense_rejected_reason: z.string().max(4000),
  outcome: PrecedentOutcomeSchema,
  fine_amount_twd: z.number().int().nonnegative(),
  fine_amount_note: z.string().max(300).optional(),
  safe_rewrite_guidance: z.string(),
  keywords: z.array(z.string()),
});
export type PrecedentCard = z.infer<typeof PrecedentCardSchema>;

export interface DeterministicRule {
  id: string;
  name: string;
  law_domain: LawDomain;
  rule_type: "blacklist" | "conditional" | "whitelist";
  status: RecordStatus;
  ruling_no?: string;
  category: ViolationCategory;
  severity: "RED" | "YELLOW";
  patterns: string[];
  regex_patterns?: string[];
  legal_articles: string[];
  penalty_hint: string;
  explanation: string;
  safe_alternatives: string[];
  strict_only?: boolean;
}

export interface OfficialDataSource {
  id: string;
  agency: string;
  name: string;
  category: "penalty_list" | "appeal_court" | "rulings_guidance" | "open_data";
  url: string;
  law_domains: LawDomain[];
  format: string;
  description: string;
}

export const FindingModalitySchema = z.enum([
  "text",
  "visual_image",
  "audio_script",
  "overall_implication",
]);
export type FindingModality = z.infer<typeof FindingModalitySchema>;

export interface BoundCitation {
  ref_id: string | null; // 嚴格綁定本次注入之 STATUTE-XX / CASE-XX / IFU-XX；查無對應時為 null
  citation_label: string; // 後端強制以資料庫查表覆寫，杜絕字號幻覺
  source_url?: string; // 官方查證連結（law.moj.gov.tw / laws.gov.taipei / lmspiq.fda.gov.tw）
  verified_by_whitelist: boolean;
}

export interface GuardrailReport {
  whitelist_citations_checked: number;
  whitelist_citations_overwritten: number;
  hallucinated_ref_ids_blocked: string[];
  floor_enforcement_triggered: boolean;
  floor_restored_count: number;
  self_audit_checked_count: number;
  self_audit_remediated_count: number;
  substring_verified_count: number;
  substring_total_text_findings: number;
  prompt_injection_detected?: boolean;
  prompt_injection_signals?: string[];
  invisible_chars_stripped?: number;
}

export interface ReviewFinding {
  id: string;
  quote: string;
  char_start?: number;
  char_end?: number;
  law_domain: LawDomain;
  modality?: FindingModality;
  substring_verified?: boolean;
  category: ViolationCategory;
  category_label: string;
  severity: "RED" | "YELLOW";
  legal_basis: string;
  cited_ruling?: string;
  legal_citations?: BoundCitation[];
  explanation: string;
  suggestion: string;
  source:
    | "deterministic_rule"
    | "tfda_check"
    | "ai_semantic"
    | "vision_ba_check"
    | "website_check";
  precedent_ref?: {
    ref_id?: string;
    case_id: string;
    jurisdiction: string;
    fine_amount_twd: number;
    fine_amount_note?: string;
    outcome: PrecedentOutcome;
    offending_verbatim: string[];
    defense_rejected_reason: string;
    safe_rewrite_guidance?: string;
    cited_rulings: string[];
    source_url: string;
  };
  tfda_ref?: {
    ref_id?: string;
    product_id: string;
    official_name: string;
    approved_indications: string[];
  };
}

export interface WebsiteComplianceCheck {
  url: string;
  page_title: string;
  has_update_date: boolean;
  has_medical_reference: boolean;
  has_no_reprint_notice: boolean;
  has_risk_disclosure_section: boolean;
  has_clinic_basic_info: boolean;
  missing_items: string[];
}

export interface PipelineTrace {
  stage1_routed_domains: LawDomain[];
  stage1_routing_reasons: string[];
  stage2_multimodal_cues: string[];
  stage3_rules_evaluated: number;
  stage3_rules_matched: number;
  stage4_regulations_retrieved: number;
  stage4_upheld_precedents_matched: number;
  stage4_revoked_boundary_cases: number;
  stage5_engine: "gemini_full" | "local_rule_fallback";
}

export interface RemediationItem {
  priority: "MUST_FIX" | "SHOULD_REVIEW";
  risk_phrase: string;
  issue_summary: string;
  how_to_fix: string;
  reference_phrasing: string;
}

export interface ReviewResult {
  review_id: string;
  created_at: string;
  engine_mode: "gemini_full" | "local_rule_fallback";
  fallback_reason?: "no_api_key" | "ai_call_failed";
  kb_version: string;
  /** 本次審查實際載入之模組化產業法規包與版本（Layer 4 稽核存證） */
  applied_packs?: AppliedPackSummary[];
  /** 若呼叫端指定租戶啟用法規包，記錄啟用範圍 */
  enabled_packs?: LawPackId[];
  routed_domains: LawDomain[];
  pipeline_trace: PipelineTrace;
  context: {
    clinic_name?: string;
    publisher_role: PublisherRole;
    publish_channel: PublishChannel;
    city_strictness: CityStrictness;
    has_image: boolean;
    requested_domains?: LawDomain[];
  };
  overall_risk: RiskLevel;
  risk_score: number;
  needs_human_legal_review: boolean;
  human_review_reasons: string[];
  guardrail_report: GuardrailReport;
  estimated_penalty_exposure: string;
  executive_summary: string;
  detected_products: Array<{
    id: string;
    official_name_zh: string;
    matched_alias: string;
    tfda_classification: string;
    tfda_search_keyword: string;
    verified_permits?: SyncedTfdaPermit[];
  }>;
  findings: ReviewFinding[];
  /**
   * 聚焦「哪裡有風險」與「最好怎麼修改」的結構化修改指引（不輸出整篇可直接盲貼之代寫文案，降低事實錯誤與連帶責任風險）
   */
  remediation_guide: RemediationItem[];
  /**
   * 訴願／行政訴訟撤銷判例（嚴格獨立呈現，作為合規舉證與答辯邊界參考，絕不與違規罰鍰案例混淆）
   */
  boundary_reference_precedents: PrecedentCard[];
  /** @deprecated 保留相容舊歷史紀錄，新版本不再產出整篇複製文案 */
  rewrites?: {
    conservative_version: string;
    engaging_version: string;
  };
  required_disclosures: string[];
  image_analysis?: {
    ba_photo_detected: boolean;
    white_coat_authority_detected?: boolean;
    extracted_text: string;
    visual_risk_notes: string[];
  };
  website_check?: WebsiteComplianceCheck;
  system_disclaimer: string;
  original_text: string;
}

export interface ClinicPageAuditSummary {
  url: string;
  page_title: string;
  overall_risk: RiskLevel;
  risk_score: number;
  red_count: number;
  yellow_count: number;
  top_findings: ReviewFinding[];
  website_check: WebsiteComplianceCheck;
  full_review: ReviewResult;
}

export interface ClinicAuditIssue {
  issue_id: string;
  /** 跨批次合併用去重鍵 */
  dedup_key?: string;
  severity: "RED" | "YELLOW";
  category: ViolationCategory;
  category_label: string;
  /** 1. 哪邊有問題（精簡原文摘錄或具體缺漏項） */
  problem_excerpt: string;
  /** 受影響頁面列表（全站合併去重，只出現一次） */
  affected_pages: Array<{ url: string; title: string }>;
  /** 2. 踩到啥紅線（1 句白話說明為何觸法） */
  redline_reason: string;
  /** 3. 法源（白名單驗證） */
  legal_basis: string;
  legal_citations: BoundCitation[];
  /** 4. 有誰被罰過（僅取已核實判例卡；無則為 null，絕不捏造） */
  precedent_case: {
    case_id: string;
    jurisdiction: string;
    fine_amount_twd: number;
    fine_amount_note?: string;
    offending_summary: string;
    source_url: string;
  } | null;
  /** 5. 罰多少（法定罰則區間，精確區分行政罰鍰與刑事罰金） */
  penalty_range: string;
  /** 6. 建議怎麼改（精簡具體修改方向，不代寫定稿） */
  how_to_fix: string;
}

export interface ClinicAuditReport {
  audit_id: string;
  created_at: string;
  clinic_name: string;
  base_url: string;
  engine_mode: "gemini_full" | "local_rule_fallback";
  kb_version: string;
  city_strictness: CityStrictness;
  pages_scanned: number;
  crawl_all?: boolean;
  discovered_links_count?: number;
  /** 本次掃描發現之站內連結（供前端分批全抽檢接續探索，保留原始斜線避免 301） */
  discovered_links?: string[];
  crawl_truncated_reason?: string;
  /** 本次官網體檢啟用之法規包 */
  enabled_packs?: LawPackId[];
  applied_packs?: AppliedPackSummary[];
  overall_risk: RiskLevel;
  total_red_findings: number;
  total_yellow_findings: number;
  estimated_penalty_exposure: string;
  /** 去重後全站獨立問題清單（每項問題全站只出現一次，附受影響頁面與六大核心資訊） */
  deduplicated_issues?: ClinicAuditIssue[];
  top_3_fatal_findings: Array<ReviewFinding & { page_url: string; page_title: string }>;
  pages: ClinicPageAuditSummary[];
  system_disclaimer: string;
}

export const ReviewRequestSchema = z.object({
  text: z.string().max(20000, "待審查文案上限為 20,000 字").default(""),
  multimodal_description: z.string().max(5000, "畫面分鏡描述上限為 5,000 字").optional(),
  clinic_name: z.string().max(120, "診所／品牌名稱上限為 120 字").optional(),
  publisher_role: PublisherRoleSchema.default("clinic_official"),
  publish_channel: PublishChannelSchema.default("social_organic"),
  city_strictness: CityStrictnessSchema.default("taipei_strict"),
  law_domains: z.array(LawDomainSchema).min(1).max(4).optional(),
  /** 模組化租戶法規包開關（選填；指定時系統嚴格僅於啟用包所屬法域內審查） */
  enabled_packs: z.array(LawPackIdSchema).min(1).max(4).optional(),
  image_base64: z.string().max(8_500_000, "上傳圖片編碼過大（上限約 6MB）").optional(),
  image_mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]).optional(),
  save_history: z.boolean().default(true),
});

export const AuditUrlRequestSchema = z.object({
  url: SafeHttpUrlSchema,
  clinic_name: z.string().max(120, "診所／品牌名稱上限為 120 字").optional(),
  city_strictness: CityStrictnessSchema.default("taipei_strict"),
  max_pages: z.number().int().min(1).max(25).default(4),
  crawl_all: z.boolean().default(false),
  /** 分批掃描指定子頁清單（每次最多 4 頁，專供前端全抽檢逐批呼叫，避免單次 Worker 超限） */
  target_urls: z.array(SafeHttpUrlSchema).max(4).optional(),
  /** 是否為子頁批次（true 時不重複檢核首頁限定之禁止轉錄聲明） */
  is_subpage_batch: z.boolean().default(false),
  /** 模組化租戶法規包開關（選填） */
  enabled_packs: z.array(LawPackIdSchema).min(1).max(4).optional(),
});

export const PrecedentEtlRequestSchema = z.object({
  raw_text: z
    .string()
    .min(30, "請貼上至少 30 字的訴願決定書、判決書或裁罰公告原文")
    .max(120000, "單次貼上原文上限為 120,000 字"),
  source_url: z.union([z.literal(""), SafeHttpUrlSchema]).optional(),
  source_type: PrecedentSourceTypeSchema.default("appeal_decision"),
  save_to_kb: z.boolean().default(false),
});

export const LAW_DOMAIN_LABELS: Record<LawDomain, string> = {
  medical_care_act: "醫療法（含再生醫療／網際網路辦法）",
  medical_device_act: "醫療器材管理法（仿單與詞句例示）",
  food_safety_act: "食安法（含 2026.05 食品輔導指引）",
  cosmetic_act: "化粧品衛生安全管理法",
};

export const LAW_DOMAIN_SHORT: Record<LawDomain, string> = {
  medical_care_act: "醫療法",
  medical_device_act: "醫材法",
  food_safety_act: "食安法",
  cosmetic_act: "化粧品法",
};

export const CATEGORY_LABELS: Record<ViolationCategory, string> = {
  PROMOTION_INDUCEMENT: "促銷／分期／不當招攬",
  EXAGGERATION_SUPERLATIVE: "誇大／最高級／保證療效",
  TFDA_OFF_LABEL: "儀器／醫材仿單越界",
  BEFORE_AFTER_IMAGE: "BA 照／白袍權威暗示",
  MISSING_DISCLOSURE: "風險揭露／官網義務缺失",
  KOL_OR_UNAUTHORIZED_PUBLISHER: "非醫療機構／KOL／白袍見證",
  REGENERATIVE_MEDICINE: "再生醫療法高危宣稱",
  IMPLICIT_METAPHOR_OR_TYPO: "諧音／錯字／意象影射",
  FOOD_COSMETIC_MEDICAL_CLAIM: "食品／化粧品宣稱醫療效能",
  UNLICENSED_MEDICAL_PRACTICE: "非醫師越界操作／密醫刑事風險",
};

export const ROLE_LABELS: Record<PublisherRole, string> = {
  clinic_official: "診所官方帳號 / 官網",
  registered_dentist: "執業登記牙醫師個人帳號（2026 修法）",
  kol_or_agency: "非醫療機構 / KOL / 品牌電商",
};

export const CHANNEL_LABELS: Record<PublishChannel, string> = {
  clinic_website: "診所官網衛教 / 療程介紹",
  social_organic: "IG / FB / Threads 自然貼文",
  paid_ad: "FB / IG / Google 付費廣告素材",
  private_line_or_dm: "LINE 群發 / 會員社團 / 私訊客服腳本",
  google_business: "Google 商家簡介 / 貼文",
  short_video_script: "Reels / Shorts 短影音腳本",
  clinic_offline: "院內衛教單張 / 診間文宣",
};

export const STRICTNESS_LABELS: Record<CityStrictness, string> = {
  taipei_strict: "台北市（極嚴格・灰區從嚴標示）",
  six_municipalities: "六都標準（新北／桃園／台中／台南／高雄）",
  general_county: "一般縣市標準",
};

export const OUTCOME_LABELS: Record<PrecedentOutcome, string> = {
  dismissed_upheld_fine: "訴願駁回／裁罰維持（違規教材）",
  revoked_clarity_defect: "原處分撤銷—處分不明確性瑕疵（舉證邊界）",
  revoked_not_violation: "原處分撤銷—未構成違規（合規邊界）",
};
