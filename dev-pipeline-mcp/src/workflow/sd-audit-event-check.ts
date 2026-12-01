// 稽核軌跡檢查（批次 2S-c）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// SD「稽核事件」表「事件名｜對應 API｜動作｜對象」：寫入類 API（POST／PUT／PATCH／DELETE）每支至少一列；
// 不需稽核就在事件名欄寫「不需稽核」、動作欄寫理由。對象寫資料類型與主鍵。稽核與日誌分開：稽核給安全與究責、只能新增，日誌給工程師除錯。
// 只檢查有寫、格式對、對得上 API；稽核表是否真的只新增、敏感欄位是否遮罩由審查員判斷（敏感度檢查在 2S-e）。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import { parseSdApis } from "./sd-api-parse.js";
import { EVENT_NAME_RE, parseLogEvents } from "./sd-log-event-check.js";

export const AUDIT_SECTION = "稽核事件";
export const AUDIT_HEADER: readonly string[] = ["事件名", "對應 API", "動作", "對象"];
export const NO_AUDIT = "不需稽核";
export const WRITE_METHODS: readonly string[] = ["POST", "PUT", "PATCH", "DELETE"];
const MIN_TEXT_CHARS = 2;
const MIN_REASON_CHARS = 4;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
const colIndex = (header: readonly string[], word: string): number => header.findIndex((h) => clean(h).includes(word));
const KEYS: readonly string[] = ["事件名", "API", "動作", "對象"];

export interface AuditEventRow {
  name: string;
  api: string;
  action: string;
  target: string;
}

/** SD「稽核事件」表的每一列（章節或表格有問題回空陣列）；「不需稽核」的列也包含在內，呼叫端自行過濾。 */
export function parseAuditEvents(sdText: string): AuditEventRow[] {
  const body = extractSection(sdText, AUDIT_SECTION);
  const table = body === null ? null : parseTable(body);
  if (table === null) return [];
  const idx = KEYS.map((k) => colIndex(table.header, k));
  if (idx.some((i) => i < 0)) return [];
  return table.rows.map((r) => ({ name: clean(r[idx[0]]), api: clean(r[idx[1]]), action: clean(r[idx[2]]), target: clean(r[idx[3]]) }));
}

/** 需要驗證師抽查的稽核事件名（排除「不需稽核」的列）。 */
export function auditEventNames(sdText: string): string[] {
  return parseAuditEvents(sdText).filter((r) => r.name !== NO_AUDIT).map((r) => r.name);
}

function checkRow(row: AuditEventRow, logNames: ReadonlySet<string>): string[] {
  if (row.name === NO_AUDIT) {
    return noSpace(row.action).length < MIN_REASON_CHARS ? [`稽核事件 API「${row.api}」寫了「${NO_AUDIT}」：動作欄要寫理由（例如「只讀取公開資料」）`] : [];
  }
  const where = `稽核事件「${row.name || "（空白）"}」`;
  const out: string[] = [];
  if (!EVENT_NAME_RE.test(row.name)) out.push(`${where}事件名格式不對：用小寫英文、數字、底線或點，至少 3 個字（例如 audit.order.cancel），不需稽核寫「${NO_AUDIT}」`);
  else if (logNames.has(row.name)) out.push(`${where}與「日誌事件」表的事件名重複，稽核事件與日誌事件要分開命名`);
  if (noSpace(row.action).length < MIN_TEXT_CHARS) out.push(`${where}動作沒有寫（例如「取消訂單」「變更權限」）`);
  if (noSpace(row.target).length < MIN_TEXT_CHARS) out.push(`${where}對象沒有寫：寫資料類型與主鍵（例如「訂單 order_id」）`);
  return out;
}

/** SD「稽核事件」表。requireSection＝高風險：即使沒有寫入類 API 也要有這一節（至少一列，不需稽核要寫理由）。 */
export function checkSdAuditEvents(sdText: string, opts: { requireSection: boolean }): string[] {
  const apis = parseSdApis(sdText) ?? [];
  const writes = apis.filter((a) => a.method !== null && WRITE_METHODS.includes(a.method.toUpperCase()));
  const body = extractSection(sdText, AUDIT_SECTION);
  if (body === null) {
    if (!opts.requireSection && writes.length === 0) return [];
    return [`缺少「## ${AUDIT_SECTION}」章節（表格欄位：${AUDIT_HEADER.join("｜")}；寫入類 API 每支至少一列，不需稽核事件名寫「${NO_AUDIT}」並在動作欄寫理由）`];
  }
  const table = parseTable(body);
  if (table === null) return [`「${AUDIT_SECTION}」必須是 markdown 表格，欄位：${AUDIT_HEADER.join("｜")}`];
  const missing = AUDIT_HEADER.filter((_, i) => colIndex(table.header, KEYS[i]) < 0);
  if (missing.length > 0) return [`「${AUDIT_SECTION}」表格缺少欄位：${missing.join("、")}（欄位要有 ${AUDIT_HEADER.join("｜")}）`];
  const rows = parseAuditEvents(sdText);
  if (rows.length === 0) return [`「${AUDIT_SECTION}」至少要有一列（寫入類 API 要有稽核事件，或事件名寫「${NO_AUDIT}」並寫理由）`];
  const logNames = new Set(parseLogEvents(sdText).map((r) => r.name));
  const out = rows.flatMap((r) => checkRow(r, logNames));
  const seen = new Set<string>();
  for (const r of rows.filter((x) => x.name !== NO_AUDIT)) {
    if (seen.has(r.name)) out.push(`稽核事件名「${r.name}」重複，事件名要唯一`);
    seen.add(r.name);
  }
  if (apis.length > 0) {
    for (const r of rows) if (!apis.some((a) => noSpace(a.title) === noSpace(r.api))) out.push(`稽核事件「${r.name}」對應的 API「${r.api}」不在 SD 的 API 說明裡（API 名稱要與「### 標題」一致）`);
    for (const a of writes) {
      if (!rows.some((r) => noSpace(r.api) === noSpace(a.title))) out.push(`寫入類 API「${a.title}」（${a.method?.toUpperCase()}）沒有稽核事件：「${AUDIT_SECTION}」加一列，或事件名寫「${NO_AUDIT}」並在動作欄寫理由`);
    }
  }
  return out;
}
