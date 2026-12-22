#!/usr/bin/env node
/**
 * 食藥署 Open Data 違規廣告資料集「分包同步」腳本
 *
 * 模組隔離原則（絕不混雜）：
 * - InfoId=22 （違規食品廣告資料集）   → data/packs/tw-food-supplement/synced-violations.json
 * - InfoId=157（違規醫療器材廣告資料集）→ data/packs/tw-medical-device/synced-violations.json
 * - InfoId=158（違規化粧品廣告資料集）  → data/packs/tw-cosmetic-skincare/synced-violations.json
 *
 * 輕量化邊界：
 * - 嚴格只寫入統計摘要、高頻處分法條／縣市／媒體與最新 15 筆確認違規樣本（每包 < 12KB），
 *   維持 Cloudflare Pages 零 D1 靜態打包輕盈不膨脹。
 */

import path from "node:path";
import {
  PACKS_DIR,
  fetchBufferWithTimeout,
  parseJsonOrZipBuffer,
  writeJsonAtomic,
} from "./lib/sync-utils.mjs";

const FDA_PACK_TARGETS = [
  {
    packId: "tw-food-supplement",
    lawDomain: "food_safety_act",
    infoId: 22,
    datasetName: "食藥署 Open Data：違規食品廣告資料集（InfoId=22）",
    detailUrl: "https://data.fda.gov.tw/frontsite/data/DataAction.do?method=doDetail&infoId=22",
    exportUrl: "https://data.fda.gov.tw/opendata/exportDataList.do?method=ExportData&InfoId=22&logType=5",
  },
  {
    packId: "tw-medical-device",
    lawDomain: "medical_device_act",
    infoId: 157,
    datasetName: "食藥署 Open Data：違規醫療器材廣告資料集（InfoId=157）",
    detailUrl: "https://data.fda.gov.tw/frontsite/data/DataAction.do?method=doDetail&infoId=157",
    exportUrl: "https://data.fda.gov.tw/opendata/exportDataList.do?method=ExportData&InfoId=157&logType=5",
  },
  {
    packId: "tw-cosmetic-skincare",
    lawDomain: "cosmetic_act",
    infoId: 158,
    datasetName: "食藥署 Open Data：違規化粧品廣告資料集（InfoId=158）",
    detailUrl: "https://data.fda.gov.tw/frontsite/data/DataAction.do?method=doDetail&infoId=158",
    exportUrl: "https://data.fda.gov.tw/opendata/exportDataList.do?method=ExportData&InfoId=158&logType=5",
  },
];

const MAX_VALID_YEAR = new Date().getFullYear() + 1;

function safeUtcDate(year, month, day) {
  if (year < 2000 || year > MAX_VALID_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
    return 0;
  }
  return Date.UTC(year, month - 1, day);
}

function parseDateTimestamp(raw) {
  if (!raw) return 0;
  const str = String(raw).trim();
  // 格式 1: "06 28 2013 12:00AM"
  const usMatch = str.match(/^(\d{1,2})\s+(\d{1,2})\s+(\d{4})/);
  if (usMatch) {
    const [, mm, dd, yyyy] = usMatch;
    return safeUtcDate(Number(yyyy), Number(mm), Number(dd));
  }
  // 格式 2: "2024/05/12" 或 "2024-05-12"
  const isoMatch = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return safeUtcDate(Number(yyyy), Number(mm), Number(dd));
  }
  // 格式 3: 民國 "113/05/12"
  const rocSlash = str.match(/^(\d{2,3})[/-](\d{1,2})[/-](\d{1,2})/);
  if (rocSlash) {
    const [, rocY, mm, dd] = rocSlash;
    return safeUtcDate(Number(rocY) + 1911, Number(mm), Number(dd));
  }
  const parsed = Date.parse(str);
  if (Number.isNaN(parsed)) return 0;
  const y = new Date(parsed).getUTCFullYear();
  return y >= 2000 && y <= MAX_VALID_YEAR ? parsed : 0;
}

function formatIsoDate(ts, fallbackRaw) {
  if (!ts || ts <= 0) return String(fallbackRaw || "").trim().slice(0, 20);
  return new Date(ts).toISOString().slice(0, 10);
}

function topCounts(map, limit = 6) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

function normalizeViolationRecord(raw) {
  const product = String(raw["違規產品名稱"] || raw["產品名稱"] || "").trim();
  const agency = String(raw["處分機關"] || "").trim();
  const dateRaw = raw["處分日期"] || raw["刊播日期"] || "";
  const article = String(raw["處分法條"] || "").trim();
  const detail = String(raw["違規情節"] || "").trim();
  const mediaType = String(raw["刊播媒體類別"] || "").trim();
  const mediaName = String(raw["刊播媒體"] || "").trim();
  const disposition = String(raw["查處情形"] || "").trim();
  const ts = parseDateTimestamp(dateRaw);

  // 排除「未違規結案／輔導結案／移外縣市／無違規」僅保留實質裁罰或確認違規紀錄
  const isNonPenalty = /(未違規|無違規|不予處分|輔導結案|免予處分|查無違規|移外縣市|結案存查)/.test(
    disposition
  );
  const isConfirmedPenalty =
    !isNonPenalty &&
    (Boolean(article) ||
      /(罰鍰|處分|裁罰|萬元|千元|違規|核處)/.test(disposition) ||
      detail.length >= 6);

  return {
    product,
    agency,
    date_iso: formatIsoDate(ts, dateRaw),
    timestamp: ts,
    article,
    detail: detail.slice(0, 140),
    media_type: mediaType,
    media_name: mediaName.slice(0, 60),
    disposition: disposition.slice(0, 60),
    is_confirmed_penalty: isConfirmedPenalty,
  };
}

async function syncOneTarget(target) {
  console.log(`\n▶ 同步 [${target.packId}] ${target.datasetName} ...`);
  const { buffer } = await fetchBufferWithTimeout(target.exportUrl, 60000);
  const rawRecords = parseJsonOrZipBuffer(buffer, `fda-${target.infoId}-`);

  if (!Array.isArray(rawRecords)) {
    throw new Error(`資料集 InfoId=${target.infoId} 回傳非陣列格式`);
  }

  const normalized = rawRecords.map(normalizeViolationRecord);
  const confirmed = normalized.filter((r) => r.is_confirmed_penalty);
  const pool = confirmed.length > 0 ? confirmed : normalized;

  const agencyCounts = new Map();
  const mediaCounts = new Map();
  const articleCounts = new Map();

  for (const r of pool) {
    if (r.agency) agencyCounts.set(r.agency, (agencyCounts.get(r.agency) || 0) + 1);
    if (r.media_type) mediaCounts.set(r.media_type, (mediaCounts.get(r.media_type) || 0) + 1);
    if (r.article) {
      const cleanArt = r.article.replace(/\s+/g, "").slice(0, 48);
      if (cleanArt) articleCounts.set(cleanArt, (articleCounts.get(cleanArt) || 0) + 1);
    }
  }

  // 挑選最新且資訊完整（有產品名、機關與法條／違規情節）的前 15 筆樣本
  const seenKeys = new Set();
  const recentSamples = [...pool]
    .sort((a, b) => b.timestamp - a.timestamp || b.detail.length - a.detail.length)
    .filter((r) => {
      if (!r.product || !r.agency) return false;
      const key = `${r.product}|${r.agency}|${r.date_iso}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .slice(0, 15)
    .map(({ timestamp: _ts, is_confirmed_penalty: _ok, ...rest }) => rest);

  const output = {
    synced_at: new Date().toISOString(),
    pack_id: target.packId,
    law_domain: target.lawDomain,
    dataset_info_id: target.infoId,
    dataset_name: target.datasetName,
    source_url: target.detailUrl,
    total_raw_records: rawRecords.length,
    confirmed_violation_records: confirmed.length,
    latest_record_date: recentSamples[0]?.date_iso || "",
    top_agencies: topCounts(agencyCounts, 6),
    top_media_channels: topCounts(mediaCounts, 6),
    top_cited_articles: topCounts(articleCounts, 8),
    recent_samples: recentSamples,
  };

  const outPath = path.join(PACKS_DIR, target.packId, "synced-violations.json");
  writeJsonAtomic(outPath, output);
  console.log(
    `✅ [${target.packId}] 完成：原始 ${rawRecords.length.toLocaleString()} 筆｜確認違規 ${confirmed.length.toLocaleString()} 筆｜最新日期 ${output.latest_record_date || "N/A"} → ${path.relative(process.cwd(), outPath)}`
  );
  return output;
}

async function main() {
  console.log("=== 食藥署（TFDA）Open Data 違規廣告資料集分包同步 ===");
  const failures = [];

  for (const target of FDA_PACK_TARGETS) {
    try {
      await syncOneTarget(target);
    } catch (err) {
      failures.push(`${target.packId} (InfoId=${target.infoId}): ${err.message}`);
      console.error(`❌ [${target.packId}] 同步失敗：${err.message}`);
    }
  }

  if (failures.length > 0) {
    console.error(`\n部分資料集同步失敗（${failures.length} 項）：`);
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }

  console.log("\n✅ 全部 3 個食藥粧法規包違規資料集已完成分包隔離同步！");
}

main().catch((err) => {
  console.error("食藥署違規資料集同步異常：", err);
  process.exit(1);
});
