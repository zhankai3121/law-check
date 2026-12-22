import { randomHex } from "./runtime-utils";
import {
  CATEGORY_LABELS,
  type CityStrictness,
  type LawDomain,
  type PublishChannel,
  type PublisherRole,
  type ReviewFinding,
  type RiskLevel,
  type TfdaDentalProduct,
  type ViolationCategory,
} from "@/types/compliance";
import { findUpheldPrecedentForCategory, localKnowledgeBase } from "./knowledge-base";

export interface DetectedProductMatch {
  product: TfdaDentalProduct;
  matchedAlias: string;
}

export interface DeterministicScanOutput {
  findings: ReviewFinding[];
  detectedProducts: DetectedProductMatch[];
  matchedCategories: ViolationCategory[];
  requiredDisclosures: string[];
  rulesEvaluated: number;
  rulesMatched: number;
}

/**
 * 嚴格中文否定前綴（僅限同短分句內緊鄰 10 字元以內，遇逗號／頓號／冒號／句號即截斷）：
 * 排除易修飾症狀之詞（如「避免牙周惡化，享免費諮詢」的「避免」），防止逗號後違規詞被誤放行！
 */
const GENERAL_NEGATION_PREFIX_REGEX =
  /(並非|並不是|不是|絕非|絕不|非屬|不等於|不代表|並不代表|並不|不會|不能|不可|無法|沒辦法|不一定|不保證|不具|並不具|非用於|無醫療效能|未必|切勿|切忌|勿信|勿用|別以為|別誤以為|誤以為|迷思|打破|破解|禁止|禁用|禁寫|不得|不建議|不可能|無從保證|不是說|非業配|無業配|絕無業配|移除|刪除|刪去|取消|拿掉|去除)/;

const ENGLISH_GENERAL_NEGATION_PREFIX_REGEX =
  /\b(not|never|no|cannot|can't|won't|does not|doesn't|do not|don't|is not|isn't|aren't|myth|remove|delete|prohibit|forbid)\b/i;

/**
 * 針對促銷招攬（PROMOTION_INDUCEMENT）與再生醫療（REGENERATIVE_MEDICINE）採最嚴格否定門檻：
 * 僅允許明確直接否認提供該行為（如「不提供分期」「非免費」「移除分期字眼」），
 * 絕不因前文出現「不能拖」「不會痛」「無法忍受」而放行後方的促銷違規！
 */
const STRICT_PROMO_NEGATION_PREFIX_REGEX =
  /(不提供|並無提供|無提供|從不提供|絕不以|絕不|絕無|不以|拒絕以|從不以|不採用|並非|並不是|不是|非屬|禁止|禁用|禁寫|不得|移除|刪除|刪去|取消|拿掉|去除)/;

const ENGLISH_STRICT_PROMO_NEGATION_PREFIX_REGEX =
  /\b(do not offer|don't offer|does not offer|no free|not free|no installment|no discount|prohibit|forbid|remove|delete)\b/i;

/**
 * 僅限明確衛教破除迷思的問句／澄清後綴（移除寬鬆的單純 `嗎？`，避免「想要植牙零利率嗎？」等銷售反問句被放行）
 */
const EXPLICIT_MYTH_SUFFIX_REGEX =
  /^[^，,、：:。！？!?；;\n]{0,4}[」』"']?\s*(是真的嗎|是迷思|迷思破解|大迷思|並不成立|是錯誤|其實不)/;

const SALES_HOOK_PREFIX_REGEX = /(想要|想體驗|想擁有|快來|立即|預約|私訊|點擊|享有|享受|\bwant\b|\bget\b|\bbook\b|\btry\b|\benjoy\b)/i;

function isNegatedOrMythBustingContext(
  text: string,
  matchIndex: number,
  matchLen: number,
  category: ViolationCategory
): boolean {
  const strictCategory =
    category === "PROMOTION_INDUCEMENT" ||
    category === "REGENERATIVE_MEDICINE" ||
    category === "UNLICENSED_MEDICAL_PRACTICE";
  const matchedSlice = text.slice(matchIndex, matchIndex + matchLen);
  const isAsciiMatch = /[a-z]/i.test(matchedSlice);

  // 1. 向前檢查同一短分句（中文看 14 字元以涵蓋「絕不以 A、B 或 C」列舉澄清，英文詞看 24 字元），遇逗號／冒號／句號強制截斷（保留頓號以支援並列澄清）
  const lookbackStart = Math.max(0, matchIndex - (isAsciiMatch ? 24 : 14));
  const rawBefore = text.slice(lookbackStart, matchIndex);
  const clauseBefore = rawBefore.split(/[，,：:。！？!?；;\n]/).pop() ?? rawBefore;

  const negationRegex = strictCategory
    ? STRICT_PROMO_NEGATION_PREFIX_REGEX
    : GENERAL_NEGATION_PREFIX_REGEX;
  const engNegationRegex = strictCategory
    ? ENGLISH_STRICT_PROMO_NEGATION_PREFIX_REGEX
    : ENGLISH_GENERAL_NEGATION_PREFIX_REGEX;

  if (negationRegex.test(clauseBefore) || (isAsciiMatch && engNegationRegex.test(clauseBefore))) {
    return true;
  }

  // 1b. 針對 UNLICENSED_MEDICAL_PRACTICE 的跨詞 regex 命中（如「牙技師絕不進行口內調整」「牙助不得拍X光」），
  // 否定詞位於「角色」與「醫療行為」之間，須檢查 matchedSlice 內部是否為明確禁止／澄清語意（同時排除「不會痛／絕不痛」等無痛話術繞過）
  if (
    category === "UNLICENSED_MEDICAL_PRACTICE" &&
    /(絕不(?!痛|會痛|酸痛|痠痛)|絕無(?!痛|感)|不得|禁止|嚴禁|不可(?!或缺)|不會(?!痛|酸痛|痠痛)|不(?:進行|從事|執行|負責|操作|拍|照|做|洗|拔|拆|調|試戴|試裝|印模|取模|口掃)|無權|絕非由|非由)/.test(
      matchedSlice
    )
  ) {
    return true;
  }

  // 1c. 針對 UNLICENSED_MEDICAL_PRACTICE 之第一性原理語法結構豁免：
  // 拒絕「整段含良性詞即豁免」，改依「醫療名詞後方修飾語」與「緊鄰前方直接支配動詞／主體」判定
  if (category === "UNLICENSED_MEDICAL_PRACTICE") {
    const rawAfter = text.slice(matchIndex + matchLen, Math.min(text.length, matchIndex + matchLen + 16));
    const involvesXray = /(?:X\s*光|x-?ray)/i.test(matchedSlice);

    // 否定優先：若醫療名詞前方出現非醫師親自／幫您操作動詞，即使句首曾寫「準備器械／說明流程」亦絕不豁免
    const hasDirectExecutionVeto =
      /(?:親自|直接|幫您|幫你|為您|為你|替您|替你|現場幫|立即幫|獨自)[^，,。！？!?\n]{0,8}?(?:拍|照|操作|施作|執行|進行|做|洗|拔|拆|上|打|塗|印模|取模|口掃|口腔掃描|3D\s*scan|冷光美白|牙齒美白|試戴|試裝|調整假牙|調咬合|X\s*光|x-?ray)/i.test(
        matchedSlice
      );

    // 規則 A：醫療名詞後方緊接行政／器械名詞（如「3D 口掃預約」「冷光美白器械」「X 光拍攝預約」）→ 純名詞修飾語
    const isNominalModifier =
      /^(?:的)?(?:拍攝|檢查|療程)?(?:預約|排程|時間|流程|說明|介紹|衛教|費用|報價|諮詢|器械|器材|設備|工具|用品|材料|耗材|環境|消毒)/.test(
        rawAfter
      );
    if (isNominalModifier && !hasDirectExecutionVeto) {
      return true;
    }

    if (!hasDirectExecutionVeto) {
      // 取出醫療名詞緊鄰前方片段（不含醫療名詞本身），僅檢查直接支配該醫療名詞的局部動詞／主體
      const procedureHeadMatch = matchedSlice.match(
        /(?:拍\s*X\s*光|照\s*X\s*光|操作\s*X\s*光|拍\s*X-?ray|照\s*X-?ray|X\s*光|x-?ray|口掃|口腔掃描|3D\s*scan|intraoral\s*scan|iTero|印模|取模|冷光美白|塗美白|噴砂美白|牙齒美白|whitening|洗牙|拔牙|拆線|上麻藥|打麻藥|試戴|試裝|調整假牙|調咬合|修磨假牙)/i
      );
      const immediatePrefix =
        procedureHeadMatch && procedureHeadMatch.index !== undefined
          ? matchedSlice.slice(Math.max(0, procedureHeadMatch.index - 10), procedureHeadMatch.index)
          : "";

      // 規則 B1：緊鄰醫療名詞前直接為行政安排／準備／消毒動詞（不含 X 光拍攝動詞）
      if (
        !involvesXray &&
        /(?:協助安排|安排|預約|解說|說明|介紹|衛教|準備|消毒|整理|遞送|備妥)[^，,。！？!?\n]{0,4}$/.test(
          immediatePrefix
        )
      ) {
        return true;
      }

      // 規則 B2：牙助合法跟診協助牙醫師執行非放射業務（X 光依法仍須由醫師或醫事放射師操作，不豁免）
      if (
        !involvesXray &&
        /(?:跟診協助(?:牙)?醫師|協助(?:牙)?醫師|配合(?:牙)?醫師|輔助(?:牙)?醫師)[^，,。！？!?\n]{0,4}$/.test(
          immediatePrefix
        )
      ) {
        return true;
      }
    }

    // 規則 C：牙體技術師於「口腔外／技工所」依法從事製作、修理或加工（不含口內操作）
    if (
      /(牙技師|牙體技術師|駐院技師|齒模師)/.test(matchedSlice) &&
      /(?:口腔外|口外|技工所|技工室)/.test(`${clauseBefore}${matchedSlice}`) &&
      !/(?:口內|口腔內)/.test(matchedSlice)
    ) {
      return true;
    }
  }

  // 2. 促銷與再生醫療不開放任何問句豁免（防止「想要免費諮詢嗎？」「Want 0% APR?」繞過）
  if (strictCategory) {
    return false;
  }

  // 3. 針對誇大／仿單迷思（如「免磨牙貼片是真的嗎？」「植牙能一勞永逸嗎？」）
  const afterSnippet = text.slice(matchIndex + matchLen, matchIndex + matchLen + 14);
  if (EXPLICIT_MYTH_SUFFIX_REGEX.test(afterSnippet)) {
    return true;
  }

  // 若為「能／可以／真的＋[詞]＋嗎？」且前方不含銷售鉤子詞，屬客觀衛教迷思問句
  if (
    /^\s*[」』"']?\s*嗎[？?]/.test(afterSnippet) &&
    /(真的|能|可以|會)/.test(clauseBefore) &&
    !SALES_HOOK_PREFIX_REGEX.test(clauseBefore)
  ) {
    return true;
  }

  return false;
}

const SELFPAY_EXCLUSION_REGEX =
  /(植牙|隱適美|舒服美|時代天使|矯正|貼片|美白|皮秒|全瓷冠|舒眠|假牙|全口重建|All-on-4|All-on-6|水雷射|雷射|顯微根管|3D齒雕|齒雕|噴砂|補骨|口掃|導入|自費)/i;

const DIRECT_NHI_PUBLIC_CARE_REGEX =
  /(免費塗氟|塗氟補助|免費口腔癌篩檢|公費口腔癌篩檢|口腔癌篩檢|口腔黏膜檢查|免費窩溝封填|窩溝封填|健保給付|健保補助|國健署|衛福部補助|公費補助)/;

/**
 * 健保公費補助正面綁定豁免：
 * 只有在同一短句中明確指向衛福部／國健署法定公費項目（且不含任何自費高單價療程詞）時才豁免，
 * 防止「65歲以上長輩做 BPS 假牙享免費評估」或「健保給付外，自費美白免費諮詢」鑽漏洞！
 */
function isNhiPublicSubsidySentence(
  text: string,
  matchIndex: number,
  matchLen: number,
  subsidyKeywords: string[]
): boolean {
  const start = Math.max(0, matchIndex - 32);
  const end = Math.min(text.length, matchIndex + matchLen + 32);
  const windowText = text.slice(start, end);
  const beforeInSentence = windowText.slice(0, matchIndex - start).split(/[。！？!?\n]/).pop() ?? "";
  const afterInSentence = windowText.slice(matchIndex - start).split(/[。！？!?\n]/)[0] ?? "";
  const sentence = `${beforeInSentence}${afterInSentence}`;

  if (SELFPAY_EXCLUSION_REGEX.test(sentence)) {
    return false;
  }

  const matchedTerm = text.slice(matchIndex, matchIndex + matchLen);
  // 「免費諮詢」「免費評估」「免費口掃」「免費拍X光」及英文 Free Consultation 等絕非健保公費標準用語，一律不予豁免
  if (
    /(免費諮詢|免費評估|免費醫師評估|免費口掃|免費拍X光|free\s*(?:consultation|consult|scan|x-?ray|exam|assessment|evaluation|諮詢|評估|口掃))/i.test(
      matchedTerm
    )
  ) {
    return false;
  }

  // 僅針對「免費檢查／免掛號費」在明確出現公費／健保給付補助語境時豁免
  return (
    DIRECT_NHI_PUBLIC_CARE_REGEX.test(sentence) &&
    subsidyKeywords.some((kw) => sentence.includes(kw))
  );
}

/**
 * 英文／數字詞彙單字邊界檢核：
 * - 若命中詞以英數字起頭或結尾，前後緊鄰字元不得為英數字（防止 systems 誤中 EMS、office 誤中 off、promote 誤中 promo）
 * - 同時保留中英夾雜（如 FREE諮詢、No.1牙醫、Exosome外泌體），因中文字元非 [a-z0-9]
 */
function hasValidAsciiEdges(text: string, idx: number, len: number): boolean {
  const slice = text.slice(idx, idx + len);
  if (/^[a-z0-9]/i.test(slice) && idx > 0 && /[a-z0-9]/i.test(text[idx - 1])) {
    return false;
  }
  if (
    /[a-z0-9]$/i.test(slice) &&
    idx + len < text.length &&
    /[a-z0-9]/i.test(text[idx + len])
  ) {
    return false;
  }
  // 防護：避免 sugar-free / latex-free / metal-free / bpa-free / fluoride-free 等安全屬性詞被誤判為「免費（free）」
  if (/^free\b/i.test(slice) && idx > 0 && text[idx - 1] === "-") {
    return false;
  }
  return true;
}

/**
 * 慣用語、一詞多義與客觀臨床語境過濾器（Idiom & Semantic Polysemy Filter）：
 * 防止「矯正成效大打折扣（誤中折扣）」、「術前術後注意事項（誤中BA照）」、「無痛性潰瘍（誤中無痛療程）」、
 * 「琺瑯質是人體最強硬組織（誤中最高級）」、「白袍恐懼症（誤中白袍背書）」等真實衛教文被誤殺，
 * 同時嚴格防守「費用大打折扣／價格打折扣」等真正的促銷話術不被繞過！
 */
function isNonViolationIdiomOrClinicalContext(
  text: string,
  matchIndex: number,
  matchLen: number
): boolean {
  const matched = text.slice(matchIndex, matchIndex + matchLen);
  const lowerMatched = matched.toLowerCase();
  const rawBefore = text.slice(Math.max(0, matchIndex - 20), matchIndex);
  const rawAfter = text.slice(matchIndex + matchLen, Math.min(text.length, matchIndex + matchLen + 20));
  const clauseBefore = rawBefore.split(/[，,：:。！？!?；;\n]/).pop() ?? rawBefore;
  const clauseAfter = rawAfter.split(/[，,：:。！？!?；;\n]/)[0] ?? rawAfter;

  // 1. 「折扣 / discount」：排除「大打折扣／成效打折扣」等表示效果減損之慣用語（但「價格／費用大打折扣」仍須攔截）
  if (matched === "折扣") {
    const isPriceContext = /(價格|費用|收費|價錢|價位|金額|預算|花費|成本|門診費|自費|付費|原價|定價|特價|優惠)/.test(
      clauseBefore
    );
    if (!isPriceContext) {
      if (/(大打|打|打了|打點|打些|打上|打個)$/.test(rawBefore)) {
        return true;
      }
      if (
        /(成效|效果|功效|療效|美觀|品質|安全|耐用度|壽命|健康|體驗|信任|保護力|清潔力|穩固度|穩定度|舒適度|表現)[^，,。！？!?\n]{0,6}$/.test(
          clauseBefore
        )
      ) {
        return true;
      }
    }
  }
  if (lowerMatched === "discount") {
    if (
      /(?:don't|do not|never|cannot|can't|shouldn't|should not)\s+$/i.test(rawBefore) ||
      /^\s+(?:the\s+)?(?:importance|risk|risks|possibility|fact|need|value|impact|symptoms?)\b/i.test(
        rawAfter
      )
    ) {
      return true;
    }
  }

  // 2. 「術前術後／矯正前後／貼片前後／美白前後」：排除「注意事項／飲食／清潔照護」等純衛教提醒（不含照片／對比圖語境）
  if (/^(術前術後|矯正前後|貼片前後|美白前後)$/.test(matched)) {
    const isPhotoContext = /(照|照片|圖|圖片|影像|相片|對比|比較|案例|見證|分享)/.test(
      `${clauseBefore}${clauseAfter}`
    );
    const isCareInstruction =
      /^(?:的|之)?(?:注意事項|須知|照護|保養|護理|清潔|飲食|準備|衛教|刷牙|禁忌|流程|評估|檢查|指南|原則|守則|叮嚀|提醒|應避免|都要|皆須|需注意|要注意)/.test(
        clauseAfter
      );
    if (!isPhotoContext && isCareInstruction) {
      return true;
    }
  }

  // 3. 「無痛 / painless / no pain」：排除「無痛性潰瘍／無痛腫塊／初期無痛感」等客觀病症描述
  if (matched === "無痛") {
    const isTreatmentBrag = /(植牙|拔牙|矯正|雷射|水雷射|皮秒|洗牙|根管|美白|治療|療程|手術|處置|看牙|貼片|掃黑|全瓷冠)/.test(
      `${clauseBefore.slice(-8)}${clauseAfter.slice(0, 8)}`
    );
    const isClinicalSymptom =
      /^(?:性|覺|感|腫塊|潰瘍|病變|進展|出血|流血|症狀|階段|現象)/.test(rawAfter) ||
      (/(初期|早期|前期|多半|往往|幾乎|呈現|出現|發現|毫)$/.test(clauseBefore) &&
        /(潰瘍|腫塊|牙周病|蛀牙|齲齒|病變|出血|發炎|症狀)/.test(`${clauseBefore}${clauseAfter}`));
    if (!isTreatmentBrag && isClinicalSymptom) {
      return true;
    }
  }
  if (lowerMatched === "painless" || lowerMatched === "no pain") {
    if (
      /^\s+(?:ulcer|ulcers|lump|lumps|swelling|lesion|lesions|bleeding|bump|mass|progression|stage|symptom|symptoms)\b/i.test(
        rawAfter
      )
    ) {
      return true;
    }
  }

  // 4. 「最強 / the best / the only」：排除解剖生理常識（如「琺瑯質是人體最強硬的組織」）與客觀衛教建議
  if (matched === "最強") {
    if (
      /^(?:硬|韌|大咬合力|的組織|的琺瑯質|的牙齒組織)/.test(rawAfter) ||
      /(琺瑯質|牙釉質|人體|身體|咬合力|臼齒|細菌|牙菌斑|侵蝕力)[^，,。！？!?\n]{0,4}$/.test(
        clauseBefore
      )
    ) {
      return true;
    }
  }
  if (lowerMatched === "the best") {
    if (
      /^\s+(?:way|habit|practice|approach|method|prevention|defense|time|option|course|thing)\s+(?:to|for|is|against)\b/i.test(
        rawAfter
      )
    ) {
      return true;
    }
  }
  if (lowerMatched === "the only") {
    if (/^\s+(?:way|symptom|sign|indication|reason|cause|method)\b/i.test(rawAfter)) {
      return true;
    }
  }

  // 5. 「白袍」：排除心理醫學名詞「白袍恐懼症／白袍高血壓／白袍效應」
  if (matched === "白袍") {
    if (/^(?:恐懼|焦慮|壓力|症候群|高血壓|效應)/.test(rawAfter)) {
      return true;
    }
  }

  // 6. 「cure」：排除食品醃漬（salt-cured）或牙科光固化（light-cured / curing light）
  if (lowerMatched === "cure") {
    if (
      /(?:light|salt|sugar|smoke|dry|air|heat|uv|resin)[-\s]*$/i.test(rawBefore) ||
      /^(?:d\s+(?:meat|fish|ham|pork|bacon)|ing\s+light)/i.test(rawAfter)
    ) {
      return true;
    }
  }

  // 7. 「再生醫療」：排除僅引述法規名稱本身（如「依《再生醫療法》規定本院不提供外泌體」），而非宣傳療程
  if (matched === "再生醫療") {
    if (/^(?:法|雙法|製劑條例|規範|規定|修法|管理)/.test(rawAfter)) {
      return true;
    }
  }

  // 8. 「月付」：排除「每月付出（心力／時間）」之非分期詞彙
  if (matched === "月付") {
    if (/^出/.test(rawAfter)) {
      return true;
    }
  }

  // 9. 「兩人同行」：排除舒眠麻醉／手術後安全陪同返家之醫囑提醒（且不含價格優惠字眼）
  if (matched === "兩人同行") {
    const hasSafetyContext = /(陪同|返家|接送|回家|照護|麻醉|舒眠|安全|親友|家人)/.test(
      `${clauseBefore}${clauseAfter}`
    );
    const hasPromoContext = /(優惠|折扣|折價|體驗|特價|送|省|元|折|價|免費)/.test(
      `${clauseBefore}${clauseAfter}`
    );
    if (hasSafetyContext && !hasPromoContext) {
      return true;
    }
  }

  // 10. 「合作邀約」：排除官網頁尾純行政／公益／異業聯繫信箱（不含網紅體驗／業配／療程招攬）
  if (matched === "合作邀約") {
    const hasContactContext = /(信箱|email|mail|聯絡|聯繫|洽詢|企業|異業|學校|公益|衛教講座|行政)/.test(
      `${clauseBefore}${clauseAfter}`
    );
    const hasKolPromo = /(網紅|KOL|部落客|體驗|業配|免費|療程|優惠|折扣|植牙|貼片|醫美)/i.test(
      `${clauseBefore}${clauseAfter}`
    );
    if (hasContactContext && !hasKolPromo) {
      return true;
    }
  }

  // 11. 食品／化粧品「法定注意事項警語」：如「白內障患者食用前請先諮詢醫師」「不具治療或預防疾病功效」非屬療效宣稱
  if (
    /^(白內障|視網膜退化|飛蚊症|眼壓|牙周病)$/.test(matched) &&
    /(?:患者|病患|族群|人士)[^。！？\n]{0,12}(?:請先諮詢|應先諮詢|請諮詢|請勿食用|不宜食用|食用前)/.test(
      clauseAfter
    )
  ) {
    return true;
  }

  return false;
}

export function findAffirmativeMatchIndex(
  text: string,
  needle: string,
  category: ViolationCategory = "EXAGGERATION_SUPERLATIVE",
  options?: { allowNhiSubsidyExemption?: boolean; nhiKeywords?: string[] }
): number {
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  if (!lowerNeedle) return -1;

  let pos = 0;
  while (pos < lowerText.length) {
    const idx = lowerText.indexOf(lowerNeedle, pos);
    if (idx === -1) return -1;

    if (!hasValidAsciiEdges(text, idx, needle.length)) {
      pos = idx + 1;
      continue;
    }

    if (isNonViolationIdiomOrClinicalContext(text, idx, needle.length)) {
      pos = idx + lowerNeedle.length;
      continue;
    }

    const negated = isNegatedOrMythBustingContext(text, idx, needle.length, category);
    const nhiExempt =
      options?.allowNhiSubsidyExemption && options.nhiKeywords?.length
        ? isNhiPublicSubsidySentence(text, idx, needle.length, options.nhiKeywords)
        : false;

    if (!negated && !nhiExempt) {
      return idx;
    }
    pos = idx + lowerNeedle.length;
  }
  return -1;
}

function findAffirmativeRegexMatch(
  text: string,
  regexPattern: string,
  category: ViolationCategory,
  options?: { allowNhiSubsidyExemption?: boolean; nhiKeywords?: string[] }
): { matchedText: string; index: number } | null {
  let re: RegExp;
  try {
    re = new RegExp(regexPattern, "gi");
  } catch {
    return null;
  }

  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const matchedText = m[0];
    const idx = m.index;
    if (!matchedText) break;

    if (!hasValidAsciiEdges(text, idx, matchedText.length)) {
      continue;
    }

    if (isNonViolationIdiomOrClinicalContext(text, idx, matchedText.length)) {
      continue;
    }

    const negated = isNegatedOrMythBustingContext(text, idx, matchedText.length, category);
    const nhiExempt =
      options?.allowNhiSubsidyExemption && options.nhiKeywords?.length
        ? isNhiPublicSubsidySentence(text, idx, matchedText.length, options.nhiKeywords)
        : false;

    if (!negated && !nhiExempt) {
      return { matchedText: matchedText.trim(), index: idx };
    }
  }
  return null;
}

function extractContextQuoteAt(text: string, idx: number, matchLen: number, radius = 24): string {
  if (idx < 0) return "";
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + matchLen + radius);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

function matchesAliasWithBoundary(text: string, alias: string): boolean {
  const isPureAscii = /^[a-z0-9\s.-]+$/i.test(alias);
  if (isPureAscii) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
  }
  return text.toLowerCase().includes(alias.toLowerCase());
}

export function detectDentalProducts(text: string): DetectedProductMatch[] {
  const products = localKnowledgeBase.getTfdaProducts();
  const matched: DetectedProductMatch[] = [];

  for (const product of products) {
    const aliases = [...product.market_aliases, product.official_name_en]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const hit = aliases.find((alias) => matchesAliasWithBoundary(text, alias));
    if (hit) {
      matched.push({ product, matchedAlias: hit });
    }
  }
  return matched;
}

// 每個仿單越界觸發詞嚴格限定所屬醫材 ID，避免跨產品笛卡爾錯配
const SCOPED_OFF_LABEL_TRIGGERS: Array<{
  kw: string;
  productIds: string[];
  label: string;
}> = [
  {
    kw: "免磨牙",
    productIds: ["dental-ceramic-veneer"],
    label: "宣稱「免磨牙」未揭露多數陶瓷貼片仍須適量修磨琺瑯質之臨床現實",
  },
  {
    kw: "瘦小臉",
    productIds: [
      "dental-invisalign",
      "dental-sov",
      "dental-spark",
      "dental-angelalign",
      "dental-zenyum",
      "dental-fixed-ortho",
      "dental-generic-clear-aligner",
    ],
    label: "宣稱矯正可「瘦小臉／改臉型」恐超出齒顎矯正醫材核准適應症",
  },
  {
    kw: "瓜子臉",
    productIds: [
      "dental-invisalign",
      "dental-sov",
      "dental-spark",
      "dental-angelalign",
      "dental-zenyum",
      "dental-fixed-ortho",
      "dental-generic-clear-aligner",
    ],
    label: "宣稱矯正可變「瓜子臉」恐涉誇大與仿單越界",
  },
  {
    kw: "啃骨頭",
    productIds: [
      "dental-implant-straumann",
      "dental-implant-nobel",
      "dental-implant-osstem",
      "dental-implant-hiossen",
      "dental-implant-megagen",
      "dental-implant-dentium",
      "dental-implant-zimmer",
      "dental-implant-biohorizons",
      "dental-implant-ankylos",
      "dental-generic-implant",
    ],
    label: "宣稱植牙當日可「啃骨頭」未揭露過渡期飲食限制與骨整合風險",
  },
  {
    kw: "永久假牙",
    productIds: ["dental-implant-nobel", "dental-generic-implant"],
    label: "宣稱一日完成「永久假牙」恐與當日多為過渡性臨時假牙之臨床事實不符",
  },
  {
    kw: "不反黃",
    productIds: ["dental-whitening"],
    label: "宣稱牙齒美白「不反黃／永久潔白」與藥劑仿單及臨床特性不符",
  },
  {
    kw: "免打麻藥",
    productIds: ["dental-waterlase", "dental-laser-litetouch"],
    label: "宣稱雷射「免打麻藥／完全無痛」恐誤導患者對醫療處置之預期",
  },
  {
    kw: "絕對安全",
    productIds: ["dental-sedation"],
    label: "宣稱舒眠鎮靜「絕對安全／零副作用」隱瞞靜脈鎮靜麻醉風險",
  },
  {
    kw: "深層肝斑",
    productIds: ["aesthetic-picosecond-laser"],
    label: "宣稱「根除深層肝斑」恐超出皮秒雷射核准仿單適應症並涉及保證療效",
  },
  {
    kw: "蜂巢超皮秒",
    productIds: ["aesthetic-picosecond-laser"],
    label: "使用未經核准之自創療程俗稱「蜂巢超皮秒」，應改用 TFDA 核准中文品名",
  },
];

function hasSubstantiveRiskDisclosure(text: string): boolean {
  // 先移除反面誇大詞（含中文「零風險／告別敏感」與英文「zero risk / risk-free / no risk」），避免誤判為已揭露風險
  const sanitized = text.replace(
    /(零風險|0風險|無風險|零副作用|0副作用|告別敏感|不敏感|零敏感|\bzero\s*risk\b|\brisk-?\s*free\b|\bno\s*risk\b|\bzero\s*side\s*effects?\b|\bno\s*side\s*effects?\b)/gi,
    ""
  );
  return /(副作用|禁忌症|因人而異|因個人體質|因個人條件|併發症|醫療風險|感染風險|可能出現|可能會有|仍有.*風險|醫師評估|臨床評估|牙根吸收|植體周圍炎|\bside\s*effects?\b|\bcontraindications?\b|\bcomplications?\b|\bindividual\s+results?\s+may\s+vary\b|\bconsult\s+(?:a|your)\s+(?:dentist|doctor|physician)\b|\bclinical\s+evaluation\b|\brisks?\s+include\b)/i.test(
    sanitized
  );
}

export function runDeterministicScan(params: {
  text: string;
  routedDomains: LawDomain[];
  publisherRole: PublisherRole;
  publishChannel: PublishChannel;
  cityStrictness: CityStrictness;
  hasImage: boolean;
}): DeterministicScanOutput {
  const { text, routedDomains, publisherRole, publishChannel, cityStrictness } = params;
  const findings: ReviewFinding[] = [];
  const allRules = localKnowledgeBase.getDeterministicRules();
  const fpWhitelist = localKnowledgeBase.getFalsePositiveWhitelist();
  const activeDomainRules = allRules.filter(
    (r) => r.status === "active" && routedDomains.includes(r.law_domain)
  );
  const seenKey = new Set<string>();
  let rulesMatched = 0;

  const pushFinding = (f: Omit<ReviewFinding, "id" | "category_label" | "precedent_ref">) => {
    // 位置重疊去重：若同一字元區間已命中更嚴重或同等級違規（例如「完全無痛」覆蓋「無痛」、「免磨牙貼片」覆蓋「免磨牙」），避免重複灌水分數
    if (typeof f.char_start === "number" && typeof f.char_end === "number") {
      const overlapIdx = findings.findIndex(
        (existing) =>
          typeof existing.char_start === "number" &&
          typeof existing.char_end === "number" &&
          existing.char_start < f.char_end! &&
          f.char_start! < existing.char_end!
      );
      if (overlapIdx !== -1) {
        const existing = findings[overlapIdx];
        // 若新命中為 RED 而舊命中僅為 YELLOW，升級覆蓋；否則略過重複項
        if (f.severity === "RED" && existing.severity === "YELLOW") {
          findings.splice(overlapIdx, 1);
        } else {
          return;
        }
      }
    }

    const dedupe = `${f.law_domain}:${f.category}:${f.quote.slice(0, 22)}:${f.legal_basis}`;
    if (seenKey.has(dedupe)) return;
    seenKey.add(dedupe);

    const upheldCard = findUpheldPrecedentForCategory(
      f.law_domain,
      f.category,
      `${f.quote} ${text}`
    );

    findings.push({
      id: `f-${randomHex(4)}`,
      category_label: CATEGORY_LABELS[f.category],
      precedent_ref: upheldCard
        ? {
            case_id: upheldCard.case_id,
            jurisdiction: upheldCard.jurisdiction,
            fine_amount_twd: upheldCard.fine_amount_twd,
            fine_amount_note: upheldCard.fine_amount_note,
            outcome: upheldCard.outcome,
            offending_verbatim: upheldCard.offending_verbatim,
            defense_rejected_reason: upheldCard.defense_rejected_reason,
            safe_rewrite_guidance: upheldCard.safe_rewrite_guidance,
            cited_rulings: upheldCard.cited_rulings,
            source_url: upheldCard.source_url,
          }
        : undefined,
      ...f,
    });
  };

  // 0. 發布主體強制規則（2026 醫療法第 84 條，僅在啟用醫療法法域時觸發）
  if (routedDomains.includes("medical_care_act") && publisherRole === "kol_or_agency") {
    pushFinding({
      quote: "【發布主體警示】非醫療機構／KOL 網紅發布醫療相關宣傳",
      law_domain: "medical_care_act",
      category: "KOL_OR_UNAUTHORIZED_PUBLISHER",
      severity: "RED",
      legal_basis: "醫療法第 84 條（2026 年 9 月修法）、醫療法第 86 條第 1 款",
      cited_ruling: "2026 年醫療法第 84 條修正公布／衛部醫字第 1051667434 號令",
      explanation:
        "2026 年修法僅開放「執業登記之醫師本人」為其所屬診所刊登醫療廣告；網紅 KOL、體驗部落客與行銷公司仍屬「非醫療機構」，只要文案涉及招徠就醫、推薦特定療程或導流預約，即直接違反第 84 條。",
      suggestion:
        "改由診所官方帳號或本院執業登記牙醫師個人帳號發布衛教內容；若為民眾純自發心得，診所不可提供對價、不可介入撰寫，亦不可由官方帳號轉貼或下廣告。",
      source: "deterministic_rule",
    });
  }

  // 1. 第三階段：法域隔離確定性規則掃描（先跑 RED 再跑 YELLOW，讓高危規則在位置去重時優先保留）
  const orderedRules = [...activeDomainRules].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "RED" ? -1 : 1
  );

  for (const rule of orderedRules) {
    if (rule.strict_only && cityStrictness !== "taipei_strict") {
      continue;
    }

    const matchedHits: Array<{ pattern: string; index: number }> = [];
    const allowNhiSubsidyExemption = rule.id === "rule-promo-free-service";
    for (const pattern of rule.patterns) {
      const idx = findAffirmativeMatchIndex(text, pattern, rule.category, {
        allowNhiSubsidyExemption,
        nhiKeywords: fpWhitelist.nhi_public_subsidy_contexts,
      });
      if (idx !== -1) {
        matchedHits.push({ pattern: text.slice(idx, idx + pattern.length), index: idx });
      }
    }
    if (rule.regex_patterns && rule.regex_patterns.length > 0) {
      for (const regexPat of rule.regex_patterns) {
        const hit = findAffirmativeRegexMatch(text, regexPat, rule.category, {
          allowNhiSubsidyExemption,
          nhiKeywords: fpWhitelist.nhi_public_subsidy_contexts,
        });
        if (
          hit &&
          !matchedHits.some(
            (existing) =>
              existing.index < hit.index + hit.matchedText.length &&
              hit.index < existing.index + existing.pattern.length
          )
        ) {
          matchedHits.push({ pattern: hit.matchedText, index: hit.index });
        }
      }
    }

    if (matchedHits.length > 0) {
      rulesMatched++;
      let severity = rule.severity;
      if (
        rule.category === "BEFORE_AFTER_IMAGE" &&
        (publishChannel === "paid_ad" ||
          publishChannel === "social_organic" ||
          publishChannel === "private_line_or_dm")
      ) {
        severity = "RED";
      }

      const primary = matchedHits[0];
      const hitList = matchedHits
        .slice(0, 4)
        .map((h) => h.pattern)
        .join("」、「");

      const rawSuggestion =
        rule.safe_alternatives[0] ?? "建議刪除「{hit}」等誇大或促銷用語，改為客觀醫療衛教描述。";
      const tailoredSuggestion = rawSuggestion.replace(/\{hit\}/g, hitList);

      pushFinding({
        quote: extractContextQuoteAt(text, primary.index, primary.pattern.length),
        char_start: primary.index,
        char_end: primary.index + primary.pattern.length,
        law_domain: rule.law_domain,
        category: rule.category,
        severity,
        legal_basis: rule.legal_articles.join("、"),
        cited_ruling: rule.ruling_no,
        explanation: `偵測到高風險詞彙「${hitList}」。${rule.explanation}`,
        suggestion: tailoredSuggestion,
        source: "deterministic_rule",
      });
    }
  }

  // 2. 私密管道／LINE 群發／逐一私訊特別提醒（陷阱 2 防護）
  if (publishChannel === "private_line_or_dm" && findings.length > 0) {
    const primaryDomain: LawDomain = routedDomains.includes("food_safety_act")
      ? "food_safety_act"
      : "medical_care_act";
    pushFinding({
      quote: "【私密管道認定警示】LINE 群發／會員社團／封閉群組或逐一私訊仍屬「廣告行為」",
      law_domain: primaryDomain,
      category: "PROMOTION_INDUCEMENT",
      severity: "YELLOW",
      legal_basis:
        primaryDomain === "food_safety_act"
          ? "食品安全衛生管理法第 28 條"
          : "醫療法第 84、86 條",
      cited_ruling: "FDA 企字第 1151201169 號（115 年 5 月 19 日輔導指引）及實務函釋",
      explanation:
        "實務上常誤以為「LINE 官方帳號群發、VIP 封閉社團或客服逐一私訊」就不算公開廣告；惟主管機關與輔導指引皆明確認定，只要係向不特定或多數人傳送宣傳內容，仍屬「使多數人知悉」的廣告行為，一旦遭截圖檢舉即依法開罰。",
      suggestion:
        "LINE 群發與客服腳本必須套用與公開貼文相同的合規標準，切勿在封閉群組內發送分期優惠、贈品誘因或誇大療效話術。",
      source: "deterministic_rule",
    });
  }

  // 3. 牙科／醫美 TFDA 實體辨識、嚴格綁定之仿單核對與警語缺漏檢核
  const detectedProducts =
    routedDomains.includes("medical_care_act") || routedDomains.includes("medical_device_act")
      ? detectDentalProducts(text)
      : [];
  const requiredDisclosures: string[] = [];

  for (const { product, matchedAlias } of detectedProducts) {
    requiredDisclosures.push(product.standard_disclosure);

    for (const trig of SCOPED_OFF_LABEL_TRIGGERS) {
      if (!trig.productIds.includes(product.id)) continue;
      const idx = findAffirmativeMatchIndex(text, trig.kw, "TFDA_OFF_LABEL");
      if (idx !== -1) {
        pushFinding({
          quote: extractContextQuoteAt(text, idx, trig.kw.length),
          char_start: idx,
          char_end: idx + trig.kw.length,
          law_domain: "medical_device_act",
          category: "TFDA_OFF_LABEL",
          severity: "RED",
          legal_basis: "醫療法第 86 條第 7 款、醫療器材管理法第 40 條",
          cited_ruling: "TFDA 醫療器材中文仿單核准適應症一致原則",
          explanation: `文案提及「${matchedAlias}」（對應 ${product.official_name_zh}），但同時出現「${trig.kw}」：${trig.label}。`,
          suggestion: `建議修正「${trig.kw}」敘述，對照核准適應症（「${product.approved_indications[0]}」）客觀說明，避免保證超出仿單範圍之效果。`,
          source: "tfda_check",
          tfda_ref: {
            product_id: product.id,
            official_name: product.official_name_zh,
            approved_indications: product.approved_indications,
          },
        });
      }
    }
  }

  if (
    detectedProducts.length > 0 &&
    !hasSubstantiveRiskDisclosure(text) &&
    text.trim().length > 25
  ) {
    const productNames = detectedProducts.map((d) => d.matchedAlias).join("、");
    pushFinding({
      quote: `全篇提及「${productNames}」療程／醫材，但未見實質風險、副作用或禁忌症揭露`,
      law_domain: "medical_care_act",
      category: "MISSING_DISCLOSURE",
      severity:
        publishChannel === "clinic_website" || cityStrictness === "taipei_strict"
          ? "RED"
          : "YELLOW",
      legal_basis: "醫療法第 86 條、醫療機構網際網路資訊管理辦法第 3、4、6、7 條",
      cited_ruling: "衛部醫字第 1051667434 號令／104 年 11 月 3 日修正之網際網路資訊管理辦法",
      explanation:
        "衛教或療程介紹若只強調優點與美觀，未說明「適應症、禁忌症、可能副作用及效果因個人條件而異」，衛生局實務上極易將整篇認定為商業招攬性質的違規醫療廣告。",
      suggestion: `請於文末或療程說明區補齊「${productNames}」對應之標準適應症、禁忌症與可能副作用警語區塊。`,
      source: "tfda_check",
      tfda_ref: {
        product_id: detectedProducts[0].product.id,
        official_name: detectedProducts[0].product.official_name_zh,
        approved_indications: detectedProducts[0].product.approved_indications,
      },
    });
  }

  // 4. 2026 執業醫師個人帳號揭露提醒
  if (
    routedDomains.includes("medical_care_act") &&
    publisherRole === "registered_dentist" &&
    text.trim().length > 0
  ) {
    const mentionsClinic = /(診所|牙醫|醫院|執業)/.test(text);
    if (!mentionsClinic && publishChannel !== "clinic_offline") {
      pushFinding({
        quote: "【醫師個人帳號提醒】未明確標示執業登記醫療機構名稱",
        law_domain: "medical_care_act",
        category: "KOL_OR_UNAUTHORIZED_PUBLISHER",
        severity: "YELLOW",
        legal_basis: "醫療法第 84 條（2026 年 9 月修法）、醫療法第 85 條",
        cited_ruling: "2026 年醫療法第 84 條修正公布",
        explanation:
          "2026 年《醫療法》第 84 條修法雖開放醫師本人刊登醫療廣告，但限縮於「為其執業登記之醫療機構廣告」，且該機構須負監督責任。若涉及業務宣傳，建議清楚標示執業登記診所全名。",
        suggestion:
          "於貼文或帳號簡介明確註明「執業登記診所全名」與醫師姓名／專科資格，且不可替未執業登記之合作診所或廠商打廣告。",
        source: "deterministic_rule",
      });
    }
  }

  const matchedCategories = Array.from(new Set(findings.map((f) => f.category)));

  return {
    findings,
    detectedProducts,
    matchedCategories,
    requiredDisclosures: Array.from(new Set(requiredDisclosures)),
    rulesEvaluated: activeDomainRules.length,
    rulesMatched,
  };
}

export function computeRiskSummary(
  findings: ReviewFinding[],
  cityStrictness: CityStrictness
): {
  overallRisk: RiskLevel;
  riskScore: number;
  penaltyExposure: string;
} {
  const redCount = findings.filter((f) => f.severity === "RED").length;
  const yellowCount = findings.filter((f) => f.severity === "YELLOW").length;
  const hasUnlicensedPractice = findings.some((f) => f.category === "UNLICENSED_MEDICAL_PRACTICE");
  const hasRegen = findings.some((f) => f.category === "REGENERATIVE_MEDICINE");
  const hasFoodCosmeticMedical = findings.some(
    (f) => f.law_domain === "food_safety_act" || f.law_domain === "cosmetic_act"
  );

  let overallRisk: RiskLevel = "GREEN";
  if (redCount > 0) {
    overallRisk = "RED";
  } else if (yellowCount > 0) {
    overallRisk = "YELLOW";
  }

  const strictBonus = cityStrictness === "taipei_strict" && findings.length > 0 ? 8 : 0;
  const rawScore =
    redCount * 28 + yellowCount * 12 + strictBonus + (hasRegen ? 20 : 0) + (hasUnlicensedPractice ? 35 : 0);
  const riskScore = Math.min(100, Math.max(findings.length === 0 ? 5 : 15, rawScore));

  let penaltyExposure = "低違規風險（仍建議保留衛教客觀語氣並定期檢核）";
  if (hasUnlicensedPractice) {
    const involvesDentalTech = findings.some(
      (f) =>
        f.category === "UNLICENSED_MEDICAL_PRACTICE" &&
        (Boolean(f.legal_citations?.some((c) => c.citation_label.includes("牙體技術師法"))) ||
          f.legal_basis.includes("牙體技術師法") ||
          Boolean(f.cited_ruling?.includes("牙體技術師法")) ||
          /(牙技師|牙體技術師|齒模師|駐院技師|dental\s+(?:lab\s+)?technician|lab\s+tech)/i.test(f.quote))
    );
    const hasOtherMedicalAdViolation = findings.some(
      (f) => f.law_domain === "medical_care_act" && f.category !== "UNLICENSED_MEDICAL_PRACTICE"
    );
    const parts: string[] = [
      "極高刑事風險：涉《醫師法》第 28 條密醫罪（處 6 個月以上 5 年以下有期徒刑，得併科 NT$ 30 萬 – 150 萬元刑事罰金）",
    ];
    if (involvesDentalTech) {
      parts.push("並涉《牙體技術師法》第 12、16、31 條（處 NT$ 2 萬 – 10 萬元行政罰鍰及停業／廢照）");
    }
    if (hasOtherMedicalAdViolation) {
      parts.push("另併涉《醫療法》廣告違規（單次處 NT$ 5 萬 – 25 萬元行政罰鍰，一年累犯三次恐停業並吊銷負責醫師證書）");
    }
    if (hasRegen) {
      parts.push("且併涉《再生醫療法》高罰則（最高 NT$ 2,000 萬元行政罰鍰）");
    }
    penaltyExposure = `${parts.join("；")}，請立即下架文案並檢視院內人員執業分工與廣告合規`;
  } else if (hasRegen) {
    penaltyExposure =
      "極高風險：涉《再生醫療法》可處 NT$ 20 萬 – 200 萬元（非醫療機構最高 NT$ 2,000 萬元）";
  } else if (hasFoodCosmeticMedical && redCount > 0) {
    penaltyExposure =
      "極高風險：跨涉食安法／化粧品法宣稱醫療效能或影射詞，裁罰 NT$ 4 萬 – 400 萬元（宣稱醫療效能起跳 NT$ 60 萬 – 500 萬元）";
  } else if (redCount >= 3) {
    penaltyExposure =
      "極高風險：單次裁罰 NT$ 5 萬 – 25 萬元；若屬虛偽誇張或一年內累犯三次，依第 103 條第 2 項得處停業 1 個月–1 年或廢止開業執照，並由中央主管機關吊銷負責醫師證書 1 年";
  } else if (redCount > 0) {
    penaltyExposure = "高風險：依《醫療法》第 103／104 條恐面臨 NT$ 5 萬 – 25 萬元罰鍰（同業檢舉高頻區）";
  } else if (yellowCount > 0) {
    penaltyExposure =
      "中度灰區風險：在台北市等嚴格執法縣市仍有遭處 NT$ 5 萬元罰鍰之可能，建議修正後再上架";
  }

  return { overallRisk, riskScore, penaltyExposure };
}
