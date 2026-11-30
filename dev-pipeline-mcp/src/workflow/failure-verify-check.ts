// 高風險驗證師與測試師的失敗模式檢查（批次 2-e）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 驗證師 verify.md：「## 失敗模式核對」表（API｜失敗情境｜核對結果｜依據）——SD 失敗模式表每一列（SD 寫「不適用」者除外）各一列，
// 結果只能「通過」「不通過」，依據寫對照到的程式位置；有任何「不通過」時結論不可是 PASS。
// 測試師 test.md：每個「## 測試：名稱」可用「**對應失敗模式：** API／情境」標示，SD 失敗模式表每一列（不適用除外）至少要有一個測試案例對應。
// 只檢查有對應、有依據；核對與測試的內容是否正確由審查員判斷。
import { scenarioKey } from "./failure-impl-check.js";
import { parseFailureModes, type FailureModeRow } from "./sd-failure-mode-check.js";
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";
import { listHeadings } from "./sa-image-check.js";

export const FAILURE_VERIFY_SECTION = "失敗模式核對";
export const FAILURE_TEST_LABEL = "對應失敗模式";
const VERIFY_HEADER: readonly string[] = ["API", "失敗情境", "核對結果", "依據"];
const RESULT_PASS = "通過";
const RESULT_FAIL = "不通過";
const MIN_BASIS_CHARS = 4;
const TEST_PREFIX = "測試：";

const clean = (c: string | undefined): string => (c ?? "").replace(/[`*]/g, "").trim();
const noSpace = (s: string): string => s.replace(/\s+/g, "");
const required = (sdText: string): FailureModeRow[] => parseFailureModes(sdText).filter((r) => !r.handling.startsWith("不適用"));
const sameRow = (a: { api: string; scenario: string }, b: { api: string; scenario: string }): boolean => noSpace(a.api) === noSpace(b.api) && scenarioKey(a.scenario) === scenarioKey(b.scenario);
const nameOf = (r: { api: string; scenario: string }): string => `API「${r.api}」的「${scenarioKey(r.scenario)}」`;

export function checkFailureVerification(verifyText: string, sdText: string, fileName: string): string[] {
  const need = required(sdText);
  if (need.length === 0) return [];
  const hint = `表格欄位：${VERIFY_HEADER.join("｜")}，SD「失敗模式」每一列各一列，結果填「${RESULT_PASS}」或「${RESULT_FAIL}」，依據寫對照到的程式位置`;
  const body = extractSection(verifyText, FAILURE_VERIFY_SECTION);
  if (body === null) return [`${fileName} 缺少「## ${FAILURE_VERIFY_SECTION}」章節（高風險需求要寫，${hint}）`];
  const table = parseTable(body);
  if (table === null) return [`${fileName}「${FAILURE_VERIFY_SECTION}」必須是 markdown 表格，${hint}`];
  const idx = ["API", "失敗情境", "核對結果", "依據"].map((k) => table.header.findIndex((h) => clean(h).includes(k)));
  if (idx.some((i) => i < 0)) return [`${fileName}「${FAILURE_VERIFY_SECTION}」表格缺少欄位（${hint}）`];
  const rows = table.rows.map((r) => ({ api: clean(r[idx[0]]), scenario: clean(r[idx[1]]), result: clean(r[idx[2]]), basis: clean(r[idx[3]]) }));
  const out: string[] = [];
  for (const n of need) {
    const row = rows.find((r) => sameRow(r, n));
    if (!row) out.push(`${fileName}「${FAILURE_VERIFY_SECTION}」${nameOf(n)}沒有核對列`);
    else if (row.result !== RESULT_PASS && row.result !== RESULT_FAIL) out.push(`${fileName}「${FAILURE_VERIFY_SECTION}」${nameOf(n)}結果「${row.result}」不合法（只能填「${RESULT_PASS}」或「${RESULT_FAIL}」）`);
    else if (row.basis.replace(/\s/g, "").length < MIN_BASIS_CHARS) out.push(`${fileName}「${FAILURE_VERIFY_SECTION}」${nameOf(n)}依據沒有寫：寫對照到的程式位置與看到了什麼`);
  }
  const verdict = verifyText.split(/\r\n|\r|\n/).find((l) => l.trim() !== "")?.trim().toUpperCase() ?? "";
  if (verdict.startsWith("PASS") && rows.some((r) => r.result === RESULT_FAIL)) out.push(`${fileName}「${FAILURE_VERIFY_SECTION}」有核對結果為「${RESULT_FAIL}」的列，整體結論不可以是 PASS`);
  return out;
}

const LABEL_RE = new RegExp(`^\\s*\\*\\*${FAILURE_TEST_LABEL}\\s*[:：]?\\s*\\*\\*\\s*[:：]?\\s*(.*)$`);
const SPLIT_RE = /^(.*)[／/｜|]\s*([^／/｜|]+)$/;

interface TestRef {
  test: string;
  raw: string;
  api: string;
  scenario: string;
}

function testRefs(testText: string): TestRef[] {
  const heads = listHeadings(testText);
  const lines = testText.split(/\r\n|\r|\n/);
  const out: TestRef[] = [];
  for (const h of heads.filter((x) => (x.level === 2 || x.level === 3) && x.title.trim().startsWith(TEST_PREFIX))) {
    const end = heads.find((x) => x.line > h.line && x.level <= h.level);
    for (const line of lines.slice(h.line, (end ? end.line : lines.length + 1) - 1)) {
      const m = LABEL_RE.exec(line);
      if (!m) continue;
      const raw = clean(m[1]);
      const parts = SPLIT_RE.exec(raw);
      out.push({ test: h.title.trim().slice(TEST_PREFIX.length).trim(), raw, api: parts ? parts[1].trim() : raw, scenario: parts ? parts[2].trim() : "" });
    }
  }
  return out;
}

const NO_TEST_RE = /^\s*\*\*不需測試\s*[:：]?\s*\*\*\s*[:：]?\s*(.*)$/;
const MIN_NO_TEST_REASON = 2;

/** 「**不需測試：** API／情境 理由」：回傳該 SD 列是否已標記免測且寫了理由（需求編號版本的「不需測試」不受影響）。 */
function markedNoTest(testText: string, n: FailureModeRow): boolean {
  for (const line of testText.split(/\r\n|\r|\n/)) {
    const text = clean(NO_TEST_RE.exec(line)?.[1]);
    if (!text.startsWith(n.api.trim())) continue;
    const rest = text.slice(n.api.trim().length).replace(/^\s*[／/｜|]\s*/, "");
    const [scenario = "", ...reason] = rest.split(/\s+/);
    if (scenarioKey(scenario) === scenarioKey(n.scenario) && reason.join("").length >= MIN_NO_TEST_REASON) return true;
  }
  return false;
}

export function checkFailureTests(testText: string, sdText: string): string[] {
  const need = required(sdText);
  if (need.length === 0) return [];
  const refs = testRefs(testText);
  const out: string[] = [];
  for (const n of need) if (!refs.some((r) => sameRow(r, n)) && !markedNoTest(testText, n)) out.push(`${nameOf(n)}沒有任何測試案例對應：在 test.md 的「## 測試：名稱」底下加「**${FAILURE_TEST_LABEL}：** ${n.api}／${scenarioKey(n.scenario)}」；真的無法測試就寫「**不需測試：** ${n.api}／${scenarioKey(n.scenario)} 理由」`);
  const all = parseFailureModes(sdText);
  for (const r of refs) if (!all.some((a) => sameRow(r, a))) out.push(`測試「${r.test}」對應的失敗模式「${r.raw}」不在 SD 的失敗模式表裡（格式「API／情境」，名稱要與 SD 一致）`);
  return out;
}
