// 批次 3：審查員動態說明（擴大 scopeSplit 判準、可觀測性與授權審查問題）與高風險規格驗證師的交叉核對。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { checkSpecCrossCheck, CROSS_ITEMS } from "../dist/workflow/spec-cross-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { reviewerDynamicSections, reviewerHighRiskSection, reviewerObservabilitySection, reviewerAuthorizationSection } from "../dist/work-item-actions/review-prompt.js";
import { REVIEWER_PROMPT } from "../dist/prompts-spec-first/reviewer.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil, setupEnv } from "./helpers/work-item-env.mjs";

const tmp = await mkdtemp(path.join(os.tmpdir(), "b3-"));
after(() => rm(tmp, { recursive: true, force: true }));

const HEAD = "| 核對項 | 結果 | 依據 |\n|---|---|---|\n";
const ROWS = "| 非功能需求↔架構決策 | 通過 | SA 尖峰 500 人，架構用 MQ 削峰 |\n| 非功能需求↔DB 並發設計 | 通過 | 預估資料量與冪等鍵對得上 |\n| 非功能需求↔SD 資源上限 | 通過 | 回應 3 秒對 SD 逾時 3 秒 |\n| 架構決策↔SD 失敗模式 | 通過 | 最終一致對應補償 |\n";
const T = (rows = ROWS, verdict = "PASS") => `${verdict}\n## 高風險交叉核對\n${HEAD}${rows}`;
const check = (t) => checkSpecCrossCheck(t, "spec-check.md").join("\n");

test("交叉核對：固定四列都要有、結果通過或不通過、依據要寫", () => {
  assert.equal(check(T()), "");
  assert.equal(CROSS_ITEMS.length, 4);
  assert.match(check("PASS\n"), /缺少「## 高風險交叉核對」/);
  assert.match(check("PASS\n## 高風險交叉核對\n文字\n"), /必須是 markdown 表格/);
  assert.match(check("PASS\n## 高風險交叉核對\n| 核對項 | 結果 |\n|---|---|\n| a | 通過 |\n"), /表格缺少欄位/);
  assert.match(check(T(ROWS.split("\n").slice(0, 3).join("\n") + "\n")), /缺少「架構決策↔SD 失敗模式」的核對列/);
  assert.match(check(T(ROWS.replace("| 通過 | SA 尖峰", "| 差不多 | SA 尖峰"))), /非功能需求↔架構決策.*結果「差不多」不合法/);
  assert.match(check(T(ROWS.replace("| 通過 | 預估資料量與冪等鍵對得上 |", "| 通過 |  |"))), /非功能需求↔DB 並發設計.*依據沒有寫/);
});

test("交叉核對：核對項寫法有彈性（連接符號、空白、大小寫），有不通過時第一行不可是 PASS", () => {
  const alt = "| 非功能需求 與 架構決策 | 通過 | 依據文字足夠 |\n| 非功能需求 vs db 並發 | 通過 | 依據文字足夠 |\n| 非功能需求／SD 資源上限 | 通過 | 依據文字足夠 |\n| 架構決策 -> SD 失敗模式 | 通過 | 依據文字足夠 |\n";
  assert.equal(check(T(alt)), "");
  const failRows = ROWS.replace("| 通過 | 預估資料量與冪等鍵對得上 |", "| 不通過 | 預估 10 萬筆但 NFR 寫 1 億 |");
  assert.match(check(T(failRows, "PASS")), /第一行不可以是 PASS/);
  assert.equal(check(T(failRows, "FAIL")), "");
});

test("說明段落：spec-verifier 的高風險說明涵蓋四項核對與 FAIL 規則，不超過上限", () => {
  const s = highRiskPromptSection("spec-verifier");
  for (const w of ["## 高風險交叉核對", "非功能需求↔架構決策", "非功能需求↔DB 並發設計", "非功能需求↔SD 資源上限", "架構決策↔SD 失敗模式", "FAIL", "rootCause"]) assert.ok(s.includes(w), w);
  assert.ok(s.length <= MAX_SECTION_CHARS, `段落 ${s.length} 字`);
});

const def = getBuiltinWorkflow("spec-first");
const specDir = async (text) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "p-")) }));
  await fulfil(dir, "spec-verifier", text === undefined ? {} : { verdictText: text });
  return dir;
};
const problems = async (dir, highRisk) => (await checkDeliverables(dir, "spec-verifier", def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("高風險交叉核對檢查"));

test("規格驗證師交件：高風險缺交叉核對被擋；一般需求不檢查；寫完整通過", async () => {
  const dir = await specDir();
  assert.match((await problems(dir, true)).join("\n"), /高風險交叉核對檢查未通過：.*缺少「## 高風險交叉核對」/);
  assert.deepEqual(await problems(dir, false), []);
  assert.deepEqual(await problems(await specDir(T()), true), []);
});

test("審查員動態段落：高風險、可觀測性、授權各自附加；都不成立回空；合計不超過上限", () => {
  assert.deepEqual(reviewerDynamicSections({ highRisk: false, observability: false, authorization: false }), []);
  const all = reviewerDynamicSections({ highRisk: true, observability: true, authorization: true });
  assert.equal(all.length, 3);
  assert.ok(reviewerHighRiskSection().includes("scopeSplit") && reviewerHighRiskSection().includes("一致性模型") && reviewerHighRiskSection().includes("MQ"));
  assert.ok(reviewerObservabilitySection().includes("日誌") && reviewerObservabilitySection().includes("還原"));
  assert.ok(reviewerAuthorizationSection().includes("權限碼") && reviewerAuthorizationSection().includes("寫死角色"));
  const total = all.join("\n\n").length;
  assert.ok(total <= MAX_SECTION_CHARS, `審查員動態段落合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
  assert.equal(reviewerDynamicSections({ highRisk: false, observability: true, authorization: false }).length, 1);
});

test("role_prompt reviewer：一般需求逐字不變；高風險附 scopeSplit 擴大判準；專案開關各自附加", async () => {
  const env = await setupEnv("wi-b3-");
  const create = (extra = {}) => env.call({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "要處理訂單", baseline: "greenfield", scope: "both", hasDb: true, ...extra });
  const prompt = async (id) => (await env.call({ action: "role_prompt", workItemId: id, roleId: "reviewer" })).json.prompt;
  const lo = (await create()).json.workItemId;
  assert.equal(await prompt(lo), REVIEWER_PROMPT);
  const hi = (await create({ highRisk: true })).json.workItemId;
  const p = await prompt(hi);
  assert.ok(p.startsWith(REVIEWER_PROMPT));
  for (const w of ["scopeSplit 擴大判準", "可觀測性：審查多一問", "授權：審查多一問"]) assert.ok(p.includes(w), w);
  await mkdir(path.join(env.projectDir, ".pipeline"), { recursive: true });
  await writeFile(path.join(env.projectDir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, observability: true }));
  const p2 = await prompt(lo);
  assert.ok(p2.includes("可觀測性：審查多一問") && !p2.includes("授權：審查多一問") && !p2.includes("scopeSplit 擴大判準"));
});
