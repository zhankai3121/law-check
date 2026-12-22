import type { LawPackId, TenantPackPreset } from "@/types/compliance";

export interface ClientPackChip {
  id: LawPackId;
  name: string;
  short_name: string;
  version: string;
}

/** 前端輕量法規包清單（不含後端大型 JSON 知識庫，維持瀏覽器 bundle 精簡） */
export const CLIENT_ACTIVE_PACKS: ClientPackChip[] = [
  {
    id: "tw-medical-dental",
    name: "台灣醫療／牙醫／醫美合規包",
    short_name: "醫療／牙醫包",
    version: "2026.12.2",
  },
  {
    id: "tw-medical-device",
    name: "台灣醫材與 TFDA 仿單對照包",
    short_name: "醫材仿單包",
    version: "2026.12.2",
  },
  {
    id: "tw-food-supplement",
    name: "台灣保健食品與團購合規包",
    short_name: "食安保健包",
    version: "2026.12.1",
  },
  {
    id: "tw-cosmetic-skincare",
    name: "台灣化粧品與術後保養合規包",
    short_name: "化粧品保養包",
    version: "2026.12.1",
  },
];

export const TENANT_PACK_PRESETS: TenantPackPreset[] = [
  {
    id: "clinic_core",
    name: "牙醫／醫美診所核心版",
    subtitle: "醫療法＋醫師法密醫紅線＋TFDA 醫材仿單（2 包）",
    enabled_packs: ["tw-medical-dental", "tw-medical-device"],
  },
  {
    id: "clinic_full",
    name: "診所全品項防禦版（含周邊）",
    subtitle: "醫療＋醫材＋術後保養＋口腔益生菌全隔離（4 包）",
    enabled_packs: [
      "tw-medical-dental",
      "tw-medical-device",
      "tw-food-supplement",
      "tw-cosmetic-skincare",
    ],
  },
  {
    id: "ecommerce_health",
    name: "保健食品／藥粧電商版",
    subtitle: "純食安法＋化粧品法，不套用醫療法誤殺合法促銷（2 包）",
    enabled_packs: ["tw-food-supplement", "tw-cosmetic-skincare"],
  },
];
