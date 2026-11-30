// 批次 1P 殘留：遷移腳本編號登記表（專案層 migration-registry.json），按資料擁有者模組分流發號。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { parseRegistry, allocateMigration, scriptId, serializeRegistry } from "../dist/migration-registry.js";

const AT = "2026-11-30T00:00:00.000Z";

test("scriptId：模組名稱加三位數流水號", () => assert.equal(scriptId("會員", 7), "會員-007"));

test("解析：沒有檔案＝空登記表；壞掉的 JSON 或結構不對丟錯（不能悄悄當空表覆蓋）", () => {
  assert.deepEqual(parseRegistry(undefined), { version: 1, modules: {} });
  assert.throws(() => parseRegistry("{壞掉"), /migration-registry\.json/);
  assert.throws(() => parseRegistry(JSON.stringify({ version: 1, modules: { 會員: [{ number: "x" }] } })), /migration-registry\.json/);
});

test("發號：每個模組各自從 1 開始遞增；不同模組互不影響；不改動輸入（不可變）", () => {
  const r0 = parseRegistry(undefined);
  const a = allocateMigration(r0, { module: "會員", workItemId: "wi-20261130-001", note: "加欄位", at: AT });
  const b = allocateMigration(a.registry, { module: "會員", workItemId: "wi-20261130-002", note: "加索引", at: AT });
  const c = allocateMigration(b.registry, { module: "訂單", workItemId: "wi-20261130-002", note: "新表", at: AT });
  assert.deepEqual([a.entry.number, b.entry.number, c.entry.number], [1, 2, 1]);
  assert.deepEqual(r0, { version: 1, modules: {} });
  assert.equal(b.reused, false);
});

test("同一工作項目、同模組、同說明重複呼叫：回傳原本的編號，不重複發號", () => {
  const a = allocateMigration(parseRegistry(undefined), { module: "會員", workItemId: "wi-20261130-001", note: "加欄位", at: AT });
  const again = allocateMigration(a.registry, { module: "會員", workItemId: "wi-20261130-001", note: "加欄位", at: AT });
  assert.equal(again.reused, true);
  assert.equal(again.entry.number, 1);
  assert.deepEqual(again.registry, a.registry);
  const other = allocateMigration(a.registry, { module: "會員", workItemId: "wi-20261130-001", note: "另一支腳本", at: AT });
  assert.equal(other.entry.number, 2);
});

test("序列化後可再解析", () => {
  const a = allocateMigration(parseRegistry(undefined), { module: "會員", workItemId: "wi-20261130-001", note: "x", at: AT });
  assert.deepEqual(parseRegistry(serializeRegistry(a.registry)), a.registry);
});

const env = await setupEnv("wi-migration-");
after(() => env.cleanup());
const base = { action: "create", title: "加欄位", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" };
const newProject = async (multi) => {
  const dir = await mkdtemp(path.join(env.tmp, "p-"));
  if (multi !== undefined) {
    await mkdir(path.join(dir, ".pipeline"), { recursive: true });
    await writeFile(path.join(dir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, multiModule: multi }));
  }
  return dir;
};
const regFile = (p) => path.join(p, ".dev-pipeline", "project-docs", "migration-registry.json");

test("allocate_migration：發號寫進專案層登記表；重複呼叫回同一個編號；不同工作項目接續編號", async () => {
  const p = await newProject(true);
  const a = (await env.call({ ...base, projectDir: p, modules: ["會員"] })).json;
  const b = (await env.call({ ...base, projectDir: p, title: "另一個", modules: ["會員"] })).json;
  const r1 = await env.call({ action: "allocate_migration", workItemId: a.workItemId, module: "會員", note: "加 level 欄位" });
  assert.equal(r1.isError, false, r1.text);
  assert.equal(r1.json.number, 1);
  assert.equal(r1.json.scriptId, "會員-001");
  const again = await env.call({ action: "allocate_migration", workItemId: a.workItemId, module: "會員", note: "加 level 欄位" });
  assert.equal(again.json.scriptId, "會員-001");
  assert.equal(again.json.reused, true);
  const r2 = await env.call({ action: "allocate_migration", workItemId: b.workItemId, module: "會員", note: "加索引" });
  assert.equal(r2.json.scriptId, "會員-002");
  const saved = JSON.parse(await readFile(regFile(p), "utf-8"));
  assert.equal(saved.modules["會員"].length, 2);
  assert.equal(saved.modules["會員"][1].workItemId, b.workItemId);
});

test("allocate_migration 拒絕：沒開 multiModule、模組不是這個工作項目宣告的、缺參數、登記表壞掉", async () => {
  const off = await newProject(false);
  const w = (await env.call({ ...base, projectDir: off })).json;
  const notMulti = await env.call({ action: "allocate_migration", workItemId: w.workItemId, module: "會員", note: "x" });
  assert.equal(notMulti.isError, true);
  assert.match(notMulti.text, /multiModule/);
  const p = await newProject(true);
  const a = (await env.call({ ...base, projectDir: p, modules: ["會員"] })).json;
  const foreign = await env.call({ action: "allocate_migration", workItemId: a.workItemId, module: "訂單", note: "x" });
  assert.equal(foreign.isError, true);
  assert.match(foreign.text, /宣告/);
  assert.match((await env.call({ action: "allocate_migration", workItemId: a.workItemId, note: "x" })).text, /module/);
  await mkdir(path.dirname(regFile(p)), { recursive: true });
  await writeFile(regFile(p), "{壞掉");
  const broken = await env.call({ action: "allocate_migration", workItemId: a.workItemId, module: "會員", note: "x" });
  assert.equal(broken.isError, true);
  assert.equal(await readFile(regFile(p), "utf-8"), "{壞掉", "壞掉的檔案不能被覆蓋");
});
