"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Search,
  Scale,
  Stethoscope,
  Gavel,
  ShieldAlert,
  ExternalLink,
  Database,
  Layers,
  X,
  RotateCcw,
  AlertCircle,
} from "lucide-react";
import {
  LAW_DOMAIN_SHORT,
  OUTCOME_LABELS,
  type DeterministicRule,
  type LawDomain,
  type LawPackCatalogItem,
  type MojLawSyncStatus,
  type OfficialDataSource,
  type PackSyncedViolationsSummary,
  type PrecedentCard,
  type RegulationItem,
  type TenantPackPreset,
  type TfdaDentalProduct,
} from "@/types/compliance";
import { toSafeExternalHref } from "@/lib/security-guards";

interface KnowledgePayload {
  kb_version: string;
  gemini_configured: boolean;
  counts: {
    regulations: number;
    tfda_products: number;
    precedent_cards: number;
    upheld_precedents: number;
    revoked_precedents: number;
    deterministic_rules: number;
    official_sources: number;
    active_packs?: number;
    roadmap_packs?: number;
  };
  pack_catalog?: {
    active_packs: LawPackCatalogItem[];
    roadmap_packs: LawPackCatalogItem[];
    presets: TenantPackPreset[];
  };
  moj_law_sync?: MojLawSyncStatus;
  pack_violations_telemetry?: PackSyncedViolationsSummary[];
  regulations: RegulationItem[];
  tfda_products: TfdaDentalProduct[];
  precedent_cards: PrecedentCard[];
  deterministic_rules: DeterministicRule[];
  official_sources: OfficialDataSource[];
}

function EmptyFilterResult({
  query,
  onReset,
}: {
  query: string;
  onReset: () => void;
}) {
  return (
    <div className="surface-card rounded-2xl p-8 text-center space-y-3">
      <p className="text-base font-bold text-[var(--ink)]">
        {query ? `找不到符合「${query}」的法規或判例資料` : "目前篩選條件下尚無對應資料"}
      </p>
      <p className="text-sm text-[var(--ink-2)]">
        建議縮短搜尋字詞、切換至「全部法域」，或清除篩選條件重新瀏覽。
      </p>
      <div className="pt-1">
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-raised)] px-4 py-2.5 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer min-h-[44px]"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          清除全部篩選條件
        </button>
      </div>
    </div>
  );
}

export function KnowledgePanel() {
  const [data, setData] = useState<KnowledgePayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [section, setSection] = useState<
    "packs" | "precedents" | "tfda" | "regulations" | "rules" | "sources"
  >("packs");
  const [domainFilter, setDomainFilter] = useState<LawDomain | "all">("all");
  const [outcomeFilter, setOutcomeFilter] = useState<"all" | "upheld" | "revoked">("all");
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loadKnowledge = useCallback((signal?: AbortSignal) => {
    setLoadError(null);
    fetch("/api/knowledge", { signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`載入失敗（HTTP ${res.status}）`);
        return (await res.json()) as KnowledgePayload;
      })
      .then((json) => setData(json))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLoadError("無法載入四法域合規知識庫，請確認連線後重試。");
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadKnowledge(controller.signal);
    return () => controller.abort();
  }, [loadKnowledge]);

  // HRD-14: Debounce search input (180ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  // INT-12: "/" shortcut to focus knowledge search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const resetFilters = () => {
    setQueryInput("");
    setDebouncedQuery("");
    setDomainFilter("all");
    setOutcomeFilter("all");
  };

  if (loadError) {
    return (
      <div
        role="alert"
        className="surface-card rounded-2xl p-6 sm:p-8 text-center space-y-4"
      >
        <div className="inline-flex items-center gap-2 text-base font-bold text-[var(--danger-ink)]">
          <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
        </div>
        <div>
          <button
            type="button"
            onClick={() => loadKnowledge()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer min-h-[44px]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            重新載入知識庫
          </button>
        </div>
      </div>
    );
  }

  // INT-09: Structured Skeleton Loader
  if (!data) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="載入四法域合規知識庫中"
        className="space-y-5"
      >
        <div className="surface-card rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="skeleton-block h-7 w-72 max-w-full" />
          <div className="skeleton-block h-5 w-[32rem] max-w-full" />
          <div className="flex flex-wrap gap-2 pt-2">
            <div className="skeleton-block h-11 w-40" />
            <div className="skeleton-block h-11 w-40" />
            <div className="skeleton-block h-11 w-36" />
            <div className="skeleton-block h-11 w-36" />
          </div>
        </div>
        <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="surface-card rounded-2xl p-5 space-y-3">
              <div className="skeleton-block h-6 w-48" />
              <div className="skeleton-block h-4 w-full" />
              <div className="skeleton-block h-4 w-5/6" />
              <div className="skeleton-block h-16 w-full" />
            </div>
          ))}
        </div>
        <span className="sr-only">載入四法域合規知識庫與訴願判例卡中…</span>
      </div>
    );
  }

  const q = debouncedQuery.trim().toLowerCase();

  const filteredActivePacks = (data.pack_catalog?.active_packs || [])
    .filter((p) => domainFilter === "all" || p.law_domain === domainFilter)
    .filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.statutes_summary.join(" ").toLowerCase().includes(q)
    );

  const filteredPrecedents = data.precedent_cards
    .filter((c) => domainFilter === "all" || c.law_domain === domainFilter)
    .filter((c) =>
      outcomeFilter === "all"
        ? true
        : outcomeFilter === "upheld"
        ? c.outcome === "dismissed_upheld_fine"
        : c.outcome !== "dismissed_upheld_fine"
    )
    .filter(
      (c) =>
        !q ||
        `${c.case_id} ${c.jurisdiction} ${c.offending_verbatim.join(" ")} ${c.defense_rejected_reason} ${c.cited_rulings.join(" ")} ${c.keywords.join(" ")}`
          .toLowerCase()
          .includes(q)
    );

  const filteredRegulations = data.regulations
    .filter((r) => domainFilter === "all" || r.law_domain === domainFilter)
    .filter(
      (r) =>
        !q ||
        `${r.law_name} ${r.article} ${r.ruling_no || ""} ${r.title} ${r.summary} ${r.keywords.join(" ")}`
          .toLowerCase()
          .includes(q)
    );

  const filteredRules = data.deterministic_rules
    .filter((r) => domainFilter === "all" || r.law_domain === domainFilter)
    .filter(
      (r) =>
        !q ||
        `${r.name} ${r.ruling_no || ""} ${r.explanation} ${r.patterns.join(" ")}`
          .toLowerCase()
          .includes(q)
    );

  const filteredTfda = data.tfda_products
    .filter((p) => domainFilter === "all" || p.law_domain === domainFilter)
    .filter(
      (p) =>
        !q ||
        `${p.official_name_zh} ${p.official_name_en} ${p.category} ${p.market_aliases.join(" ")}`
          .toLowerCase()
          .includes(q)
    );

  const filteredSources = data.official_sources
    .filter((s) => domainFilter === "all" || s.law_domains.includes(domainFilter))
    .filter(
      (s) =>
        !q ||
        `${s.agency} ${s.name} ${s.description} ${s.format}`.toLowerCase().includes(q)
    );

  return (
    <div className="space-y-5">
      <section className="surface-card rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)] flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              台灣四法域結構化知識庫與訴願判例卡（{data.kb_version}）
            </h2>
            <p className="prose-measure text-sm sm:text-base text-[var(--ink-2)] mt-1 leading-relaxed">
              嚴格切分醫療法、醫材法、食安法與化粧品法四大法域，並依「維持罰鍰」與「原處分撤銷」分開管理判例卡。
            </p>
          </div>
          <a
            href="https://lmspiq.fda.gov.tw/web/"
            target="_blank"
            rel="noreferrer"
            className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-rule)] bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] hover:brightness-95 transition-colors min-h-[44px]"
          >
            開啟 TFDA 官方許可證系統
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>

        {/* 主分區選單與搜尋列 */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="切換知識庫分區">
            {[
              {
                id: "packs",
                label: `模組化產業法規包 (${data.counts.active_packs ?? 4})`,
                Icon: Layers,
              },
              {
                id: "precedents",
                label: `訴願／裁罰判例卡 (${data.counts.precedent_cards})`,
                Icon: Gavel,
              },
              {
                id: "regulations",
                label: `法規與函釋主表 (${data.counts.regulations})`,
                Icon: Scale,
              },
              {
                id: "rules",
                label: `確定性規則表 (${data.counts.deterministic_rules})`,
                Icon: ShieldAlert,
              },
              {
                id: "tfda",
                label: `牙科 TFDA 仿單 (${data.counts.tfda_products})`,
                Icon: Stethoscope,
              },
              {
                id: "sources",
                label: `公開語料來源盤點 (${data.counts.official_sources})`,
                Icon: Database,
              },
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={section === id}
                onClick={() => setSection(id as typeof section)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-bold transition-colors cursor-pointer min-h-[44px] tabular-nums ${
                  section === id
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-subtle)] border border-[var(--rule)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72 shrink-0">
            <Search
              className="h-4 w-4 text-[var(--ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="搜尋知識庫字號、條文、俗稱或關鍵字（按斜線鍵快速聚焦）"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="搜尋字號、條文、俗稱…（按 /）"
              className="form-control w-full min-h-[46px] rounded-xl pl-10 pr-11 py-2.5 text-base"
            />
            {queryInput && (
              <button
                type="button"
                onClick={() => {
                  setQueryInput("");
                  setDebouncedQuery("");
                  searchInputRef.current?.focus();
                }}
                aria-label="清除搜尋關鍵字"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-lg text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer min-h-[44px] min-w-[44px]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* 法域與判決結果篩選條（全按鈕 >= 44px RSP-03） */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--rule)] pt-3.5">
          <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="依適用法域篩選">
            <span className="font-bold text-[var(--ink)]">法域篩選：</span>
            {(
              ["all", "medical_care_act", "medical_device_act", "food_safety_act", "cosmetic_act"] as const
            ).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={domainFilter === d}
                onClick={() => setDomainFilter(d)}
                className={`rounded-xl px-3.5 py-2 font-semibold transition-colors cursor-pointer min-h-[44px] ${
                  domainFilter === d
                    ? "bg-[var(--neutral-strong)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-subtle)] border border-[var(--rule)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                {d === "all" ? "全部法域" : LAW_DOMAIN_SHORT[d]}
              </button>
            ))}
          </div>

          {section === "precedents" && (
            <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="依訴願決定結果篩選">
              <span className="font-bold text-[var(--ink)]">決定結果：</span>
              {[
                { id: "all", label: "全部" },
                { id: "upheld", label: `維持罰鍰 (${data.counts.upheld_precedents})` },
                { id: "revoked", label: `原處分撤銷 (${data.counts.revoked_precedents})` },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={outcomeFilter === opt.id}
                  onClick={() => setOutcomeFilter(opt.id as typeof outcomeFilter)}
                  className={`rounded-xl px-3.5 py-2 font-semibold transition-colors cursor-pointer min-h-[44px] tabular-nums ${
                    outcomeFilter === opt.id
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--surface-subtle)] border border-[var(--rule)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 模組化產業法規包目錄（Active 4 包 ＋ 規劃中 Roadmap 包） */}
      {section === "packs" && data.pack_catalog && (
        <div className="space-y-5">
          <div className="space-y-3">
            <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">
              已核實啟用之產業法規包（Active Law Packs｜可自由組合啟用與 API 串接）
            </h3>
            {filteredActivePacks.length === 0 ? (
              <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
            ) : (
              <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
                {filteredActivePacks.map((pack) => (
                  <article
                    key={pack.id}
                    className="surface-card rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[var(--success)] px-2.5 py-0.5 text-xs font-bold text-[var(--on-accent)]">
                          已上線・{pack.tier}
                        </span>
                        <code className="text-xs font-mono font-bold text-[var(--ink-2)] tabular-nums">
                          {pack.id}@{pack.version}
                        </code>
                      </div>
                      <span className="text-xs font-semibold text-[var(--accent-ink)]">
                        {pack.pricing_hint}
                      </span>
                    </div>
                    <div>
                      <h4 className="text-base sm:text-lg font-bold text-[var(--ink)]">
                        {pack.name}
                      </h4>
                      <p className="text-sm text-[var(--ink-2)] mt-1 leading-relaxed">
                        {pack.description}
                      </p>
                    </div>
                    <div className="grid grid-cols-4 border-y border-[var(--rule)] divide-x divide-[var(--rule)] text-center text-xs sm:text-sm bg-[var(--surface-subtle)] -mx-4 sm:-mx-5">
                      <div className="py-2.5 px-1">
                        <div className="text-[var(--ink-2)]">法條</div>
                        <div className="font-bold text-[var(--ink)] tabular-nums">
                          {pack.counts.regulations}
                        </div>
                      </div>
                      <div className="py-2.5 px-1">
                        <div className="text-[var(--ink-2)]">硬紅線</div>
                        <div className="font-bold text-[var(--ink)] tabular-nums">
                          {pack.counts.rules}
                        </div>
                      </div>
                      <div className="py-2.5 px-1">
                        <div className="text-[var(--ink-2)]">實體庫</div>
                        <div className="font-bold text-[var(--ink)] tabular-nums">
                          {pack.counts.entities}
                        </div>
                      </div>
                      <div className="py-2.5 px-1">
                        <div className="text-[var(--ink-2)]">核實判例</div>
                        <div className="font-bold text-[var(--ink)] tabular-nums">
                          {pack.counts.verified_precedents}
                        </div>
                      </div>
                    </div>
                    <ul className="text-xs sm:text-sm text-[var(--ink-2)] list-disc pl-5 space-y-0.5">
                      {pack.statutes_summary.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                    {pack.synced_violations && (
                      <div className="border-t border-[var(--rule)] pt-3 space-y-1.5 text-xs sm:text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-bold text-[var(--ink)]">
                            食藥署 Open Data 違規同步（InfoId={pack.synced_violations.dataset_info_id}）
                          </span>
                          <span className="text-[var(--ink-2)] tabular-nums">
                            最新紀錄：{pack.synced_violations.latest_record_date || "—"}
                          </span>
                        </div>
                        <div className="text-[var(--ink-2)] tabular-nums">
                          確認違規{" "}
                          <strong className="text-[var(--ink)]">
                            {pack.synced_violations.confirmed_violation_records.toLocaleString()}
                          </strong>{" "}
                          筆（總原始{" "}
                          {pack.synced_violations.total_raw_records.toLocaleString()} 筆）
                        </div>
                        {pack.synced_violations.top_agencies.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {pack.synced_violations.top_agencies.slice(0, 3).map((ag) => (
                              <span
                                key={ag.label}
                                className="rounded-md bg-[var(--surface-subtle)] border border-[var(--rule)] px-2 py-0.5 text-xs font-medium text-[var(--ink-2)] tabular-nums"
                              >
                                {ag.label} {ag.count.toLocaleString()}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>

          {data.moj_law_sync && data.moj_law_sync.statutes.length > 0 && (
            <section className="surface-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-bold text-[var(--ink)] tabular-nums">
                    全國法規資料庫（MOJ）修法異動監測狀態（共 {data.moj_law_sync.total_tracked} 部核心法規）
                  </h3>
                  <p className="prose-measure text-xs sm:text-sm text-[var(--ink-2)] mt-0.5">
                    透過 <code className="font-mono">npm run sync:moj</code> 定期核對各包 PCode 修正日期與條文 Hash；有修法異動時先告警人工檢視「應／得／但書」再升級版本。
                  </p>
                </div>
                <span className="text-xs font-mono text-[var(--ink-2)] shrink-0 tabular-nums">
                  最後核對：{new Date(data.moj_law_sync.checked_at).toLocaleString("zh-TW")}
                </span>
              </div>
              <div className="grid gap-2.5 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
                {data.moj_law_sync.statutes.map((st) => {
                  const safeMojHref = toSafeExternalHref(st.source_url);
                  return (
                    <div
                      key={st.pcode}
                      className="rounded-xl border border-[var(--rule)] bg-[var(--surface-subtle)] p-3 text-xs sm:text-sm space-y-1 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code className="font-mono font-bold text-[var(--accent-ink)]">
                          {st.pcode}
                        </code>
                        <span
                          className={`rounded px-2 py-0.5 text-xs font-bold text-[var(--on-accent)] ${
                            st.sync_status === "AMENDED_NEEDS_REVIEW"
                              ? "bg-[var(--warning)]"
                              : "bg-[var(--success)]"
                          }`}
                        >
                          {st.sync_status === "AMENDED_NEEDS_REVIEW" ? "偵測修法" : "已同步核對"}
                        </span>
                      </div>
                      <div className="font-bold text-[var(--ink)] truncate" title={st.official_title}>
                        {safeMojHref ? (
                          <a
                            href={safeMojHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline inline-flex items-center gap-1"
                          >
                            <span>{st.official_title}</span>
                            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          st.official_title
                        )}
                      </div>
                      <div className="text-xs text-[var(--ink-2)] tabular-nums">
                        修正日：{st.official_modified_date}（共 {st.article_count} 條）
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <div className="space-y-3">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">
                未來可插拔產業法規包規劃（Roadmap｜零幻覺原則：未經 5 關卡外部真源核實絕不載入規則）
              </h3>
              <p className="text-sm text-[var(--ink-2)] mt-0.5">
                底層內核已預留插件介面（GET /api/packs），各新產業包須待外部真源 PCode 核對與回歸門檻達標後方才啟用。
              </p>
            </div>
            <div className="grid gap-3 grid-cols-1 md:grid-cols-3">
              {data.pack_catalog.roadmap_packs.map((pack) => (
                <article
                  key={pack.id}
                  className="surface-subtle rounded-2xl border border-dashed border-[var(--rule-strong)] p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-[var(--neutral-muted-bg)] px-2 py-0.5 text-xs font-bold text-[var(--on-accent)]">
                      規劃中・{pack.tier}
                    </span>
                    <code className="text-xs font-mono text-[var(--ink-2)]">{pack.id}</code>
                  </div>
                  <h4 className="text-base font-bold text-[var(--ink)]">{pack.name}</h4>
                  <p className="text-xs sm:text-sm text-[var(--ink-2)] leading-relaxed">
                    {pack.description}
                  </p>
                  <div className="text-xs font-semibold text-[var(--ink-2)]">
                    對象：{pack.target_customers.join("、")}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 訴願／裁罰判例卡 */}
      {section === "precedents" && (
        filteredPrecedents.length === 0 ? (
          <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
        ) : (
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
            {filteredPrecedents.map((c) => {
              const isUpheld = c.outcome === "dismissed_upheld_fine";
              const isVerified = c.verification_status === "verified_official";
              return (
                <article
                  key={c.case_id}
                  className={`rounded-2xl border bg-[var(--surface-raised)] p-4 sm:p-5 space-y-3 border-l-4 ${
                    !isVerified
                      ? "border-[var(--warning-rule)] border-l-[var(--warning)]"
                      : isUpheld
                      ? "border-[var(--rule)] border-l-[var(--danger)]"
                      : "border-[var(--info-rule)] border-l-[var(--info)]"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[var(--neutral-strong)] px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)]">
                        {LAW_DOMAIN_SHORT[c.law_domain]}
                      </span>
                      <span
                        className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold border ${
                          isVerified
                            ? "bg-[var(--success-soft)] border-[var(--success-rule)] text-[var(--success-ink)]"
                            : "bg-[var(--warning-soft)] border-[var(--warning-rule)] text-[var(--warning-ink)]"
                        }`}
                      >
                        {isVerified ? "已核實官方案號・參與線上引文" : "範例模板・不參與線上引文"}
                      </span>
                      <span className="text-sm sm:text-base font-bold text-[var(--ink)] tabular-nums">
                        {c.case_id}
                      </span>
                      <span className="text-sm text-[var(--ink-2)] tabular-nums">
                        {c.jurisdiction}・{c.decision_date}
                      </span>
                    </div>
                    <span
                      className={`rounded-md px-2.5 py-1 text-xs sm:text-sm font-bold tabular-nums border ${
                        isUpheld
                          ? "bg-[var(--danger-soft)] border-[var(--danger-rule)] text-[var(--danger-ink)]"
                          : "bg-[var(--info-soft)] border-[var(--info-rule)] text-[var(--info-ink)]"
                      }`}
                    >
                      {isUpheld
                        ? c.fine_amount_twd > 0
                          ? `維持罰鍰 NT$${c.fine_amount_twd.toLocaleString()}`
                          : "訴願駁回維持裁處"
                        : OUTCOME_LABELS[c.outcome]}
                    </span>
                  </div>

                  <blockquote
                    className={`border-l-3 px-3.5 py-2.5 text-sm sm:text-base font-medium leading-relaxed ${
                      isUpheld
                        ? "border-[var(--danger-rule)] bg-[var(--danger-soft)] text-[var(--ink)]"
                        : "border-[var(--info-rule)] bg-[var(--info-soft)] text-[var(--info-ink)]"
                    }`}
                  >
                    <div className="text-sm font-bold mb-1">
                      {isUpheld ? "原廣告違規逐字稿：" : "案例情境與爭點："}
                    </div>
                    {c.offending_verbatim.join("；")}
                  </blockquote>

                  <p className="text-sm sm:text-base text-[var(--ink)] leading-relaxed">
                    <strong>{isUpheld ? "抗辯駁回與裁處理由：" : "撤銷與舉證邊界理由："}</strong>
                    {c.defense_rejected_reason}
                  </p>

                  <p className="text-sm sm:text-base text-[var(--accent-ink)] leading-relaxed">
                    <strong>安全改寫／合規指引：</strong>
                    {c.safe_rewrite_guidance}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] pt-2.5 text-sm text-[var(--ink-2)]">
                    <span>
                      條文：{c.applicable_articles.join("、")} ｜ 函釋：{c.cited_rulings.join("、")}
                    </span>
                    {toSafeExternalHref(c.source_url) && (
                      <a
                        href={toSafeExternalHref(c.source_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline font-bold"
                      >
                        開啟公開來源
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {/* 法規與函釋主表 */}
      {section === "regulations" && (
        filteredRegulations.length === 0 ? (
          <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
        ) : (
          <div className="surface-card rounded-2xl overflow-hidden divide-y divide-[var(--rule)]">
            {filteredRegulations.map((r) => (
              <article key={r.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[var(--neutral-strong)] px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)]">
                      {LAW_DOMAIN_SHORT[r.law_domain]}
                    </span>
                    <span className="rounded-md bg-[var(--accent-soft)] border border-[var(--accent-rule)] px-2.5 py-1 text-sm font-bold text-[var(--accent-ink)]">
                      {r.law_name} {r.article}
                    </span>
                    <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">{r.title}</h3>
                  </div>
                  <span className="rounded-md bg-[var(--danger-soft)] border border-[var(--danger-rule)] px-3 py-1 text-sm font-semibold text-[var(--danger-ink)] tabular-nums">
                    罰則：{r.penalty_range}
                  </span>
                </div>
                <p className="prose-measure text-sm sm:text-base text-[var(--ink)] leading-relaxed">
                  {r.summary}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--ink-2)] pt-1">
                  <div className="flex flex-wrap items-center gap-3 tabular-nums">
                    {r.ruling_no && (
                      <span className="font-semibold text-[var(--accent-ink)]">
                        發文字號：{r.ruling_no}
                      </span>
                    )}
                    <span>生效日：{r.effective_from}</span>
                    <span className="rounded-md bg-[var(--success-soft)] border border-[var(--success-rule)] text-[var(--success-ink)] px-2 py-0.5 font-semibold">
                      已核實官方條文
                    </span>
                  </div>
                  {toSafeExternalHref(r.source_url) && (
                    <div className="flex flex-wrap items-center gap-4">
                      <a
                        href={toSafeExternalHref(r.source_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-[var(--accent-ink)] hover:underline"
                      >
                        開啟全國法規資料庫查證
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                      <a
                        href="https://mohwlaw.mohw.gov.tw/"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--ink-2)] hover:text-[var(--accent-ink)] hover:underline"
                        title="若全國法規資料庫（law.moj.gov.tw）例行維護無法連線，可改由衛福部主管法規查詢系統查證"
                      >
                        開啟衛福部法規備援
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {/* 確定性規則表 */}
      {section === "rules" && (
        filteredRules.length === 0 ? (
          <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
        ) : (
          <div className="surface-card rounded-2xl overflow-hidden divide-y divide-[var(--rule)]">
            {filteredRules.map((r) => (
              <article key={r.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-md px-2.5 py-1 text-sm font-bold text-[var(--on-accent)] ${
                      r.severity === "RED" ? "bg-[var(--danger)]" : "bg-[var(--warning)]"
                    }`}
                  >
                    {r.severity === "RED" ? "紅燈" : "黃燈"}
                  </span>
                  <span className="rounded-md bg-[var(--neutral-strong)] px-2.5 py-1 text-xs sm:text-sm font-bold text-[var(--on-accent)]">
                    {LAW_DOMAIN_SHORT[r.law_domain]}
                  </span>
                  <span className="rounded-md bg-[var(--surface-subtle)] border border-[var(--rule)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--ink)]">
                    {r.rule_type === "blacklist" ? "黑名單" : "條件式容許"}
                  </span>
                  <h3 className="text-base font-bold text-[var(--ink)]">{r.name}</h3>
                  {r.strict_only && (
                    <span className="rounded-md bg-[var(--review-soft)] border border-[var(--review-rule)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--review-ink)]">
                      台北市嚴格模式
                    </span>
                  )}
                </div>
                <p className="prose-measure text-sm sm:text-base text-[var(--ink)] leading-relaxed">
                  {r.explanation}
                </p>
                {r.ruling_no && (
                  <div className="text-sm font-semibold text-[var(--accent-ink)]">
                    法源／發文字號：{r.ruling_no}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {r.patterns.map((pat) => (
                    <span
                      key={pat}
                      className="rounded-md bg-[var(--danger-soft)] border border-[var(--danger-rule)] px-2.5 py-1 text-sm text-[var(--danger-ink)]"
                    >
                      {pat}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {/* 牙科 TFDA 產品列表（移除 TYP-19 標題上方分類藥丸，內層改用左色條 LAY-08） */}
      {section === "tfda" && (
        filteredTfda.length === 0 ? (
          <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
        ) : (
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
            {filteredTfda.map((p) => (
              <article key={p.id} className="surface-card rounded-2xl p-4 sm:p-5 space-y-3.5">
                <div className="border-b border-[var(--rule)] pb-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">
                      {p.official_name_zh}
                    </h3>
                    <span className="rounded-md bg-[var(--accent-soft)] border border-[var(--accent-rule)] px-2.5 py-0.5 text-xs sm:text-sm font-bold text-[var(--accent-ink)] shrink-0">
                      {p.category}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--ink-2)] mt-1">{p.tfda_classification}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {p.market_aliases.map((alias) => (
                    <span
                      key={alias}
                      className="rounded-md bg-[var(--surface-subtle)] border border-[var(--rule)] px-2.5 py-1 text-sm font-medium text-[var(--ink)]"
                    >
                      {alias}
                    </span>
                  ))}
                </div>

                {(() => {
                  const activePermits = (p.verified_permits || []).filter((pm) => !pm.is_expired);
                  if (activePermits.length === 0) return null;
                  return (
                    <div className="border-l-3 border-[var(--success)] bg-[var(--success-soft)] px-3.5 py-2.5 text-sm space-y-1.5 tabular-nums">
                      <div className="font-bold text-[var(--success-ink)]">
                        已同步 TFDA Open Data（資料集 68）有效許可證（{activePermits.length} 筆）：
                      </div>
                      {activePermits.slice(0, 3).map((pm) => (
                        <div
                          key={`${p.id}-${pm.permit_no}`}
                          className="text-sm text-[var(--success-ink)] break-words"
                        >
                          <code className="font-mono font-bold">{pm.permit_no}</code>｜
                          {pm.official_name_zh}
                          {pm.valid_until ? `（效期：${pm.valid_until}）` : ""}
                        </div>
                      ))}
                    </div>
                  );
                })()}

                <div className="space-y-2.5 text-sm sm:text-base leading-relaxed">
                  <div className="border-l-3 border-[var(--success)] bg-[var(--success-soft)] px-3.5 py-2.5 text-[var(--success-ink)]">
                    <strong>核准適應症範圍：</strong>
                    {p.approved_indications.join("；")}
                  </div>
                  <div className="border-l-3 border-[var(--danger)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[var(--danger-ink)]">
                    <strong>常見違規／仿單越界宣稱：</strong>
                    {p.prohibited_off_label_claims.join("；")}
                  </div>
                  <div className="border-l-3 border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[var(--ink)]">
                    <strong>標準衛教警語模板：</strong>
                    {p.standard_disclosure}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {/* 官方公開語料與法源資料源盤點 */}
      {section === "sources" && (
        filteredSources.length === 0 ? (
          <EmptyFilterResult query={debouncedQuery} onReset={resetFilters} />
        ) : (
          <div className="grid gap-4 grid-cols-1 md:grid-cols-2">
            {filteredSources.map((s) => (
              <article
                key={s.id}
                className="surface-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base sm:text-lg font-bold text-[var(--ink)]">{s.name}</h3>
                    <span className="text-sm font-medium text-[var(--ink-2)] shrink-0">
                      {s.agency}・{s.format}
                    </span>
                  </div>
                  <p className="text-sm sm:text-base text-[var(--ink-2)] leading-relaxed">
                    {s.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] pt-3">
                  <div className="flex flex-wrap gap-1.5">
                    {s.law_domains.map((d) => (
                      <span
                        key={d}
                        className="rounded-md bg-[var(--surface-subtle)] border border-[var(--rule)] px-2.5 py-1 text-xs sm:text-sm font-semibold text-[var(--ink)]"
                      >
                        {LAW_DOMAIN_SHORT[d]}
                      </span>
                    ))}
                  </div>
                  {toSafeExternalHref(s.url) && (
                    <a
                      href={toSafeExternalHref(s.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--accent-ink)] hover:underline"
                    >
                      開啟官方查詢系統
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        )
      )}
    </div>
  );
}
