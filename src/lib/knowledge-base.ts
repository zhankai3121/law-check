import type {
  DeterministicRule,
  FalsePositiveWhitelist,
  LawDomain,
  OfficialDataSource,
  PrecedentCard,
  PublishChannel,
  PublisherRole,
  RegulationItem,
  TfdaDentalProduct,
  ViolationCategory,
} from "@/types/compliance";
import {
  ACTIVE_LAW_PACKS,
  MEDICAL_FP_WHITELIST,
  SHARED_OFFICIAL_SOURCES,
} from "./pack-registry";

export const KB_VERSION = "v2026.12-modular-lawpacks";

export const SYSTEM_DISCLAIMER =
  "【法律定位與免責聲明】本系統定位為「上架前合規風險定位與修改方向指引工具」，依據台灣現行《醫療法》（含 2026 年 9 月第 84 條修法）、《醫師法》第 28 條、《牙體技術師法》第 12、16、31 條、《再生醫療法》、《醫療器材管理法》、2026 年 5 月《食品廣告合規輔導指引》（FDA 企字第 1151201169 號）、《化粧品衛生安全管理法》及結構化訴願判例卡進行預篩。本系統不提供可直接套用之定稿廣告文案，亦不構成正式法律意見或免責保證；所有醫療事實、醫師資歷、器材許可證字號與最終發布文字，均須由診所負責醫師或授權人員審核確認後自行修訂。高危或灰區案件建議洽醫療專業律師複核。";

const BUNDLED_REGULATIONS: RegulationItem[] = ACTIVE_LAW_PACKS.flatMap((p) => p.regulations);
const BUNDLED_TFDA_PRODUCTS: TfdaDentalProduct[] = ACTIVE_LAW_PACKS.flatMap((p) =>
  p.entities.map((entity) => ({
    ...entity,
    verified_permits: p.syncedPermitsByProductId[entity.id] || [],
  }))
);
const BUNDLED_RULES: DeterministicRule[] = ACTIVE_LAW_PACKS.flatMap((p) => p.rules);
const BUNDLED_SOURCES: OfficialDataSource[] = SHARED_OFFICIAL_SOURCES;
const BUNDLED_WHITELIST: FalsePositiveWhitelist = MEDICAL_FP_WHITELIST;

// 記憶體內判例卡快取（自所有啟用之產業 Law Pack 彙整，零 D1、相容 Cloudflare Pages 與 Node.js）
let precedentCardsCache: PrecedentCard[] = ACTIVE_LAW_PACKS.flatMap((p) => p.precedents);

export function setPrecedentCardsOverride(cards: PrecedentCard[]): void {
  precedentCardsCache = [...cards];
}

function scoreTextMatch(haystack: string, keywords: string[]): number {
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (kw && lower.includes(kw.toLowerCase())) {
      score += kw.length >= 3 ? 3 : 2;
    }
  }
  return score;
}

export interface KnowledgeRepository {
  getRegulations(): RegulationItem[];
  getTfdaProducts(): TfdaDentalProduct[];
  getPrecedentCards(): PrecedentCard[];
  getDeterministicRules(): DeterministicRule[];
  getOfficialSources(): OfficialDataSource[];
  getFalsePositiveWhitelist(): FalsePositiveWhitelist;
  appendPrecedentCard(card: PrecedentCard): PrecedentCard[];
  appendPrecedentCardsBatch(cards: PrecedentCard[]): PrecedentCard[];
  retrieveDomainFilteredContext(params: {
    text: string;
    domains: LawDomain[];
    role: PublisherRole;
    channel: PublishChannel;
    matchedCategories: ViolationCategory[];
    matchedProductIds: string[];
  }): {
    regulations: RegulationItem[];
    upheldPrecedents: PrecedentCard[];
    boundaryPrecedents: PrecedentCard[];
    products: TfdaDentalProduct[];
  };
}

/**
 * 本地結構化四法域知識庫實作（全靜態 JSON 打包，無須 D1 資料庫即可於本機與 Cloudflare Pages 毫秒級執行）。
 * 若於本機 Node.js 寫入新判例卡，由 API Route 呼叫本地磁碟持久化工具並同步更新此記憶體快取。
 */
export const localKnowledgeBase: KnowledgeRepository = {
  getRegulations: () => BUNDLED_REGULATIONS,
  getTfdaProducts: () => BUNDLED_TFDA_PRODUCTS,
  getPrecedentCards: () => precedentCardsCache,
  getDeterministicRules: () => BUNDLED_RULES,
  getOfficialSources: () => BUNDLED_SOURCES,
  getFalsePositiveWhitelist: () => BUNDLED_WHITELIST,

  appendPrecedentCard(card: PrecedentCard): PrecedentCard[] {
    const deduped = precedentCardsCache.filter((c) => c.case_id !== card.case_id);
    precedentCardsCache = [card, ...deduped];
    return precedentCardsCache;
  },

  appendPrecedentCardsBatch(cards: PrecedentCard[]): PrecedentCard[] {
    const incomingIds = new Set(cards.map((c) => c.case_id));
    const deduped = precedentCardsCache.filter((c) => !incomingIds.has(c.case_id));
    precedentCardsCache = [...cards, ...deduped];
    return precedentCardsCache;
  },

  retrieveDomainFilteredContext({
    text,
    domains,
    role,
    channel,
    matchedCategories,
    matchedProductIds,
  }) {
    const activeRegs = this.getRegulations().filter(
      (r) =>
        r.status === "active" &&
        r.verification_status === "verified_official" &&
        domains.includes(r.law_domain)
    );

    const scoredRegs = activeRegs
      .map((reg) => {
        let score = scoreTextMatch(text, reg.keywords);
        if (reg.applies_to_roles.includes(role)) score += 2;
        if (reg.applies_to_channels.includes(channel)) score += 2;
        if (reg.categories.some((c) => matchedCategories.includes(c))) score += 6;
        if (["med-law-61-0940203047", "med-law-84-2026", "med-law-86-1051667434"].includes(reg.id)) {
          score += 3;
        }
        return { reg, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((item) => item.reg);

    const activeVerifiedCards = this.getPrecedentCards().filter(
      (c) =>
        c.status === "active" &&
        c.verification_status === "verified_official" &&
        domains.includes(c.law_domain)
    );

    const upheldPrecedents = activeVerifiedCards
      .filter((c) => c.outcome === "dismissed_upheld_fine")
      .map((c) => {
        let score = scoreTextMatch(text, [...c.keywords, ...c.offending_verbatim]);
        if (matchedCategories.includes(c.violation_category)) score += 7;
        return { c, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((item) => item.c);

    const boundaryPrecedents = activeVerifiedCards
      .filter((c) => c.outcome !== "dismissed_upheld_fine")
      .map((c) => ({
        c,
        score: scoreTextMatch(text, [...c.keywords, ...c.violation_patterns]) + 1,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
      .map((item) => item.c);

    const products = this.getTfdaProducts().filter((p) => matchedProductIds.includes(p.id));

    return {
      regulations: scoredRegs,
      upheldPrecedents,
      boundaryPrecedents,
      products,
    };
  },
};

export function findUpheldPrecedentForCategory(
  lawDomain: LawDomain,
  category: ViolationCategory,
  snippet: string
): PrecedentCard | undefined {
  const candidates = localKnowledgeBase
    .getPrecedentCards()
    .filter(
      (c) =>
        c.status === "active" &&
        c.verification_status === "verified_official" &&
        c.outcome === "dismissed_upheld_fine" &&
        c.law_domain === lawDomain &&
        c.violation_category === category
    );

  if (candidates.length === 0) {
    return undefined;
  }

  const sorted = candidates
    .map((c) => ({ c, score: scoreTextMatch(snippet, [...c.keywords, ...c.offending_verbatim]) }))
    .sort((a, b) => b.score - a.score);
  return sorted[0]?.c;
}
