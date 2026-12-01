// 資料敏感度檢查（批次 2S-e）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// SA「敏感資料」表「欄位｜等級」（等級：個資、金流、憑證、機密），沒有敏感資料寫「不適用：理由」；
// SD「敏感資料處理」表「欄位｜儲存方式｜讀取權限」：SA 標的每個敏感欄位都要有一列，儲存方式限加密、遮罩、雜湊，讀取權限填權限碼（格式「資源.動作」）。
// 日誌事件的觸發點或欄位出現敏感欄位名稱時只警告（日誌不得寫入敏感欄位）。
// 只檢查有標、有寫處理方式與讀取權限；儲存方式是否真的落實、權限碼是否綁對由審查員判斷。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import { PERMISSION_CODE_RE } from "./permission-check.js";
import { checkSaNarrativeSection, parseLogEvents } from "./sd-log-event-check.js";

export const SA_SENSITIVE_SECTION = "敏感資料";
export const SD_SENSITIVE_SECTION = "敏感資料處理";
export const SENSITIVE_LEVELS: readonly string[] = ["個資", "金流", "憑證", "機密"];
export const STORAGE_METHODS: readonly string[] = ["加密", "遮罩", "雜湊"];

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
const colIndex = (header: readonly string[], word: string): number => header.findIndex((h) => clean(h).includes(word));

export interface SensitiveField {
  field: string;
  level: string;
}

/** SA「敏感資料」表的每一列；章節或表格有問題、或寫「不適用」回空陣列。 */
export function parseSensitiveFields(saText: string): SensitiveField[] {
  const body = extractSection(saText, SA_SENSITIVE_SECTION);
  const table = body === null ? null : parseTable(body);
  if (table === null) return [];
  const [f, l] = [colIndex(table.header, "欄位"), colIndex(table.header, "等級")];
  if (f < 0 || l < 0) return [];
  return table.rows.map((r) => ({ field: clean(r[f]), level: clean(r[l]) })).filter((r) => r.field !== "");
}

/** SA：「敏感資料」章節要存在，有表格就逐列檢查欄位與等級；沒有敏感資料寫「不適用：理由」。 */
export function checkSaSensitive(saText: string): string[] {
  const base = checkSaNarrativeSection(saText, SA_SENSITIVE_SECTION, "哪些欄位是敏感資料與等級（表格「欄位｜等級」，等級：" + SENSITIVE_LEVELS.join("、") + "）", "「身分證字號｜個資」");
  if (base.length > 0) return base;
  const body = extractSection(saText, SA_SENSITIVE_SECTION) ?? "";
  const table = parseTable(body);
  if (table === null) return [];
  if (colIndex(table.header, "欄位") < 0 || colIndex(table.header, "等級") < 0) return [`「${SA_SENSITIVE_SECTION}」表格缺少欄位（欄位要有 欄位｜等級）`];
  const out: string[] = [];
  const [f, l] = [colIndex(table.header, "欄位"), colIndex(table.header, "等級")];
  for (const r of table.rows) {
    const [field, level] = [clean(r[f]), clean(r[l])];
    if (field === "") out.push(`「${SA_SENSITIVE_SECTION}」有一列沒有寫欄位名稱`);
    else if (!SENSITIVE_LEVELS.includes(level)) out.push(`「${SA_SENSITIVE_SECTION}」欄位「${field}」的等級「${level}」不合法（只能填 ${SENSITIVE_LEVELS.join("、")}）`);
  }
  return out;
}

/** SD：SA 標的每個敏感欄位都要有處理列；沒有敏感欄位（SA 寫不適用）不要求這一節。 */
export function checkSdSensitive(sdText: string, fields: readonly SensitiveField[]): string[] {
  if (fields.length === 0) return [];
  const hint = `表格欄位：欄位｜儲存方式｜讀取權限，SA 標的每個敏感欄位各一列，儲存方式填 ${STORAGE_METHODS.join("、")}，讀取權限填權限碼（例如 member.read_pii）`;
  const body = extractSection(sdText, SD_SENSITIVE_SECTION);
  if (body === null) return [`缺少「## ${SD_SENSITIVE_SECTION}」章節（SA 標了敏感資料：${fields.map((f) => f.field).join("、")}；${hint}）`];
  const table = parseTable(body);
  if (table === null) return [`「${SD_SENSITIVE_SECTION}」必須是 markdown 表格，${hint}`];
  const idx = ["欄位", "儲存方式", "讀取權限"].map((k) => colIndex(table.header, k));
  if (idx.some((i) => i < 0)) return [`「${SD_SENSITIVE_SECTION}」表格缺少欄位（${hint}）`];
  const rows = table.rows.map((r) => ({ field: clean(r[idx[0]]), storage: clean(r[idx[1]]), read: clean(r[idx[2]]) }));
  const out: string[] = [];
  for (const sf of fields) {
    const row = rows.find((r) => noSpace(r.field) === noSpace(sf.field));
    const where = `敏感欄位「${sf.field}」（${sf.level}）`;
    if (!row) {
      out.push(`${where}在「${SD_SENSITIVE_SECTION}」沒有處理列`);
      continue;
    }
    if (!STORAGE_METHODS.some((m) => row.storage.includes(m))) out.push(`${where}的儲存方式要寫 ${STORAGE_METHODS.join("、")} 其中之一：${row.storage.slice(0, 30)}`);
    const codes = row.read.split(/[、,，\s]+/).filter(Boolean);
    if (codes.length === 0 || codes.some((c) => !PERMISSION_CODE_RE.test(c))) out.push(`${where}的讀取權限要填權限碼（格式「資源.動作」，例如 member.read_pii）：${row.read.slice(0, 30) || "（空白）"}`);
  }
  return out;
}

/** 日誌事件表的觸發點或欄位出現敏感欄位名稱（只警告）：日誌不得寫入敏感欄位。 */
export function sensitiveLogWarnings(sdText: string, fields: readonly SensitiveField[]): string[] {
  const out: string[] = [];
  for (const e of parseLogEvents(sdText)) {
    for (const sf of fields) {
      if (e.trigger.includes(sf.field) || e.fields.includes(sf.field)) out.push(`日誌事件「${e.name}」提到敏感欄位「${sf.field}」（${sf.level}）：日誌不得寫入敏感欄位，確認只記事件，不記值`);
    }
  }
  return out;
}
