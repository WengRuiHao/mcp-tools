// 非功能需求（NFR）項目與高風險 SA「非功能需求」章節檢查（批次 2-a）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 預設 9 項，專案可在 flow.json 用 nfrItems 自訂（可新增；移除預設項目要在 nfrRemoved 寫理由，並顯示在交付摘要）。
// 只檢查有寫、有數字或標明待客戶確認、依據合法；數字合不合理由使用者與審查員判斷。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";

export interface NfrItem {
  name: string;
  /** 用客戶語言怎麼問。 */
  ask: string;
  /** 本質上是定性的項目（例如「重複送出可以接受嗎」）：目標可以用文字描述、不強制要有數字。 */
  qualitative?: boolean;
}

export const DEFAULT_NFR_ITEMS: readonly NfrItem[] = [
  { name: "尖峰同時使用人數", ask: "最忙的時候大概幾個人同時在用？" },
  { name: "單位時間處理量", ask: "每秒或每分鐘最多幾筆？" },
  { name: "回應時間", ask: "使用者最多願意等幾秒？" },
  { name: "可用時間", ask: "一天或一年可以停機多久？" },
  { name: "資料量與年成長", ask: "現在多少筆，一年後多少？" },
  { name: "資料保存期間", ask: "資料要留多久，之後刪除或封存？" },
  { name: "重複送出的容忍度", ask: "同一筆被送兩次（例如重複扣款），可以接受嗎？", qualitative: true },
  { name: "對帳或一致性要求", ask: "哪些數字必須隨時一致，哪些可以晚一點？", qualitative: true },
  { name: "資料遺失容忍度", ask: "萬一系統掛掉，最多可以丟多少資料？", qualitative: true },
];

export const NFR_SECTION = "非功能需求";
export const NFR_SOURCES: readonly string[] = ["客戶提供", "現有系統量測", "建議預設未經客戶確認"];
export const NFR_PENDING = "待客戶確認";
export const NFR_NOT_APPLICABLE = "不適用";
const MIN_REASON_CHARS = 4;
const QUALITATIVE_VAGUE = /可能|視需要|視情況|看情況|再說|待定/;

export interface NfrConfig {
  nfrItems?: ReadonlyArray<{ name: string; ask?: string | undefined; qualitative?: boolean | undefined }> | undefined;
  nfrRemoved?: ReadonlyArray<{ name: string; reason: string }> | undefined;
}

/** 專案實際使用的項目與被移除的預設項目；沒有設定就是預設 9 項、沒有移除。 */
export function resolveNfrItems(cfg: NfrConfig | null | undefined): { items: NfrItem[]; removed: Array<{ name: string; reason: string }> } {
  if (!cfg?.nfrItems) return { items: [...DEFAULT_NFR_ITEMS], removed: [] };
  const askOf = (name: string): string => DEFAULT_NFR_ITEMS.find((d) => d.name === name)?.ask ?? "";
  const qualOf = (name: string): boolean => DEFAULT_NFR_ITEMS.find((d) => d.name === name)?.qualitative === true;
  return { items: cfg.nfrItems.map((i) => ({ name: i.name, ask: i.ask ?? askOf(i.name), ...((i.qualitative ?? qualOf(i.name)) ? { qualitative: true } : {}) })), removed: (cfg.nfrRemoved ?? []).map((r) => ({ name: r.name, reason: r.reason })) };
}

/** flow.json 的 nfrItems／nfrRemoved 是否合法：名稱不重複、移除的預設項目都有理由、沒有自相矛盾。 */
export function validateNfrConfig(cfg: NfrConfig): string[] {
  const removed = cfg.nfrRemoved ?? [];
  if (!cfg.nfrItems) return removed.length > 0 ? ["nfrRemoved 要搭配 nfrItems 使用（沒有 nfrItems 就是用預設 9 項，沒有項目被移除）"] : [];
  const out: string[] = [];
  const names = cfg.nfrItems.map((i) => i.name);
  const dups = names.filter((n, i) => names.indexOf(n) !== i);
  if (dups.length > 0) out.push(`nfrItems 的項目名稱重複：${[...new Set(dups)].join("、")}`);
  for (const d of DEFAULT_NFR_ITEMS) {
    if (names.includes(d.name)) continue;
    const r = removed.find((x) => x.name === d.name);
    if (!r) out.push(`預設項目「${d.name}」不在 nfrItems 裡，必須在 nfrRemoved 寫明移除理由（要保留就把它放進 nfrItems）`);
    else if (r.reason.replace(/\s/g, "").length < MIN_REASON_CHARS) out.push(`nfrRemoved「${d.name}」的理由至少 ${MIN_REASON_CHARS} 個字`);
  }
  for (const r of removed) {
    if (!DEFAULT_NFR_ITEMS.some((d) => d.name === r.name)) out.push(`nfrRemoved 的「${r.name}」不是預設項目（只有移除預設項目才需要寫理由）`);
    else if (names.includes(r.name)) out.push(`nfrRemoved 的「${r.name}」仍在 nfrItems 裡，不能同時列為移除`);
  }
  return out;
}

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*_]/g, "").trim();

interface NfrTable {
  rows: Map<string, { target: string; source: string }>;
}

/** 讀「非功能需求」章節的表格；回傳錯誤文字（章節、表格或欄位有問題）或解析結果。 */
function readTable(text: string, items: readonly NfrItem[]): { error: string } | NfrTable {
  const body = extractSection(text, NFR_SECTION);
  if (body === null) return { error: `缺少「## ${NFR_SECTION}」章節（高風險需求要寫，每個項目一列：${items.map((i) => i.name).join("、")}）` };
  const table = parseTable(body);
  if (table === null) return { error: `「${NFR_SECTION}」必須是 markdown 表格，欄位：項目｜目標｜依據` };
  const col = (word: string): number => table.header.findIndex((h) => clean(h).includes(word));
  const [ci, ct, cs] = [col("項目"), col("目標"), col("依據")];
  const missing = [ci < 0 ? "項目" : "", ct < 0 ? "目標" : "", cs < 0 ? "依據" : ""].filter((x) => x !== "");
  if (missing.length > 0) return { error: `「${NFR_SECTION}」表格缺少欄位：${missing.join("、")}（欄位要有 項目｜目標｜依據）` };
  return { rows: new Map(table.rows.map((r) => [clean(r[ci]), { target: clean(r[ct]), source: clean(r[cs]) }])) };
}

export function checkSaNonFunctional(text: string, items: readonly NfrItem[]): string[] {
  const t = readTable(text, items);
  if ("error" in t) return [t.error];
  const out: string[] = [];
  for (const item of items) {
    const row = t.rows.get(item.name);
    if (!row) {
      out.push(`「${NFR_SECTION}」缺少「${item.name}」一列（${item.ask || "請寫目標、依據"}）`);
      continue;
    }
    const target = row.target;
    if (target === "") out.push(`「${item.name}」的目標沒有內容：寫數字加單位、「${NFR_PENDING}」或「${NFR_NOT_APPLICABLE}：理由」`);
    else if (target.startsWith(NFR_NOT_APPLICABLE)) {
      if (target.replace(new RegExp(`^${NFR_NOT_APPLICABLE}[：:，,\\s]*`), "").replace(/\s/g, "").length < MIN_REASON_CHARS) out.push(`「${item.name}」寫了不適用：要寫理由（「${NFR_NOT_APPLICABLE}：理由」）`);
    } else if (target.includes(NFR_PENDING)) continue;
    else if (item.qualitative === true && !/\d/.test(target)) {
      if (target.replace(/\s/g, "").length < MIN_REASON_CHARS || QUALITATIVE_VAGUE.test(target)) out.push(`「${item.name}」的目標要用文字寫清楚確定的容忍程度（例如「可以接受，由後台人工補正」），不可只寫「可能」「視情況」：${target.slice(0, 30)}`);
      else if (!NFR_SOURCES.some((s) => row.source.includes(s))) out.push(`「${item.name}」的依據要寫：${NFR_SOURCES.join("、")} 其中之一`);
    } else if (!/\d/.test(target)) out.push(`「${item.name}」的目標要寫數字加單位（例如「3 秒內」），還沒有答案寫「${NFR_PENDING}」，不適用寫「${NFR_NOT_APPLICABLE}：理由」：${target.slice(0, 30)}`);
    else if (!NFR_SOURCES.some((s) => row.source.includes(s))) out.push(`「${item.name}」的依據要寫：${NFR_SOURCES.join("、")} 其中之一`);
  }
  return out;
}

/** 目標寫「待客戶確認」的項目名稱（章節或表格有問題回空陣列）。 */
export function pendingNfrItems(text: string, items: readonly NfrItem[]): string[] {
  const t = readTable(text, items);
  if ("error" in t) return [];
  return items.filter((i) => t.rows.get(i.name)?.target.includes(NFR_PENDING)).map((i) => i.name);
}
