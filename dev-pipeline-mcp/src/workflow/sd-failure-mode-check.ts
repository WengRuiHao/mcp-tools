// 高風險 SD「失敗模式」與「資源上限」章節檢查（批次 2-c）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 失敗模式表「API｜失敗情境｜處理方式｜留下什麼痕跡」：SD「API 說明」底下每支 API 都要有五種情境（逾時、重複請求、並行衝突、下游不可用、空值）各一列；
// 資源上限表「資源｜上限｜超過時怎麼辦」至少一列。只檢查有寫、處理方式確定（不模糊）、上限有數字；處理得好不好由審查員判斷。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import { parseApiRequirements } from "./traceability-check.js";

export const FAILURE_SECTION = "失敗模式";
export const RESOURCE_SECTION = "資源上限";
export const FAILURE_HEADER: readonly string[] = ["API", "失敗情境", "處理方式", "留下什麼痕跡"];
export const RESOURCE_HEADER: readonly string[] = ["資源", "上限", "超過時怎麼辦"];
export const FAILURE_SCENARIOS: ReadonlyArray<{ name: string; match: RegExp }> = [
  { name: "逾時", match: /逾時|超時|timeout/i },
  { name: "重複請求", match: /重複|冪等|idempot/i },
  { name: "並行衝突", match: /並行|同時|衝突|競爭/ },
  { name: "下游不可用", match: /不可用|下游.*(?:失敗|異常|掛)|斷線/ },
  { name: "空值", match: /空值|空白|null|必填|缺漏/i },
];
const NOT_APPLICABLE = "不適用";
const MIN_TEXT_CHARS = 4;
const VAGUE_RE = /可能|視需要|視情況|看情況|適當|必要時|再說|待定/;

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
const colIndex = (header: readonly string[], word: string): number => header.findIndex((h) => clean(h).includes(word));

export interface FailureModeRow {
  api: string;
  scenario: string;
  handling: string;
  trace: string;
}

type Tbl = NonNullable<ReturnType<typeof parseTable>>;

/** 讀章節表格；回傳錯誤文字或表格與欄位位置（欄位依 want 順序，用「包含」比對）。 */
function readTable(text: string, section: string, want: readonly string[], keys: readonly string[]): { error: string } | { table: Tbl; idx: number[] } {
  const body = extractSection(text, section);
  if (body === null) return { error: `缺少「## ${section}」章節（高風險需求的 SD 要寫，表格欄位：${want.join("｜")}）` };
  const table = parseTable(body);
  if (table === null) return { error: `「${section}」必須是 markdown 表格，欄位：${want.join("｜")}` };
  const idx = keys.map((k) => colIndex(table.header, k));
  const missing = want.filter((_, i) => idx[i] < 0);
  if (missing.length > 0) return { error: `「${section}」表格缺少欄位：${missing.join("、")}（欄位要有 ${want.join("｜")}）` };
  return { table, idx };
}

/** 失敗模式表的每一列（章節或表格有問題回空陣列）；供後續把逾時、冪等、速率限制帶進介面執行條件使用。 */
export function parseFailureModes(sdText: string): FailureModeRow[] {
  const t = readTable(sdText, FAILURE_SECTION, FAILURE_HEADER, ["API", "失敗情境", "處理方式", "痕跡"]);
  if ("error" in t) return [];
  return t.table.rows.map((r) => ({ api: clean(r[t.idx[0]]), scenario: clean(r[t.idx[1]]), handling: clean(r[t.idx[2]]), trace: clean(r[t.idx[3]]) }));
}

function checkHandling(api: string, scenario: string, handling: string, trace: string): string[] {
  const where = `API「${api}」的「${scenario}」`;
  const out: string[] = [];
  if (handling.startsWith(NOT_APPLICABLE)) {
    if (handling.replace(new RegExp(`^${NOT_APPLICABLE}[：:，,\\s]*`), "").replace(/\s/g, "").length < MIN_TEXT_CHARS) out.push(`${where}寫了不適用：要寫理由（「${NOT_APPLICABLE}：理由」）`);
  } else if (handling.replace(/\s/g, "").length < MIN_TEXT_CHARS) out.push(`${where}處理方式沒有寫清楚：寫確定的做法（例如「3 秒逾時後回 504，不重試」），不適用寫「${NOT_APPLICABLE}：理由」`);
  else if (VAGUE_RE.test(handling)) out.push(`${where}處理方式不可用「可能」「視需要」等模糊字眼，要寫確定的做法`);
  if (trace === "") out.push(`${where}留下什麼痕跡沒有寫：寫出事後查得到的證據（log、指標或資料庫紀錄）；沒有痕跡就寫「無」並說明原因`);
  return out;
}

function checkFailureTable(text: string): string[] {
  const t = readTable(text, FAILURE_SECTION, FAILURE_HEADER, ["API", "失敗情境", "處理方式", "痕跡"]);
  if ("error" in t) return [t.error];
  const rows = t.table.rows.map((r) => ({ api: clean(r[t.idx[0]]), scenario: clean(r[t.idx[1]]), handling: clean(r[t.idx[2]]), trace: clean(r[t.idx[3]]) }));
  const apis = parseApiRequirements(text).map((a) => a.title.trim());
  const sameApi = (cell: string, title: string): boolean => noSpace(cell) === noSpace(title);
  const out: string[] = [];
  if (apis.length > 0) {
    for (const name of new Set(rows.map((r) => r.api))) if (!apis.some((a) => sameApi(name, a))) out.push(`「${FAILURE_SECTION}」列出的 API「${name}」不在 SD 的 API 說明裡（API 名稱要與「### 標題」一致）`);
  }
  for (const api of apis) {
    for (const s of FAILURE_SCENARIOS) {
      const row = rows.find((r) => sameApi(r.api, api) && s.match.test(r.scenario));
      if (!row) out.push(`API「${api}」缺少「${s.name}」一列：「${FAILURE_SECTION}」每支 API 都要寫逾時、重複請求、並行衝突、下游不可用、空值，不適用也要列出並寫「${NOT_APPLICABLE}：理由」`);
      else out.push(...checkHandling(api, s.name, row.handling, row.trace));
    }
  }
  if (apis.length === 0) for (const r of rows) out.push(...checkHandling(r.api, r.scenario, r.handling, r.trace));
  return out;
}

function checkResourceTable(text: string): string[] {
  const t = readTable(text, RESOURCE_SECTION, RESOURCE_HEADER, ["資源", "上限", "超過"]);
  if ("error" in t) return [t.error];
  if (t.table.rows.length === 0) return [`「${RESOURCE_SECTION}」至少要有一列（例如資料庫連線池、單次請求筆數、佇列長度）`];
  return t.table.rows.flatMap((r) => {
    const [name, limit, over] = [clean(r[t.idx[0]]), clean(r[t.idx[1]]), clean(r[t.idx[2]])];
    const out: string[] = [];
    if (!/\d/.test(limit)) out.push(`「${RESOURCE_SECTION}」的「${name}」上限要寫數字加單位（例如「20 條」）：${limit.slice(0, 30)}`);
    if (over.replace(/\s/g, "").length < MIN_TEXT_CHARS) out.push(`「${RESOURCE_SECTION}」的「${name}」超過時怎麼辦沒有寫清楚（例如排隊 3 秒後回 503）`);
    else if (VAGUE_RE.test(over)) out.push(`「${RESOURCE_SECTION}」的「${name}」超過時怎麼辦不可用「可能」「視需要」等模糊字眼`);
    return out;
  });
}

export function checkSdFailureModes(sdText: string): string[] {
  return [...checkFailureTable(sdText), ...checkResourceTable(sdText)];
}
