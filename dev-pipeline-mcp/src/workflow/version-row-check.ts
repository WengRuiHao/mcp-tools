// SA／SD 版本管控歷程的「單一版次」規則（只用於 SA 與 SD，資料表結構文件與 ER 圖不套用）：
// (a) 最後一列修訂說明要簡短、不含流程用語；(b) 同一工作項目內不新增版次列（列數不得超過第一次 write 記下的列數）；
// (c) 最後一列修訂單位要等於專案登記的修訂單位（空字串＝必須留空，避免 AI 自行填假值）。
import { parseTable } from "./md-table.js";
import { extractSection } from "./reuse-record-check.js";
import { VERSION_HISTORY_HEADING, VERSION_HISTORY_HEADER } from "./version-history-check.js";

/** 修訂說明字數上限（去掉前後空白後的字元數）。 */
export const MAX_REVISION_NOTE_CHARS = 60;
/** 流程用語：修訂說明寫的是「文件內容改了什麼」，不是「流程怎麼走到這裡」。詞彙刻意保守，避免誤擋正常內容。 */
export const PROCESS_WORDS: readonly string[] = ["審查意見", "審查者意見", "打回", "使用者決定", "依審查", "依意見調整", "依使用者意見"];

const clean = (cell: string): string => cell.replace(/[`*_]/g, "").trim();

function versionRows(text: string): string[][] | null {
  const body = extractSection(text, VERSION_HISTORY_HEADING);
  const table = body === null ? null : parseTable(body);
  if (!table) return null;
  const header = table.header.map(clean);
  if (header.length !== VERSION_HISTORY_HEADER.length || header.some((h, i) => h !== VERSION_HISTORY_HEADER[i])) return null;
  return table.rows;
}

/** 版本管控歷程的資料列數；缺章節、缺表格或表頭不對回 null（結構問題由 checkVersionHistory 回報）。 */
export function countVersionRows(text: string): number | null {
  return versionRows(text)?.length ?? null;
}

export interface VersionRowContext {
  /** 第一次 write 時記下的列數；沒有就不檢查列數。 */
  baselineRows?: number | undefined;
  /** 承接案：承接當下的列數；最後必須比它多（本次新增一列）。 */
  inheritedRows?: number | undefined;
  /** 專案登記的修訂單位；null／undefined＝沒登記（舊專案）不檢查，空字串＝必須留空。 */
  revisionUnit?: string | null | undefined;
}

/** 列數基準檢查（SA／SD／資料表結構文件／系統 ER 圖共用）：列數超過第一次 write 記下的基準回報違規。 */
export function checkVersionRowCount(text: string, fileName: string, baselineRows: number | undefined): string[] {
  const rows = versionRows(text);
  if (!rows || baselineRows === undefined || rows.length <= baselineRows) return [];
  return [`${fileName}「${VERSION_HISTORY_HEADING}」目前有 ${rows.length} 列，第一次寫入時是 ${baselineRows} 列：同一個工作項目內請修改同一個版次列，不要新增版次`];
}

/** 最後一列的修訂說明、修訂單位，加上列數基準；回傳違規逐項說明（空陣列＝合格）。fileName 只用於訊息。 */
export function checkVersionRowRules(text: string, fileName: string, ctx: VersionRowContext = {}): string[] {
  const rows = versionRows(text);
  if (!rows || rows.length === 0) return []; // 結構問題由 checkVersionHistory 回報
  const problems: string[] = [];
  const where = `${fileName}「${VERSION_HISTORY_HEADING}」最後一列`;
  const last = rows[rows.length - 1].map(clean);
  const note = last[2] ?? "";
  if ([...note].length > MAX_REVISION_NOTE_CHARS) problems.push(`${where}修訂說明共 ${[...note].length} 字，超過 ${MAX_REVISION_NOTE_CHARS} 字上限；請改成一句話說明這一版的內容（例如「新增訂單取消流程」），不要寫過程與原因`);
  const hit = PROCESS_WORDS.find((w) => note.includes(w));
  if (hit) problems.push(`${where}修訂說明含流程用語「${hit}」；請只寫這一版的內容是什麼（一句話），審查、打回、使用者決定這類流程過程不要寫進版本歷程`);
  problems.push(...checkVersionRowCount(text, fileName, ctx.baselineRows));
  if (ctx.inheritedRows !== undefined && rows.length <= ctx.inheritedRows) problems.push(`${fileName}「${VERSION_HISTORY_HEADING}」仍是承接來的 ${rows.length} 列：承接案要在原有列之後新增一列（新版次大於上一列，修訂說明寫這次增修了什麼）`);
  if (ctx.revisionUnit !== undefined && ctx.revisionUnit !== null) {
    const unit = last[3] ?? "";
    if (ctx.revisionUnit === "" && unit !== "") problems.push(`${where}修訂單位「${unit}」不可自行填寫：這個專案登記的修訂單位是空白，這一欄請留空（不要填任何名稱）`);
    if (ctx.revisionUnit !== "" && unit !== ctx.revisionUnit) problems.push(`${where}修訂單位${unit === "" ? "是空白" : `「${unit}」`}：必須填專案登記的修訂單位「${ctx.revisionUnit}」（work_item get 回傳的 revisionUnit），不要自行填寫其他名稱`);
  }
  return problems;
}
