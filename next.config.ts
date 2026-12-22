import type { NextConfig } from "next";

const isCfPagesBuild = process.env.CF_PAGES_BUILD === "1";
const isDockerBuild = process.env.DOCKER_BUILD === "1";

const SECURITY_HEADERS = [
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  ...(isCfPagesBuild
    ? {
        output: "export",
        // Cloudflare Pages 靜態匯出時略過 src/app/api/**/route.ts（由 functions/api/* 接手）
        // 全站頁面安全標頭由 public/_headers -> out/_headers 原生套用
        pageExtensions: ["tsx", "jsx"],
      }
    : {
        ...(isDockerBuild
          ? {
              // Docker Multi-Stage Build 僅輸出最小獨立執行檔，將原始碼與 devDependencies 留在建置階段
              output: "standalone",
            }
          : {}),
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: SECURITY_HEADERS,
            },
          ];
        },
      }),
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
