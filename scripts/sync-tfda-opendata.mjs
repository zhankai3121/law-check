#!/usr/bin/env node
/**
 * TFDA 開放資料（資料集編號 68：醫療器材許可證資料集）精準同步腳本
 *
 * 強化防呆（針對稽核 P0-4 修復）：
 * 1. 依 permit_no 嚴格去重（避免同證多廠重複造成 React Duplicate Key）
 * 2. 預設排除已註銷與已過期許可證（isExpired === false）
 * 3. 每品項採用嚴格「牙科主類別 F + mustMatch + mustExclude」精準比對，
 *    徹底杜絕骨科頸椎板、附件、黏著劑、印模材、牙科手機、馬達或非相關軟體錯配
 * 4. 以標準時間戳排序（最新有效日期優先）
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const PRODUCTS_PATH = path.join(ROOT, "data", "packs", "tw-medical-device", "entities.json");
const OUTPUT_PATH = path.join(ROOT, "data", "packs", "tw-medical-device", "synced-permits.json");

const TFDA_CANDIDATE_URLS = [
  "https://data.fda.gov.tw/opendata/exportDataList.do?method=ExportData&InfoId=68&logType=5",
  "https://data.fda.gov.tw/data/opendata/export/68/json",
];

// 各品項精準匹配條件（mustMatch 命中且不可命中 mustExclude）
const PRODUCT_MATCH_RULES = {
  "aesthetic-picosecond-laser": {
    mustMatch: /(皮秒.*雷射|picosecond.*laser|pico.*laser)/i,
    mustExclude: /(護目鏡|保護鏡|配件|腳踏開關|手把保護套)/i,
    requireDentalClass: false,
  },
  "dental-invisalign": {
    mustMatch: /(隱適美|invisalign)/i,
    mustExclude: /(清潔|收納盒|咬膠|附件模板)/i,
    requireDentalClass: true,
  },
  "dental-sov": {
    mustMatch: /(舒服美|sov.*矯正|樂齒)/i,
    mustExclude: /(清潔|黏著)/i,
    requireDentalClass: true,
  },
  "dental-spark": {
    mustMatch: /(精耀|透明矯正|aligner)/i,
    mustExclude: /(除霧|清潔|口鏡|黏著)/i,
    requireDentalClass: true,
  },
  "dental-angelalign": {
    mustMatch: /(時代天使|angelalign).*(矯正|牙套|aligner)/i,
    mustExclude: /(清潔|黏著)/i,
    requireDentalClass: true,
  },
  "dental-zenyum": {
    mustMatch: /(綻雅|zenyum).*(矯正|牙套|aligner)/i,
    mustExclude: /(清潔劑|漱口|牙刷)/i,
    requireDentalClass: true,
  },
  "dental-implant-straumann": {
    mustMatch: /(植體|人工牙根|骨內植入|implant)/i,
    mustExclude: /(支台|基台|abutment|附件|手用|器械|印模|螺絲起子|鑽頭|軟體|software|模型|頸椎|骨板|脊椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-nobel": {
    mustMatch: /(植體|人工牙根|骨內植入|implant|nobelactive|nobelparallel|nobelreplace)/i,
    mustExclude: /(支台|基台|abutment|附件|軟體|software|印模|螺絲起子|導板|頸椎|骨板)/i,
    requireDentalClass: true,
  },
  "dental-implant-osstem": {
    mustMatch: /(植體|人工牙根|骨內植入|implant|tsiii|ts iv|osstem.*植)/i,
    mustExclude: /(印模|矯正螺絲|支台|基台|附件|手機|馬達|手用器械|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-hiossen": {
    mustMatch: /(植體|人工牙根|骨內植入|implant|et iii)/i,
    mustExclude: /(手機|馬達|支台|基台|附件|印模|手用器械|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-megagen": {
    mustMatch: /(植體|人工牙根|骨內植入|implant|anyridge|anyone)/i,
    mustExclude: /(手用器械|支台|基台|附件|印模|手機|馬達|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-dentium": {
    mustMatch: /(植體|人工牙根|骨內植入|implant|superline)/i,
    mustExclude: /(感測器|x光|馬達|手機|支台|基台|牙橋|附件|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-zimmer": {
    mustMatch: /(牙科.*植體|牙齒骨內植入物(?!附件)|dental implant|tapered screw-vent|trabecular metal dental)/i,
    mustExclude: /(頸椎|脊椎|骨板|膝|髖|股骨|附件|支台|基台|abutment|螺絲起子|cervical|spine|hip|knee)/i,
    requireDentalClass: true,
  },
  "dental-implant-biohorizons": {
    mustMatch: /(植體|牙齒骨內植入物(?!附件)|dental implant|tapered.*implant)/i,
    mustExclude: /(附件|支台|基台|abutment|手用器械|印模|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-implant-ankylos": {
    mustMatch: /(植牙|植體|人工牙根|implant)/i,
    mustExclude: /(附件|支台|基台|印模|頸椎)/i,
    requireDentalClass: true,
  },
  "dental-scanner-itero": {
    mustMatch: /(掃描機|掃描儀|scanner|itero)/i,
    mustExclude: /(保護套|套筒|sleeve|清潔)/i,
    requireDentalClass: true,
  },
  "dental-scanner-3shape": {
    mustMatch: /(口內掃描|口腔掃描|牙科.*掃描|intraoral scanner|trios)/i,
    mustExclude: /(患者監測|生理監測|保護套|套筒)/i,
    requireDentalClass: true,
  },
  "dental-cadcam-cerec": {
    mustMatch: /(瓷塊|齒雕|研磨|cerec|cad\/cam)/i,
    mustExclude: /(黏著劑|拋光膏|清潔)/i,
    requireDentalClass: true,
  },
  "dental-ems-gbt": {
    mustMatch: /(噴砂|潔牙機|airflow|air-flow|piezon)/i,
    mustExclude: /(電腦斷層|x光|ct)/i,
    requireDentalClass: true,
  },
  "dental-laser-litetouch": {
    mustMatch: /(雷射|laser)/i,
    mustExclude: /(護目鏡|保護套)/i,
    requireDentalClass: true,
  },
  "dental-cbct": {
    mustMatch: /(牙科.*電腦斷層|口腔.*電腦斷層|牙科.*斷層掃描|dental.*cbct|dental.*ct)/i,
    mustExclude: /(移動式|術中|神經外科|腦部|全身)/i,
    requireDentalClass: true,
  },
  "dental-bps-denture": {
    mustMatch: /(活動義齒|義齒基底|義齒樹脂|人工牙|denture base|denture teeth)/i,
    mustExclude: /(氧化鋯|瓷塊|全瓷冠|固定|植體|黏著劑|清潔錠)/i,
    requireDentalClass: true,
  },
  "dental-tscan-splint": {
    mustMatch: /(咬合板|咬合分析|occlusal splint|night guard)/i,
    mustExclude: /(紙|蠟|咬合紙)/i,
    requireDentalClass: true,
  },
  "dental-ceramic-veneer": {
    mustMatch: /(二矽酸鋰|氧化鋯|陶瓷塊|瓷塊|全瓷|lithium disilicate|zirconia)/i,
    mustExclude: /(矯正|托架|bracket|植體)/i,
    requireDentalClass: true,
  },
  "dental-whitening": {
    mustMatch: /(美白凝膠|漂白凝膠|漂白劑|美白劑|whitening gel|bleaching gel)/i,
    mustExclude: /(熱源機|光源機|張頰器|護目鏡|牙托盒)/i,
    requireDentalClass: true,
  },
  "dental-waterlase": {
    mustMatch: /(牙科雷射|水雷射|dental laser|waterlase)/i,
    mustExclude: /(護目鏡|光纖頭保護套)/i,
    requireDentalClass: true,
  },
  "dental-bone-graft-prf": {
    mustMatch: /(骨填補|骨粉|再生膜|collagen membrane|bone graft)/i,
    mustExclude: /(骨科|脊椎|頸椎|髖|膝|注射針筒)/i,
    requireDentalClass: true,
  },
  "dental-sedation": {
    mustMatch: /(輸液幫浦|輸液泵|infusion pump)/i,
    mustExclude: /(輸液套|延長管|電池|支架)/i,
    requireDentalClass: false,
  },
  "dental-micro-endo": {
    mustMatch: /(牙科.*顯微鏡|手術顯微鏡|operating microscope|dental microscope)/i,
    mustExclude: /(保護套|防塵罩|轉接環)/i,
    requireDentalClass: false,
  },
  "dental-mrc-child": {
    mustMatch: /(肌功能|myofunctional|mrc|矯正訓練)/i,
    mustExclude: /(清潔)/i,
    requireDentalClass: true,
  },
  "dental-fixed-ortho": {
    mustMatch: /(矯正托架|矯正器|orthodontic bracket)/i,
    mustExclude: /(黏著劑|adhesive|酸蝕|移除鉗|張頰器)/i,
    requireDentalClass: true,
  },
};

function parseArgs() {
  const args = process.argv.slice(2);
  let localFile = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--file" && args[i + 1]) {
      localFile = args[i + 1];
      i++;
    }
  }
  return { localFile };
}

function isZipBuffer(buf) {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function extractJsonFromZipBuffer(zipBuf) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tfda68-"));
  const zipPath = path.join(tmpDir, "dataset68.zip");
  const outDir = path.join(tmpDir, "unzipped");
  fs.writeFileSync(zipPath, zipBuf);
  fs.mkdirSync(outDir, { recursive: true });

  try {
    if (process.platform === "win32") {
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`,
        ],
        { stdio: "pipe" }
      );
    } else {
      execFileSync("unzip", ["-o", zipPath, "-d", outDir], { stdio: "pipe" });
    }

    const files = fs.readdirSync(outDir);
    const jsonFile = files.find((f) => f.toLowerCase().endsWith(".json"));
    if (!jsonFile) {
      throw new Error(`ZIP 壓縮檔中找不到 JSON 檔（內含檔案：${files.join(", ")}）`);
    }
    const raw = fs.readFileSync(path.join(outDir, jsonFile), "utf-8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function loadDataset68Records(localFile) {
  if (localFile) {
    console.log(`讀取本地 TFDA 資料集檔案：${localFile}`);
    const buf = fs.readFileSync(localFile);
    if (isZipBuffer(buf)) {
      return { records: extractJsonFromZipBuffer(buf), sourceUrl: `local:${path.basename(localFile)}` };
    }
    const raw = buf.toString("utf-8").replace(/^\uFEFF/, "");
    return { records: JSON.parse(raw), sourceUrl: `local:${path.basename(localFile)}` };
  }

  let lastError = null;
  for (const url of TFDA_CANDIDATE_URLS) {
    try {
      console.log(`正在連線食藥署開放資料集 68：${url}`);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            "User-Agent": "DentGuardTW-TFDA-Sync/2.0",
            Accept: "application/json, application/zip, */*",
          },
          redirect: "follow",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 100) throw new Error(`回應內容過小（${buf.length} bytes）`);

        if (isZipBuffer(buf)) {
          console.log(`已下載 ZIP 壓縮檔（${(buf.length / 1024 / 1024).toFixed(2)} MB），正在解壓縮並解析 JSON…`);
          return { records: extractJsonFromZipBuffer(buf), sourceUrl: url };
        }

        const raw = buf.toString("utf-8").replace(/^\uFEFF/, "");
        if (!raw.trim().startsWith("[") && !raw.trim().startsWith("{")) {
          throw new Error("回傳非 JSON／ZIP 格式");
        }
        return { records: JSON.parse(raw), sourceUrl: url };
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastError = err;
      console.warn(`端點失敗（${url}）：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(
    `無法連線 TFDA 開放資料集 68：${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

function parseValidDate(str) {
  if (!str) return null;
  const cleaned = String(str).trim().replace(/\//g, "-");
  const rocMatch = cleaned.match(/^(\d{2,3})-(\d{1,2})-(\d{1,2})$/);
  if (rocMatch && Number(rocMatch[1]) < 1900) {
    const year = Number(rocMatch[1]) + 1911;
    return new Date(`${year}-${rocMatch[2].padStart(2, "0")}-${rocMatch[3].padStart(2, "0")}`);
  }
  const parsed = new Date(cleaned);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeRecord(rec) {
  const permitNo = String(rec["許可證字號"] || rec["license_no"] || "").trim();
  const zhName = String(rec["中文品名"] || rec["name_zh"] || "").trim();
  const enName = String(rec["英文品名"] || rec["name_en"] || "").trim();
  const applicant = String(rec["申請商名稱"] || rec["applicant"] || "").trim();
  const validUntil = String(rec["有效日期"] || rec["valid_until"] || "").trim();
  const cancelled = String(rec["註銷狀態"] || rec["註銷日期"] || "").trim();
  const mainClass = String(rec["醫器主類別一"] || rec["主類別"] || "").trim();
  const subClass = String(rec["醫器次類別一"] || rec["次類別"] || "").trim();

  const validDate = parseValidDate(validUntil);
  const validTime = validDate ? validDate.getTime() : 0;
  const isExpired = validDate ? validTime < Date.now() : false;

  return {
    permitNo,
    zhName,
    enName,
    applicant,
    validUntil,
    validTime,
    cancelled,
    mainClass,
    subClass,
    isExpired,
  };
}

function matchesKeywordPrecisely(text, kw) {
  const isAsciiWord = /^[a-z0-9-]+$/i.test(kw);
  if (isAsciiWord) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
  }
  return text.toLowerCase().includes(kw.toLowerCase());
}

function isDentalClassRecord(rec) {
  const cls = `${rec.mainClass} ${rec.subClass}`;
  const names = `${rec.zhName} ${rec.enName}`;
  return (
    /^F/i.test(rec.mainClass) ||
    /F\.\d+/i.test(cls) ||
    /牙科/.test(cls) ||
    /(牙科|齒顎|牙齒|口腔|植牙|牙根|義齒|牙套|矯正器|dental|orthodont|intraoral)/i.test(names)
  );
}

async function main() {
  const { localFile } = parseArgs();
  const products = JSON.parse(fs.readFileSync(PRODUCTS_PATH, "utf-8"));
  const { records: rawRecords, sourceUrl } = await loadDataset68Records(localFile);

  const list = Array.isArray(rawRecords)
    ? rawRecords
    : Array.isArray(rawRecords?.records)
    ? rawRecords.records
    : [];

  console.log(`成功解析 TFDA 資料集 68，共 ${list.length.toLocaleString()} 筆原始紀錄。`);

  // 嚴格去重（以 permitNo 為鍵）並排除已註銷與已過期許可證
  const uniqueActiveMap = new Map();
  for (const raw of list) {
    const norm = normalizeRecord(raw);
    if (!norm.permitNo || norm.cancelled || norm.isExpired) continue;
    const prev = uniqueActiveMap.get(norm.permitNo);
    if (!prev || norm.validTime > prev.validTime) {
      uniqueActiveMap.set(norm.permitNo, norm);
    }
  }

  const activeUnique = Array.from(uniqueActiveMap.values());
  console.log(
    `去重且過濾註銷／已過期後，有效唯一許可證共 ${activeUnique.length.toLocaleString()} 筆。正在精準比對 ${products.length} 項品項…`
  );

  const syncedAt = new Date().toISOString();
  const byProductId = {};
  let totalPermitsMatched = 0;
  let productsWithPermits = 0;

  for (const product of products) {
    const kw = String(product.tfda_search_keyword || "").trim();
    if (!kw) continue;
    const rule = PRODUCT_MATCH_RULES[product.id];

    const hits = activeUnique
      .filter((r) => {
        const namePair = `${r.zhName} ${r.enName}`;
        if (!matchesKeywordPrecisely(r.zhName, kw) && !matchesKeywordPrecisely(r.enName, kw)) {
          return false;
        }
        if (rule) {
          if (rule.requireDentalClass && !isDentalClassRecord(r)) return false;
          if (rule.mustMatch && !rule.mustMatch.test(`${namePair} ${r.mainClass} ${r.subClass}`)) {
            return false;
          }
          if (rule.mustExclude && rule.mustExclude.test(namePair)) {
            return false;
          }
          return true;
        }
        return isDentalClassRecord(r);
      })
      .sort((a, b) => b.validTime - a.validTime)
      .slice(0, 5)
      .map((r) => ({
        permit_no: r.permitNo,
        official_name_zh: r.zhName,
        official_name_en: r.enName || undefined,
        applicant: r.applicant || undefined,
        valid_until: r.validUntil || undefined,
        is_expired: false,
        source: "TFDA Open Data Dataset 68（已去重、排除註銷與過期、限定對應醫療器材主類別）",
        synced_at: syncedAt,
      }));

    if (hits.length > 0) {
      byProductId[product.id] = hits;
      totalPermitsMatched += hits.length;
      productsWithPermits++;
      console.log(
        `  ✓ ${product.id} (${kw}) → ${hits.length} 張有效唯一證（首張：${hits[0].permit_no} ${hits[0].official_name_zh}）`
      );
    } else {
      console.log(`  - ${product.id} (${kw}) → 無符合嚴格過濾之有效證（保持誠實留空）`);
    }
  }

  const output = {
    dataset: "TFDA Open Data Dataset 68（醫療器材許可證資料集）",
    source_url: sourceUrl,
    synced_at: syncedAt,
    total_source_records: list.length,
    unique_active_records: activeUnique.length,
    products_matched: productsWithPermits,
    total_permits_stored: totalPermitsMatched,
    by_product_id: byProductId,
  };

  const tmpOutput = `${OUTPUT_PATH}.tmp`;
  fs.writeFileSync(tmpOutput, JSON.stringify(output, null, 2), "utf-8");
  fs.renameSync(tmpOutput, OUTPUT_PATH);

  console.log(
    `\n精準同步完成！共 ${productsWithPermits}/${products.length} 品項、${totalPermitsMatched} 張零重複有效許可證寫入 ${OUTPUT_PATH}`
  );
}

main().catch((err) => {
  console.error("TFDA 同步失敗：", err instanceof Error ? err.message : err);
  process.exit(1);
});
