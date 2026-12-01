// 驗證師抽查日誌事件（批次 2S-b）。純文字加讀檔檢查，回傳違規逐項說明（空陣列＝合格）。
// verify.md：「## 日誌事件抽查」表（事件名｜結果｜位置）——SD「日誌事件」表與「稽核事件」表（不含「不需稽核」）每一列各一列，結果只能「通過」「不通過」；
// 結果為「通過」時位置要寫檔案路徑加行號或方法，有專案目錄就打開該檔案，確認在專案內、存在、且檔案內容真的出現該事件名；
// 有任何「不通過」時整體結論不可是 PASS。限制：只確認事件名字串出現在所指的檔案，查不到是否在對的位置、是否真的會被執行。
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileOf, LOCATOR_RE } from "./failure-impl-check.js";
import { parseLogEvents } from "./sd-log-event-check.js";
import { auditEventNames } from "./sd-audit-event-check.js";
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";

export const LOG_VERIFY_SECTION = "日誌事件抽查";
const HEADER: readonly string[] = ["事件名", "結果", "位置"];
const RESULT_PASS = "通過";
const RESULT_FAIL = "不通過";
const MAX_SCAN_BYTES = 2 * 1024 * 1024;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();

/** 位置檔案是否在專案內、存在、且內容含事件名；有問題回說明，沒問題回 null。檔案太大（超過 2 MB）只確認存在。 */
function checkLocation(name: string, location: string, projectDir: string): string | null {
  const file = fileOf(location);
  if (file === null) return null; // 格式問題由呼叫端回報
  const abs = path.resolve(projectDir, file);
  if (path.relative(projectDir, abs).startsWith("..")) return `位置 ${file} 不在專案目錄內`;
  if (!existsSync(abs)) return `位置 ${file} 在專案中不存在`;
  try {
    if (statSync(abs).size > MAX_SCAN_BYTES) return null;
    return readFileSync(abs, "utf-8").includes(name) ? null : `位置 ${file} 的內容找不到事件名「${name}」（要寫實際記錄這個事件的檔案）`;
  } catch {
    return `位置 ${file} 無法讀取`;
  }
}

export function checkLogEventVerification(verifyText: string, sdText: string, fileName: string, projectDir: string | null | undefined): string[] {
  const events = [...parseLogEvents(sdText).map((e) => ({ name: e.name })), ...auditEventNames(sdText).map((name) => ({ name }))];
  if (events.length === 0) return []; // SD 沒有日誌事件由 SD 檢查回報
  const hint = `表格欄位：${HEADER.join("｜")}，SD「日誌事件」「稽核事件」每一列各一列，結果填「${RESULT_PASS}」或「${RESULT_FAIL}」，位置寫記錄該事件的檔案路徑加行號或方法（例如 src/api/login.js:42）`;
  const body = extractSection(verifyText, LOG_VERIFY_SECTION);
  if (body === null) return [`${fileName} 缺少「## ${LOG_VERIFY_SECTION}」章節（${hint}）`];
  const table = parseTable(body);
  if (table === null) return [`${fileName}「${LOG_VERIFY_SECTION}」必須是 markdown 表格，${hint}`];
  const idx = HEADER.map((k) => table.header.findIndex((h) => clean(h).includes(k)));
  if (idx.some((i) => i < 0)) return [`${fileName}「${LOG_VERIFY_SECTION}」表格缺少欄位（${hint}）`];
  const rows = table.rows.map((r) => ({ name: clean(r[idx[0]]), result: clean(r[idx[1]]), location: clean(r[idx[2]]) }));
  const out: string[] = [];
  for (const e of events) {
    const where = `${fileName}「${LOG_VERIFY_SECTION}」事件「${e.name}」`;
    const row = rows.find((r) => r.name === e.name);
    if (!row) out.push(`${where}沒有抽查列`);
    else if (row.result !== RESULT_PASS && row.result !== RESULT_FAIL) out.push(`${where}結果「${row.result}」不合法（只能填「${RESULT_PASS}」或「${RESULT_FAIL}」）`);
    else if (row.result === RESULT_PASS) {
      if (fileOf(row.location) === null || !LOCATOR_RE.test(row.location)) out.push(`${where}的位置要寫檔案路徑加行號或方法（例如 src/api/login.js:42）：${row.location.slice(0, 40)}`);
      else if (projectDir) {
        const problem = checkLocation(e.name, row.location, projectDir);
        if (problem) out.push(`${where}${problem}`);
      }
    }
  }
  const verdict = verifyText.split(/\r\n|\r|\n/).find((l) => l.trim() !== "")?.trim().toUpperCase() ?? "";
  if (verdict.startsWith("PASS") && rows.some((r) => r.result === RESULT_FAIL)) out.push(`${fileName}「${LOG_VERIFY_SECTION}」有結果為「${RESULT_FAIL}」的列，整體結論不可以是 PASS`);
  return out;
}
