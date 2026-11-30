// 批次 2-e：高風險驗證師逐列核對失敗模式、測試師每個失敗模式至少一個測試案例。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { checkFailureVerification, checkFailureTests, FAILURE_TEST_LABEL } from "../dist/workflow/failure-verify-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const SD = `## API 說明
### POST /login
## 失敗模式
| API | 失敗情境 | 處理方式 | 留下什麼痕跡 |
|---|---|---|---|
| POST /login | 呼叫下游逾時 | 3 秒逾時回 504 | error log |
| POST /login | 同一請求重複送出 | 用 request_id 去重 | 重複計數 |
| POST /login | 下游服務不可用 | 不適用：沒有呼叫下游 | 無 |
`;

const VHEAD = "| API | 失敗情境 | 核對結果 | 依據 |\n|---|---|---|---|\n";
const V_ROWS = "| POST /login | 逾時 | 通過 | src/api/login.js:42 設了 3 秒逾時 |\n| POST /login | 重複請求 | 通過 | login.js dedupe() 以 request_id 去重 |\n";
const verify = (text, sd = SD) => checkFailureVerification(text, sd, "verify.md").join("\n");
const V = (rows, head = VHEAD) => `PASS\n## 失敗模式核對\n${head}${rows}`;

test("驗證師：SD 失敗模式每一列（不適用除外）都要核對，結果通過或不通過，依據要寫", () => {
  assert.equal(verify(V(V_ROWS)), "");
  assert.match(verify("PASS\n"), /缺少「## 失敗模式核對」/);
  assert.match(verify("PASS\n## 失敗模式核對\n文字\n"), /必須是 markdown 表格/);
  assert.match(verify(V("| POST /login | 逾時 | 通過 | src/api/login.js:42 設了逾時 |\n")), /「重複請求」沒有核對列/);
  assert.match(verify(V(V_ROWS.replace("| 通過 | src/api/login.js:42 設了 3 秒逾時 |", "| 差不多 | src/api/login.js:42 設了逾時 |"))), /逾時.*結果「差不多」不合法/);
  assert.match(verify(V(V_ROWS.replace("src/api/login.js:42 設了 3 秒逾時", ""))), /逾時.*依據沒有寫/);
  assert.deepEqual(checkFailureVerification("x", "## API 說明\n", "verify.md"), [], "SD 沒有失敗模式不要求");
});

test("驗證師：有任何一列不通過，整體結論不可是 PASS", () => {
  const bad = V_ROWS.replace("| 通過 | login.js dedupe()", "| 不通過 | login.js dedupe()");
  assert.match(verify(V(bad)), /有核對結果為「不通過」的列.*結論不可以是 PASS/);
  assert.equal(verify(V(bad).replace("PASS", "FAIL")), "");
});

const TEST_OK = `## 測試：逾時\n**對應失敗模式：** POST /login／逾時\n![畫面](evidence/a.png)\n## 測試：重複送出\n**對應失敗模式：** POST /login／重複請求\n`;
const tests = (text, sd = SD) => checkFailureTests(text, sd).join("\n");

test("測試師：每個失敗模式（不適用除外）至少一個測試案例；對應的 API 與情境要存在", () => {
  assert.equal(FAILURE_TEST_LABEL, "對應失敗模式");
  assert.equal(tests(TEST_OK), "");
  assert.match(tests("## 測試：逾時\n**對應失敗模式：** POST /login／逾時\n"), /API「POST \/login」的「重複請求」沒有任何測試案例對應/);
  assert.match(tests(TEST_OK + "## 測試：亂寫\n**對應失敗模式：** 神秘 API／逾時\n"), /測試「亂寫」對應的失敗模式「神秘 API／逾時」不在 SD/);
  assert.equal(tests(TEST_OK + "## 測試：沒寫\n只有說明\n"), "", "沒寫對應失敗模式的其他測試不算違規");
  assert.equal(tests(TEST_OK + "## 測試：一次涵蓋\n**對應失敗模式：** POST /login／逾時\n**對應失敗模式：** POST /login／重複請求\n"), "");
  assert.deepEqual(checkFailureTests("x", "## API 說明\n"), []);
});

test("說明段落：驗證師新增、測試師擴充，各自與其他動態段落合計不超過上限", () => {
  assert.match(highRiskPromptSection("verifier"), /失敗模式核對/);
  assert.match(highRiskPromptSection("tester"), /對應失敗模式/);
  for (const id of ["verifier", "tester"]) assert.ok(highRiskPromptSection(id).length + (multiModulePromptSection(id)?.length ?? 0) <= MAX_SECTION_CHARS, `${id} 合計`);
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "fverify-"));
after(() => rm(tmp, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const mkDir = async (role, name, extra) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "q-")) }));
  await fulfil(dir, role);
  await writeFile(path.join(dir, "03-sd.md"), SD);
  await writeFile(path.join(dir, name), (await readFile(path.join(dir, name), "utf-8")) + extra);
  return dir;
};
const probs = async (dir, role, highRisk = true) => (await checkDeliverables(dir, role, def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("失敗模式核對") || p.includes("失敗模式測試"));

test("驗證師交件：高風險缺核對表被擋；一般需求不檢查；寫完整通過", async () => {
  const none = await mkDir("verifier", "verify.md", "");
  assert.match((await probs(none, "verifier")).join("\n"), /缺少「## 失敗模式核對」/);
  assert.deepEqual(await probs(none, "verifier", false), []);
  const good = await mkDir("verifier", "verify.md", `\n## 失敗模式核對\n${VHEAD}${V_ROWS}`);
  assert.deepEqual(await probs(good, "verifier"), []);
});

test("測試師交件：高風險缺失敗模式測試被擋；一般需求不檢查；寫完整通過", async () => {
  const none = await mkDir("tester", "test.md", "");
  assert.match((await probs(none, "tester")).join("\n"), /沒有任何測試案例對應/);
  assert.deepEqual(await probs(none, "tester", false), []);
  const good = await mkDir("tester", "test.md", `\n${TEST_OK.replace("![畫面](evidence/a.png)\n", "")}`);
  assert.deepEqual(await probs(good, "tester"), []);
});

// 放寬：真的無法測試的失敗模式，可用「**不需測試：** API／情境 理由」免測。
test("測試師：失敗模式寫了不需測試加理由可免測；沒寫理由、情境不符仍被擋；需求編號版本不受影響", () => {
  const base = "## 測試：逾時\n**對應失敗模式：** POST /login／逾時\n";
  assert.equal(tests(`${base}**不需測試：** POST /login／重複請求 由 DB 唯一約束保證，無法在測試環境重現\n`), "");
  assert.match(tests(`${base}**不需測試：** POST /login／重複請求\n`), /「重複請求」沒有任何測試案例對應/);
  assert.match(tests(`${base}**不需測試：** POST /login／並行衝突 理由寫在這裡\n`), /「重複請求」沒有任何測試案例對應/);
  assert.match(tests(`${base}**不需測試：** R2 不需要\n`), /「重複請求」沒有任何測試案例對應/);
  assert.match(tests(base), /不需測試：\*\* POST \/login／重複請求 理由/);
  assert.ok(highRiskPromptSection("tester").length <= MAX_SECTION_CHARS);
});
