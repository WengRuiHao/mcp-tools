// 批次 2S-b：驗證師抽查日誌事件——verify.md「日誌事件抽查」對照 SD 日誌事件表，並打開位置的檔案確認含事件名。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { checkLogEventVerification } from "../dist/workflow/log-event-verify-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { logVerifyPromptSection } from "../dist/work-item-actions/log-event-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil, setupEnv } from "./helpers/work-item-env.mjs";

const tmp = await mkdtemp(path.join(os.tmpdir(), "lev-"));
after(() => rm(tmp, { recursive: true, force: true }));

const SD = `## API 說明
### 登入 API
## 日誌事件
| 事件名 | 觸發點 | 等級 | 欄位 |
|---|---|---|---|
| login.timeout | 登入 API 呼叫下游逾時 | ERROR | 事件名 |
| login.ok | 登入 API 成功 | INFO | 事件名 |
`;
const HEAD = "| 事件名 | 結果 | 位置 |\n|---|---|---|\n";
const ROWS = "| login.timeout | 通過 | src/login.js:10 |\n| login.ok | 通過 | src/login.js:20 |\n";
const V = (rows = ROWS, verdict = "PASS") => `${verdict}\n## 日誌事件抽查\n${HEAD}${rows}`;
const run = (text, projectDir = null, sd = SD) => checkLogEventVerification(text, sd, "verify.md", projectDir).join("\n");

const proj = await mkdtemp(path.join(tmp, "proj-"));
await mkdir(path.join(proj, "src"), { recursive: true });
await writeFile(path.join(proj, "src", "login.js"), 'log("login.timeout");\nlog("login.ok");\n');
await writeFile(path.join(proj, "src", "other.js"), "no events here\n");

test("SD 日誌事件每列都要有抽查列，結果通過或不通過；沒有日誌事件就不要求", () => {
  assert.equal(run(V()), "");
  assert.match(run("PASS\n"), /缺少「## 日誌事件抽查」/);
  assert.match(run("PASS\n## 日誌事件抽查\n文字\n"), /必須是 markdown 表格/);
  assert.match(run(V("| login.timeout | 通過 | src/login.js:10 |\n")), /事件「login.ok」沒有抽查列/);
  assert.match(run(V(ROWS.replace("| 通過 | src/login.js:10", "| 大概 | src/login.js:10"))), /login.timeout.*結果「大概」不合法/);
  assert.match(run("PASS\n## 日誌事件抽查\n| 事件名 | 結果 |\n|---|---|\n| a | 通過 |\n"), /表格缺少欄位/);
  assert.deepEqual(checkLogEventVerification("x", "## API 說明\n", "verify.md", null), []);
});

test("通過的列位置要有檔案加行號或方法；不通過的列不查位置；有不通過時結論不可 PASS", () => {
  assert.match(run(V(ROWS.replace("src/login.js:10", "登入那段"))), /login.timeout.*位置要寫檔案路徑加行號或方法/);
  assert.equal(run(V(ROWS.replace("| 通過 | src/login.js:10 |", "| 不通過 | 找不到 |"), "FAIL")), "");
  assert.match(run(V(ROWS.replace("| 通過 | src/login.js:10 |", "| 不通過 | 找不到 |"), "PASS")), /整體結論不可以是 PASS/);
});

test("有專案目錄：位置的檔案要存在、在專案內、且內容含事件名", () => {
  assert.equal(run(V(), proj), "");
  assert.match(run(V(ROWS.replace("src/login.js:10", "src/missing.js:10")), proj), /login.timeout.*src\/missing.js 在專案中不存在/);
  assert.match(run(V(ROWS.replace("src/login.js:10", "src/other.js:10")), proj), /login.timeout.*src\/other.js 的內容找不到事件名「login.timeout」/);
  assert.match(run(V(ROWS.replace("src/login.js:10", "../outside.js:10")), proj), /不在專案目錄內/);
});

test("說明段落：涵蓋格式、與高風險＋多模組合計不超過上限", () => {
  const s = logVerifyPromptSection();
  for (const w of ["## 日誌事件抽查", "事件名", "結果", "位置", "PASS"]) assert.ok(s.includes(w), w);
  for (const id of ["verifier"]) assert.ok(s.length + (highRiskPromptSection(id)?.length ?? 0) + (multiModulePromptSection(id)?.length ?? 0) <= MAX_SECTION_CHARS);
});

const def = getBuiltinWorkflow("spec-first");
const verifyDir = async (projectDir, sdText, verifyText) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: projectDir }));
  await fulfil(dir, "verifier");
  await writeFile(path.join(dir, "03-sd.md"), sdText);
  if (verifyText !== undefined) await writeFile(path.join(dir, "verify.md"), verifyText);
  return dir;
};
const problems = async (dir, highRisk, projectDir) => (await checkDeliverables(dir, "verifier", def, { highRisk, projectDir, baseline: "greenfield" })).filter((p) => p.includes("日誌事件抽查檢查"));

test("驗證師交件：高風險缺抽查被擋；一般需求不檢查；專案開了 observability 也檢查；寫完整通過", async () => {
  const dir = await verifyDir(proj, SD);
  assert.match((await problems(dir, true, proj)).join("\n"), /日誌事件抽查檢查未通過：.*缺少「## 日誌事件抽查」/);
  assert.deepEqual(await problems(dir, false, proj), []);
  const on = await mkdtemp(path.join(tmp, "on-"));
  await mkdir(path.join(on, ".pipeline"), { recursive: true });
  await writeFile(path.join(on, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, observability: true }));
  await mkdir(path.join(on, "src"), { recursive: true });
  await writeFile(path.join(on, "src", "login.js"), 'log("login.timeout");\nlog("login.ok");\n');
  assert.match((await problems(dir, false, on)).join("\n"), /缺少「## 日誌事件抽查」/);
  const good = await verifyDir(on, SD, V());
  assert.deepEqual(await problems(good, false, on), []);
});

test("角色說明：驗證師在高風險或專案開了 observability 時附日誌事件抽查段落；一般需求不附", async () => {
  const env = await setupEnv("wi-lev-");
  const create = (extra = {}) => env.call({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "要處理訂單", baseline: "greenfield", scope: "both", hasDb: true, ...extra });
  const prompt = async (id) => (await env.call({ action: "role_prompt", workItemId: id, roleId: "verifier" })).json.prompt;
  const lo = (await create()).json.workItemId;
  assert.ok(!(await prompt(lo)).includes("日誌事件抽查"));
  assert.match(await prompt((await create({ highRisk: true })).json.workItemId), /## 可觀測性：日誌事件抽查/);
  await mkdir(path.join(env.projectDir, ".pipeline"), { recursive: true });
  await writeFile(path.join(env.projectDir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, observability: true }));
  assert.match(await prompt(lo), /## 可觀測性：日誌事件抽查/);
});
