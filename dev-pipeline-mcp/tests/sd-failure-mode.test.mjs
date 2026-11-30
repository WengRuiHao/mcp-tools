// 批次 2-c：高風險 SD「失敗模式」「資源上限」章節檢查、說明段落、預算。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { parseApiRequirements } from "../dist/workflow/traceability-check.js";
import { checkSdFailureModes, parseFailureModes, FAILURE_SCENARIOS } from "../dist/workflow/sd-failure-mode-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { failureModePromptSection } from "../dist/work-item-actions/failure-mode-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const API = "## API 說明\n### 登入 API\n**對應需求：** R1\n### 查詢 API\n**對應需求：** R1\n";
const SCEN = { 逾時: "呼叫下游逾時", 重複請求: "同一請求重複送出", 並行衝突: "兩人同時修改同一筆", 下游不可用: "下游服務不可用", 空值: "必填欄位是空值" };
const rowsFor = (api, fix = {}) => FAILURE_SCENARIOS.map((s) => `| ${api} | ${SCEN[s.name]} | ${fix[s.name] ?? "3 秒逾時後回 504，不重試"} | ${fix.trace ?? "寫 error log 並累計指標 api_timeout"} |`).join("\n") + "\n";
const FHEAD = "| API | 失敗情境 | 處理方式 | 留下什麼痕跡 |\n|---|---|---|---|\n";
const RES = "## 資源上限\n| 資源 | 上限 | 超過時怎麼辦 |\n|---|---|---|\n| 資料庫連線池 | 20 條 | 排隊等 3 秒，逾時回 503 |\n";
const OK = `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API")}\n${RES}`;
const check = (t) => checkSdFailureModes(t).join("\n");

test("完整的失敗模式與資源上限通過", () => {
  assert.equal(check(OK), "");
  assert.deepEqual(FAILURE_SCENARIOS.map((s) => s.name), ["逾時", "重複請求", "並行衝突", "下游不可用", "空值"]);
});

test("缺章節、不是表格、缺欄位", () => {
  assert.match(check(`${API}${RES}`), /缺少「## 失敗模式」/);
  assert.match(check(`${API}## 失敗模式\n只有文字\n${RES}`), /失敗模式」必須是 markdown 表格/);
  assert.match(check(`${API}## 失敗模式\n| API | 失敗情境 |\n|---|---|\n| a | b |\n${RES}`), /缺少欄位：處理方式、留下什麼痕跡/);
  assert.match(check(`${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API")}`), /缺少「## 資源上限」/);
});

test("每支 API 都要有五種失敗情境各一列", () => {
  const partial = `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API").split("\n").filter((l) => !l.includes("空值") && l !== "").join("\n")}\n${RES}`;
  assert.match(check(partial), /API「查詢 API」缺少「空值」/);
  assert.doesNotMatch(check(partial), /登入 API.*缺少/);
  const none = `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}\n${RES}`;
  assert.match(check(none), /API「查詢 API」缺少「逾時」/);
});

test("處理方式不可空白或模糊；不適用要寫理由；痕跡不可空白", () => {
  const t = (fix) => `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API", fix)}${rowsFor("查詢 API")}\n${RES}`;
  assert.match(check(t({ 逾時: "" })), /登入 API.*逾時.*處理方式沒有寫清楚/);
  assert.match(check(t({ 逾時: "視需要重試" })), /逾時.*不可用「可能」「視需要」/);
  assert.equal(check(t({ 下游不可用: "不適用：本 API 沒有呼叫下游" })), "");
  assert.match(check(t({ 下游不可用: "不適用" })), /下游不可用.*寫了不適用：要寫理由/);
  assert.match(check(t({ trace: "" })), /留下什麼痕跡沒有寫/);
});

test("列出的 API 不在 SD 裡要回報；沒有 API 說明時不要求逐支 API", () => {
  const extra = `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API")}${rowsFor("神秘 API")}\n${RES}`;
  assert.match(check(extra), /神秘 API.*不在 SD 的 API 說明/);
  assert.equal(check(`## 失敗模式\n${FHEAD}${rowsFor("登入 API")}\n${RES}`), "");
});

test("資源上限：至少一列、上限要有數字、超過時怎麼辦不可模糊", () => {
  const withRes = (r) => `${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API")}\n## 資源上限\n| 資源 | 上限 | 超過時怎麼辦 |\n|---|---|---|\n${r}`;
  assert.match(check(withRes("")), /資源上限」至少要有一列/);
  assert.match(check(withRes("| 連線池 | 很多 | 排隊 3 秒 |\n")), /連線池.*上限要寫數字/);
  assert.match(check(withRes("| 連線池 | 20 條 | 可能會擋掉 |\n")), /連線池.*不可用「可能」/);
  assert.match(check(withRes("| 連線池 | 20 條 |  |\n")), /連線池.*超過時怎麼辦沒有寫/);
  assert.match(check(`${API}## 失敗模式\n${FHEAD}${rowsFor("登入 API")}${rowsFor("查詢 API")}\n## 資源上限\n只有文字\n`), /資源上限」必須是 markdown 表格/);
});

test("parseFailureModes 供後續介面執行條件使用：回傳每列的 API、情境、處理方式、痕跡", () => {
  const rows = parseFailureModes(OK);
  assert.equal(rows.length, 10);
  assert.deepEqual(rows[0], { api: "登入 API", scenario: "呼叫下游逾時", handling: "3 秒逾時後回 504，不重試", trace: "寫 error log 並累計指標 api_timeout" });
  assert.deepEqual(parseFailureModes("# 沒有"), []);
});

test("說明段落：涵蓋格式、一般需求不附、與高風險＋多模組合計不超過上限", () => {
  const s = failureModePromptSection();
  for (const w of ["## 失敗模式", "留下什麼痕跡", "逾時", "重複請求", "並行衝突", "下游不可用", "空值", "## 資源上限"]) assert.ok(s.includes(w), w);
  const total = s.length + highRiskPromptSection("sd-analyst").length + multiModulePromptSection("sd-analyst").length;
  assert.ok(total <= MAX_SECTION_CHARS, `合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "sdfm-"));
after(() => rm(tmp, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const sdDir = async (extra) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "p-")) }));
  await fulfil(dir, "sd-analyst");
  if (extra !== undefined) await writeFile(path.join(dir, "03-sd.md"), extra);
  return dir;
};
const fmProblems = async (dir, highRisk = true) => (await checkDeliverables(dir, "sd-analyst", def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("失敗模式檢查"));

test("SD 交件：高風險缺失敗模式被擋；一般需求不檢查；寫完整就沒有失敗模式問題", async () => {
  const dir = await sdDir();
  assert.match((await fmProblems(dir)).join("\n"), /SD 失敗模式檢查未通過：.*缺少「## 失敗模式」/);
  assert.deepEqual(await fmProblems(dir, false), []);
  const sd = await (await import("node:fs/promises")).readFile(path.join(dir, "03-sd.md"), "utf-8");
  const titles = parseApiRequirements(sd).map((a) => a.title.trim());
  assert.ok(titles.length > 0, "範本 SD 有 API 標題");
  const good = await sdDir(`${sd}\n## 失敗模式\n${FHEAD}${titles.map((t) => rowsFor(t)).join("")}\n${RES}`);
  assert.deepEqual(await fmProblems(good), []);
});
