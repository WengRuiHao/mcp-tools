// 文件篇幅失控的軟性警示（SD、SA、資料表結構文件、mockup 共用）：只回警告，不擋寫入、不擋交件；觀察一段時間再決定是否改為擋回。
// 四類：整份過長、表格儲存格／業務邏輯步驟過長、標題放錯位置（理由／風險／取捨／測試策略／審查過程不屬於規格文件）、重複段落。
import { parseTable } from "./md-table.js";
import { extractSection } from "./reuse-record-check.js";

export const MAX_TABLE_CELL_CHARS = 60;
export const MAX_LOGIC_STEP_CHARS = 100;
/** 重複段落只比對夠長的非表格、非標題行（短句如「無」「同上」重複是正常的）。 */
export const MIN_DUPLICATE_CHARS = 30;
const MAX_EXAMPLES = 3;
/** 這些標題屬於設計理由或過程，不該出現在規格文件：SD 寫到 system-design.md 或最終回報，SA／DB 文件只寫規格本身。 */
const MISPLACED_HEADING_RE = /風險|取捨|為什麼|測試策略|設計理由|設計決策|審查意見|審查修正|歷史演變/;

interface CellRule {
  section: string;
  column: string;
  limit: number;
}

export interface BloatProfile {
  fileName: string;
  /** 放錯位置時的導向說明。 */
  redirect: string;
  maxBytes: number;
  /** 行數預算（依文件內容算，例如 SD 依 API 數量放寬）。 */
  lineBudget: (text: string) => number;
  cellRules?: readonly CellRule[];
  /** 業務邏輯編號步驟的字數上限（SD）。 */
  logicStepLimit?: number;
  /** 所有表格儲存格的字數上限（沒有指定欄位規則的文件）。 */
  anyCellLimit?: number;
}

const SD_REDIRECT = "系統層說明、設計理由、風險與取捨寫到專案層 system-design.md 或最終回報，03-sd.md 只留規格";
const apiCount = (text: string): number => (extractSection(text, "API 說明")?.match(/^###\s+\d+\./gm) ?? []).length;

export const SD_PROFILE: BloatProfile = {
  fileName: "03-sd.md",
  redirect: SD_REDIRECT,
  maxBytes: 48 * 1024,
  lineBudget: (text) => 60 + 40 * Math.max(1, apiCount(text)),
  cellRules: [
    { section: "共用方法清單", column: "說明", limit: MAX_TABLE_CELL_CHARS },
    { section: "共用回應與錯誤碼", column: "message", limit: MAX_TABLE_CELL_CHARS },
  ],
  logicStepLimit: MAX_LOGIC_STEP_CHARS,
};
export const SA_PROFILE: BloatProfile = {
  fileName: "01-sa.md",
  redirect: "技術實作、設計理由與風險不寫在 SA，SA 只寫客戶看得懂的需求、畫面與操作",
  maxBytes: 40 * 1024,
  lineBudget: () => 450,
  anyCellLimit: 120,
};
export const SCHEMA_PROFILE = (fileName: string): BloatProfile => ({
  fileName,
  redirect: "設計理由寫到最終回報，資料表結構文件只留欄位、索引、使用欄位對照與關聯",
  maxBytes: 40 * 1024,
  lineBudget: () => 600,
  cellRules: [{ section: "欄位清單", column: "說明", limit: MAX_TABLE_CELL_CHARS }],
});

const clean = (c: string): string => c.replace(/[`*_]/g, "").trim();
const len = (c: string): number => [...clean(c)].length;
const lineNo = (lines: readonly string[], i: number): number => i + 1;

function sizeWarnings(text: string, p: BloatProfile): string[] {
  const out: string[] = [];
  const bytes = Buffer.byteLength(text, "utf-8");
  const lines = text.split(/\r\n|\r|\n/).length;
  const budget = p.lineBudget(text);
  if (bytes > p.maxBytes) out.push(`${p.fileName} 整份 ${Math.ceil(bytes / 1024)}KB，超過約 ${Math.round(p.maxBytes / 1024)}KB：${p.redirect}，並精簡內容`);
  if (lines > budget) out.push(`${p.fileName} 共 ${lines} 行，超過依內容估的約 ${budget} 行：${p.redirect}，並精簡內容`);
  return out;
}

function cellWarnings(text: string, p: BloatProfile): string[] {
  const out: string[] = [];
  for (const rule of p.cellRules ?? []) {
    const body = extractSection(text, rule.section);
    const table = body === null ? null : parseTable(body);
    const col = table?.header.findIndex((h) => clean(h).toLowerCase() === rule.column.toLowerCase()) ?? -1;
    if (!table || col < 0) continue;
    const long = table.rows.map((r, i) => ({ i, n: len(r[col] ?? "") })).filter((x) => x.n > rule.limit);
    if (long.length > 0) out.push(`${p.fileName}「${rule.section}」的「${rule.column}」欄有 ${long.length} 格超過 ${rule.limit} 字（第 ${long.slice(0, MAX_EXAMPLES).map((x) => x.i + 1).join("、")} 列起）：每格寫一句話，理由與解釋不放這裡`);
  }
  if (p.anyCellLimit !== undefined) {
    const long = text.split(/\r\n|\r|\n/).map((l, i) => ({ l, i })).filter(({ l }) => l.trim().startsWith("|") && l.split("|").some((c) => len(c) > (p.anyCellLimit as number)));
    if (long.length > 0) out.push(`${p.fileName} 有 ${long.length} 個表格列的儲存格超過 ${p.anyCellLimit} 字（第 ${long.slice(0, MAX_EXAMPLES).map((x) => lineNo([], x.i)).join("、")} 行起）：表格每格寫一句話，長說明改成條列或精簡`);
  }
  return out;
}

/** 掃描標題與業務邏輯步驟；略過程式碼區塊。 */
function structureWarnings(text: string, p: BloatProfile): string[] {
  const out: string[] = [];
  const misplaced: string[] = [];
  const longSteps: number[] = [];
  let fenced = false;
  let inLogic = false;
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced) return;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      inLogic = /業務邏輯/.test(h[2] ?? "");
      if (MISPLACED_HEADING_RE.test(h[2] ?? "")) misplaced.push(`第 ${i + 1} 行「${(h[2] ?? "").trim()}」`);
      return;
    }
    if (p.logicStepLimit !== undefined && inLogic) {
      const m = /^\s*\d+[.、)）]\s*(.+)$/.exec(line);
      if (m && len(m[1] ?? "") > p.logicStepLimit) longSteps.push(i + 1);
    }
  });
  if (misplaced.length > 0) out.push(`${p.fileName} 有標題不屬於規格內容：${misplaced.slice(0, MAX_EXAMPLES).join("、")}${misplaced.length > MAX_EXAMPLES ? `等 ${misplaced.length} 處` : ""}。${p.redirect}`);
  if (longSteps.length > 0) out.push(`${p.fileName} 有 ${longSteps.length} 個業務邏輯步驟超過 ${p.logicStepLimit} 字（第 ${longSteps.slice(0, MAX_EXAMPLES).join("、")} 行起）：一步一件事，用純業務語言寫短句`);
  return out;
}

/** 可比對重複的行（去掉清單符號與多餘空白）；表格、標題、程式碼區塊與過短的行不算。 */
function comparableLines(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    if (/^\s*```/.test(raw)) fenced = !fenced;
    const line = raw.trim().replace(/^[-*]\s+|^\d+[.、)）]\s*/, "").replace(/\s+/g, " ");
    if (fenced || line.startsWith("|") || line.startsWith("#") || [...line].length < MIN_DUPLICATE_CHARS) continue;
    out.push(line);
  }
  return out;
}

function duplicateWarnings(text: string, p: BloatProfile): string[] {
  const seen = new Map<string, number>();
  for (const line of comparableLines(text)) seen.set(line, (seen.get(line) ?? 0) + 1);
  const dups = [...seen].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  if (dups.length === 0) return [];
  return [`${p.fileName} 有 ${dups.length} 段文字重複出現（例如「${[...dups[0][0]].slice(0, 24).join("")}…」${dups[0][1]} 次）：同一件事只在一處說明，其餘用連結或刪除`];
}

/** 兩份文件之間的重複：fileName 裡有 N 行與 otherName 逐字相同；只在一處說明，其餘用連結。 */
export function crossDocDuplicateWarnings(text: string, fileName: string, otherText: string, otherName: string): string[] {
  const other = new Set(comparableLines(otherText));
  const dups = [...new Set(comparableLines(text))].filter((l) => other.has(l));
  if (dups.length === 0) return [];
  return [`${fileName} 有 ${dups.length} 行與 ${otherName} 逐字重複（例如「${[...dups[0]].slice(0, 24).join("")}…」）：系統層說明只留在 ${otherName}，${fileName} 刪除或改成連結`];
}

/** 一份文件的篇幅警示；空陣列＝正常。 */
export function docBloatWarnings(text: string, profile: BloatProfile): string[] {
  return [...sizeWarnings(text, profile), ...cellWarnings(text, profile), ...structureWarnings(text, profile), ...duplicateWarnings(text, profile)];
}

const SCHEMA_DOC_RE = /^TableSchema\/[A-Za-z0-9_-]+\.md$/;

/** 依工作項目內的檔名挑門檻；不是受管文件回 null。 */
export function profileFor(filename: string): BloatProfile | null {
  if (filename === SD_PROFILE.fileName) return SD_PROFILE;
  if (filename === SA_PROFILE.fileName) return SA_PROFILE;
  return SCHEMA_DOC_RE.test(filename) ? SCHEMA_PROFILE(filename) : null;
}

/** mockup 單檔大小上限（bytes）：超過通常是內嵌了大量資料或重複的樣式。 */
export const MAX_MOCKUP_FILE_BYTES = 150 * 1024;

/** sa-mockup/ 內 html 檔過大的警示。files 為（相對檔名, 位元組數）。 */
export function mockupSizeWarnings(files: ReadonlyArray<{ name: string; bytes: number }>): string[] {
  return files.filter((f) => /\.html?$/i.test(f.name) && f.bytes > MAX_MOCKUP_FILE_BYTES).map((f) => `sa-mockup/${f.name} 有 ${Math.ceil(f.bytes / 1024)}KB，超過約 ${MAX_MOCKUP_FILE_BYTES / 1024}KB：mockup 只需要能操作的畫面與狀態切換，請精簡內嵌資料與重複樣式`);
}
