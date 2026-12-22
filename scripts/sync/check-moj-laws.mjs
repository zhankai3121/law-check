#!/usr/bin/env node
/**
 * 全國法規資料庫（law.moj.gov.tw）PCode 修法異動監測腳本
 *
 * 模組化設計原則：
 * 1. Single Source of Truth：自動掃描 data/packs/<pack_id>/regulations.json 內所有官方 PCode，絕不硬編碼散落清單。
 * 2. 絕不盲目覆寫正式法規包：僅比對官方修正日期與條文全文 SHA-256 Hash，有異動時標記 AMENDED_NEEDS_REVIEW 並留存紀錄供人工確認「應／得／但書」。
 * 3. 輸出精簡狀態至 data/packs/shared/moj-law-sync-status.json（可選擇帶 --fail-on-change 供 CI 告警）。
 */

import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import {
  PACKS_DIR,
  fetchBufferWithTimeout,
  loadActivePackManifests,
  sha256Hex,
  writeJsonAtomic,
} from "./lib/sync-utils.mjs";

const OUTPUT_PATH = path.join(PACKS_DIR, "shared", "moj-law-sync-status.json");
const FAIL_ON_CHANGE = process.argv.includes("--fail-on-change");

function collectTrackedStatutesFromPacks() {
  const packs = loadActivePackManifests();
  const byPcode = new Map();

  for (const pack of packs) {
    const regsPath = path.join(pack.dirPath, "regulations.json");
    if (!fs.existsSync(regsPath)) continue;
    const regs = JSON.parse(fs.readFileSync(regsPath, "utf-8"));
    for (const reg of regs) {
      const m = String(reg.source_url || "").match(/pcode=([A-Z]\d+)/i);
      if (!m) continue;
      const pcode = m[1].toUpperCase();
      const existing = byPcode.get(pcode);
      if (existing) {
        if (!existing.pack_ids.includes(pack.manifest.id)) {
          existing.pack_ids.push(pack.manifest.id);
        }
        if (!existing.regulation_ids.includes(reg.id)) {
          existing.regulation_ids.push(reg.id);
        }
      } else {
        byPcode.set(pcode, {
          pcode,
          law_name: reg.law_name,
          law_domain: reg.law_domain,
          pack_ids: [pack.manifest.id],
          regulation_ids: [reg.id],
          source_url: `https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=${pcode}`,
        });
      }
    }
  }

  return Array.from(byPcode.values()).sort((a, b) => a.pcode.localeCompare(b.pcode));
}

function parseMojLawPage(html) {
  const $ = cheerio.load(html);
  const title = $("title").text().replace(/\s*[-－—]\s*全國法規資料庫[\s\S]*$/, "").trim();

  // 解析修正日期與法規狀態（對應 law.moj.gov.tw LawAll 表格結構）
  let modifiedDate = "";
  let lawStatus = "現行";

  $("tr").each((_, tr) => {
    const th = $(tr).find("th").text().replace(/\s+/g, "").trim();
    const td = $(tr).find("td").text().replace(/\s+/g, " ").trim();
    if (/修正日期|公布日期/.test(th) && td) {
      modifiedDate = td;
    }
    if (/法規類別|異動/.test(th) && /廢止/.test(td)) {
      lawStatus = "已廢止";
    }
  });

  if (!modifiedDate) {
    const bodyText = $("body").text().replace(/\s+/g, " ");
    const dateMatch = bodyText.match(/(?:修正日期|公布日期)[：:\s]*(民國\s*\d+\s*年\s*\d+\s*月\s*\d+\s*日)/);
    if (dateMatch) modifiedDate = dateMatch[1].replace(/\s+/g, " ").trim();
  }

  if (/本法規已廢止|廢止日期/.test($(".law-info, .table-title, #hlLawName").parent().text())) {
    lawStatus = "已廢止";
  }

  const articlesText = $(".law-reg-content, .law-article")
    .text()
    .replace(/\s+/g, " ")
    .trim();

  if (!articlesText || articlesText.length < 50) {
    throw new Error("無法解析全國法規資料庫條文正文（網頁結構可能已調整或暫時維護）");
  }

  const articleCount = $(".law-reg-content .row").length || $(".law-article").length;

  return {
    official_title: title || "",
    official_modified_date: modifiedDate || "未標註",
    official_status: lawStatus,
    article_count: articleCount,
    content_sha256: sha256Hex(articlesText),
  };
}

async function main() {
  const tracked = collectTrackedStatutesFromPacks();
  const previous = fs.existsSync(OUTPUT_PATH)
    ? JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf-8"))
    : null;
  const prevByPcode = new Map(
    (previous?.statutes || []).map((item) => [item.pcode, item])
  );

  console.log(`\n=== 全國法規資料庫（law.moj.gov.tw）修法異動監測（共 ${tracked.length} 部核心法規）===`);

  const results = [];
  let amendedCount = 0;
  let errorCount = 0;

  for (const item of tracked) {
    const prev = prevByPcode.get(item.pcode);
    try {
      const { buffer } = await fetchBufferWithTimeout(item.source_url, 25000);
      const html = buffer.toString("utf-8");
      const parsed = parseMojLawPage(html);

      const titleMismatch =
        Boolean(parsed.official_title) &&
        !parsed.official_title.includes(item.law_name) &&
        !item.law_name.includes(parsed.official_title);

      if (titleMismatch) {
        console.error(
          `🚨 [PCODE_MISMATCH] ${item.pcode} 預期「${item.law_name}」，官方實得「${parsed.official_title}」（包：${item.pack_ids.join(",")}）`
        );
      }

      let syncStatus = titleMismatch ? "PCODE_MISMATCH" : "initialized";
      if (!titleMismatch && prev && prev.content_sha256) {
        const hashChanged = prev.content_sha256 !== parsed.content_sha256;
        const dateChanged =
          prev.official_modified_date &&
          prev.official_modified_date !== parsed.official_modified_date;
        syncStatus = hashChanged || dateChanged ? "AMENDED_NEEDS_REVIEW" : "unchanged";
      }

      if (syncStatus === "AMENDED_NEEDS_REVIEW") {
        amendedCount += 1;
        console.log(
          `⚠️ [AMENDED] ${item.pcode} ${parsed.official_title || item.law_name} | 修正日：${prev?.official_modified_date} → ${parsed.official_modified_date} | 影響包：${item.pack_ids.join(",")}`
        );
      } else {
        console.log(
          `✅ [${syncStatus.toUpperCase()}] ${item.pcode} ${parsed.official_title || item.law_name} | 修正日：${parsed.official_modified_date} | 條數：${parsed.article_count} | 包：${item.pack_ids.join(",")}`
        );
      }

      results.push({
        ...item,
        official_title: parsed.official_title || item.law_name,
        official_modified_date: parsed.official_modified_date,
        official_status: parsed.official_status,
        article_count: parsed.article_count,
        content_sha256: parsed.content_sha256,
        previous_modified_date: prev?.official_modified_date || null,
        sync_status: syncStatus,
        checked_at: new Date().toISOString(),
      });
    } catch (err) {
      errorCount += 1;
      console.error(`❌ [ERROR] ${item.pcode} ${item.law_name}: ${err.message}`);
      results.push({
        ...item,
        official_title: prev?.official_title || item.law_name,
        official_modified_date: prev?.official_modified_date || "查詢失敗",
        official_status: prev?.official_status || "unknown",
        article_count: prev?.article_count || 0,
        content_sha256: prev?.content_sha256 || "",
        previous_modified_date: prev?.official_modified_date || null,
        sync_status: "fetch_error",
        error_message: err.message,
        checked_at: new Date().toISOString(),
      });
    }
  }

  const report = {
    checked_at: new Date().toISOString(),
    source: "法務部全國法規資料庫（law.moj.gov.tw）",
    total_tracked: results.length,
    amended_count: amendedCount,
    error_count: errorCount,
    statutes: results,
  };

  writeJsonAtomic(OUTPUT_PATH, report);
  console.log(`\n📄 已寫入修法監測狀態：${path.relative(process.cwd(), OUTPUT_PATH)}`);
  console.log(`   總追蹤法規：${results.length} 部｜偵測修法異動：${amendedCount} 部｜連線異常：${errorCount} 部`);

  if (FAIL_ON_CHANGE && amendedCount > 0) {
    console.error("偵測到法規修訂異動，請人工檢視「應／得／但書」並更新對應 data/packs/* 條文！");
    process.exit(2);
  }
}

main().catch((err) => {
  console.error("全國法規資料庫修法監測執行失敗：", err);
  process.exit(1);
});
