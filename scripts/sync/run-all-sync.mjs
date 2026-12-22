#!/usr/bin/env node
/**
 * DentGuard TW 官方資料同步總排程入口
 * 依序執行：
 *  1. 全國法規資料庫 PCode 修法異動監測（scripts/sync/check-moj-laws.mjs）
 *  2. 食藥署違規食品／醫材／化粧品廣告分包同步（scripts/sync/sync-fda-violations.mjs）
 *  3. TFDA 醫療器材許可證資料集 68 同步（scripts/sync-tfda-opendata.mjs，可加 --skip-permits 略過）
 */

import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const SKIP_PERMITS = process.argv.includes("--skip-permits");

const STEPS = [
  {
    name: "全國法規資料庫 PCode 修法監測",
    script: path.join(ROOT, "scripts", "sync", "check-moj-laws.mjs"),
  },
  {
    name: "食藥署違規食品／醫材／化粧品廣告分包同步",
    script: path.join(ROOT, "scripts", "sync", "sync-fda-violations.mjs"),
  },
  ...(SKIP_PERMITS
    ? []
    : [
        {
          name: "TFDA 醫療器材許可證資料集 68 同步",
          script: path.join(ROOT, "scripts", "sync-tfda-opendata.mjs"),
        },
      ]),
];

for (const step of STEPS) {
  console.log(`\n==================================================`);
  console.log(`▶ 執行模組：${step.name}`);
  console.log(`==================================================`);
  const res = spawnSync(process.execPath, [step.script], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    console.error(`\n❌ 同步模組失敗：${step.name}（exit ${res.status}）`);
    process.exit(res.status || 1);
  }
}

console.log("\n✅ 全部官方資料同步與修法監測模組執行完成！");
