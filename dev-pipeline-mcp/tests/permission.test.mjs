// 批次 2S-d：認證授權——權限碼登記表、SD 每支 API 的權限碼、SA 授權資源與動作、寫死角色警告、專案開關 authorization。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { checkSdPermissions, hardcodedRoleWarnings, parsePermissionCodes, permissionDocProblems, PERMISSION_CODE_RE } from "../dist/workflow/permission-check.js";
import { checkSaNarrativeSection } from "../dist/workflow/sd-log-event-check.js";
import { parseSdApis } from "../dist/workflow/sd-api-parse.js";
import { authorizationApplies, observabilityApplies } from "../dist/work-item-actions/observability-scope.js";
import { permissionPromptSection, authResourcePromptSection, logEventPromptSection } from "../dist/work-item-actions/log-event-prompt.js";
import { failureModePromptSection } from "../dist/work-item-actions/failure-mode-prompt.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil, setupEnv } from "./helpers/work-item-env.mjs";

const tmp = await mkdtemp(path.join(os.tmpdir(), "perm-"));
after(() => rm(tmp, { recursive: true, force: true }));
const REG = (codes) => ({ exists: true, codes: new Set(codes) });
const api = (title, perm) => `### ${title}\n**METHOD:** POST\n${perm === undefined ? "" : `**權限碼:** ${perm}\n`}`;
const SD = (...apis) => `## API 說明\n${apis.join("")}`;
const check = (sd, reg = REG(["order.create", "order.cancel"])) => checkSdPermissions(sd, reg).join("\n");

test("權限碼登記表：解析、格式、重複、沒有說明的警告", () => {
  const items = parsePermissionCodes("# 權限碼\n- order.create｜建立訂單\n- order.cancel | 取消訂單\n說明文字\n- Bad-Code｜x\n- order.create｜重複\n- order.query\n");
  assert.deepEqual(items.map((i) => i.code), ["order.create", "order.cancel", "Bad-Code", "order.create", "order.query"]);
  const w = permissionDocProblems(items).join("\n");
  assert.match(w, /權限碼「Bad-Code」格式不對/);
  assert.match(w, /權限碼「order.create」重複登記/);
  assert.match(w, /權限碼「order.query」沒有說明/);
  assert.deepEqual(permissionDocProblems(items.slice(0, 2)), []);
  for (const ok of ["order.cancel", "a.b.c", "user_role.assign"]) assert.ok(PERMISSION_CODE_RE.test(ok), ok);
  for (const bad of ["order", "Order.cancel", "order.", "1a.b"]) assert.ok(!PERMISSION_CODE_RE.test(bad), bad);
});

test("SD 每支 API 要有權限碼：已登記的碼、公開加理由；缺、格式錯、沒登記、公開沒理由都回報", () => {
  assert.equal(check(SD(api("下單", "order.create"), api("取消", "order.cancel, order.create"), api("健康檢查", "公開：不需登入"))), "");
  assert.match(check(SD(api("下單"))), /API「下單」缺少 \*\*權限碼:\*\*/);
  assert.match(check(SD(api("下單", "OrderCreate"))), /權限碼「OrderCreate」格式不對/);
  assert.match(check(SD(api("下單", "order.refund"))), /權限碼「order.refund」不在專案層 permission-codes.md 登記表裡/);
  assert.match(check(SD(api("下單", "公開"))), /寫了「公開」：要寫理由/);
  assert.match(checkSdPermissions(SD(api("下單", "order.create")), { exists: false, codes: new Set() }).join(), /還沒登記：專案層 permission-codes.md 不存在/);
  assert.deepEqual(checkSdPermissions(SD(api("下單", "order.refund")), null), [], "沒有專案目錄不比對登記");
  assert.deepEqual(checkSdPermissions("# 沒有 API", REG([])), []);
});

test("parseSdApis 解析權限碼標籤", () => {
  const apis = parseSdApis(SD(api("下單", "order.create"), api("查", undefined)));
  assert.deepEqual(apis.map((a) => a.permission), ["order.create", null]);
});

test("SD 寫死角色或身分條件只警告", () => {
  assert.equal(hardcodedRoleWarnings("所有人都能查詢自己的訂單\n").length, 0);
  assert.match(hardcodedRoleWarnings("正常\n只有財務部才能取消訂單\n").join(), /第 2 行「只有財務部才能」.*寫死/);
  assert.match(hardcodedRoleWarnings("僅限管理員角色操作").join(), /僅限管理員角色/);
});

test("SA 授權資源與動作：缺、沒內容、不適用沒理由；有內容或不適用加理由通過", () => {
  const c = (t) => checkSaNarrativeSection(t, "授權資源與動作", "這個功能有哪些資源與動作需要授權", "「訂單：查詢、取消」").join();
  assert.match(c("## 其他\nx"), /缺少「## 授權資源與動作」/);
  assert.match(c("## 授權資源與動作\n\n## 下一節\nx"), /沒有內容/);
  assert.match(c("## 授權資源與動作\n- 不適用\n"), /寫了不適用：要寫理由/);
  assert.equal(c("## 授權資源與動作\n- 訂單：查詢、取消\n"), "");
  assert.equal(c("## 授權資源與動作\n不適用：全部是公開頁面\n"), "");
});

test("說明段落：涵蓋重點、SD 分析師合計不超過上限且仍留空間給 2S-e", () => {
  const s = permissionPromptSection();
  for (const w of ["權限碼", "permission-codes.md", "公開", "角色"]) assert.ok(s.includes(w), w);
  assert.ok(authResourcePromptSection().includes("授權資源與動作"));
  const total = s.length + logEventPromptSection().length + failureModePromptSection().length + highRiskPromptSection("sd-analyst").length + multiModulePromptSection("sd-analyst").length;
  assert.ok(total <= MAX_SECTION_CHARS, `合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
  assert.ok(MAX_SECTION_CHARS - total >= 100, `SD 分析師動態說明只剩 ${MAX_SECTION_CHARS - total} 字空間，2S-e 要先瘦身`);
});

const projWith = async (flow) => {
  const p = await mkdtemp(path.join(tmp, "pf-"));
  if (flow !== undefined) {
    await mkdir(path.join(p, ".pipeline"), { recursive: true });
    await writeFile(path.join(p, ".pipeline", "flow.json"), typeof flow === "string" ? flow : JSON.stringify(flow));
  }
  return p;
};

test("authorizationApplies：高風險一律；一般需求要 authorization 開關，與 observability 開關互相獨立", async () => {
  assert.equal(await authorizationApplies(true, null), true);
  assert.equal(await authorizationApplies(false, null), false);
  assert.equal(await authorizationApplies(false, await projWith({ schemaVersion: 1 })), false);
  const onlyAuth = await projWith({ schemaVersion: 1, authorization: true });
  assert.equal(await authorizationApplies(false, onlyAuth), true);
  assert.equal(await observabilityApplies(false, onlyAuth), false);
  await assert.rejects(authorizationApplies(false, await projWith("{壞掉")));
});

const def = getBuiltinWorkflow("spec-first");
const mkDir = async (projectDir, role, extra) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: projectDir }));
  await mkdir(path.join(dir, "sa-images"), { recursive: true });
  await fulfil(dir, role);
  if (extra) await writeFile(path.join(dir, extra.file), extra.text);
  return dir;
};
const run = async (dir, role, highRisk, projectDir, filter) => (await checkDeliverables(dir, role, def, { highRisk, projectDir, baseline: "greenfield" })).filter((p) => p.includes(filter));

test("SD 交件：開了 authorization 的一般需求要有權限碼並比對登記表；沒開不檢查；補登記後通過", async () => {
  const on = await projWith({ schemaVersion: 1, authorization: true });
  const dir = await mkDir(on, "sd-analyst");
  assert.match((await run(dir, "sd-analyst", false, on, "權限碼檢查")).join("\n"), /SD 權限碼檢查未通過：.*缺少 \*\*權限碼:\*\*/);
  const off = await projWith({ schemaVersion: 1 });
  assert.deepEqual(await run(dir, "sd-analyst", false, off, "權限碼檢查"), []);
  const sd = await readFile(path.join(dir, "03-sd.md"), "utf-8");
  const withCode = sd.replace(/(\*\*METHOD:\*\*[^\n]*\n)/, "$1\n**權限碼:** account.login\n");
  const dir2 = await mkDir(on, "sd-analyst", { file: "03-sd.md", text: withCode });
  assert.match((await run(dir2, "sd-analyst", false, on, "權限碼檢查")).join("\n"), /account.login.*還沒登記/);
  await mkdir(path.join(on, ".dev-pipeline", "project-docs"), { recursive: true });
  await writeFile(path.join(on, ".dev-pipeline", "project-docs", "permission-codes.md"), "- account.login｜登入\n");
  assert.deepEqual(await run(dir2, "sd-analyst", false, on, "權限碼檢查"), []);
});

test("SA 交件：高風險與開了 authorization 的一般需求要有授權資源與動作；沒開不檢查", async () => {
  const on = await projWith({ schemaVersion: 1, authorization: true });
  const dir = await mkDir(on, "sa-analyst");
  assert.match((await run(dir, "sa-analyst", false, on, "SA 授權資源檢查")).join("\n"), /缺少「## 授權資源與動作」/);
  assert.match((await run(dir, "sa-analyst", true, on, "SA 授權資源檢查")).join("\n"), /缺少「## 授權資源與動作」/);
  assert.deepEqual(await run(dir, "sa-analyst", false, await projWith(), "SA 授權資源檢查"), []);
});

test("角色說明：只開 authorization 的一般需求附授權段落、不附可觀測性段落；沒開都不附", async () => {
  const env = await setupEnv("wi-perm-");
  const create = (extra = {}) => env.call({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "要處理訂單", baseline: "greenfield", scope: "both", hasDb: true, ...extra });
  const prompt = async (id, roleId) => (await env.call({ action: "role_prompt", workItemId: id, roleId })).json.prompt;
  const lo = (await create()).json.workItemId;
  assert.ok(!(await prompt(lo, "sd-analyst")).includes("授權："));
  await mkdir(path.join(env.projectDir, ".pipeline"), { recursive: true });
  await writeFile(path.join(env.projectDir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, authorization: true }));
  assert.match(await prompt(lo, "sd-analyst"), /## 授權：權限碼/);
  assert.match(await prompt(lo, "sa-analyst"), /## 授權：資源與動作/);
  assert.ok(!(await prompt(lo, "sd-analyst")).includes("可觀測性"));
});

test("寫入權限碼登記表：格式問題回 permissionCodeWarnings，寫入仍成功", async () => {
  const env = await setupEnv("wi-permdoc-");
  const id = (await env.call({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "要處理訂單", baseline: "greenfield", scope: "both", hasDb: true })).json.workItemId;
  const r = await env.call({ action: "project_doc_write", workItemId: id, filename: "permission-codes.md", content: "- order.create｜建立訂單\n- Bad-Code｜x\n" });
  assert.equal(r.json.changed, true);
  assert.match(r.json.permissionCodeWarnings.join(), /Bad-Code.*格式不對/);
  const ok = await env.call({ action: "project_doc_write", workItemId: id, filename: "permission-codes.md", content: "- order.create｜建立訂單\n" });
  assert.equal(ok.json.permissionCodeWarnings, undefined);
});
