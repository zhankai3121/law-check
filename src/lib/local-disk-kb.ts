import fs from "fs";
import path from "path";
import type { LawDomain, PrecedentCard } from "@/types/compliance";
import { localKnowledgeBase, setPrecedentCardsOverride } from "./knowledge-base";
import { ACTIVE_LAW_PACKS, getPackByDomain } from "./pack-registry";

const ALLOWED_PACK_DIRS = new Set(ACTIVE_LAW_PACKS.map((p) => p.manifest.id));

function packPrecedentsPath(domain: LawDomain): string {
  const pack = getPackByDomain(domain);
  const packDir = pack?.manifest.id || "tw-medical-dental";
  if (!ALLOWED_PACK_DIRS.has(packDir) || /[\\/\0]|\.\./.test(packDir)) {
    throw new Error(`非法之法規包目錄名稱：${packDir}`);
  }
  const packsRoot = path.resolve(process.cwd(), "data", "packs");
  const resolved = path.resolve(packsRoot, packDir, "precedents.json");
  if (!resolved.startsWith(`${packsRoot}${path.sep}`)) {
    throw new Error("偵測到路徑穿越風險，已拒絕存取法規包檔案。");
  }
  return resolved;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf-8");
  fs.renameSync(tmpPath, filePath);
}

export function syncPrecedentsFromDisk(): PrecedentCard[] {
  const loaded: PrecedentCard[] = [];
  for (const pack of ACTIVE_LAW_PACKS) {
    const filePath = packPrecedentsPath(pack.manifest.law_domain);
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as PrecedentCard[];
        if (Array.isArray(parsed)) {
          loaded.push(...parsed);
          continue;
        }
      }
    } catch {
      // fallback to bundled pack precedents
    }
    loaded.push(...pack.precedents);
  }
  setPrecedentCardsOverride(loaded);
  return loaded;
}

function writeAllPackPrecedents(cards: PrecedentCard[]): void {
  for (const pack of ACTIVE_LAW_PACKS) {
    const domain = pack.manifest.law_domain;
    const domainCards = cards.filter((c) => c.law_domain === domain);
    writeJsonAtomic(packPrecedentsPath(domain), domainCards);
  }
}

export function persistPrecedentCardLocal(card: PrecedentCard): PrecedentCard[] {
  syncPrecedentsFromDisk();
  const updated = localKnowledgeBase.appendPrecedentCard(card);
  writeAllPackPrecedents(updated);
  return updated;
}

export function persistPrecedentCardsBatchLocal(cards: PrecedentCard[]): PrecedentCard[] {
  syncPrecedentsFromDisk();
  const updated = localKnowledgeBase.appendPrecedentCardsBatch(cards);
  writeAllPackPrecedents(updated);
  return updated;
}
