import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const ROOT = process.cwd();
export const PACKS_DIR = path.join(ROOT, "data", "packs");

export function loadActivePackManifests() {
  if (!fs.existsSync(PACKS_DIR)) return [];
  const entries = fs.readdirSync(PACKS_DIR, { withFileTypes: true });
  const packs = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "shared") continue;
    const manifestPath = path.join(PACKS_DIR, entry.name, "pack.manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    packs.push({
      dirName: entry.name,
      dirPath: path.join(PACKS_DIR, entry.name),
      manifest,
    });
  }

  return packs.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

export function sha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf-8").digest("hex");
}

export function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf-8");
  fs.renameSync(tmpPath, filePath);
}

export function isZipBuffer(buf) {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

export function extractJsonFromZipBuffer(zipBuf, prefix = "sync-zip-") {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const zipPath = path.join(tmpDir, "archive.zip");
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
      throw new Error(`ZIP 壓縮檔內查無 JSON 檔（內含：${files.join(", ")}）`);
    }
    const raw = fs.readFileSync(path.join(outDir, jsonFile), "utf-8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function parseJsonOrZipBuffer(buf, prefix = "sync-data-") {
  if (isZipBuffer(buf)) {
    return extractJsonFromZipBuffer(buf, prefix);
  }
  const raw = buf.toString("utf-8").replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

export async function fetchBufferWithTimeout(url, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "DentGuard-TW-OfficialSync/1.0 (+https://dent-law-check.pages.dev)",
        Accept: "application/json, text/html, application/zip, */*",
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    return {
      buffer: Buffer.from(ab),
      contentType: res.headers.get("content-type") || "",
    };
  } finally {
    clearTimeout(timer);
  }
}
