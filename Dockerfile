# syntax=docker/dockerfile:1
# DentGuard TW — 強化安全版 Multi-Stage + Non-Root Dockerfile
# 安全設計重點：
# 1. 三階段 Multi-Stage Build：原始碼、TypeScript 編譯器與 devDependencies 留在建置層，不進入正式映像。
# 2. 非 root 最小權限執行：建立系統群組/帳號 nodejs:nextjs (1001:1001)，CMD 前明確切換 USER nextjs。
# 3. 零密鑰寫入映像：.dockerignore 排除 .env*，所有 API Key 僅於執行期注入環境變數。

# ==========================================================
# Stage 1: 安裝相依套件（僅複製 lockfile 善用快取）
# ==========================================================
FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

# ==========================================================
# Stage 2: 建置 Next.js Standalone 最小產物
# ==========================================================
FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV DOCKER_BUILD=1
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json next.config.ts tsconfig.json postcss.config.mjs ./
COPY src ./src
COPY data/packs ./data/packs
RUN npm run build

# ==========================================================
# Stage 3: 最小化正式執行層（Non-Root User）
# ==========================================================
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV HISTORY_FILE_PATH=/tmp/audit-history.json

# 建立專用非 root 群組與使用者（禁止以預設 root 執行 Node.js 服務）
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 --ingroup nodejs nextjs

# 僅複製 standalone 執行產物與靜態資源（不含原始碼、scripts、wrangler 或 devDependencies）
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# 切換至非 root 帳號後才啟動服務
USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/packs').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
