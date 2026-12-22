import fs from "fs/promises";
import path from "path";
import type { ClinicAuditReport, ReviewResult } from "@/types/compliance";

export interface HistoryStoreData {
  reviews: ReviewResult[];
  audits: ClinicAuditReport[];
}

const HISTORY_PATH =
  process.env.HISTORY_FILE_PATH?.trim() || path.join(process.cwd(), "data", "audit-history.json");
const MAX_RECORDS = 25;

// 串行寫入佇列，防止並發 Read-Modify-Write 互相覆蓋毀檔
let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite(fn: () => Promise<void>): Promise<void> {
  writeQueue = writeQueue.then(fn, fn);
  return writeQueue;
}

function slimReviewForStorage(r: ReviewResult): ReviewResult {
  return {
    ...r,
    original_text: r.original_text.slice(0, 6000),
    detected_products: r.detected_products.map((p) => ({
      ...p,
      verified_permits: p.verified_permits?.slice(0, 2),
    })),
  };
}

function slimAuditForStorage(a: ClinicAuditReport): ClinicAuditReport {
  return {
    ...a,
    pages: a.pages.map((p) => ({
      ...p,
      full_review: slimReviewForStorage(p.full_review),
    })),
  };
}

async function readStore(): Promise<HistoryStoreData> {
  try {
    const raw = await fs.readFile(HISTORY_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<HistoryStoreData>;
    return {
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      audits: Array.isArray(parsed.audits) ? parsed.audits : [],
    };
  } catch {
    return { reviews: [], audits: [] };
  }
}

async function atomicWriteStore(data: HistoryStoreData): Promise<void> {
  await fs.mkdir(path.dirname(HISTORY_PATH), { recursive: true });
  const tmpPath = `${HISTORY_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  await fs.rename(tmpPath, HISTORY_PATH);
}

export async function getHistory(): Promise<HistoryStoreData> {
  return readStore();
}

export async function saveReviewRecord(record: ReviewResult): Promise<void> {
  await enqueueWrite(async () => {
    const store = await readStore();
    store.reviews = [slimReviewForStorage(record), ...store.reviews].slice(0, MAX_RECORDS);
    await atomicWriteStore(store);
  });
}

export async function saveAuditRecord(record: ClinicAuditReport): Promise<void> {
  await enqueueWrite(async () => {
    const store = await readStore();
    store.audits = [slimAuditForStorage(record), ...store.audits].slice(0, MAX_RECORDS);
    await atomicWriteStore(store);
  });
}

export async function clearHistory(): Promise<void> {
  await enqueueWrite(async () => {
    await atomicWriteStore({ reviews: [], audits: [] });
  });
}
