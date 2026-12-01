// 批次 2S-a：高風險可觀測性——SD「日誌事件」表、失敗模式痕跡引用事件名、SA「必須查得到的業務事件」、說明段落預算。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { parseApiRequirements } from "../dist/workflow/traceability-check.js";
import { FAILURE_SCENARIOS } from "../dist/workflow/sd-failure-mode-check.js";
import { checkSdLogEvents, checkSaBusinessEvents, parseLogEvents, LOG_FIELDS } from "../dist/workflow/sd-log-event-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { failureModePromptSection } from "../dist/work-item-actions/failure-mode-prompt.js";
import { businessEventPromptSection, logEventPromptSection } from "../dist/work-item-actions/log-event-prompt.js";
import { observabilityApplies } from "../dist/work-item-actions/observability-scope.js";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const API = "## API 說明\n### 登入 API\n**對應需求：** R1\n### 查詢 API\n**對應需求：** R1\n";
const SCEN = { 逾時: "呼叫下游逾時", 重複請求: "同一請求重複送出", 並行衝突: "兩人同時修改同一筆", 下游不可用: "下游服務不可用", 空值: "必填欄位是空值" };
const fmRows = (api, trace) => FAILURE_SCENARIOS.map((s) => `| ${api} | ${SCEN[s.name]} | 3 秒逾時後回 504，不重試 | ${trace} |`).join("\n") + "\n";
const FM = (trace = "寫 log 事件 login.timeout") => `## 失敗模式\n| API | 失敗情境 | 處理方式 | 留下什麼痕跡 |\n|---|---|---|---|\n${fmRows("登入 API", trace)}${fmRows("查詢 API", trace)}\n`;
const LHEAD = "| 事件名 | 觸發點 | 等級 | 欄位 |\n|---|---|---|---|\n";
const LOG_ROWS = "| login.timeout | 登入 API 呼叫下游逾時 | ERROR | 追蹤編號、事件名、業務主鍵、錯誤碼、耗時 |\n| query.done | 查詢 API 回應完成 | INFO | 追蹤編號、事件名、結果、耗時 |\n";
const LOG = (rows = LOG_ROWS) => `## 日誌事件\n${LHEAD}${rows}\n`;
const OK = `${API}${FM()}${LOG()}`;
const check = (t) => checkSdLogEvents(t).join("\n");

test("完整的日誌事件表通過，parseLogEvents 回傳每列", () => {
  assert.equal(check(OK), "");
  const rows = parseLogEvents(OK);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { name: "login.timeout", trigger: "登入 API 呼叫下游逾時", level: "ERROR", fields: "追蹤編號、事件名、業務主鍵、錯誤碼、耗時" });
  assert.deepEqual(parseLogEvents("# 沒有"), []);
});

test("缺章節、不是表格、缺欄位、沒有任何列", () => {
  assert.match(check(`${API}${FM()}`), /缺少「## 日誌事件」/);
  assert.match(check(`${API}${FM()}## 日誌事件\n只有文字\n`), /日誌事件」必須是 markdown 表格/);
  assert.match(check(`${API}${FM()}## 日誌事件\n| 事件名 | 觸發點 |\n|---|---|\n| a | b |\n`), /缺少欄位：等級、欄位/);
  assert.match(check(`${API}${FM()}${LOG("")}`), /日誌事件」至少要有一列/);
});

test("事件名格式與重複、等級、欄位只能用固定欄位、觸發點不可空白", () => {
  const bad = (row) => check(`${API}${FM()}${LOG(LOG_ROWS + row)}`);
  assert.match(bad("| Login-Fail | 登入 API 失敗 | ERROR | 事件名 |\n"), /事件名格式不對/);
  assert.match(bad("| login.timeout | 登入 API 又一次 | ERROR | 事件名 |\n"), /事件名「login.timeout」重複/);
  assert.match(bad("| login.fail | 登入 API 失敗 | FATAL | 事件名 |\n"), /等級要是/);
  assert.match(bad("| login.fail | 登入 API 失敗 | WARN | 密碼 |\n"), /欄位不屬於固定欄位：密碼/);
  assert.match(bad("| login.fail | 登入 API 失敗 | WARN |  |\n"), /欄位沒有寫/);
  assert.match(bad("| login.fail |  | WARN | 事件名 |\n"), /觸發點沒有寫/);
  assert.equal(bad("| login.ok | 登入 API 成功 | INFO | 無 |\n"), "");
  for (const f of ["時間", "等級", "追蹤編號", "事件名", "業務主鍵", "結果", "錯誤碼", "耗時"]) assert.ok(LOG_FIELDS.includes(f), f);
});

test("每支 API 都要有事件：觸發點要寫出 API 名稱", () => {
  const onlyLogin = `${API}${FM()}${LOG("| login.timeout | 登入 API 呼叫下游逾時 | ERROR | 事件名 |\n")}`;
  assert.match(check(onlyLogin), /API「查詢 API」沒有日誌事件/);
  assert.doesNotMatch(check(onlyLogin), /API「登入 API」沒有日誌事件/);
});

test("失敗模式的痕跡要引用事件名或寫「無：理由」；不適用的列不檢查", () => {
  assert.match(check(`${API}${FM("寫 error log")}${LOG()}`), /登入 API.*逾時.*沒有引用「日誌事件」表的事件名/);
  assert.equal(check(`${API}${FM("無：本情境由閘道統一記錄，服務內不另外留")}${LOG()}`), "");
  assert.match(check(`${API}${FM("無")}${LOG()}`), /寫了無痕跡：要寫理由/);
  const na = FM().replace(/\| 3 秒逾時後回 504，不重試 \| 寫 log 事件 login.timeout \|/g, "| 不適用：本 API 沒有此情境 | 寫 error log |");
  assert.equal(check(`${API}${na}${LOG()}`), "");
});

test("SA 業務事件章節：缺、空白、不適用沒理由；有內容或不適用加理由通過", () => {
  assert.match(checkSaBusinessEvents("# SA\n## 其他\n內容").join(), /缺少「## 必須查得到的業務事件」/);
  assert.match(checkSaBusinessEvents("## 必須查得到的業務事件\n\n## 下一節\nx").join(), /沒有內容/);
  assert.match(checkSaBusinessEvents("## 必須查得到的業務事件\n- 不適用\n").join(), /寫了不適用：要寫理由/);
  assert.deepEqual(checkSaBusinessEvents("## 必須查得到的業務事件\n- 訂單被取消\n- 付款失敗\n"), []);
  assert.deepEqual(checkSaBusinessEvents("## 必須查得到的業務事件\n不適用：本功能只讀取、不產生業務事件\n"), []);
});

test("說明段落：涵蓋格式、與高風險＋失敗模式＋多模組合計不超過上限", () => {
  const s = logEventPromptSection();
  for (const w of ["## 日誌事件", "事件名", "觸發點", "等級", "欄位", "## 稽核事件", "不需稽核"]) assert.ok(s.includes(w), w);
  const total = s.length + failureModePromptSection().length + highRiskPromptSection("sd-analyst").length + multiModulePromptSection("sd-analyst").length;
  assert.ok(total <= MAX_SECTION_CHARS, `合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
  assert.ok(businessEventPromptSection().includes("必須查得到的業務事件"));
  assert.ok(!(highRiskPromptSection("sa-analyst") ?? "").includes("必須查得到的業務事件"), "SA 業務事件說明已拆出，由可觀測性條件附加");
  // 後面 2S-c／d／e 還要往 SD 加說明：留至少 250 字空間
  assert.ok(MAX_SECTION_CHARS - total >= 250, `SD 分析師動態說明只剩 ${MAX_SECTION_CHARS - total} 字空間，要先瘦身`);
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "sdlog-"));
after(() => rm(tmp, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const sdDir = async (extra) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "p-")) }));
  await fulfil(dir, "sd-analyst");
  if (extra !== undefined) await writeFile(path.join(dir, "03-sd.md"), extra);
  return dir;
};
const logProblems = async (dir, highRisk = true) => (await checkDeliverables(dir, "sd-analyst", def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("日誌事件檢查"));

test("SD 交件：高風險缺日誌事件被擋；一般需求不檢查；寫完整就沒有日誌事件問題", async () => {
  const dir = await sdDir();
  assert.match((await logProblems(dir)).join("\n"), /SD 日誌事件檢查未通過：.*缺少「## 日誌事件」/);
  assert.deepEqual(await logProblems(dir, false), []);
  const sd = await readFile(path.join(dir, "03-sd.md"), "utf-8");
  const titles = parseApiRequirements(sd).map((a) => a.title.trim());
  assert.ok(titles.length > 0, "範本 SD 有 API 標題");
  const rows = titles.map((t, i) => `| evt.api${i} | ${t} 進出 | INFO | 追蹤編號、事件名 |\n`).join("");
  const good = await sdDir(`${sd}\n${LOG(rows)}`);
  assert.deepEqual(await logProblems(good), []);
});

test("SA 交件：高風險缺業務事件章節被擋，一般需求不檢查", async () => {
  const dir = await mkdtemp(path.join(tmp, "sa-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "p-")) }));
  await mkdir(path.join(dir, "sa-images"), { recursive: true });
  await fulfil(dir, "sa-analyst");
  const run = async (highRisk) => (await checkDeliverables(dir, "sa-analyst", def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("SA 業務事件檢查"));
  assert.match((await run(true)).join("\n"), /缺少「## 必須查得到的業務事件」/);
  assert.deepEqual(await run(false), []);
});

// ── 專案開關 flow.json observability：一般需求也套用（預設關）──
const projWith = async (flow) => {
  const p = await mkdtemp(path.join(tmp, "pf-"));
  if (flow !== undefined) {
    await mkdir(path.join(p, ".pipeline"), { recursive: true });
    await writeFile(path.join(p, ".pipeline", "flow.json"), typeof flow === "string" ? flow : JSON.stringify(flow));
  }
  return p;
};

test("observabilityApplies：高風險一律適用；一般需求要專案開關；沒設定、沒目錄都是關；壞掉的 flow.json 丟錯", async () => {
  assert.equal(await observabilityApplies(true, null), true);
  assert.equal(await observabilityApplies(false, null), false);
  assert.equal(await observabilityApplies(false, await projWith()), false);
  assert.equal(await observabilityApplies(false, await projWith({ schemaVersion: 1 })), false);
  assert.equal(await observabilityApplies(false, await projWith({ schemaVersion: 1, observability: false })), false);
  assert.equal(await observabilityApplies(false, await projWith({ schemaVersion: 1, observability: true })), true);
  await assert.rejects(observabilityApplies(false, await projWith("{壞掉")));
});

test("專案開了 observability：一般需求的 SD、SA 也被檢查；沒開不檢查；壞掉的 flow.json 回報問題", async () => {
  const run = async (role, projectDir) => {
    const dir = await mkdtemp(path.join(tmp, "o-"));
    await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: projectDir }));
    await mkdir(path.join(dir, "sa-images"), { recursive: true });
    await fulfil(dir, role);
    return (await checkDeliverables(dir, role, def, { highRisk: false, projectDir, baseline: "greenfield" })).join("\n");
  };
  const on = await projWith({ schemaVersion: 1, observability: true });
  assert.match(await run("sd-analyst", on), /SD 日誌事件檢查未通過：.*缺少「## 日誌事件」/);
  assert.match(await run("sa-analyst", on), /SA 業務事件檢查未通過：.*缺少「## 必須查得到的業務事件」/);
  const off = await projWith({ schemaVersion: 1 });
  assert.doesNotMatch(await run("sd-analyst", off), /日誌事件檢查/);
  assert.doesNotMatch(await run("sa-analyst", off), /業務事件檢查/);
  assert.match(await run("sd-analyst", await projWith("{壞掉")), /專案 flow.json 無法使用/);
});

test("角色說明：專案開了 observability，一般需求的 SA、SD 附可觀測性段落；沒開不附；高風險一律附", async () => {
  const env = await setupEnv("wi-obs-");
  const create = (extra = {}) => env.call({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "要處理訂單", baseline: "greenfield", scope: "both", hasDb: true, ...extra });
  const prompt = async (id, roleId) => (await env.call({ action: "role_prompt", workItemId: id, roleId })).json.prompt;
  const lo = (await create()).json.workItemId;
  assert.ok(!(await prompt(lo, "sd-analyst")).includes("可觀測性"));
  assert.ok(!(await prompt(lo, "sa-analyst")).includes("可觀測性"));
  await mkdir(path.join(env.projectDir, ".pipeline"), { recursive: true });
  await writeFile(path.join(env.projectDir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, observability: true }));
  assert.match(await prompt(lo, "sd-analyst"), /## 可觀測性：日誌事件與稽核事件/);
  assert.match(await prompt(lo, "sa-analyst"), /## 可觀測性：必須查得到的業務事件/);
  assert.ok(!(await prompt(lo, "sd-analyst")).includes("失敗模式與資源上限"), "一般需求不附高風險段落");
  const hi = (await create({ highRisk: true })).json.workItemId;
  assert.match(await prompt(hi, "sd-analyst"), /## 可觀測性：日誌事件/);
});
