import type {
  AppliedPackSummary,
  DeterministicRule,
  FalsePositiveWhitelist,
  LawDomain,
  LawPackCatalogItem,
  LawPackId,
  LawPackManifest,
  MojLawSyncStatus,
  OfficialDataSource,
  PackSyncedViolationsSummary,
  PrecedentCard,
  RegulationItem,
  SyncedTfdaPermit,
  TenantPackPreset,
  TfdaDentalProduct,
} from "@/types/compliance";
import { TENANT_PACK_PRESETS } from "./pack-presets";
export { TENANT_PACK_PRESETS };

import medManifest from "@data/packs/tw-medical-dental/pack.manifest.json";
import medRegs from "@data/packs/tw-medical-dental/regulations.json";
import medRules from "@data/packs/tw-medical-dental/rules.json";
import medPrecedents from "@data/packs/tw-medical-dental/precedents.json";
import medWhitelists from "@data/packs/tw-medical-dental/whitelists.json";

import devManifest from "@data/packs/tw-medical-device/pack.manifest.json";
import devRegs from "@data/packs/tw-medical-device/regulations.json";
import devRules from "@data/packs/tw-medical-device/rules.json";
import devPrecedents from "@data/packs/tw-medical-device/precedents.json";
import devEntities from "@data/packs/tw-medical-device/entities.json";
import devSyncedPermits from "@data/packs/tw-medical-device/synced-permits.json";
import devSyncedViolations from "@data/packs/tw-medical-device/synced-violations.json";

import foodManifest from "@data/packs/tw-food-supplement/pack.manifest.json";
import foodRegs from "@data/packs/tw-food-supplement/regulations.json";
import foodRules from "@data/packs/tw-food-supplement/rules.json";
import foodPrecedents from "@data/packs/tw-food-supplement/precedents.json";
import foodSyncedViolations from "@data/packs/tw-food-supplement/synced-violations.json";

import cosManifest from "@data/packs/tw-cosmetic-skincare/pack.manifest.json";
import cosRegs from "@data/packs/tw-cosmetic-skincare/regulations.json";
import cosRules from "@data/packs/tw-cosmetic-skincare/rules.json";
import cosPrecedents from "@data/packs/tw-cosmetic-skincare/precedents.json";
import cosSyncedViolations from "@data/packs/tw-cosmetic-skincare/synced-violations.json";

import sharedOfficialSources from "@data/packs/shared/official-sources.json";
import sharedMojSyncStatus from "@data/packs/shared/moj-law-sync-status.json";

export interface ActiveLawPackBundle {
  manifest: LawPackManifest & { id: LawPackId; law_domain: LawDomain; status: "active" };
  regulations: RegulationItem[];
  rules: DeterministicRule[];
  precedents: PrecedentCard[];
  entities: TfdaDentalProduct[];
  syncedPermitsByProductId: Record<string, SyncedTfdaPermit[]>;
  syncedViolations?: PackSyncedViolationsSummary;
}

const SYNCED_PERMITS_MAP =
  ((devSyncedPermits as { by_product_id?: Record<string, SyncedTfdaPermit[]> }).by_product_id) || {};

export const ACTIVE_LAW_PACKS: ActiveLawPackBundle[] = [
  {
    manifest: medManifest as ActiveLawPackBundle["manifest"],
    regulations: medRegs as RegulationItem[],
    rules: medRules as DeterministicRule[],
    precedents: medPrecedents as PrecedentCard[],
    entities: [],
    syncedPermitsByProductId: {},
  },
  {
    manifest: devManifest as ActiveLawPackBundle["manifest"],
    regulations: devRegs as RegulationItem[],
    rules: devRules as DeterministicRule[],
    precedents: devPrecedents as PrecedentCard[],
    entities: devEntities as TfdaDentalProduct[],
    syncedPermitsByProductId: SYNCED_PERMITS_MAP,
    syncedViolations: devSyncedViolations as PackSyncedViolationsSummary,
  },
  {
    manifest: foodManifest as ActiveLawPackBundle["manifest"],
    regulations: foodRegs as RegulationItem[],
    rules: foodRules as DeterministicRule[],
    precedents: foodPrecedents as PrecedentCard[],
    entities: [],
    syncedPermitsByProductId: {},
    syncedViolations: foodSyncedViolations as PackSyncedViolationsSummary,
  },
  {
    manifest: cosManifest as ActiveLawPackBundle["manifest"],
    regulations: cosRegs as RegulationItem[],
    rules: cosRules as DeterministicRule[],
    precedents: cosPrecedents as PrecedentCard[],
    entities: [],
    syncedPermitsByProductId: {},
    syncedViolations: cosSyncedViolations as PackSyncedViolationsSummary,
  },
];

/**
 * 未來可插拔產業包規劃目錄（嚴格標記 status: "coming_soon"、規則數為 0，
 * 絕不混入未核實法條或假規則；須通過 5 關卡 Workflow 外部真源核實後方可轉為 active）。
 */
export const ROADMAP_LAW_PACKS: LawPackManifest[] = [
  {
    id: "tw-realestate-finance",
    name: "台灣房地產代銷／金融保險合規包",
    short_name: "房產／金融包",
    version: "roadmap",
    law_domain: "planned_future",
    tier: "T1",
    status: "coming_soon",
    pricing_hint: "高客單企業／保經代擴充包（待 5 關卡核實）",
    verified_at: null,
    target_customers: ["不動產代銷／建商", "保險經紀人／金融行銷團隊"],
    statutes_summary: [
      "《公平交易法》第 21 條（不實廣告，規劃中）",
      "《不動產經紀業管理條例》與金融行銷規範（規劃中）",
    ],
    description:
      "規劃涵蓋預售屋廣告實價登錄一致性、保單／金融商品誇大報酬話術檢核，須待外部真源與回歸測試集完備後啟用。",
  },
  {
    id: "tw-travel-hospitality",
    name: "台灣旅遊 OTA／旅宿合規包",
    short_name: "旅遊旅宿包",
    version: "roadmap",
    law_domain: "planned_future",
    tier: "T2",
    status: "coming_soon",
    pricing_hint: "大型 OTA／連鎖旅宿批次審稿擴充包（待 5 關卡核實）",
    verified_at: null,
    target_customers: ["大型旅行社／OTA 平台", "連鎖旅宿集團"],
    statutes_summary: [
      "《發展觀光條例》無照招攬規範（規劃中）",
      "國內外旅遊定型化契約與稅費揭露規範（規劃中）",
    ],
    description:
      "規劃涵蓋旅遊行程不實、機票稅費未標明、無照帶團招攬與旅宿分級標示檢核，須待外部真源核實後啟用。",
  },
  {
    id: "tw-fnb-chain",
    name: "台灣連鎖餐飲標示合規包",
    short_name: "連鎖餐飲包",
    version: "roadmap",
    law_domain: "planned_future",
    tier: "T2",
    status: "coming_soon",
    pricing_hint: "連鎖餐飲總部／外送平台擴充包（待 5 關卡核實）",
    verified_at: null,
    target_customers: ["連鎖餐飲集團", "中央廚房／外送菜單審核"],
    statutes_summary: [
      "散裝食品原產地（豬／牛）與過敏原標示規範（規劃中）",
      "餐飲菜單宣稱中藥／養生醫療效能邊界（規劃中）",
    ],
    description:
      "規劃涵蓋連鎖餐飲原產地標示、過敏原警語與養生菜單療效紅線檢核，須待外部真源核實後啟用。",
  },
];

export const SHARED_OFFICIAL_SOURCES = sharedOfficialSources as OfficialDataSource[];
export const MOJ_LAW_SYNC_STATUS = sharedMojSyncStatus as MojLawSyncStatus;
export const MEDICAL_FP_WHITELIST = medWhitelists as FalsePositiveWhitelist;

export function getPackViolationsTelemetry(): PackSyncedViolationsSummary[] {
  return ACTIVE_LAW_PACKS.map((p) => p.syncedViolations).filter(
    (v): v is PackSyncedViolationsSummary => Boolean(v)
  );
}

export function getPackById(packId: LawPackId): ActiveLawPackBundle | undefined {
  return ACTIVE_LAW_PACKS.find((p) => p.manifest.id === packId);
}

export function getPackByDomain(domain: LawDomain): ActiveLawPackBundle | undefined {
  return ACTIVE_LAW_PACKS.find((p) => p.manifest.law_domain === domain);
}

/** 將前端或 API 傳入之租戶啟用包清單轉換為對應法域（嚴格隔離未啟用之產業包） */
export function resolveDomainsFromEnabledPacks(
  enabledPacks?: LawPackId[]
): LawDomain[] | undefined {
  if (!enabledPacks || enabledPacks.length === 0) return undefined;
  const domains = new Set<LawDomain>();
  for (const id of enabledPacks) {
    const pack = getPackById(id);
    if (pack) {
      domains.add(pack.manifest.law_domain);
    }
  }
  return domains.size > 0 ? Array.from(domains) : undefined;
}

/** 依據實際執行之法域，回傳精確的法規包版本清單供稽核存證（Layer 4 Audit Trail） */
export function resolveAppliedPacksForDomains(domains: LawDomain[]): AppliedPackSummary[] {
  const seen = new Set<LawPackId>();
  const out: AppliedPackSummary[] = [];
  for (const d of domains) {
    const pack = getPackByDomain(d);
    if (pack && !seen.has(pack.manifest.id)) {
      seen.add(pack.manifest.id);
      out.push({
        pack_id: pack.manifest.id,
        name: pack.manifest.name,
        version: pack.manifest.version,
        law_domain: pack.manifest.law_domain,
      });
    }
  }
  return out;
}

export function buildPackCatalog(
  livePrecedents?: PrecedentCard[]
): {
  active_packs: LawPackCatalogItem[];
  roadmap_packs: LawPackCatalogItem[];
  presets: TenantPackPreset[];
} {
  const active_packs: LawPackCatalogItem[] = ACTIVE_LAW_PACKS.map((p) => {
    const precs = livePrecedents
      ? livePrecedents.filter((c) => c.law_domain === p.manifest.law_domain)
      : p.precedents;
    return {
      ...p.manifest,
      counts: {
        regulations: p.regulations.length,
        rules: p.rules.length,
        entities: p.entities.length,
        verified_precedents: precs.filter((c) => c.verification_status === "verified_official")
          .length,
      },
      synced_violations: p.syncedViolations
        ? {
            dataset_info_id: p.syncedViolations.dataset_info_id,
            dataset_name: p.syncedViolations.dataset_name,
            source_url: p.syncedViolations.source_url,
            synced_at: p.syncedViolations.synced_at,
            total_raw_records: p.syncedViolations.total_raw_records,
            confirmed_violation_records: p.syncedViolations.confirmed_violation_records,
            latest_record_date: p.syncedViolations.latest_record_date,
            top_agencies: p.syncedViolations.top_agencies.slice(0, 4),
            top_cited_articles: p.syncedViolations.top_cited_articles.slice(0, 4),
          }
        : undefined,
    };
  });

  const roadmap_packs: LawPackCatalogItem[] = ROADMAP_LAW_PACKS.map((m) => ({
    ...m,
    counts: { regulations: 0, rules: 0, entities: 0, verified_precedents: 0 },
  }));

  return { active_packs, roadmap_packs, presets: TENANT_PACK_PRESETS };
}
