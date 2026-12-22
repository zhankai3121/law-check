import type { LawDomain, PublishChannel, PublisherRole } from "@/types/compliance";
import { detectDentalProducts } from "./rule-engine";

export interface DomainRoutingResult {
  domains: LawDomain[];
  reasons: string[];
}

// 具明確食品／保健品商品屬性之關鍵詞（排除容易與牙科「膠原蛋白再生膜／唾液酵素」重疊的單詞，另以語境判斷）
const STRONG_FOOD_KEYWORDS = [
  "益生菌",
  "口腔益生菌",
  "保健食品",
  "健康食品",
  "魚油",
  "葉黃素",
  "機能飲",
  "滴雞精",
  "營養補給食品",
  "中藥材",
  "補腎",
  "健脾",
  "清肺",
  "疏肝",
  "疏通管路",
  "管路暢通",
  "壞東西",
  "紅變黑",
  "紅字變黑字",
  "supplement",
  "supplements",
  "probiotic",
  "probiotics",
  "lutein",
  "fish oil",
  "detox tea",
  "health food",
];

// 具一詞多義之成分詞（例如牙科手術「膠原蛋白再生膜／止血棉」或「唾液酵素」非屬食品廣告）
function hasEdibleCollagenOrEnzyme(text: string): boolean {
  const sanitized = text.replace(
    /(膠原蛋白(?:再生膜|膜|止血棉|海綿|敷料|骨粉|塞劑|纖維|流失|增生|蛋白網)|(?:唾液|口腔|消化|體內|人體|溶菌)酵素|collagen\s+(?:membrane|sponge|matrix|plug|dressing))/gi,
    ""
  );
  return /(膠原蛋白|酵素|\bcollagen\b)/i.test(sanitized);
}

// 僅當同時出現「食品販售語境（吃這款／買幾盒／團購／下單／保健品）」才算食安法
const SOFT_NUTRIENT_KEYWORDS = ["維他命", "維生素", "鈣片", "營養補充", "vitamin", "vitamins"];
const FOOD_SALES_CONTEXT_REGEX =
  /(吃這款|每天一顆|飯後一包|買[二三四五兩\d]+盒|限時團購|下單|保健品|膠囊|錠劑|\bcapsules?\b|\btablets?\b|\bgroup buy\b|\border now\b)/i;

// 診所日常口腔衛教常提及「含氟牙膏／漱口水」，須區分「純潔牙衛教」與「販售或宣稱商品療效之化粧品廣告」
const ORAL_HYGIENE_COSMETIC_KEYWORDS = ["牙膏", "漱口水", "toothpaste", "mouthwash"];
const COSMETIC_COMMERCIAL_OR_CLAIM_REGEX =
  /(販售|熱銷|這款|開團|團購|下單|購買|推薦[^，,。！？\n]{0,8}(?:牙膏|漱口水)|修護牙膏|消炎止痛牙膏|(?:牙膏|漱口水)[^，,。！？\n]{0,10}(?:直接|可以|能|幫您|有效)?(?:治療|根治|再生|殺菌|消炎)|\b(?:cure|treat|heal|regenerat|anti-?inflammatory|antibacterial|antiviral|medical\s+grade)\b)/i;

const OTHER_COSMETIC_KEYWORDS = [
  "潔牙慕斯",
  "美白牙貼",
  "口腔噴霧",
  "保養品",
  "精華液",
  "面霜",
  "面膜",
  "化粧水",
  "防曬乳",
  "術後修護霜",
  "whitening strips",
  "serum",
  "skincare",
  "moisturizer",
  "sunscreen",
];

// 具明確醫療機構／診療行為屬性之詞（含中英文牙科／醫美明確詞，移除容易與食品化粧品重疊的「美白」「預約」「牙周」單詞）
const STRONG_MEDICAL_CARE_KEYWORDS = [
  "診所",
  "牙醫",
  "醫師",
  "院長",
  "門診",
  "掛號",
  "看牙",
  "療程",
  "手術",
  "植牙",
  "矯正",
  "陶瓷貼片",
  "全瓷冠",
  "根管",
  "洗牙",
  "拔牙",
  "補骨",
  "舒眠牙醫",
  "冷光美白",
  "居家美白",
  "外泌體",
  "幹細胞",
  "醫美",
  "皮秒",
  "雷射",
  "保濕導入",
  "dental clinic",
  "dentist",
  "dental implant",
  "implants",
  "orthodontic",
  "veneers",
  "veneer",
  "aligner",
  "aligners",
  "root canal",
  "aesthetic clinic",
  "picosecond laser",
  "exosome",
  "exosomes",
  "stem cell",
];

function containsKeywordWithBoundary(text: string, kw: string): boolean {
  if (/^[a-z0-9\s.-]+$/i.test(kw)) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
  }
  return text.toLowerCase().includes(kw.toLowerCase());
}

/**
 * 第一階段：法域路由（Domain Router）
 * 嚴格隔離四法域，防止「純食品／牙膏廣告誤入醫療法」或「純牙科衛教飲食建議誤入食安法」。
 */
export function routeLawDomains(params: {
  text: string;
  publisherRole: PublisherRole;
  publishChannel: PublishChannel;
  requestedDomains?: LawDomain[];
  /** 租戶已訂閱啟用之法規包所屬法域上限（嚴格隔離未啟用之產業包） */
  allowedDomains?: LawDomain[];
}): DomainRoutingResult {
  const { text, publisherRole, publishChannel, requestedDomains, allowedDomains } = params;
  const allowedSet =
    allowedDomains && allowedDomains.length > 0 ? new Set<LawDomain>(allowedDomains) : null;

  if (requestedDomains && requestedDomains.length > 0) {
    const filtered = allowedSet
      ? requestedDomains.filter((d) => allowedSet.has(d))
      : requestedDomains;
    const finalDomains =
      filtered.length > 0
        ? Array.from(new Set(filtered))
        : allowedDomains && allowedDomains.length > 0
        ? [allowedDomains[0]]
        : Array.from(new Set(requestedDomains));
    return {
      domains: finalDomains,
      reasons: [
        allowedSet
          ? "依使用者指定法域並套用租戶啟用法規包邊界進行隔離審查"
          : "依使用者手動指定之法域命名空間進行隔離審查",
      ],
    };
  }

  const domains = new Set<LawDomain>();
  const reasons: string[] = [];

  const detectedDevices =
    !allowedSet || allowedSet.has("medical_device_act") ? detectDentalProducts(text) : [];
  const hasStrongFood =
    STRONG_FOOD_KEYWORDS.some((kw) => containsKeywordWithBoundary(text, kw)) ||
    hasEdibleCollagenOrEnzyme(text);
  const hasSoftNutrientWithSales =
    SOFT_NUTRIENT_KEYWORDS.some((kw) => containsKeywordWithBoundary(text, kw)) &&
    FOOD_SALES_CONTEXT_REGEX.test(text);
  const hasFoodHit = hasStrongFood || hasSoftNutrientWithSales;

  const hasStrongMedicalHit = STRONG_MEDICAL_CARE_KEYWORDS.some((kw) =>
    containsKeywordWithBoundary(text, kw)
  );
  const isClinicPublisher =
    publisherRole === "clinic_official" ||
    publisherRole === "registered_dentist" ||
    publishChannel === "clinic_website";

  const hasOtherCosmeticHit = OTHER_COSMETIC_KEYWORDS.some((kw) =>
    containsKeywordWithBoundary(text, kw)
  );
  const hasOralHygieneKeyword = ORAL_HYGIENE_COSMETIC_KEYWORDS.some((kw) =>
    containsKeywordWithBoundary(text, kw)
  );
  // 若為診所醫療衛教文僅提醒「用含氟牙膏刷牙／溫和漱口水清潔」，不觸發化粧品法；唯有販售或對商品宣稱療效時才路由至化粧品法
  const hasCosmeticHit =
    hasOtherCosmeticHit ||
    (hasOralHygieneKeyword &&
      (!(isClinicPublisher || hasStrongMedicalHit) ||
        COSMETIC_COMMERCIAL_OR_CLAIM_REGEX.test(text)));

  if ((!allowedSet || allowedSet.has("medical_care_act")) && (isClinicPublisher || hasStrongMedicalHit)) {
    // 若非診所主體、且僅在食品／化粧品文案中提到「醫師穿白袍推薦吃／Doctor Recommended」，歸入食安／化粧品法而非醫療法
    const isFoodWhiteCoatOnly =
      !isClinicPublisher &&
      (hasFoodHit || hasCosmeticHit) &&
      !/(診所|門診|掛號|療程|手術|植牙|矯正|皮秒|雷射|看牙|洗牙|補骨|\bdental clinic\b|\bimplant|\borthodontic|\bveneer|\bpicosecond\b|\baesthetic clinic\b)/i.test(
        text
      );

    if (!isFoodWhiteCoatOnly) {
      domains.add("medical_care_act");
      reasons.push("偵測到醫療機構／執業醫師主體或明確診療內容，啟用《醫療法》法域");
    }
  }

  if (
    (!allowedSet || allowedSet.has("medical_device_act")) &&
    (detectedDevices.length > 0 || /(醫療器材|醫材|仿單|衛部醫器|許可證)/.test(text))
  ) {
    domains.add("medical_device_act");
    reasons.push(
      detectedDevices.length > 0
        ? `偵測到 ${detectedDevices.length} 項醫材實體（${detectedDevices
            .map((d) => d.matchedAlias)
            .slice(0, 3)
            .join("、")}），啟用《醫療器材管理法》仿單比對`
        : "文案提及醫療器材或許可證，啟用《醫療器材管理法》法域"
    );
  }

  if ((!allowedSet || allowedSet.has("food_safety_act")) && hasFoodHit) {
    domains.add("food_safety_act");
    reasons.push("偵測到食品／保健品商品屬性或 2026 食藥署輔導指引關鍵詞，啟用《食安法》法域");
  }

  if ((!allowedSet || allowedSet.has("cosmetic_act")) && hasCosmeticHit) {
    domains.add("cosmetic_act");
    reasons.push("偵測到牙膏／漱口水／保養品等化粧品關鍵詞，啟用《化粧品衛生安全管理法》法域");
  }

  if (domains.size === 0) {
    const fallbackDomain = allowedDomains?.[0] ?? "medical_care_act";
    domains.add(fallbackDomain);
    reasons.push(
      allowedSet
        ? `未命中跨法域關鍵詞，依租戶啟用法規包預設套用「${fallbackDomain}」法域`
        : "未偵測到跨法域商品關鍵詞，預設套用《醫療法》法域"
    );
  }

  return {
    domains: Array.from(domains),
    reasons,
  };
}
