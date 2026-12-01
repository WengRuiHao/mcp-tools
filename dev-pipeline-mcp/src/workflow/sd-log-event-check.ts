// 高風險可觀測性檢查（批次 2S-a）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// SD「日誌事件」表「事件名｜觸發點｜等級｜欄位」：每支 API 至少一個事件、事件名格式固定且不重複、欄位只能用固定欄位；
// 失敗模式表「留下什麼痕跡」要引用事件名（或寫「無：理由」）。SA「必須查得到的業務事件」要有內容或寫不適用理由。
// 只檢查有寫、格式對、互相對得上；事件放的位置對不對、日誌夠不夠用由審查員判斷，程式碼層的抽查在 2S-b。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import { parseApiRequirements } from "./traceability-check.js";
import { parseFailureModes } from "./sd-failure-mode-check.js";

export const LOG_SECTION = "日誌事件";
export const SA_EVENT_SECTION = "必須查得到的業務事件";
export const LOG_HEADER: readonly string[] = ["事件名", "觸發點", "等級", "欄位"];
/** 流程規定的日誌固定欄位；各專案不自訂。 */
export const LOG_FIELDS: readonly string[] = ["時間", "等級", "追蹤編號", "事件名", "業務主鍵", "結果", "錯誤碼", "耗時"];
export const LOG_LEVELS: readonly string[] = ["DEBUG", "INFO", "WARN", "ERROR"];
export const EVENT_NAME_RE = /^[a-z][a-z0-9_.]{2,}$/;
const NOT_APPLICABLE = "不適用";
const NONE = "無";
const MIN_TEXT_CHARS = 4;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
const colIndex = (header: readonly string[], word: string): number => header.findIndex((h) => clean(h).includes(word));

export interface LogEventRow {
  name: string;
  trigger: string;
  level: string;
  fields: string;
}

/** SD「日誌事件」表的每一列（章節或表格有問題回空陣列）；供驗證師抽查事件名使用。 */
export function parseLogEvents(sdText: string): LogEventRow[] {
  const body = extractSection(sdText, LOG_SECTION);
  const table = body === null ? null : parseTable(body);
  if (table === null) return [];
  const idx = LOG_HEADER.map((h) => colIndex(table.header, h));
  if (idx.some((i) => i < 0)) return [];
  return table.rows.map((r) => ({ name: clean(r[idx[0]]), trigger: clean(r[idx[1]]), level: clean(r[idx[2]]), fields: clean(r[idx[3]]) }));
}

function checkRow(row: LogEventRow): string[] {
  const where = `日誌事件「${row.name || "（空白）"}」`;
  const out: string[] = [];
  if (!EVENT_NAME_RE.test(row.name)) out.push(`${where}事件名格式不對：用小寫英文、數字、底線或點，至少 3 個字（例如 order.create.timeout）`);
  if (noSpace(row.trigger).length < 2) out.push(`${where}觸發點沒有寫：寫出在哪個 API 的哪個時機記錄（例如「下單 API 呼叫庫存逾時」）`);
  if (!LOG_LEVELS.includes(row.level.toUpperCase())) out.push(`${where}等級要是 ${LOG_LEVELS.join("、")} 之一：${row.level.slice(0, 20)}`);
  if (row.fields === "") out.push(`${where}欄位沒有寫：列出固定欄位（${LOG_FIELDS.join("、")}），沒有額外欄位寫「${NONE}」`);
  else if (row.fields !== NONE) {
    const bad = row.fields.split(/[、,，\s]+/).filter((f) => f !== "" && !LOG_FIELDS.includes(f));
    if (bad.length > 0) out.push(`${where}欄位不屬於固定欄位：${bad.join("、")}（只能用 ${LOG_FIELDS.join("、")}）`);
  }
  return out;
}

function checkTraces(sdText: string, names: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const r of parseFailureModes(sdText)) {
    if (r.handling.startsWith(NOT_APPLICABLE) || r.trace === "") continue; // 不適用、空白已由失敗模式檢查回報
    const where = `失敗模式 API「${r.api}」的「${r.scenario}」`;
    if (r.trace.startsWith(NONE)) {
      if (r.trace.replace(/^無[：:，,\s]*/, "").replace(/\s/g, "").length < MIN_TEXT_CHARS) out.push(`${where}寫了無痕跡：要寫理由（「${NONE}：理由」）`);
    } else if (![...names].some((n) => r.trace.includes(n))) out.push(`${where}留下什麼痕跡沒有引用「${LOG_SECTION}」表的事件名：寫出事件名，或寫「${NONE}：理由」`);
  }
  return out;
}

/** 高風險 SD：「日誌事件」表。 */
export function checkSdLogEvents(sdText: string): string[] {
  const body = extractSection(sdText, LOG_SECTION);
  if (body === null) return [`缺少「## ${LOG_SECTION}」章節（高風險需求的 SD 要寫，表格欄位：${LOG_HEADER.join("｜")}）`];
  const table = parseTable(body);
  if (table === null) return [`「${LOG_SECTION}」必須是 markdown 表格，欄位：${LOG_HEADER.join("｜")}`];
  const idx = LOG_HEADER.map((h) => colIndex(table.header, h));
  const missing = LOG_HEADER.filter((_, i) => idx[i] < 0);
  if (missing.length > 0) return [`「${LOG_SECTION}」表格缺少欄位：${missing.join("、")}（欄位要有 ${LOG_HEADER.join("｜")}）`];
  const rows = parseLogEvents(sdText);
  if (rows.length === 0) return [`「${LOG_SECTION}」至少要有一列（每支 API 的進出與每個失敗分支都要有事件）`];
  const out = rows.flatMap(checkRow);
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.name)) out.push(`日誌事件名「${r.name}」重複，事件名要唯一`);
    seen.add(r.name);
  }
  for (const api of parseApiRequirements(sdText).map((a) => a.title.trim())) {
    if (!rows.some((r) => noSpace(r.trigger).includes(noSpace(api)))) out.push(`API「${api}」沒有日誌事件：「${LOG_SECTION}」要有一列觸發點寫出這支 API 的名稱（API 進出）`);
  }
  return [...out, ...checkTraces(sdText, seen)];
}

/**
 * SA 敘述型章節檢查（業務事件、授權資源與動作共用）：章節要存在、有內容，或寫「不適用：理由」。
 * what 說明這一節要寫什麼（缺章節時顯示），example 是內容範例（沒有內容時顯示）。
 */
export function checkSaNarrativeSection(saText: string, section: string, what: string, example: string): string[] {
  const body = extractSection(saText, section);
  if (body === null) return [`缺少「## ${section}」章節（SA 要寫：${what}，每項一行；沒有就寫「${NOT_APPLICABLE}：理由」）`];
  const text = body.replace(/^[\s\-*•]+/gm, "").trim();
  if (text.startsWith(NOT_APPLICABLE)) {
    return text.replace(/^不適用[：:，,\s]*/, "").replace(/\s/g, "").length < MIN_TEXT_CHARS ? [`「${section}」寫了不適用：要寫理由（「${NOT_APPLICABLE}：理由」）`] : [];
  }
  if (noSpace(text).length < MIN_TEXT_CHARS) return [`「${section}」沒有內容：${what}（例如${example}），或寫「${NOT_APPLICABLE}：理由」`];
  return [];
}

/** SA：「必須查得到的業務事件」章節要有內容，或寫「不適用：理由」。 */
export function checkSaBusinessEvents(saText: string): string[] {
  return checkSaNarrativeSection(saText, SA_EVENT_SECTION, "出事後哪些業務事件必須查得到", "「訂單被取消」「付款失敗」");
}
