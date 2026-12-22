---
name: law-compliance-workflow
description: >-
  Lightweight 5-gate workflow for adding or updating Taiwan medical, dental,
  medical-device, food, or cosmetic compliance laws, modular Law Packs,
  deterministic rules, precedent cards, prompts, guardrails, or deploying DentGuard TW.
  Use whenever modifying data/packs/*, src/lib/{pack-registry,rule-engine,guardrails,gemini-reviewer,domain-router,api-handlers,precedent-etl,website-auditor}.ts,
  or deploying to Cloudflare Pages to guarantee zero hallucination, strict legal
  accuracy, clear liability boundaries, and independent verification before deploy.
---

# DentGuard TW 輕量 5 關卡法規整合與驗證 Workflow

本專案核心紅線：**嚴格遵守台灣現行法規、零法源幻覺、零不必要法律責任（只做風險定位與修改方向，絕不提供可直接套用之一鍵複製定稿）**。
凡涉及法條增修、規則調整、判例卡入庫、Prompt／Guardrails 改動或正式部署，皆須依序通過以下 5 道關卡。

---

## 關卡 1｜外部真源先核實（Ground-Truth First）

1. **禁止憑記憶入庫**：任何標記為 `verified_official` 的法條項款、`PCode`、衛福部／食藥署發文字號、TFDA 許可證字號或訴願案號，必須先查核官方原始來源（`law.moj.gov.tw`、衛福部／食藥署公告、司法院或地方訴願系統）並確認未廢止。未核實者一律維持草稿，嚴禁進入線上白名單。
2. **「一字之差」法學文義檢查**：
   - `應`（強制）≠ `得`（裁量，例如《醫師法》第 28 條為「**得**併科」）。
   - `以上／以下／以內`（含本數）≠ `未滿／超過／逾`（不含本數）。
   - `及／與／並`（AND）≠ `或`（OR）；`視為`（不可推翻）≠ `推定`（可舉反證）。
   - `撤銷`（溯及自始違法）≠ `廢止`（向後失效，如開業執照廢止）。
   - **行政罰一律稱「處罰鍰」**（《醫療法》、《食安法》、《醫材法》、《化粧品法》、《再生醫療法》、《牙體技術師法》第 31 條）；**唯獨刑罰稱「科／併科罰金」**（如《醫師法》第 28 條密醫罪）。
   - 逐字檢查法條「**但書**」（「但……」開頭之例外規定），不得漏引核心禁令條文或誤植罰則條次。

---

## 關卡 2｜先寫對照句，再寫規則與防呆（Hard-Negative First）

1. **對照案例先行**：每新增或調整 1 條規則，先同步撰寫並加入 `data/regression-cases.json`：
   - 至少 2 種真實診所**合法易誤判句（Hard Negative）**（否定澄清、健保公費補助、合法跟診分工、口外技工製作、慣用語／一詞多義）。
   - 至少 2 種**惡意繞過句（Adversarial Bypass）**（長跨距、逗號斷句、複合動詞、中英夾雜或全英文）。
2. **規則 vs. LLM 職責邊界**：
   - 確定性規則引擎（`src/lib/rule-engine.ts`）專注**高確定性硬紅線**與結構化語法判斷；複雜語意與視覺對比照交由封閉世界 LLM（`src/lib/gemini-reviewer.ts`）＋四道防幻覺守門（`src/lib/guardrails.ts`）。
   - 避免「整段含良性詞即豁免」的打地鼠補丁；改採局部語法依存、法條作用域狀態機與單一真相陣列（`legal_citations`）。
3. **架構一致性與責任邊界**：
   - 共用 HTTP API 邏輯統一維護於 `src/lib/api-handlers.ts`，Next.js（`src/app/api/*`）與 Cloudflare Pages Functions（`functions/api/*`）僅留薄殼，嚴守零 D1、Edge 零 `node:fs` 洩漏。
   - 未通過白名單驗證之引文必須清空 `source_url`、前端不可點擊，並強制觸發 `needs_human_legal_review: true`。
   - 離線規則模式須明示「未啟用 AI 語意／視覺複審，綠燈亦不構成 100% 免罰保證」，且維持不提供一鍵複製定稿。

---

## 關卡 3｜獨立唯讀 Subagent 紅隊驗收（Independent Verification）

1. 段落實作完成且本地測試通過後，必須另開**獨立唯讀 Subagent**（`invoke_subagent`，角色設定為獨立稽核員，嚴格禁止修改專案檔案、不得預設主代理宣稱正確）。
2. 獨立稽核員必查 5 項並回報固定表格（**驗證項目｜驗證狀態 `PASS / WARN / FAIL`｜實測證據含檔名行號｜殘留風險**）：
   - **法源與用語精確度**：外部真源 `PCode`、條文與「罰金／罰鍰」混合句狀態機實測。
   - **對抗攻防實測**：除既有回歸集外，強制自創未見邊界探針（合法實務＋惡意繞過）測試是否過度擬合。
   - **跨模組與責任邊界**：Schema、System Prompt、離線 ETL、Guardrails、前端 UI 與無一鍵定稿檢查。
   - **直接指令驗證**：不先跑 `npm run build`，直接實跑 `npm run typecheck` 與 `npm run test:regression`，確認 Fail-Closed Gate 實質有效且建置隔離未破壞 `.next`。
   - **Cloudflare Pages 零 D1 與編譯**：實測 `wrangler pages functions build`（輸出至 scratch 目錄）確認 Exit 0、無本地磁碟模組洩漏、`wrangler.jsonc` 零 D1。

---

## 關卡 4｜3 輪熔斷＋第一性原理複盤（Circuit Breaker）

1. 第 1 輪獨立驗證若有 `FAIL` 或 `WARN`，依證據修正後進行第 2 輪獨立複驗。
2. **強制熔斷機制**：若第 2 輪複驗仍未全數 `PASS`，**進入第 3 輪前必須立即暫停**——禁止繼續微調 Regex 或局部打補丁，先用**第一性原理**釐清結構性根因（語法結構、狀態機、單一真相、規則 vs. LLM 邊界或 Fail-Closed 斷言），向使用者說明並取得確認後再收斂修正與最終複驗。

---

## 關卡 5｜全部驗過才部署（Verify-Before-Deploy）

1. **嚴禁在獨立驗證全數 `PASS` 前執行部署**。
2. 本地建置與測試順序（確認 `build:cf` 不破壞本地測試環境）：
   ```powershell
   npm run typecheck
   npm run build
   npm run build:cf
   npm run test:regression
   ```
   確認靜態完整性 Gate（法源 PCode、判例白名單、規則 Regex、零 D1、Edge 隔離）與全部回歸測試＋7 項 Release Gate 100% 通過。
3. 確認獨立 Subagent 簽核 **5 / 5 PASS（APPROVED / GO）** 後，方才執行部署：
   ```powershell
   npx wrangler pages deploy out --project-name=dent-law-check --branch=main
   ```
4. 部署完成後，對正式站 `https://dent-law-check.pages.dev` 執行 1 次線上冒煙驗證（確認 `/api/knowledge` 計數與 `runtime_mode`，並以 1 筆高危紅燈＋1 筆合法綠燈實測 `/api/review`）。
