// 高風險工程師交件檢查（批次 2-d）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 後端 impl-be.md：「## 失敗模式落地」表（API｜失敗情境｜對應程式與位置）——SD 失敗模式表的每一列（SD 寫「不適用」者除外）都要有對應列，位置要有檔案路徑加行號或方法；
// 前後端都有「## 失敗處理自檢」表（項目｜結果｜說明），固定項目各一列。有專案目錄時檢查位置的檔案存在且在專案內。
// 只檢查有對應、檔案存在；程式是否真的處理了那個失敗情境由驗證師逐列核對（批次 2-e）。
import { existsSync } from "node:fs";
import path from "node:path";
import { FAILURE_SCENARIOS, parseFailureModes } from "./sd-failure-mode-check.js";
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";

export const FAILURE_LANDING_SECTION = "失敗模式落地";
export const FAILURE_SELF_CHECK_SECTION = "失敗處理自檢";
export const BE_SELF_CHECK_ITEMS: readonly string[] = ["逾時", "重複請求", "並行衝突", "下游失敗", "空值", "資源上限", "留下痕跡"];
export const FE_SELF_CHECK_ITEMS: readonly string[] = ["防重複點擊", "失敗提示", "空值輸入", "逾時等待"];
const RESULT_DONE = "已做";
const RESULT_NA = "不適用";
const LANDING_HEADER: readonly string[] = ["API", "失敗情境", "對應程式與位置"];
const FILE_RE = /[\w@.\-/\\]+\.[A-Za-z][A-Za-z0-9]{0,5}/;
export const LOCATOR_RE = /:\d+|\w+\s*\(/;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
export const scenarioKey = (s: string): string => FAILURE_SCENARIOS.find((x) => x.match.test(s))?.name ?? noSpace(s);

/** 位置文字中的檔案路徑（去掉 ./ 與行號）；沒有回 null。 */
export function fileOf(location: string): string | null {
  const m = FILE_RE.exec(location);
  return m ? m[0].replace(/^\.\//, "").replace(/\\/g, "/") : null;
}

export function checkFailureLanding(implText: string, sdText: string, fileName: string, projectDir: string | null | undefined): string[] {
  const required = parseFailureModes(sdText).filter((r) => !r.handling.startsWith(RESULT_NA));
  if (required.length === 0) return [];
  const body = extractSection(implText, FAILURE_LANDING_SECTION);
  const hint = `表格欄位：${LANDING_HEADER.join("｜")}，SD「失敗模式」每一列各一列，位置寫檔案路徑加行號或方法（例如 src/api/login.js:42）`;
  if (body === null) return [`${fileName} 缺少「## ${FAILURE_LANDING_SECTION}」章節（高風險需求要寫，${hint}）`];
  const table = parseTable(body);
  if (table === null) return [`${fileName}「${FAILURE_LANDING_SECTION}」必須是 markdown 表格，${hint}`];
  const idx = ["API", "失敗情境", "位置"].map((k) => table.header.findIndex((h) => clean(h).includes(k)));
  if (idx.some((i) => i < 0)) return [`${fileName}「${FAILURE_LANDING_SECTION}」表格缺少欄位（${hint}）`];
  const rows = table.rows.map((r) => ({ api: noSpace(clean(r[idx[0]])), scenario: scenarioKey(clean(r[idx[1]])), location: clean(r[idx[2]]) }));
  const out: string[] = [];
  for (const need of required) {
    const row = rows.find((r) => r.api === noSpace(need.api) && r.scenario === scenarioKey(need.scenario));
    const name = `API「${need.api}」的「${scenarioKey(need.scenario)}」`;
    if (!row) {
      out.push(`${fileName}「${FAILURE_LANDING_SECTION}」${name}沒有對應列`);
      continue;
    }
    const file = fileOf(row.location);
    if (file === null || !LOCATOR_RE.test(row.location)) {
      out.push(`${fileName}「${FAILURE_LANDING_SECTION}」${name}的位置要寫檔案路徑加行號或方法（例如 src/api/login.js:42）：${row.location.slice(0, 40)}`);
      continue;
    }
    if (!projectDir) continue;
    const abs = path.resolve(projectDir, file);
    if (path.relative(projectDir, abs).startsWith("..")) out.push(`${fileName}「${FAILURE_LANDING_SECTION}」${name}的位置 ${file} 不在專案目錄內`);
    else if (!existsSync(abs)) out.push(`${fileName}「${FAILURE_LANDING_SECTION}」${name}的位置 ${file} 在專案中不存在`);
  }
  return out;
}

/** 固定自檢表：每個標準項目一列（項目欄含關鍵字），結果只能「已做」或「不適用」，兩者都要寫說明。 */
export function checkFailureSelfCheck(text: string, fileName: string, items: readonly string[]): string[] {
  const where = `${fileName}「${FAILURE_SELF_CHECK_SECTION}」`;
  const example = `表格欄位：項目｜結果｜說明，固定項目各一列：${items.join("、")}；結果填「${RESULT_DONE}」或「${RESULT_NA}」，說明寫在哪裡做了什麼（不適用寫理由）`;
  const body = extractSection(text, FAILURE_SELF_CHECK_SECTION);
  if (body === null) return [`${fileName} 缺少「## ${FAILURE_SELF_CHECK_SECTION}」章節（高風險需求要寫，${example}）`];
  const table = parseTable(body);
  if (table === null) return [`${where}必須是 markdown 表格，${example}`];
  const out: string[] = [];
  for (const item of items) {
    const row = table.rows.find((r) => clean(r[0]).includes(item));
    if (!row) {
      out.push(`${where}缺少自檢項目「${item}」`);
      continue;
    }
    const [result, note] = [clean(row[1]), clean(row[2])];
    if (result !== RESULT_DONE && result !== RESULT_NA) out.push(`${where}「${item}」結果「${result}」不合法（只能填「${RESULT_DONE}」或「${RESULT_NA}」）`);
    else if (note === "") out.push(result === RESULT_NA ? `${where}「${item}」結果為「${RESULT_NA}」，說明必須寫理由` : `${where}「${item}」結果為「${RESULT_DONE}」，說明必須寫在哪裡做了什麼`);
  }
  return out;
}
