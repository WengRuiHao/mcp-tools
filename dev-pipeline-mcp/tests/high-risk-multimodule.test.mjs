// 高風險工作項目自動適用多模組機制（不需專案 flow.json 開 multiModule）；一般需求行為不變。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { isMultiModuleProject } from "../dist/work-item-modules.js";
import { sdModuleMapProblems } from "../dist/work-item-actions/module-map-checks.js";

const env = await setupEnv("wi-hr-mm-");
after(() => env.cleanup());
const base = { action: "create", title: "模組需求", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" };
const newProject = async () => mkdtemp(path.join(env.tmp, "p-"));
const create = (projectDir, extra = {}) => env.call({ ...base, projectDir, ...extra });

test("isMultiModuleProject：高風險一律適用且不讀 flow.json；一般需求仍看專案開關", async () => {
  const p = await newProject();
  assert.equal(await isMultiModuleProject(p), false);
  assert.equal(await isMultiModuleProject(p, true), true);
  await mkdir(path.join(p, ".pipeline"), { recursive: true });
  await writeFile(path.join(p, ".pipeline", "flow.json"), "{壞掉");
  assert.equal(await isMultiModuleProject(p, true), true, "高風險不讀壞掉的 flow.json");
  await assert.rejects(isMultiModuleProject(p, false));
});

test("create：高風險可以直接宣告 modules／dependsOn；一般需求在沒開專案開關時仍被拒絕", async () => {
  const p = await newProject();
  const hi = await create(p, { highRisk: true, modules: ["會員"] });
  assert.equal(hi.isError, false, hi.text);
  assert.deepEqual(hi.json.modules, ["會員"]);
  const lo = await create(p, { modules: ["會員"] });
  assert.equal(lo.isError, true);
  assert.match(lo.json.message, /multiModule.*高風險需求不需要開/);
  const dep = await create(p, { highRisk: true, dependsOn: [hi.json.workItemId] });
  assert.equal(dep.isError, false, dep.text);
  assert.deepEqual(dep.json.dependsOn, [hi.json.workItemId]);
});

test("get／create 的重疊與依賴警告：兩個高風險項目動到同一模組，沒開專案開關也會警告", async () => {
  const p = await newProject();
  const a = await create(p, { highRisk: true, modules: ["會員"] });
  const b = await create(p, { highRisk: true, modules: ["會員"] });
  assert.equal(b.isError, false, b.text);
  assert.ok(b.json.overlapWarnings?.length > 0, JSON.stringify(b.json));
  assert.ok(b.json.overlapWarnings[0].workItemId === a.json.workItemId);
  const got = (await env.call({ action: "get", workItemId: b.json.workItemId })).json;
  assert.ok(got.overlapWarnings?.length > 0);
});

test("set_scope：高風險項目可以改 modules；改成一般需求後再宣告 modules 被拒絕", async () => {
  const p = await newProject();
  const hi = (await create(p, { highRisk: true })).json.workItemId;
  const ok = await env.call({ action: "set_scope", workItemId: hi, modules: ["訂單"] });
  assert.equal(ok.isError, false, ok.text);
  assert.deepEqual(ok.json.modules, ["訂單"]);
  const lo = (await create(p)).json.workItemId;
  const bad = await env.call({ action: "set_scope", workItemId: lo, modules: ["訂單"] });
  assert.equal(bad.isError, true);
});

test("allocate_migration：高風險項目不需專案開關；一般需求在沒開時被拒絕", async () => {
  const p = await newProject();
  const hi = (await create(p, { highRisk: true, modules: ["會員"] })).json.workItemId;
  const r = await env.call({ action: "allocate_migration", workItemId: hi, module: "會員", note: "加欄位" });
  assert.equal(r.isError, false, r.text);
  assert.match(JSON.stringify(r.json), /會員-001/);
  const lo = (await create(p)).json.workItemId;
  const bad = await env.call({ action: "allocate_migration", workItemId: lo, module: "會員", note: "x" });
  assert.equal(bad.isError, true);
  assert.match(bad.json.message, /multiModule/);
});

test("SD 交件的模組地圖檢查：高風險有模組地圖時核對宣告的模組；一般需求沒開專案開關不檢查", async () => {
  const p = await newProject();
  await mkdir(path.join(p, ".dev-pipeline", "project-docs"), { recursive: true });
  await writeFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), "## 模組：會員\n- 負責人：王\n");
  const dir = await mkdtemp(path.join(env.tmp, "w-"));
  await writeFile(path.join(dir, "03-sd.md"), "## API 說明\n");
  const hi = await sdModuleMapProblems(dir, p, ["不存在的模組"], true);
  assert.ok(hi.some((v) => v.includes("不存在的模組")), hi.join("\n"));
  assert.deepEqual(await sdModuleMapProblems(dir, p, ["不存在的模組"], false), []);
});
