// 高風險規格驗證師的交叉核對檢查（批次 3）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// spec-check.md：「## 高風險交叉核對」表（核對項｜結果｜依據）固定四列：
//   非功能需求↔架構決策、非功能需求↔DB 並發設計、非功能需求↔SD 資源上限、架構決策↔SD 失敗模式；
// 結果只能「通過」「不通過」，依據寫對照到哪些文件的哪些項目；有任何「不通過」時第一行不可是 PASS。
// 只檢查四項都有核對、有依據；核對內容是否正確由使用者與審查員判斷（程式看不出驗證師是否真的比對了文件）。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";

export const CROSS_SECTION = "高風險交叉核對";
const HEADER: readonly string[] = ["核對項", "結果", "依據"];
const RESULT_PASS = "通過";
const RESULT_FAIL = "不通過";
const MIN_BASIS_CHARS = 4;

/** 固定核對項：name 是顯示名稱，keys 是核對項儲存格要同時包含的關鍵字（容許不同寫法的連接符號）。 */
export const CROSS_ITEMS: ReadonlyArray<{ name: string; keys: readonly string[] }> = [
  { name: "非功能需求↔架構決策", keys: ["非功能需求", "架構"] },
  { name: "非功能需求↔DB 並發設計", keys: ["非功能需求", "DB"] },
  { name: "非功能需求↔SD 資源上限", keys: ["非功能需求", "資源上限"] },
  { name: "架構決策↔SD 失敗模式", keys: ["架構", "失敗模式"] },
];

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "").toUpperCase();

export function checkSpecCrossCheck(text: string, fileName: string): string[] {
  const hint = `表格欄位：${HEADER.join("｜")}，固定四列（${CROSS_ITEMS.map((i) => i.name).join("、")}），結果填「${RESULT_PASS}」或「${RESULT_FAIL}」，依據寫對照到哪些文件的哪些項目`;
  const body = extractSection(text, CROSS_SECTION);
  if (body === null) return [`${fileName} 缺少「## ${CROSS_SECTION}」章節（高風險需求要寫，${hint}）`];
  const table = parseTable(body);
  if (table === null) return [`${fileName}「${CROSS_SECTION}」必須是 markdown 表格，${hint}`];
  const idx = HEADER.map((k) => table.header.findIndex((h) => clean(h).includes(k)));
  if (idx.some((i) => i < 0)) return [`${fileName}「${CROSS_SECTION}」表格缺少欄位（${hint}）`];
  const rows = table.rows.map((r) => ({ item: noSpace(clean(r[idx[0]])), result: clean(r[idx[1]]), basis: clean(r[idx[2]]) }));
  const out: string[] = [];
  for (const it of CROSS_ITEMS) {
    const row = rows.find((r) => it.keys.every((k) => r.item.includes(noSpace(k))));
    if (!row) out.push(`${fileName}「${CROSS_SECTION}」缺少「${it.name}」的核對列`);
    else if (row.result !== RESULT_PASS && row.result !== RESULT_FAIL) out.push(`${fileName}「${CROSS_SECTION}」「${it.name}」結果「${row.result}」不合法（只能填「${RESULT_PASS}」或「${RESULT_FAIL}」）`);
    else if (row.basis.replace(/\s/g, "").length < MIN_BASIS_CHARS) out.push(`${fileName}「${CROSS_SECTION}」「${it.name}」依據沒有寫：寫對照到哪些文件的哪些項目與看到了什麼`);
  }
  const verdict = text.split(/\r\n|\r|\n/).find((l) => l.trim() !== "")?.trim().toUpperCase() ?? "";
  if (verdict.startsWith("PASS") && rows.some((r) => r.result === RESULT_FAIL)) out.push(`${fileName}「${CROSS_SECTION}」有結果為「${RESULT_FAIL}」的列，第一行不可以是 PASS（改判 FAIL 並依錯在哪份文件填 rootCause）`);
  return out;
}
