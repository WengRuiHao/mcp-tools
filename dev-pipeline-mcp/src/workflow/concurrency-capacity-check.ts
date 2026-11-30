// 高風險 DB 設計「並發與容量設計」章節檢查（批次 2-b）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 章節寫在 02-db.md：表格「資料表｜預估資料量｜並行衝突處理｜冪等鍵」，本次 CREATE TABLE 的每張表一列。
// 冪等鍵欄位必須存在，且 SQL 對這些欄位（或其子集）有主鍵或 UNIQUE 約束；不適用要寫理由。
// 只檢查有寫、有數字或標明待客戶確認、冪等鍵真的有唯一約束；數字與策略合不合理由使用者與審查員判斷。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import type { SqlTable } from "./sql-schema-parse.js";

export const CONCURRENCY_SECTION = "並發與容量設計";
export const CONCURRENCY_HEADER: readonly string[] = ["資料表", "預估資料量", "並行衝突處理", "冪等鍵"];
const PENDING = "待客戶確認";
const NOT_APPLICABLE = "不適用";
const MIN_REASON_CHARS = 4;
const VAGUE_RE = /可能|視需要|視情況|看情況|再說|待定|之後再/;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();

/** 冪等鍵欄位（頓號、逗號分隔）是否被主鍵或 UNIQUE 約束涵蓋：存在一組唯一欄位，是這些欄位的子集。 */
function coveredByUnique(table: SqlTable, key: readonly string[]): boolean {
  const keySet = new Set(key.map((k) => k.toLowerCase()));
  const groups = [table.primaryKey, ...table.uniques].filter((g) => g.length > 0);
  return groups.some((g) => g.every((c) => keySet.has(c.toLowerCase())));
}

function checkRow(table: SqlTable, row: { volume: string; conflict: string; key: string }): string[] {
  const out: string[] = [];
  const n = table.name;
  if (row.volume === "") out.push(`「${n}」的預估資料量沒有內容：寫數字加單位（例如「500 萬筆，每年成長 100 萬」）或「${PENDING}」`);
  else if (!row.volume.includes(PENDING) && !/\d/.test(row.volume)) out.push(`「${n}」的預估資料量要寫數字（還沒有答案寫「${PENDING}」）：${row.volume.slice(0, 30)}`);
  if (row.conflict.replace(/\s/g, "").length < MIN_REASON_CHARS) out.push(`「${n}」的並行衝突處理沒有寫清楚：寫同時寫入同一筆時怎麼處理（例如樂觀鎖 version 欄位、唯一約束擋重複、單一寫入者無並行）`);
  else if (VAGUE_RE.test(row.conflict)) out.push(`「${n}」的並行衝突處理不可用「可能」「視需要」等模糊字眼，要寫確定的做法`);
  if (row.key.startsWith(NOT_APPLICABLE)) {
    if (row.key.replace(new RegExp(`^${NOT_APPLICABLE}[：:，,\\s]*`), "").replace(/\s/g, "").length < MIN_REASON_CHARS) out.push(`「${n}」的冪等鍵寫了不適用：要寫理由（「${NOT_APPLICABLE}：理由」）`);
    return out;
  }
  if (row.key === "") {
    out.push(`「${n}」的冪等鍵沒有內容：寫防重複送出的欄位（頓號分隔），或「${NOT_APPLICABLE}：理由」`);
    return out;
  }
  const cols = row.key.split(/[、,，]/).map((c) => c.trim()).filter(Boolean);
  const unknown = cols.filter((c) => !table.columns.some((x) => x.toLowerCase() === c.toLowerCase()));
  if (unknown.length > 0) out.push(`「${n}」的冪等鍵欄位 ${unknown.join("、")} 不在 SQL 的欄位內`);
  else if (!coveredByUnique(table, cols)) out.push(`「${n}」的冪等鍵（${cols.join("、")}）在 SQL 沒有主鍵或 UNIQUE 約束：沒有唯一約束擋不住重複送出，請在 02-db.sql 加 UNIQUE（或 CREATE UNIQUE INDEX）`);
  return out;
}

export function checkConcurrencyCapacity(mdText: string, sqlTables: readonly SqlTable[]): string[] {
  if (sqlTables.length === 0) return [];
  const body = extractSection(mdText, CONCURRENCY_SECTION);
  if (body === null) return [`02-db.md 缺少「## ${CONCURRENCY_SECTION}」章節（高風險需求要寫，表格欄位：${CONCURRENCY_HEADER.join("｜")}，本次新建的每張表一列：${sqlTables.map((t) => t.name).join("、")}）`];
  const table = parseTable(body);
  if (table === null) return [`「${CONCURRENCY_SECTION}」必須是 markdown 表格，欄位：${CONCURRENCY_HEADER.join("｜")}`];
  const col = (word: string): number => table.header.findIndex((h) => clean(h).includes(word));
  const idx = CONCURRENCY_HEADER.map(col);
  const missing = CONCURRENCY_HEADER.filter((_, i) => idx[i] < 0);
  if (missing.length > 0) return [`「${CONCURRENCY_SECTION}」表格缺少欄位：${missing.join("、")}（欄位要有 ${CONCURRENCY_HEADER.join("｜")}）`];
  const rows = new Map(table.rows.map((r) => [clean(r[idx[0]]), { volume: clean(r[idx[1]]), conflict: clean(r[idx[2]]), key: clean(r[idx[3]]) }]));
  return sqlTables.flatMap((t) => {
    const row = rows.get(t.name);
    return row ? checkRow(t, row) : [`「${CONCURRENCY_SECTION}」缺少資料表「${t.name}」一列`];
  });
}
