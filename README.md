# DentGuard TW（台灣醫療與食藥粧廣告合規預審平台）

> 線上展示：https://dent-law-check.pages.dev  
> 套件名稱：`dental-ad-compliance-ai`（`v0.1.0`）

## 1. 專案簡介

本專案為台灣醫療、牙醫、醫材、保健食品與化粧品廣告的**上架前風險預審與官網排雷系統**，解決診所與行銷人員因誤用促銷招攬、誇大療效、仿單越界或非醫師越界操作用語而觸犯行政罰鍰（《醫療法》、《食安法》、《醫材管理法》、《化粧品衛生安全管理法》、《再生醫療法》）或刑事責任（《醫師法》第 28 條）的問題。

核心技術特色包含：
- **四層模組化法規包架構（`data/packs/*`）**：以法域隔離之靜態 JSON 法規包為單一真相，支援透過 `enabled_packs` 控制租戶套用範圍，並於審查結果回傳 `applied_packs`（`pack_id@version`）稽核軌跡。
- **零幻覺混合審查管線**：結合確定性規則引擎快篩、Closed-World `ref_id` 白名單引文注入、Gemini 多模態視覺／語意審查與**四道確定性後置護欄**（① 引文白名單校驗、② 規則底線強制保護、③ 修改指引二次紅線快篩、④ 原文逐字引用錨定）。
- **零外部資料庫部署（Zero-D1）**：所有法規、規則、判例與 TFDA 仿單於建置期靜態打包，可在本地 Next.js 或 Cloudflare Pages Functions（`nodejs_compat`）直接運行。

---

## 2. 系統需求與安裝步驟

### 前置條件
- **Node.js**：建議使用 Node.js 20+ / 22 LTS（專案採用 Next.js `^15.3.2` 與 `@types/node ^22.15.0`）
- **npm**（隨 Node.js 附帶，專案含 `package-lock.json`）
- **Cloudflare 帳號與 Wrangler 登入**（僅部署至 Cloudflare Pages 時需要）

### 安裝依賴

```bash
npm install
```

### 環境變數設定

複製 `.env.example` 為 `.env.local`，並依需求填入設定值：

| 變數名稱 | 必填 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | 否 | 空值 | Gemini API 金鑰。未設定時系統仍可以「本地規則引擎預覽模式」正常運行；設定後啟用深層語意審查與圖卡多模態視覺展開 |
| `GEMINI_FLASH_MODEL` | 否 | `gemini-2.5-flash` | 覆寫 Gemini Flash 模型名稱 |
| `GEMINI_PRO_MODEL` | 否 | `gemini-2.5-pro` | 覆寫 Gemini Pro 模型名稱 |
| `ADMIN_API_TOKEN` | 正式環境必填 | 空值 | 保護寫入型管理端點（`POST /api/etl/precedent` 寫入判例卡、`DELETE /api/history` 清空紀錄）；正式環境（`NODE_ENV=production` 或 Cloudflare Pages）未設定一律回傳 `403` 封鎖 |
| `TRUSTED_PROXY_HOPS` | 否 | `0` | 自託管 Node.js / Docker 前方反向代理層數；預設 `0` 不信任客戶端自帶之 `X-Forwarded-For`，避免偽造 IP 繞過速率限制 |
| `ALLOWED_CORS_ORIGINS` | 否 | 空值（僅同源） | 明確允許跨網域呼叫之精確 Origin 白名單（逗號分隔，嚴禁 `*` 與任意 Origin 反射） |
| `CF_PAGES_BUILD` | 僅建置腳本使用 | 未設定 | 設為 `1` 時切換 `next.config.ts` 為 `output: "export"` 靜態匯出模式（由 `scripts/build-cf-pages.mjs` 自動注入） |
| `DOCKER_BUILD` | 僅 Docker 建置使用 | 未設定 | 設為 `1` 時切換 `next.config.ts` 為 `output: "standalone"` 最小獨立執行產物（由 `Dockerfile` 自動注入） |
| `HISTORY_FILE_PATH` | 否 | `data/audit-history.json` | 覆寫本地審查歷史檔案路徑（Docker `read_only` 模式預設改寫至 `/tmp/audit-history.json`） |
| `BASE_URL` | 否 | `http://127.0.0.1:3190` | 執行 `scripts/run-regression-tests.mjs` 時可指定外部已啟動之伺服器位址 |

---

## 3. 快速開始 (Quick Start)

### 啟動本地開發伺服器

```bash
npm run dev
```

啟動後瀏覽器開啟 `http://localhost:3000`。

### API 快速呼叫範例

**1. 查詢可用法規包與預設套餐（`GET /api/packs`）**

```bash
curl http://localhost:3000/api/packs
```

**2. 單篇文案合規預審（`POST /api/review`，指定租戶法規包 `enabled_packs`）**

```bash
curl -X POST http://localhost:3000/api/review \
  -H "Content-Type: application/json" \
  -d '{
    "text": "超值葉黃素限時團購，買三盒現省 1,200 元！日常營養補給、健康維持。",
    "publisher_role": "clinic_official",
    "publish_channel": "social_organic",
    "city_strictness": "taipei_strict",
    "enabled_packs": ["tw-food-supplement", "tw-cosmetic-skincare"]
  }'
```

### Docker 安全自託管部署（Multi-Stage + Non-Root）

若需於私有雲或自建主機以 Docker 部署，專案已提供強化安全版 `Dockerfile`、`.dockerignore` 與 `docker-compose.yml`（三階段 Multi-Stage Build、非 root 帳號 `nextjs (1001:1001)`、`read_only` 根檔案系統、`cap_drop: [ALL]`、`no-new-privileges:true`、不掛載主機磁碟 Volume）：

```bash
# 先於執行環境設定 ADMIN_API_TOKEN（必要）與 GEMINI_API_KEY（選填）
docker compose up -d --build
```

### 常用指令一覽（`package.json`）

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 啟動本地 Next.js 開發伺服器 |
| `npm run typecheck` | 執行 TypeScript 型別檢查（`tsc --noEmit`） |
| `npm run lint` | 執行 Next.js ESLint 檢查 |
| `npm run build` | 建置本地 Next.js（含 `src/app/api/*` 路由） |
| `npm run test:regression` | 執行靜態完整性 Gate 與 46 題確定性回歸評測（產出 `data/eval-report.json`；加 `--live` 可測線上 Gemini AI） |
| `npm run sync:tfda` | 從政府資料開放平臺（食藥署醫材資料集 68）同步 TFDA 許可證至 `data/packs/tw-medical-device/` |
| `npm run sync:moj` | 掃描各包 `regulations.json` 之官方 `PCode`，核對全國法規資料庫（`law.moj.gov.tw`）修法日期與條文 Hash |
| `npm run sync:fda-violations` | 分包同步食藥署違規廣告資料集（InfoId 22 食品 / 157 醫材 / 158 化粧品）至各自 Law Pack |
| `npm run sync:all` | 依序執行 `sync:moj`、`sync:fda-violations` 與 `sync:tfda` 官方資料同步總排程 |
| `npm run build:cf` | 執行 `scripts/build-cf-pages.mjs` 產生 Cloudflare Pages 靜態輸出 `out/`（並自動還原本地 `.next`） |
| `npm run deploy:cf` | 建置 `out/` 並部署至 Cloudflare Pages 專案 `dent-law-check` |

---

## 4. 專案結構說明

```text
.
├── data/
│   ├── packs/                    # 模組化法規包（單一真相來源）
│   │   ├── tw-medical-dental/    # 醫療法、醫師法、牙體技術師法、再生醫療法、網際網路辦法
│   │   ├── tw-medical-device/    # 醫材管理法、33 筆 TFDA 牙科/醫美仿單與開放資料同步快取
│   │   ├── tw-food-supplement/   # 食安法與 2026 食藥署食品廣告輔導指引
│   │   ├── tw-cosmetic-skincare/ # 化粧品衛生安全管理法
│   │   └── shared/               # 跨包共用之 12 筆官方查證網址
│   ├── regression-cases.json     # 46 筆黃金測試題庫（含反誤判、隔離、刑事紅線、Prompt Injection）
│   ├── eval-report.json          # 自動化評測結果報表
│   └── audit-history.json        # 本地開發模式審查歷史紀錄
├── src/
│   ├── types/compliance.ts       # 全系統 TypeScript 型別與 Zod Schema 契約
│   ├── lib/                      # 通用合規引擎（pack-registry、domain-router、rule-engine、
│   │                             # gemini-reviewer、guardrails、website-auditor、api-handlers 等）
│   └── app/
│       ├── api/                  # Next.js 本地開發用薄路由（委託 src/lib/api-handlers.ts）
│       └── components/           # 前端操作面板與報告 UI（單篇審查、官網體檢、知識庫、ETL、歷史）
├── functions/api/                # Cloudflare Pages Functions Edge 薄路由（嚴格零 node:fs、零 D1）
├── scripts/                      # 回歸評測 CI、CF 靜態打包與官方開放資料同步腳本
└── .agents/skills/               # 5 關卡法規開發與獨立紅隊驗證工作流規範
```

---

## 5. 常見問題與注意事項

1. **未設定 `GEMINI_API_KEY` 時的行為**：系統會自動以確定性規則引擎模式（`local_rule_fallback`）運作，仍可執行紅線快篩、TFDA 仿單比對與官網排雷；但圖卡多模態視覺 OCR 與深層語意分析須設定 `GEMINI_API_KEY` 才會啟用。
2. **嚴格區分前端／Edge 與本地磁碟模組**：
   - `functions/api/*`、`src/lib/api-handlers.ts`、`src/lib/pack-registry.ts` 禁止引用 `node:fs`、`local-disk-kb.ts` 或 `history-store.ts`（由 `npm run test:regression` 的靜態完整性 Gate 強制把關）。
   - 前端元件請僅引用輕量 `src/lib/pack-presets.ts`，切勿在 `"use client"` 檔案中匯入 `src/lib/pack-registry.ts`，以免將整份靜態知識庫 JSON 打包進瀏覽器 Bundle。
3. **Cloudflare Pages 免費方案與全站抽檢**：為避免超過單次 Worker CPU 時間與子請求上限，前端「全抽檢（上限 25 頁）」採每批 2 頁分批呼叫 `/api/audit-url`，再由 `src/lib/clinic-audit-merger.ts` 跨批次去重合併。
4. **Windows PowerShell 5.1 部署注意**：`package.json` 中的 `deploy:cf` 使用 `&&` 串接指令，在 Windows PowerShell 5.1 直接執行單行指令時建議分開執行 `npm run build:cf` 後再執行 `npx wrangler pages deploy out --project-name=dent-law-check --branch=main`（或透過 `npm run deploy:cf` 由 npm 內建 shell 呼叫）。
5. **規劃中法規包（`coming_soon`）不可傳入審查 API**：`tw-realestate-finance`、`tw-travel-hospitality`、`tw-fnb-chain` 目前僅於目錄展示（0 條規則），若傳入 `enabled_packs` 會被 Zod `LawPackIdSchema` 回傳 HTTP `400` 拒收。
6. **基本資安防禦（Prompt Injection / SQLi / CSRF / XSS / CORS / IP 限流 / 鑑權 / Docker）**：
   - **Prompt Injection**：`src/lib/security-guards.ts` 內建不可信文字零寬度／Bidi 控制字元淨化、直接與間接 Prompt Injection 偵測（隨機 Nonce XML 資料邊界＋官網隱藏 DOM 剝除，命中注入時強制鎖定確定性紅線並轉人工覆核）。
   - **SQLi 與路徑穿越**：全 API 端點針對 Query 參數與結構化識別欄位執行 SQL Injection 攔截（HTTP `400`，不誤殺合法英文文案）；搭配零 D1 架構與 CI 靜態掃描（禁止未參數化 SQL / `ORDER BY` 拼接、ORM raw query、`eval`、`dangerouslySetInnerHTML` 與路徑穿越）。
   - **XSS、CSRF、CORS、鑑權與限流**：前端所有動態外部連結強制經 `toSafeExternalHref` 僅放行 `http:`/`https:`；JSON POST 端點嚴格要求 `Content-Type: application/json`（拒收 `text/plain` 回 `415`）並驗證同源／白名單 `Origin`（跨站回 `403`）；正式環境管理端點採 Fail-Closed 鑑權；限流 IP 於 Cloudflare 僅信任 `cf-connecting-ip`，自託管預設不信任可偽造之 `X-Forwarded-For`。
7. **法律責任邊界**：本系統定位為「上架前合規風險預篩與修改方向指引」，刻意不提供「一鍵複製可發布廣告文案」按鈕，審查結果亦不構成正式法律意見；遇刑事紅線（如 `UNLICENSED_MEDICAL_PRACTICE`）或查無注入法源之灰區案件會自動標記 `needs_human_legal_review: true`。
8. **授權條款**：本專案採用 [MIT License](./LICENSE) 開源授權。

---

## 6. 開發歷程與架構分工

本專案以單一整理後之乾淨發行提交（squashed release commit）公開，實際工程迭代歷經以下五個階段：

1. **法規語料結構化與確定性規則引擎**：建置台灣《醫療法》、《醫師法》、《醫材管理法》、《食安法》、《化粧品衛生安全管理法》與《再生醫療法》原子化條文、否定句防誤判與雙語／諧音規則庫（`src/lib/rule-engine.ts`、`src/lib/domain-router.ts`）。
2. **Closed-World 零幻覺與四道後置護欄**：實作 `ref_id` 白名單引文注入、確定性紅線底線鎖定、修改指引二次快篩與逐字引用錨定（`src/lib/guardrails.ts`、`src/lib/gemini-reviewer.ts`），並以 46 題黃金測試集驗證 0% 引文幻覺率與 0% 嚴重漏抓率。
3. **四層模組化法規包與官方資料同步**：將單一知識庫拆分為獨立 Law Packs（`data/packs/*`），建立全國法規資料庫（MOJ）修法異動監測與食藥署 Open Data 同步腳本（`scripts/sync/*`）。
4. **應用安全與雙運行環境（Next.js + Cloudflare Pages Edge / Docker）**：實作 Prompt Injection 隔離、SQLi／SSRF／CSRF／XSS 防護、全站 CSP 安全標頭（`public/_headers`）與非 root Multi-Stage Docker 部署。
5. **UI/UX 系統化重構與 RWD 驗收**：導入兩層 OKLCH 語意色階（WCAG AA ≥ 4.5:1）、全站 ≥ 44px 觸控熱區、鍵盤無障礙分頁與護眼字體三段縮放（`DESIGN_SYSTEM.md`），部署至 Cloudflare Pages 並完成跨視窗實機驗證。
