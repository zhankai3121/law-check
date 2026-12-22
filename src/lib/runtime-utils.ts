/**
 * Cross-runtime helpers shared by Node.js (Next.js local dev) and Cloudflare Pages Functions.
 */

type RuntimeEnvMap = Record<string, string | undefined>;

const GLOBAL_ENV_KEY = "__DENTGUARD_CF_ENV__";
const GLOBAL_CF_FLAG = "__DENTGUARD_IS_CF_PAGES__";

export function setCloudflareRuntimeEnv(env: Record<string, unknown> | undefined): void {
  const g = globalThis as Record<string, unknown>;
  g[GLOBAL_CF_FLAG] = true;
  if (!env) return;
  const mapped: RuntimeEnvMap = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") {
      mapped[k] = v;
    }
  }
  g[GLOBAL_ENV_KEY] = mapped;
}

export function isCloudflareRuntime(): boolean {
  const g = globalThis as Record<string, unknown>;
  if (g[GLOBAL_CF_FLAG] === true) return true;
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return true;
  }
  return false;
}

export function getRuntimeEnv(key: string): string | undefined {
  const g = globalThis as Record<string, unknown>;
  const cfEnv = g[GLOBAL_ENV_KEY] as RuntimeEnvMap | undefined;
  if (cfEnv && typeof cfEnv[key] === "string" && cfEnv[key]!.trim().length > 0) {
    return cfEnv[key];
  }
  if (typeof process !== "undefined" && process.env && typeof process.env[key] === "string") {
    return process.env[key];
  }
  return undefined;
}

export function randomHex(byteLength = 4): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
