# DESIGN_SYSTEM.md — DentGuard TW 介面設計與前端工程規範

> **版本定位**：吸收 Impeccable 171 條前端 UI/UX 設計規範與 67 項反模式檢核，針對台灣 45–65 歲診所院長、醫療法律顧問與行銷窗口客製化的 **Clinical Legal Workbench（臨床法務精準工作台）** 設計系統。
> **搭配文件**：產品受眾、2026 法規脈絡與責任紅線請見 [PRODUCT.md](./PRODUCT.md)（`SYS-01`）。
> **技術基準**：Next.js App Router + Tailwind CSS v4 + Lucide React，全域 Token 與排版規則定義於 [globals.css](./src/app/globals.css) 與 [layout.tsx](./src/app/layout.tsx)。

---

## 一、視覺個性與核心設計原則

DentGuard TW 的介面氣質應像一份**由醫療律師與資深臨床顧問共同簽署的風險鑑定書**：冷靜、清晰、高對比、資訊結構一眼可辨，絕不使用花俏漸層或電商促銷感視覺。

1. **護眼大字優先（Senior-Friendly Readability）**：預設即對老花眼友善，嚴禁 10px／11px 極小字；全站以 `rem` 階層搭配頁首「標準 16px／大字 18px／特大 20px」縮放切換，不跑版。
2. **醫療青微染 OKLCH 中性色（`COL-05`、`COL-06`、`COL-14`）**：大面積畫布與卡片不使用刺眼的純白 `#ffffff` 與死板中性灰，一律使用向品牌醫療青（色相 `182–195`）微染的低彩度中性階。
3. **單層輪廓與空間層級（`LAY-08`、`LAY-23`）**：捨棄三層套框與「細邊框＋大陰影」重複修飾；一律以「**1px 細邊框＋表面色階差＋水平分隔線與留白**」建立層級。
4. **反 AI 套路紀律（`TYP-19`、`TYP-20`）**：禁止在主標題上方堆疊圓角裝飾藥丸徽章，禁止將小圖示塞進圓框堆疊於標題上方。
5. **手機優先 RWD 與 PDF 所見即所得（`RSP-01`、`A11Y-04`）**：支援 360px 手機、768px 平板與 1280px+ 桌機無水平溢位，並內建無障礙焦點環、跳轉導覽與 `@media print` 完整報告列印。

---

## 二、兩層 OKLCH 色彩與語意 Token 系統（`COL-01`～`COL-17`、`SYS-03`）

所有元件優先使用 [globals.css](./src/app/globals.css) 中定義的語意變數（`--surface`、`--ink` 等），**禁止在元件層直接以半透明疊底（如 `bg-red-50/40`）拼湊語意底色**（`COL-12`）。

### 1. 畫布、表面與文字階（醫療青微染中性色）

| 語意 Token | OKLCH 值 | 用途與對比要求 |
| :--- | :--- | :--- |
| `--surface` | `oklch(0.978 0.005 190)` | 頁面主畫布底色（取代刺眼純白／死灰，`COL-05`/`COL-06`） |
| `--surface-raised` | `oklch(0.996 0.002 190)` | 主要工作區與報告容器底色（柔和臨床紙白） |
| `--surface-subtle` | `oklch(0.955 0.007 190)` | 內嵌引用區、篩選列、次級資訊條底色 |
| `--ink` | `oklch(0.21 0.015 215)` | 主內文與標題（對比度 > 12:1，遠超 WCAG AAA） |
| `--ink-2` | `oklch(0.36 0.014 215)` | 次要說明、標籤、內文副標（對比度 > 7:1） |
| `--ink-muted` | `oklch(0.45 0.012 215)` | 時間戳、輔助註記、輸入框 `placeholder`（對比度 ≥ 4.8:1，滿足 `COL-01`） |
| `--rule` | `oklch(0.875 0.01 195)` | 1px 卡片外框與水平分隔線 |
| `--rule-strong` | `oklch(0.64 0.014 195)` | 表單輸入框與次要按鈕邊框（在卡片與淺底上皆達 ≥ 3:1 非文字對比，`COL-01`） |

### 2. 品牌主色與法規語意燈號（實色語意階，非半透明疊色）

| 語意角色 | 實心主色／徽章 | 實色淺底 Token | 邊框 Token | 深色文字 Token | 使用場景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **品牌主色（醫療青）** | `--accent` (`oklch(0.44 0.092 182)`) | `--accent-soft` | `--accent-rule` | `--accent-ink` | 主要 CTA、作用中頁籤、合規指引 |
| **紅燈（高危禁發）** | `--danger` (`oklch(0.48 0.18 24)`) | `--danger-soft` | `--danger-rule` | `--danger-ink` | 明確違規、促銷招攬、再生醫療紅線 |
| **黃燈（灰區提醒）** | `--warning` (`oklch(0.47 0.13 58)`) | `--warning-soft` | `--warning-rule` | `--warning-ink` | 臺北市嚴格灰區、需人工確認（對比 ≥ 4.9:1） |
| **綠燈（合規／已核實）** | `--success` (`oklch(0.44 0.125 158)`) | `--success-soft` | `--success-rule` | `--success-ink` | 低風險、官方白名單引文、有效 TFDA 許可證 |
| **撤銷邊界（防禦藍）** | `--info` (`oklch(0.44 0.11 238)`) | `--info-soft` | `--info-rule` | `--info-ink` | 原處分撤銷判例卡、合法舉證邊界 |
| **律師覆核（警戒紫）** | `--review` (`oklch(0.44 0.13 300)`) | `--review-soft` | `--review-rule` | `--review-ink` | 建議升級人工／律師複核強制提示 |
| **深色中性（標籤／暗底）** | `--neutral-strong` (`oklch(0.24 0.016 215)`) | `--surface-subtle` | `--rule-strong` | `--on-accent` | 法域標籤、方案選中態、最高風險暴露暗卡 |

> **色彩配對鐵律（`COL-01`、`COL-03`、`SYS-03`）**：實心徽章一律配 `--on-accent`（`oklch(0.992 0.002 190)`），確保全站對比皆達 WCAG AA ≥ 4.5:1（含黃燈改採深琥珀赭 `--warning`，淘汰僅 3.19:1 的 `bg-amber-600`）；禁止在元件層直接硬編碼 `bg-red-700`、`bg-amber-600`、`bg-slate-900` 或 `text-white`。

---

## 三、排版階層、行寬與長輩縮放尺規（`TYP-01`～`TYP-20`）

### 1. 根字體三段縮放（`html[data-font-scale]`）
儲存於 `localStorage`（鍵名：`dentguard_font_scale`），所有元件嚴禁以固定 `px` 覆蓋字級：

| 模式 | `data-font-scale` | `html` 根字級 | `text-base` 實際大小 | `text-sm` 實際大小 |
| :--- | :--- | :--- | :--- | :--- |
| **標準（預設）** | `normal` | `16px` | `16px` | `14px` |
| **大字** | `large` | `18px` | `18px` | `15.75px` |
| **特大（長輩護眼）** | `xlarge` | `20px` | `20px` | `17.5px` |

### 2. 全域排版微調（已內建於 `globals.css`）
* **斷行平衡（`TYP-12`）**：`h1, h2, h3, h4 { text-wrap: balance; }`；`p, li { text-wrap: pretty; }`，避免標題或段落末尾出現單字孤行。
* **等寬數字（`TYP-15`）**：所有風險分數、罰鍰金額、紅黃燈件數、抽檢頁數、稽核編號與日期一律套用 `tabular-nums`，確保直向對齊不跳動。
* **舒適行寬（`TYP-01`）**：長段解釋文字、摘要與表單說明套用 `.prose-measure`（`max-width: 44em`，對應繁中約 38–44 字最佳閱讀寬度）。

### 3. 各階層強制字級表

| UI 元素 | 強制 Class | 禁止用法 |
| :--- | :--- | :--- |
| 網站主標題（H1） | `text-lg sm:text-xl font-extrabold tracking-tight` | 不可小於 `text-lg` |
| 區塊／報告封面標題（H2 / H3） | `text-lg sm:text-xl` 或 `text-xl sm:text-2xl font-bold` | 不可用 `text-sm` / `text-base` |
| 卡片子標題（H4 / H5） | `text-base sm:text-lg font-bold` | 不可用 `text-xs` |
| 內文、風險解析、操作指引 | `text-sm sm:text-base leading-relaxed` | **嚴禁 `text-xs` 當長段落內文** |
| 原文引用框／高亮檢視 | `text-base leading-8` | 不可小於 `text-base` |
| `<input>` / `<select>` / `<textarea>` | `text-base min-h-[46px]`（16px 防 iOS 自動縮放） | **嚴禁 `text-xs` / `text-sm` 輸入框** |
| 標籤與狀態徽章 | `text-xs sm:text-sm font-bold` | **嚴禁 `text-[10px]` / `text-[11px]`** |

---

## 四、RWD 響應式、Z-Index 與無障礙規範（`LAY-*`、`RSP-*`、`INT-*`、`A11Y-*`、`MOT-*`）

### 1. 響應式斷點鐵律
* **手機（`< 640px`）**：主容器 `px-3 py-5`、卡片 `p-4`；格線**一律單欄 `grid-cols-1`**；主要行動按鈕滿版 `w-full`。
* **平板（`640px–1023px`）**：最多 **2 欄**（`sm:grid-cols-2` / `md:grid-cols-2`），絕不在 `sm:` 塞 4–5 欄。
* **桌機（`≥ 1024px`）**：主內容最大寬度 `max-w-6xl mx-auto`；3–5 欄格線一律從 `lg:` 起算。
* **防破版**：長網址、許可證號與 `audit_id` 必加 `break-all` 或 `break-words`，彈性容器子項必加 `min-w-0`。

### 2. 語意 Z-Index 階層（`LAY-13`）
定義於 `globals.css`：`--z-sticky: 20`、`--z-dropdown: 30`、`--z-modal-backdrop: 40`、`--z-modal: 50`、`--z-toast: 60`、`--z-skip: 100`。禁止寫 `z-[9999]`。

### 3. 無障礙與動態原則（`A11Y-03`、`A11Y-04`、`INT-03`、`MOT-03`、`MOT-06`）
* **跳轉導覽（`A11Y-04`）**：`layout.tsx` 頂部內建 `.skip-link`（鍵盤 `Tab` 立即顯示），直接跳至 `<main id="content" tabIndex={-1}>`。
* **鍵盤焦點環（`INT-03`）**：全域套用 `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`，絕不可使用無替代方案的 `outline-none`。
* **動態狀態播報與鍵盤導覽（`A11Y-03`、`INT-12`）**：錯誤訊息加 `role="alert"`；完成通知與切換回饋加 `aria-live="polite"`；主分頁導覽列採標準 `role="tablist"`／`role="tab"`／`aria-selected` 並支援左右箭頭與 `Home`／`End` 鍵盤切換；知識庫支援 `/` 鍵快速聚焦搜尋列；非同步列表載入優先使用 `.skeleton-block` 骨架屏（`INT-09`）。
* **觸控熱區與安全邊距（`RSP-03`、`RSP-07`）**：所有互動按鈕、字體切換、法規包開關與移除鈕最小高度一律 `≥ 44px`（主 CTA `48px`）；容器水平內距透過 `.safe-px` 支援瀏海與摺疊螢幕 `env(safe-area-inset-*)`；僅固定單排頁籤列，避免手機／特大字模式佔據視窗高度（`LAY-18`、`RSP-09`）。
* **克制動態與表單驗證（`MOT-03`、`MOT-06`、`INT-06`）**：使用指數 ease-out（`cubic-bezier(0.25, 1, 0.5, 1)`，150–220ms），僅在 `prefers-reduced-motion: no-preference` 啟用平滑捲動；表單欄位失焦即時驗證並綁定 `aria-invalid`／`aria-describedby`。

---

## 五、UX 微文案與破壞性操作規範（`UXW-01`、`UXW-03`、`UXW-10`）

1. **按鈕必用「動詞＋受詞」（`UXW-01`）**：寫「複製破冰訊息」、「列印或另存 PDF」、「開始全站排雷體檢」，**禁止只寫「複製」、「送出」、「確定」**。
2. **禁止使用瀏覽器原生 `confirm()` / `alert()`（`UXW-03`、`UXW-10`）**：清空紀錄等不可逆操作，一律使用頁面內嵌的明確二次確認列，按鈕直接寫明受詞（如「確認清空全部紀錄」與「取消」）。

---

## 六、絕對禁止的反模式清單（Anti-Pattern Redlines，源自附錄 B）

開發任何新頁面或元件前，務必避開以下高頻 AI 感反模式：

* **禁止 `TYP-19`（標題上方裝飾藥丸）**：不要在 `<h2>` / `<h3>` 上方放一顆圓角膠囊標籤；改用簡潔純文字眉標或與標題同行並列。
* **禁止 `TYP-20`（圓框圖示堆在標題上）**：不要把小圖示裝在灰色圓圈裡置中堆在標題上方；改為與標題行內對齊的左對齊版面。
* **禁止 `LAY-08`（三層以上巢狀卡片）**：不要在「有框卡片」裡再塞「有框卡片」裡又塞「有框引文」；內層改用 `border-t` 分隔線、左側 3px 語意色條或無框底色區塊。
* **禁止 `LAY-23`（細邊框＋陰影並用）**：靜態卡片已使用 `border border-[var(--rule)]` 時，**不要再加 `shadow-sm`**。
* **禁止 `COL-06` / `COL-12`**：不要在畫布與大卡片混用純 `#ffffff` 與半透明 `bg-*-50/40`；統一使用實色 OKLCH 語意 Token。
* **禁止 `COL-01` 低對比殘留**：全站不可出現 `text-slate-400`、`text-[10px]`、`text-[11px]` 或未調高對比的淡色 `placeholder`。

---

## 七、標準元件樣式範本（可直接複製套用）

### 1. 標準容器卡片（無重複陰影，`LAY-23`）
```tsx
<section className="surface-card rounded-2xl p-4 sm:p-6 space-y-5">
  {/* 內容 */}
</section>
```

### 2. 分段式清單／明細容器（無巢狀套框，`LAY-08`）
```tsx
<section className="surface-card rounded-2xl overflow-hidden">
  <div className="px-4 sm:px-6 py-4 border-b border-[var(--rule)]">
    <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">區塊標題</h3>
  </div>
  <div className="divide-y divide-[var(--rule)]">
    <article className="p-4 sm:p-6 border-l-4 border-l-[var(--danger)]">
      {/* 單筆明細，內嵌引用改用左色條 blockquote，不套新圓角框 */}
    </article>
  </div>
</section>
```

### 3. 主要行動按鈕（Primary CTA）
```tsx
<button
  type="button"
  className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-base font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer min-h-[48px]"
>
  執行動作（動詞＋受詞）
</button>
```

### 4. 標準表單控制項（高對比邊框與 Placeholder，`COL-01`）
```tsx
<label htmlFor="field-id" className="block text-sm font-semibold text-[var(--ink)] mb-1.5">
  欄位名稱
</label>
<input
  id="field-id"
  type="text"
  className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
/>
```

---

## 八、新頁面／改版上線前 19 項驗收清單（對齊附錄 C）

每次新增功能頁或大幅改版，合併前逐項打勾：

1. [ ] 全頁確認 **0 個** `text-[10px]`、`text-[11px]`、`text-slate-400` 殘留。
2. [ ] 所有靜態卡片僅採 1px 細邊框＋表面色差，未同時疊加 `shadow-sm`（`LAY-23`）。
3. [ ] 無三層以上巢狀圓角框，內層資訊以分隔線、留白或左色條區隔（`LAY-08`）。
4. [ ] 無標題上方裝飾膠囊徽章（`TYP-19`）與標題上方堆疊圓框圖示（`TYP-20`）。
5. [ ] 所有色彩皆使用實色 OKLCH 語意 Token，無半透明 `bg-*-50/40` 疊底（`COL-12`）。
6. [ ] 文字與背景對比達 ≥ 4.5:1，含輸入框 `placeholder` 與淺底語意字色（`COL-01`、`COL-03`）。
7. [ ] 所有 `<input>`、`<select>`、`<textarea>` 皆為 `text-base`（16px）且 `min-h-[46px]`。
8. [ ] 所有互動按鈕、開關與篩選鈕最小高度一律 `≥ 44px`（主按鈕 `48px` 且手機滿版 `w-full sm:w-auto`，`RSP-03`）。
9. [ ] 所有分數、件數、頁數、金額、日期與案號皆加 `tabular-nums`（`TYP-15`）。
10. [ ] 長段落與說明文字加上 `.prose-measure` 控制閱讀行寬（`TYP-01`）。
11. [ ] 頁首鍵盤 `Tab` 可喚出「跳到主要內容」連結，且全站具清晰 `:focus-visible` 外框（`A11Y-04`、`INT-03`）。
12. [ ] 錯誤區具 `role="alert"`、狀態通知具 `aria-live="polite"`、切換與收合鈕具 `aria-pressed`／`aria-expanded`（`A11Y-03`）。
13. [ ] 所有按鈕採「動詞＋受詞」明確命名，無原生 `confirm()`／`alert()`（`UXW-01`、`UXW-03`）。
14. [ ] 在 **375px 手機**、**768px 平板**、**1280px 桌機** 皆無水平捲軸溢位（`RSP-01`）。
15. [ ] 在頁首切換至 **「特大（20px）」字體模式** 下，無文字重疊、截斷或按鈕跑版。
16. [ ] 長 URL、TFDA 許可證字號與稽核編號皆有 `break-all`／`break-words` 與 `min-w-0`。
17. [ ] `@media (prefers-reduced-motion: reduce)` 下無刺眼或無止盡動畫（`MOT-06`）。
18. [ ] 報告頁具備 `.no-print`、`.print-break-avoid`、`.print-expand-all`，PDF 列印換頁與色彩正常。
19. [ ] 通過 `npm run typecheck`、`npm run build` 與 `npm run test:regression`（7 項商轉門檻 100% 通過）。
