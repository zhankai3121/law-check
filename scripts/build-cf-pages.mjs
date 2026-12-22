/**
 * Build static Next.js frontend (`out/`) for Cloudflare Pages while preserving `src/app/api`
 * and local `.next` server build for `npm run dev` and `npm run test:regression`.
 * API endpoints on Cloudflare Pages are served by `functions/api/*`.
 */
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";

const ROOT = process.cwd();
const nextDir = path.join(ROOT, ".next");
const backupDir = path.join(ROOT, ".next-server-backup");
const manifestPath = path.join(nextDir, "app-path-routes-manifest.json");

function hasServerApiRoutes() {
  try {
    if (!fs.existsSync(manifestPath)) return false;
    const raw = fs.readFileSync(manifestPath, "utf-8");
    return raw.includes("/api/review");
  } catch {
    return false;
  }
}

let backedUpServerBuild = false;
if (hasServerApiRoutes()) {
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
  fs.cpSync(nextDir, backupDir, { recursive: true });
  backedUpServerBuild = true;
}

const nextTypesDir = path.join(nextDir, "types");
if (fs.existsSync(nextTypesDir)) {
  fs.rmSync(nextTypesDir, { recursive: true, force: true });
}

const nextBin = path.join(
  ROOT,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "next.cmd" : "next"
);

let status = 1;
try {
  const res = spawnSync(nextBin, ["build"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: {
      ...process.env,
      CF_PAGES_BUILD: "1",
    },
  });
  status = res.status ?? 1;
} finally {
  // 還原本地含 API 路由之 .next 建置，確保 build:cf 後直接執行 npm run test:regression / npm run start 不會失效
  if (backedUpServerBuild && fs.existsSync(backupDir)) {
    try {
      fs.rmSync(nextDir, { recursive: true, force: true });
      fs.renameSync(backupDir, nextDir);
    } catch {
      fs.cpSync(backupDir, nextDir, { recursive: true, force: true });
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  }
}

if (status !== 0) {
  process.exit(status);
}
