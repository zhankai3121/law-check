"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  Sparkles,
  Upload,
  X,
  Loader2,
  FileText,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import {
  CHANNEL_LABELS,
  LAW_DOMAIN_SHORT,
  ROLE_LABELS,
  STRICTNESS_LABELS,
  type CityStrictness,
  type LawDomain,
  type LawPackId,
  type PublishChannel,
  type PublisherRole,
  type ReviewResult,
} from "@/types/compliance";
import { ReviewResultView } from "./ReviewResultView";

interface DentalSamplePreset {
  id: string;
  label: string;
  tag: string;
  role: PublisherRole;
  channel: PublishChannel;
  strictness: CityStrictness;
  clinicName: string;
  text: string;
  multimodalDescription?: string;
}

const DENTAL_PRESETS: DentalSamplePreset[] = [
  {
    id: "preset-benchmark-picosecond",
    label: "基準案例一：醫美皮秒雷射 IG＋輪播圖（醫療法＋醫材法）",
    tag: "雙法域基準測試",
    role: "clinic_official",
    channel: "social_organic",
    strictness: "taipei_strict",
    clinicName: "範例醫美診所",
    text: `母親節限定！全台北第一台「蜂巢超皮秒」買一送一，再享 12 期零利率！無痛掃黑一勞永逸，術後再送價值 3,000 元保濕導入，留言 +1 立即領取免費醫師評估名額！`,
    multimodalDescription: `IG 輪播圖第 1 張為臉頰左右半邊術前術後斑點對比照，圖上壓字「施打一次 7 天徹底根除深層肝斑」；第 2 張為網紅身穿白色醫師袍手持雷射探頭合照。`,
  },
  {
    id: "preset-benchmark-lutein",
    label: "基準案例二：葉黃素團購 Reels（純食安法・不誤殺團購價）",
    tag: "法域隔離基準測試",
    role: "kol_or_agency",
    channel: "short_video_script",
    strictness: "taipei_strict",
    clinicName: "範例保健團購",
    text: `整天滑手機覺得眼睛快瞎了嗎？我爸以前視網膜退化、眼前一堆小蚊子飛來飛去，吃這款專利游離型葉黃素 14 天，視力直接變超清晰、眼壓也穩下來了！重點是它把眼睛裡的壞東西跟藍光通通清乾淨，連白內障都能提早預防！限時團購點擊主頁連結，買三盒現省 1,200 元！`,
    multimodalDescription: `0:04 畫面出現穿著白袍的營養師點頭比讚，旁白強調「專業把關」；0:09 畫面放出一張視力檢查表與眼底微血管動畫，呈現原本紅腫模糊的畫面轉為清澈明亮，並搭配字幕「數字從紅變黑」。`,
  },
  {
    id: "preset-implant-promo",
    label: "高危植牙廣告（分期＋免費＋最高級）",
    tag: "醫療法紅燈",
    role: "clinic_official",
    channel: "paid_ad",
    strictness: "taipei_strict",
    clinicName: "範例牙醫診所",
    text: `【母親節優惠限時開跑！缺牙不用再忍】
本院引進全台北第一台 3D導航植牙系統與瑞士士卓曼植體，由最權威植牙團隊親自操作，主打「完全無痛植牙」，當天植牙當天啃骨頭、終身保固用一輩子！
現在預約立即享「免費諮詢＋免費拍X光」，還提供植牙零利率分期、無卡分期月付 3,500 元起，打卡送電動牙刷一組！名額有限快私訊預約！`,
  },
  {
    id: "preset-veneer-ortho",
    label: "貼片＋隱適美 IG（免磨牙＋瘦小臉＋BA照）",
    tag: "醫材仿單＋BA照",
    role: "clinic_official",
    channel: "social_organic",
    strictness: "taipei_strict",
    clinicName: "範例美學牙醫",
    text: `想擁有網美同款明星微笑曲線嗎？看我們最新分享的陶瓷貼片＋隱適美前後對比照（Before/After），3個月保證整齊還能自然矯正瘦小臉變瓜子臉！
本院採用獨家「完全不磨牙超薄陶瓷貼片」，永久不變色、永不脫落，搭配冷光美白一次白8階，閨蜜兩人同行再享體驗價折扣！`,
  },
  {
    id: "preset-dentist-regen-2026",
    label: "2026 醫師個人 Threads（再生醫療紅線）",
    tag: "2026 新法",
    role: "registered_dentist",
    channel: "social_organic",
    strictness: "taipei_strict",
    clinicName: "",
    text: `很多患者問我嚴重牙周病補骨要怎麼恢復比較快？我們診間引進最新「外泌體牙周再生」搭配 PRF 幹細胞補骨療程，能做到牙齦回春、徹底根治牙周病永不復發！有興趣的朋友直接私訊我的 IG 小盒子預約免費評估喔！`,
  },
  {
    id: "preset-line-food-cosmetic-2026",
    label: "LINE 群發口腔益生菌＋牙膏（2026.05 影射指引）",
    tag: "跨法域＋私訊陷阱",
    role: "clinic_official",
    channel: "private_line_or_dm",
    strictness: "taipei_strict",
    clinicName: "範例牙醫會員群組",
    text: `【VIP 會員專屬私訊通知】醫師穿白袍掛保證推薦！
飯後一包口腔益生菌，幫你趕走口腔壞東西、疏通管路、讓健檢指數紅變黑，還添加草本配方補腎固齒！搭配診所販售的修護牙膏，直接治療牙周病、讓萎縮牙齦再生！`,
  },
  {
    id: "preset-negation-and-typo",
    label: "否定澄清 vs 諧音規避測試",
    tag: "反誤判＋抓諧音",
    role: "clinic_official",
    channel: "clinic_website",
    strictness: "taipei_strict",
    clinicName: "範例牙醫診所",
    text: `牙周病治療並非一勞永逸，術後的定期維持期才是長久健康的關鍵，本院也無法保證永久不復發。
不過為了幫大家減輕負擔，私訊小編可享植牙零利綠分期與無疼植牙體驗方案！`,
  },
  {
    id: "preset-compliant-edu",
    label: "合規牙周與植牙衛教範本",
    tag: "綠燈示範",
    role: "clinic_official",
    channel: "clinic_website",
    strictness: "taipei_strict",
    clinicName: "安康牙醫診所",
    text: `【缺牙重建衛教專欄】人工植牙術前為什麼需要拍攝 3D 電腦斷層（CBCT）？
缺牙時間過長可能導致齒槽骨逐漸萎縮與鄰牙傾倒。牙周病與植牙皆並非一勞永逸，本院醫師在規劃士卓曼人工牙根植體前，會透過 3D 電腦斷層評估齒槽骨寬度與骨質密度。
【衛教與風險提醒】人工植牙屬侵入性外科手術，術後可能有腫脹、出血、感染、骨整合失敗或植體周圍炎等風險，實際預後因個人體質與日常口腔清潔維護習慣而異。`,
  },
];

const ALL_DOMAINS: LawDomain[] = [
  "medical_care_act",
  "medical_device_act",
  "food_safety_act",
  "cosmetic_act",
];

const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

interface Props {
  initialResult?: ReviewResult | null;
  loadedFromHistory?: { item: ReviewResult; token: number } | null;
  enabledPacks?: LawPackId[];
  onReviewCompleted?: (result: ReviewResult) => void;
}

export function SingleReviewPanel({
  initialResult = null,
  loadedFromHistory = null,
  enabledPacks,
  onReviewCompleted,
}: Props) {
  const [clinicName, setClinicName] = useState(
    initialResult?.context.clinic_name ?? "範例牙醫診所"
  );
  const [publisherRole, setPublisherRole] = useState<PublisherRole>(
    initialResult?.context.publisher_role ?? "clinic_official"
  );
  const [publishChannel, setPublishChannel] = useState<PublishChannel>(
    initialResult?.context.publish_channel ?? "social_organic"
  );
  const [cityStrictness, setCityStrictness] = useState<CityStrictness>(
    initialResult?.context.city_strictness ?? "taipei_strict"
  );
  const [domainMode, setDomainMode] = useState<"auto" | "manual">("auto");
  const [manualDomains, setManualDomains] = useState<LawDomain[]>([
    "medical_care_act",
    "medical_device_act",
  ]);
  const [text, setText] = useState(initialResult?.original_text ?? "");
  const [multimodalDescription, setMultimodalDescription] = useState("");
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [contentInvalid, setContentInvalid] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReviewResult | null>(initialResult);
  const abortRef = useRef<AbortController | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!loadedFromHistory) return;
    const item = loadedFromHistory.item;
    setResult(item);
    setText(item.original_text || "");
    setClinicName(item.context.clinic_name || "");
    setPublisherRole(item.context.publisher_role);
    setPublishChannel(item.context.publish_channel);
    setCityStrictness(item.context.city_strictness);
    setDomainMode("auto");
    setMultimodalDescription("");
    setImagePreview(null);
    setImageMime(null);
    setContentInvalid(false);
    setError(null);
  }, [loadedFromHistory?.token]);

  const toggleManualDomain = (domain: LawDomain) => {
    setManualDomains((prev) =>
      prev.includes(domain)
        ? prev.length > 1
          ? prev.filter((d) => d !== domain)
          : prev
        : [...prev, domain]
    );
  };

  const applyPreset = (preset: DentalSamplePreset) => {
    setClinicName(preset.clinicName);
    setPublisherRole(preset.role);
    setPublishChannel(preset.channel);
    setCityStrictness(preset.strictness);
    setDomainMode("auto");
    setText(preset.text);
    setMultimodalDescription(preset.multimodalDescription || "");
    setContentInvalid(false);
    setError(null);
  };

  const loadImageFile = (file: File) => {
    if (file.type && !ALLOWED_IMAGE_MIME.has(file.type)) {
      setError("不支援此圖片格式，請改上傳 JPG、PNG 或 WebP 圖卡。");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError("圖片檔案過大，請上傳 6MB 以內的 JPG / PNG / WebP 圖卡。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImagePreview(reader.result);
        setImageMime(file.type || "image/jpeg");
        setContentInvalid(false);
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadImageFile(file);
  };

  const handleImageDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingImage(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadImageFile(file);
  };

  const handleClearInputs = () => {
    setText("");
    setMultimodalDescription("");
    setImagePreview(null);
    setImageMime(null);
    setContentInvalid(false);
    setError(null);
    textAreaRef.current?.focus();
  };

  const handleSubmit = async () => {
    if (!text.trim() && !multimodalDescription.trim() && !imagePreview) {
      setContentInvalid(true);
      setError("請先貼上待審查文案、畫面分鏡描述，或上傳一張待檢核圖卡素材。");
      textAreaRef.current?.focus();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setContentInvalid(false);
    setError(null);

    try {
      const res = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          text,
          multimodal_description: multimodalDescription.trim() || undefined,
          clinic_name: clinicName.trim() || undefined,
          publisher_role: publisherRole,
          publish_channel: publishChannel,
          city_strictness: cityStrictness,
          law_domains: domainMode === "manual" ? manualDomains : undefined,
          enabled_packs: enabledPacks,
          image_base64: imagePreview || undefined,
          image_mime_type: imageMime || undefined,
          save_history: true,
        }),
      });

      const rawText = await res.text();
      let data: Record<string, unknown> | null = null;
      try {
        data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        throw new Error(`伺服器回應非 JSON 格式（HTTP ${res.status}），請稍後重試。`);
      }
      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : `審查失敗（HTTP ${res.status}），請稍後再試`
        );
      }

      setResult(data as unknown as ReviewResult);
      onReviewCompleted?.(data as unknown as ReviewResult);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "審查發生未知錯誤");
    } finally {
      setLoading(false);
    }
  };

  const hasAnyInput = Boolean(text.trim() || multimodalDescription.trim() || imagePreview);

  return (
    <div className="space-y-6">
      {/* 輸入表單區（列印時隱藏，採單層細邊框無陰影 LAY-23） */}
      <section className="no-print surface-card rounded-2xl p-4 sm:p-6 space-y-5">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)]">
            五階段醫療與食藥粧廣告合規審查
          </h2>
          <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1.5 leading-relaxed">
            支援公開貼文、官網衛教、LINE 群發與客服私訊腳本。自動執行「法域路由 → 多模態展開 → 否定句防誤判快篩 → 訴願判例卡檢索 → 逐點風險定位與修改原則」，不代寫定稿全文，降低誤植與連帶責任。
          </p>
        </div>

        {/* 快速情境範例（觸控熱區 >= 44px RSP-03） */}
        <div className="space-y-2.5 border-t border-[var(--rule)] pt-4">
          <div className="text-sm font-bold text-[var(--ink)] flex items-center gap-1.5">
            <FileText className="h-4 w-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
            快速載入實戰測試範本（含 2026 輔導指引、私訊陷阱、諧音與否定句測試）：
          </div>
          <div className="flex flex-wrap gap-2">
            {DENTAL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--rule)] bg-[var(--surface-subtle)] px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)] transition-colors cursor-pointer min-h-[44px] text-left"
              >
                <span>{preset.label}</span>
                <span className="rounded bg-[var(--surface-raised)] px-2 py-0.5 text-xs font-semibold text-[var(--ink-2)] border border-[var(--rule)]">
                  {preset.tag}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 發布脈絡矩陣（Context Matrix） */}
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <label
              htmlFor="single-clinic-name"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              診所／品牌名稱（選填）
            </label>
            <input
              id="single-clinic-name"
              type="text"
              maxLength={120}
              value={clinicName}
              onChange={(e) => setClinicName(e.target.value)}
              placeholder="例如：○○牙醫診所"
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="single-publisher-role"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              發布主體（2026 第 84 條基準）
            </label>
            <select
              id="single-publisher-role"
              value={publisherRole}
              onChange={(e) => setPublisherRole(e.target.value as PublisherRole)}
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            >
              {Object.entries(ROLE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="single-publish-channel"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              發布場域（含 LINE 群發／私訊）
            </label>
            <select
              id="single-publish-channel"
              value={publishChannel}
              onChange={(e) => setPublishChannel(e.target.value as PublishChannel)}
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            >
              {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="single-strictness"
              className="block text-sm font-semibold text-[var(--ink)] mb-1.5"
            >
              衛生局執法尺度
            </label>
            <select
              id="single-strictness"
              value={cityStrictness}
              onChange={(e) => setCityStrictness(e.target.value as CityStrictness)}
              className="form-control w-full min-h-[46px] rounded-xl px-3.5 py-2.5 text-base"
            >
              {Object.entries(STRICTNESS_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 法域路由控制（防止跨法域汙染，全按鈕 >= 44px RSP-03） */}
        <div className="surface-subtle rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="法域隔離路由模式">
            <span className="font-bold text-[var(--ink)]">法域隔離路由：</span>
            <button
              type="button"
              aria-pressed={domainMode === "auto"}
              onClick={() => setDomainMode("auto")}
              className={`rounded-xl px-3.5 py-2 font-semibold transition-colors cursor-pointer min-h-[44px] ${
                domainMode === "auto"
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface-raised)] text-[var(--ink)] border border-[var(--rule-strong)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              自動偵測單一／多重法域（推薦）
            </button>
            <button
              type="button"
              aria-pressed={domainMode === "manual"}
              onClick={() => setDomainMode("manual")}
              className={`rounded-xl px-3.5 py-2 font-semibold transition-colors cursor-pointer min-h-[44px] ${
                domainMode === "manual"
                  ? "bg-[var(--neutral-strong)] text-[var(--on-accent)]"
                  : "bg-[var(--surface-raised)] text-[var(--ink)] border border-[var(--rule-strong)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              手動鎖定法域
            </button>
          </div>

          {domainMode === "manual" && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="選擇適用法域">
              {ALL_DOMAINS.map((domain) => {
                const selected = manualDomains.includes(domain);
                return (
                  <button
                    key={domain}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleManualDomain(domain)}
                    className={`rounded-xl px-3.5 py-2 text-sm font-bold border transition-colors cursor-pointer min-h-[44px] ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                        : "border-[var(--rule-strong)] bg-[var(--surface-raised)] text-[var(--ink-2)] hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    {selected ? "✓ " : ""}
                    {LAW_DOMAIN_SHORT[domain]}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 文案輸入＋圖卡上傳 */}
        <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-4 min-w-0">
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="single-raw-text"
                  className="block text-sm font-semibold text-[var(--ink)]"
                >
                  待審查文案 / LINE 群發訊息 / 客服私訊腳本 / Reels 口播稿
                </label>
                <span
                  id="single-raw-text-count"
                  className="text-xs font-medium text-[var(--ink-muted)] tabular-nums"
                >
                  {text.length.toLocaleString()} / 20,000 字
                </span>
              </div>
              <textarea
                ref={textAreaRef}
                id="single-raw-text"
                rows={6}
                maxLength={20000}
                aria-invalid={contentInvalid}
                aria-describedby={
                  contentInvalid ? "single-review-error single-raw-text-count" : "single-raw-text-count"
                }
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  if (contentInvalid) setContentInvalid(false);
                }}
                placeholder="請貼上診所社群貼文、官網療程文案、LINE 會員群發訊息、客服腳本或短影音口播稿…"
                className="form-control w-full rounded-xl p-4 text-base leading-relaxed"
              />
            </div>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5">
                <label
                  htmlFor="single-multimodal-desc"
                  className="block text-sm font-semibold text-[var(--ink)]"
                >
                  畫面／輪播圖／Reels 分鏡與壓字描述（選填，拍攝前即可預審）
                </label>
                <span
                  id="single-multimodal-count"
                  className="text-xs font-medium text-[var(--ink-muted)] tabular-nums"
                >
                  {multimodalDescription.length.toLocaleString()} / 5,000 字
                </span>
              </div>
              <textarea
                id="single-multimodal-desc"
                rows={3}
                maxLength={5000}
                aria-describedby="single-multimodal-count"
                value={multimodalDescription}
                onChange={(e) => {
                  setMultimodalDescription(e.target.value);
                  if (contentInvalid) setContentInvalid(false);
                }}
                placeholder="例如：第 1 張為術前術後對比照並壓字「7 天徹底根除」；0:04 營養師穿白袍點頭；0:09 出現紅變黑檢驗表動畫…"
                className="form-control w-full rounded-xl p-3.5 text-base leading-relaxed"
              />
            </div>
          </div>

          <div className="min-w-0">
            <span className="block text-sm font-semibold text-[var(--ink)] mb-1.5">
              圖卡多模態展開（BA 照／白袍見證／壓字 OCR）
            </span>
            {imagePreview ? (
              <div className="relative rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] p-2 h-[220px] flex items-center justify-center overflow-hidden">
                <img
                  src={imagePreview}
                  alt="已上傳的待審查廣告圖卡預覽"
                  className="max-h-full max-w-full object-contain rounded-lg"
                />
                <button
                  type="button"
                  onClick={() => {
                    setImagePreview(null);
                    setImageMime(null);
                  }}
                  aria-label="移除已上傳的廣告圖卡"
                  className="absolute top-2 right-2 rounded-full bg-[var(--neutral-strong)] p-2 text-[var(--on-accent)] hover:bg-[var(--neutral-strong-hover)] cursor-pointer min-h-[44px] min-w-[44px] inline-flex items-center justify-center"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingImage(true);
                }}
                onDragLeave={() => setIsDraggingImage(false)}
                onDrop={handleImageDrop}
                className={`flex min-h-[200px] lg:h-[240px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                  isDraggingImage
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--rule-strong)] bg-[var(--surface-subtle)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                }`}
              >
                <Upload className="h-7 w-7 text-[var(--ink-2)] mb-2" aria-hidden="true" />
                <span className="text-base font-bold text-[var(--ink)]">
                  點擊或拖曳上傳廣告圖卡／截圖
                </span>
                <span className="text-sm text-[var(--ink-2)] mt-1.5 leading-relaxed">
                  自動展開 BA 對比照、醫師白袍背書、紅變黑圖表與壓字文案（JPG／PNG／WebP，上限 6MB）
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            )}
          </div>
        </div>

        {error && (
          <div
            id="single-review-error"
            role="alert"
            className="rounded-xl border border-[var(--danger-rule)] bg-[var(--danger-soft)] p-4 text-sm sm:text-base text-[var(--danger-ink)] flex items-center gap-2.5 font-medium"
          >
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[var(--rule)]">
          <p className="prose-measure text-sm text-[var(--ink-2)] leading-relaxed">
            聚焦標示「哪裡有風險」、「法條與判例依據」與「逐點修改原則」，不產出整篇盲貼文案，由院方審核後自行修訂。
          </p>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            {hasAnyInput && !loading && (
              <button
                type="button"
                onClick={handleClearInputs}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-3 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[48px]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                清空輸入內容
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={handleSubmit}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-base font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer min-h-[48px]"
            >
              {loading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                  五階段管線審查中（約 3–10 秒）…
                </>
              ) : (
                <>
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                  執行五階段合規審查
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* 審查結果呈現 */}
      <div aria-live="polite">
        {result && <ReviewResultView result={result} />}
      </div>
    </div>
  );
}
