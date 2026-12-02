// 模組下線類型（itemKind=decommission）：建立、SA 檢查、SD 確認擋住與負責人確認、最終驗收後地圖標已下線。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { setupEnv, runUntil, fulfil } from "./helpers/work-item-env.mjs";
import { checkSaDecommission, markModuleDecommissioned } from "../dist/decommission.js";
import { parseModuleMap, moduleMapProblems, checkCrossModuleCalls } from "../dist/module-map.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { decommissionSaPromptSection } from "../dist/work-item-actions/log-event-prompt.js";

const MAP = "# 模組地圖\n\n## 模組：訂單\n- 負責人：小李\n- 狀態：已完成\n- 擁有資料表：orders\n\n## 模組：報表\n- 負責人：小張\n- 依賴模組：訂單\n";

test("markModuleDecommissioned：改既有狀態行或補在段落末端；其他行與換行風格不變；找不到模組回 null", () => {
  const a = markModuleDecommissioned(MAP, "訂單");
  assert.match(a, /## 模組：訂單\n- 負責人：小李\n- 狀態：已下線\n- 擁有資料表：orders/);
  assert.match(a, /## 模組：報表\n- 負責人：小張\n- 依賴模組：訂單\n/);
  const b = markModuleDecommissioned(MAP, "報表");
  assert.match(b, /- 依賴模組：訂單\n- 狀態：已下線\n$/);
  assert.equal(markModuleDecommissioned(MAP, "不存在"), null);
  const crlf = markModuleDecommissioned(MAP.replace(/\n/g, "\r\n"), "訂單");
  assert.ok(crlf.includes("\r\n") && !/(?<!\r)\n/.test(crlf));
});

test("地圖：已下線視為已完成；依賴已下線模組警告；跨模組呼叫已下線模組被擋", () => {
  const map = parseModuleMap("## 模組：舊的\n- 負責人：a\n- 狀態：已下線\n### 對外介面\n- 查詢｜同步呼叫｜v1｜查｜使用者：新的\n\n## 模組：新的\n- 負責人：b\n- 依賴模組：舊的\n");
  assert.deepEqual(map.map((m) => [m.name, m.decommissioned, m.finished]), [["舊的", true, true], ["新的", false, true]]);
  assert.ok(moduleMapProblems(map).some((p) => p.includes("依賴的「舊的」已下線")));
  assert.match(checkCrossModuleCalls(map, [{ module: "舊的", iface: "查詢", version: 1 }], ["新的"]).join(), /「舊的」已下線，不能再呼叫/);
});

test("SA 下線檢查：範圍與理由、資料處理二選一、封存後刪除要寫備份", () => {
  const ok = "## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n## 資料處理\n移交給 新訂單\n";
  assert.deepEqual(checkSaDecommission(ok), []);
  assert.deepEqual(checkSaDecommission("## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n## 資料處理\n封存後刪除，刪除前先備份到冷儲存。\n"), []);
  assert.match(checkSaDecommission("## 資料處理\n移交給 新訂單\n").join(), /缺少「## 下線範圍與理由」/);
  assert.match(checkSaDecommission("## 下線範圍與理由\n短\n## 資料處理\n移交給 新訂單\n").join(), /內容太少/);
  assert.match(checkSaDecommission("## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n").join(), /缺少「## 資料處理」/);
  assert.match(checkSaDecommission("## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n## 資料處理\n留著不管\n").join(), /二選一/);
  assert.match(checkSaDecommission("## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n## 資料處理\n封存後刪除\n").join(), /不可逆.*備份/);
  assert.ok(decommissionSaPromptSection("訂單").includes("訂單") && decommissionSaPromptSection(undefined).includes("## 下線範圍與理由"));
});

const env = await setupEnv("wi-decom-");
after(() => env.cleanup());
const project = async (map = MAP) => {
  const p = await mkdtemp(path.join(env.tmp, "p-"));
  await mkdir(path.join(p, ".dev-pipeline", "project-docs"), { recursive: true });
  await writeFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), map);
  await mkdir(path.join(p, ".pipeline"), { recursive: true });
  await writeFile(path.join(p, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, multiModule: true }));
  return p;
};
const create = (projectDir, extra = {}) => env.call({ action: "create", projectDir, title: "下線訂單", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", itemKind: "decommission", module: "訂單", ...extra });
const statusOf = async (dir) => JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8"));

test("create：必填 module 與多模組機制；成功時自動宣告該模組、記錄類型並附提示；module 不能用在其他類型", async () => {
  const p = await project();
  const noModule = await create(p, { module: undefined });
  assert.equal(noModule.isError, true);
  assert.match(noModule.json.message, /必須帶 module/);
  const plain = await mkdtemp(path.join(env.tmp, "plain-"));
  const off = await create(plain);
  assert.equal(off.isError, true);
  assert.match(off.json.message, /multiModule/);
  const ok = await create(p);
  assert.equal(ok.isError, false, ok.text);
  assert.equal(ok.json.kind, "decommission");
  assert.equal(ok.json.decommissionModule, "訂單");
  assert.deepEqual(ok.json.modules, ["訂單"]);
  assert.match(ok.json.decommissionHint, /decommission_check/);
  const st = await statusOf(ok.json.dir);
  assert.deepEqual([st.kind, st.decommission_module], ["decommission", "訂單"]);
  const misuse = await env.call({ action: "create", projectDir: p, title: "x", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", module: "訂單" });
  assert.equal(misuse.isError, true);
  assert.match(misuse.json.message, /itemKind=decommission/);
});

const def = getBuiltinWorkflow("spec-first");
test("SA 交件：下線類型要有下線範圍與資料處理；一般需求不檢查", async () => {
  const p = await project();
  const c = (await create(p)).json;
  await mkdir(path.join(c.dir, "sa-images"), { recursive: true });
  await fulfil(c.dir, "sa-analyst");
  await writeFile(path.join(c.dir, "01-sa.md"), "# SA\n## 其他\nx\n");
  const run = async (kind) => (await checkDeliverables(c.dir, "sa-analyst", def, { projectDir: p, baseline: "greenfield", kind })).filter((x) => x.includes("SA 下線檢查"));
  assert.match((await run("decommission")).join("\n"), /缺少「## 下線範圍與理由」/);
  assert.deepEqual(await run(undefined), []);
});

const sdConfirm = (id, extra = {}) => env.call({ action: "confirm", workItemId: id, gateId: "sd-confirm", decision: "confirmed", ...extra });

test("SD 確認：仍有依賴方就擋住（連使用者本人也不能放行）；清掉牽動後要負責人本人確認", async () => {
  const p = await project();
  const c = (await create(p)).json;
  await runUntil(env, c.workItemId, c.dir, "sd-confirm");
  const blocked = await sdConfirm(c.workItemId, { by: "human", reason: "使用者說確認", confirmedOwner: "小李" });
  assert.equal(blocked.isError, true);
  assert.match(blocked.json.message, /還不能下線.*模組「報表」依賴它.*下線不接受放行/);
  // 移除依賴後
  await writeFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), "## 模組：訂單\n- 負責人：小李\n- 狀態：已完成\n\n## 模組：報表\n- 負責人：小張\n");
  const agent = await sdConfirm(c.workItemId, { by: "agent" });
  assert.equal(agent.isError, true);
  assert.match(agent.json.message, /負責人本人確認/);
  const noOwner = await sdConfirm(c.workItemId, { by: "human", reason: "使用者說確認" });
  assert.match(noOwner.json.message, /confirmedOwner/);
  const wrong = await sdConfirm(c.workItemId, { by: "human", reason: "使用者說確認", confirmedOwner: "小張" });
  assert.match(wrong.json.message, /負責人是「小李」，不是「小張」/);
  const ok = await sdConfirm(c.workItemId, { by: "human", reason: "小李說可以下線", confirmedOwner: "小李" });
  assert.equal(ok.isError, false, ok.text);
});

test("最終驗收後：模組地圖自動標為已下線並附後續提醒；找不到模組只警告", async () => {
  const p = await project("## 模組：訂單\n- 負責人：小李\n- 狀態：已完成\n- 擁有資料表：orders\n");
  const c = (await create(p)).json;
  await runUntil(env, c.workItemId, c.dir, "final-acceptance");
  const r = await env.call({ action: "confirm", workItemId: c.workItemId, gateId: "final-acceptance", decision: "confirmed", by: "human", reason: "使用者說驗收" });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json.decommissionMarked, { module: "訂單" });
  assert.match(r.json.decommissionFollowUp, /介面、權限碼.*標為廢止/);
  const map = await readFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), "utf-8");
  assert.match(map, /- 狀態：已下線/);
  assert.match(map, /- 擁有資料表：orders/);

  const p2 = await project("## 模組：別的\n- 負責人：王\n");
  const { markDecommissionedAfterAcceptance } = await import("../dist/work-item-actions/decommission.js");
  const w = await markDecommissionedAfterAcceptance({ kind: "decommission", decommission_module: "訂單", project_dir: p2 }, "final-acceptance", "confirmed");
  assert.match(w.decommissionWarning, /找不到「## 模組：訂單」/);
  assert.deepEqual(await markDecommissionedAfterAcceptance({ kind: "decommission", decommission_module: "訂單", project_dir: p2 }, "sd-confirm", "confirmed"), {}, "不是最終驗收不處理");
  assert.deepEqual(await markDecommissionedAfterAcceptance({ project_dir: p2 }, "final-acceptance", "confirmed"), {}, "不是下線類型不處理");
});
