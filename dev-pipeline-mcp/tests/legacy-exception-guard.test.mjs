// 「新功能不得新增歷史例外」：只有既有系統的工作項目、在 SA 確認之前，才能新增歷史例外。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { legacyExceptionAdditionProblem } from "../dist/legacy-exceptions.js";

const BF = { baseline: "brownfield" };
const SA_DONE = { baseline: "brownfield", work_item_progress: { gates: { "sa-confirm": { decision: "confirmed" } } } };

test("純函式：沒有新增（相同、只改到期日、刪除）一律放行", () => {
  const before = "- 舊例外｜到期日：2026-03-01\n- 另一個｜到期日：2026-04-01\n";
  assert.equal(legacyExceptionAdditionProblem(before, before, { baseline: "greenfield" }), null);
  assert.equal(legacyExceptionAdditionProblem(before, "- 舊例外｜到期日：2027-01-01\n- 另一個｜到期日：2026-04-01\n", SA_DONE), null);
  assert.equal(legacyExceptionAdditionProblem(before, "- 舊例外｜到期日：2026-03-01\n", { baseline: "greenfield" }), null);
});

test("純函式：全新系統不得新增；既有系統 SA 確認前可新增；SA 確認後不得新增", () => {
  const add = "- 舊例外｜到期日：2026-03-01\n- 新例外｜到期日：2026-05-01\n";
  assert.match(legacyExceptionAdditionProblem("- 舊例外｜到期日：2026-03-01\n", add, { baseline: "greenfield" }), /全新系統.*不得新增歷史例外.*新例外/);
  assert.equal(legacyExceptionAdditionProblem("- 舊例外｜到期日：2026-03-01\n", add, BF), null);
  assert.match(legacyExceptionAdditionProblem("- 舊例外｜到期日：2026-03-01\n", add, SA_DONE), /SA 已確認.*不得再新增歷史例外.*新例外/);
  assert.equal(legacyExceptionAdditionProblem("", add, { baseline: "brownfield", work_item_progress: { gates: { "sa-confirm": { decision: "pending" } } } }), null);
});

const env = await setupEnv("wi-legacy-guard-");
after(() => env.cleanup());
const create = async (baseline) => (await env.call({ action: "create", projectDir: env.projectDir, title: "例外", requirement: "y", baseline, scope: "both", hasDb: true, techSource: baseline === "brownfield" ? "existing" : "new-guided", styleSource: baseline === "brownfield" ? "existing" : "new-guided" })).json.workItemId;
const write = (id, content, extra = {}) => env.call({ action: "project_doc_write", workItemId: id, filename: "legacy-exceptions.md", content, ...extra });

test("project_doc_write：全新系統新增例外被拒絕、文件沒有被寫入；既有系統可以", async () => {
  const gf = await create("greenfield");
  const bad = await write(gf, "- 偷渡的例外｜到期日：2099-01-01\n");
  assert.equal(bad.isError, true);
  assert.match(bad.json.message, /全新系統.*不得新增歷史例外/);
  const read = await env.call({ action: "project_doc_read", workItemId: gf, filename: "legacy-exceptions.md" });
  assert.equal(read.json.exists, false, "被拒絕就不該寫入");
  const bf = await create("brownfield");
  const ok = await write(bf, "- 訂單與庫存直接寫 stock 表｜到期日：2099-01-01\n");
  assert.equal(ok.isError, false, ok.text);
});

test("project_doc_write：既有系統 SA 確認後新增被拒絕，但可以改既有條目的到期日、刪除條目", async () => {
  const bf = await create("brownfield");
  const first = await write(bf, "- 舊做法 A｜到期日：2099-01-01\n- 舊做法 B｜到期日：2099-02-01\n");
  assert.equal(first.isError, false, first.text);
  // 模擬 SA 已確認：直接把關卡決定寫進狀態檔
  const { readFile, writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const dir = (await env.call({ action: "get", workItemId: bf })).json.dir;
  const sp = path.join(dir, "status.json");
  const s = JSON.parse(await readFile(sp, "utf-8"));
  s.work_item_progress = { ...(s.work_item_progress ?? {}), gates: { ...(s.work_item_progress?.gates ?? {}), "sa-confirm": { decision: "confirmed" } } };
  await writeFile(sp, JSON.stringify(s, null, 2));
  const add = await write(bf, "- 舊做法 A｜到期日：2099-01-01\n- 舊做法 B｜到期日：2099-02-01\n- 新增 C｜到期日：2099-03-01\n");
  assert.equal(add.isError, true);
  assert.match(add.json.message, /SA 已確認.*新增 C/);
  const edit = await write(bf, "- 舊做法 A｜到期日：2100-01-01\n- 舊做法 B｜到期日：2099-02-01\n");
  assert.equal(edit.isError, false, edit.text);
  const remove = await write(bf, "- 舊做法 B｜到期日：2099-02-01\n");
  assert.equal(remove.isError, false, remove.text);
});
