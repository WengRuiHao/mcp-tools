// 推進到 implemented 前，檢查 02-implementation.md 的「SD 對照表」與「移除邏輯說明」。
// 目的：命名（INPUT／OUTPUT／型別／欄位）與商業邏輯逐項對回 SD，並交代被拿掉的舊邏輯。
import { extractSection } from "./reuse-record-check.js";
import { tableDataRows } from "./md-table.js";

export const SD_TRACE_HEADING = "SD 對照表";
export const REMOVED_LOGIC_HEADING = "移除邏輯說明";
export const SD_TRACE_STATUSES: readonly string[] = ["一致", "不適用"];
const MIN_COLUMNS = 4;

const clean = (cell: string): string => cell.replace(/[`*_]/g, "").trim();

/** 「SD 對照表」：SD 項目（原文）｜程式碼位置｜狀態（一致／不適用）｜說明。回傳不合格原因，空陣列代表通過。 */
export function checkSdTrace(text: string, fileName: string): string[] {
  const body = extractSection(text, SD_TRACE_HEADING);
  if (body === null) return [`${fileName} 缺少「## ${SD_TRACE_HEADING}」一節`];
  const rows = tableDataRows(body);
  if (rows === null) return [`${fileName}「${SD_TRACE_HEADING}」必須是 markdown 表格，欄位：SD 項目（原文）｜程式碼位置（檔案:行）｜狀態（一致／不適用）｜說明`];
  if (rows.length === 0) return [`${fileName}「${SD_TRACE_HEADING}」沒有任何資料列；SD 的 INPUT／OUTPUT 欄位與型別名稱、每條檢核與商業規則都要逐項一列`];
  const problems = rows.flatMap((r, i) => {
    const where = `${fileName}「${SD_TRACE_HEADING}」第 ${i + 1} 列`;
    if (r.length < MIN_COLUMNS) return [`${where}欄位不足（至少 ${MIN_COLUMNS} 欄）`];
    const [item, location, status, note] = r.map(clean);
    const out: string[] = [];
    if (item === "") out.push(`${where}SD 項目空白`);
    if (!SD_TRACE_STATUSES.includes(status)) out.push(`${where}狀態「${status}」不合法（只能是：${SD_TRACE_STATUSES.join("、")}；對不上就先改程式碼，不能留著）`);
    else if (status === "一致" && location === "") out.push(`${where}狀態為「一致」，程式碼位置必填`);
    else if (status === "不適用" && note === "") out.push(`${where}狀態為「不適用」，說明必填（為什麼這票不用實作這一項）`);
    return out;
  });
  const removed = extractSection(text, REMOVED_LOGIC_HEADING);
  if (removed === null || removed.replace(/^#.*$/m, "").trim() === "") {
    problems.push(`${fileName} 缺少「## ${REMOVED_LOGIC_HEADING}」一節（用 git diff 看被刪除的行，逐項說明為什麼拿掉、SD 哪裡要求；沒有刪除任何邏輯就寫「無」）`);
  }
  return problems;
}
