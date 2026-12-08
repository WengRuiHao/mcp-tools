// 變更需求模式（create basedOn）：複製清單、承接紀錄、版本列規則、角色說明、get 差異、取代關係、DB 承接來源。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { setupEnv, VALID_MOCKUP, VALID_SA, VALID_SD, VALID_TABLE_SCHEMA, fulfil, runUntil } from "./helpers/work-item-env.mjs";
import { updateStatus } from "../dist/pipeline-store.js";
import { markSupersededAfterAcceptance, diffSections } from "../dist/work-item-actions/based-on-view.js";

const env = await setupEnv("wi-basedon-");
after(() => env.cleanup());
const createArgs = (extra = {}) => ({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", ...extra });
const status = async (dir) => JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8"));
const exists = (p) => stat(p).then(() => true, () => false);
const withRows = (md, rows) => md.replace(/(\| 0\.1 \| [^\n]*\n)/, `$1${rows}`);
const ROW2 = "| 0.2 | 2026/11/11 | 新增匯出功能 | 示範團隊 | 系統分析師 |\n";

/** 建一個有規格文件的來源工作項目（直接寫檔，只為了被承接）。 */
async function makeSource(approved = false) {
  const { id, dir } = await env.create();
  await writeFile(path.join(dir, "01-sa.md"), VALID_SA);
  await writeFile(path.join(dir, "03-sd.md"), VALID_SD);
  await writeFile(path.join(dir, "02-db.sql"), "CREATE TABLE t (id INT PRIMARY KEY);\n");
  await writeFile(path.join(dir, "sa-notes.md"), "決定紀錄\n");
  await writeFile(path.join(dir, "impl-be.md"), "過程紀錄不該被複製\n");
  await mkdir(path.join(dir, "TableSchema"), { recursive: true });
  await writeFile(path.join(dir, "TableSchema", "t.md"), VALID_TABLE_SCHEMA);
  await writeFile(path.join(dir, "sa-images", "a.png"), "png");
  await writeFile(path.join(dir, "sa-mockup", "index.html"), VALID_MOCKUP);
  if (approved) await updateStatus(id, (s) => ({ ...s, work_item_progress: { ...(s.work_item_progress ?? { roles: {}, gates: {} }), gates: { ...(s.work_item_progress?.gates ?? {}), "final-acceptance": { decision: "confirmed", by: "human", at: new Date().toISOString() } } } }));
  return { id, dir };
}

test("承接建立：複製規格文件、不複製過程檔，02-db／sa-notes 改成唯讀參考名，記錄承接當下列數", async () => {
  const src = await makeSource();
  const r = await env.call(createArgs({ basedOn: src.id }));
  assert.equal(r.json.success, true, r.text);
  assert.equal(r.json.basedOn, src.id);
  assert.match(r.json.basedOnWarnings[0], /尚未最終驗收/);
  const dir = r.json.dir;
  for (const f of ["01-sa.md", "03-sd.md", "02-db.inherited.sql", "sa-notes.inherited.md", "TableSchema/t.md", "sa-images/a.png", "sa-mockup/index.html"]) assert.ok(await exists(path.join(dir, f)), f);
  for (const f of ["02-db.sql", "impl-be.md", "00-索引.md.bak"]) assert.equal(await exists(path.join(dir, f)), false, f);
  const s = await status(dir);
  assert.equal(s.kind, "change");
  assert.equal(s.based_on.id, src.id);
  assert.equal(s.based_on.version, "0.1");
  assert.deepEqual(s.based_on.inherited_rows, { sa: 1, sd: 1, docs: { "TableSchema/t.md": 1 } });
  assert.match(s.based_on.source_hash, /^[0-9a-f]{64}$/);
});

test("承接：不能搭配 itemKind；找不到來源、同時承接同一來源、已被取代都擋下", async () => {
  const src = await makeSource();
  const bad = await env.call(createArgs({ basedOn: src.id, itemKind: "postmortem", rootCauseLayer: "設計" }));
  assert.equal(bad.isError, true);
  assert.match(bad.text, /basedOn 不能搭配 itemKind/);
  const missing = await env.call(createArgs({ basedOn: "wi-20990101-001" }));
  assert.equal(missing.isError, true);
  const first = await env.call(createArgs({ basedOn: src.id }));
  assert.equal(first.json.success, true, first.text);
  const parallel = await env.call(createArgs({ basedOn: src.id }));
  assert.equal(parallel.isError, true);
  assert.match(parallel.text, /已有進行中的承接案/);
  // 最終驗收後來源被取代：再承接來源要改承接新的；來源 deliver 被拒
  await markSupersededAfterAcceptance(await status(first.json.dir), first.json.workItemId, "final-acceptance", "confirmed");
  const again = await env.call(createArgs({ basedOn: src.id }));
  assert.match(again.text, new RegExp(`已被 ${first.json.workItemId} 取代`));
  const g = await env.call({ action: "get", workItemId: src.id });
  assert.equal(g.json.supersededBy, first.json.workItemId);
  const d = await env.call({ action: "deliver", workItemId: src.id });
  assert.equal(d.isError, true);
  assert.match(d.text, /已被 .* 取代/);
});

test("承接的版本列：SA 沒新增一列 done 擋回；新增一列合格；新增兩列警告", async () => {
  const src = await makeSource();
  const created = await env.call(createArgs({ basedOn: src.id }));
  const { workItemId: id, dir } = created.json;
  await runUntil(env, id, dir, "sa-analyst");
  await fulfil(dir, "sa-analyst");
  const same = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: VALID_SA });
  assert.equal(same.json.versionHistoryWarnings?.some((w) => /承接來的 1 列/.test(w)), true, same.text);
  const stuck = await env.call({ action: "done", workItemId: id, roleId: "sa-analyst" });
  assert.equal(stuck.isError, true);
  assert.match(stuck.text, /承接來的 1 列/);
  const one = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: withRows(VALID_SA, ROW2) });
  assert.equal(one.json.versionHistoryWarnings, undefined, one.text);
  assert.equal((await status(dir)).version_row_baseline?.sa, undefined, "承接文件的基準固定，不用第一次 write 記錄");
  const two = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: withRows(VALID_SA, `${ROW2}| 0.3 | 2026/11/12 | 再改 | 示範團隊 | 系統分析師 |\n`) });
  assert.match(two.json.versionHistoryWarnings[0], /目前有 3 列，第一次寫入時是 2 列/);
});

test("角色說明加承接案段落（只在承接案、只在四個文件角色）；get 回承接摘要與章節差異；沒有 basedOn 完全不變", async () => {
  const src = await makeSource();
  const created = await env.call(createArgs({ basedOn: src.id }));
  const { workItemId: id, dir } = created.json;
  for (const role of ["mockup-designer", "sa-analyst", "db-designer", "sd-analyst"]) {
    const p = await env.call({ action: "role_prompt", workItemId: id, roleId: role });
    assert.match(p.json.prompt, new RegExp(`承接案：在 ${src.id}`), role);
  }
  const plain = await env.create();
  const pp = await env.call({ action: "role_prompt", workItemId: plain.id, roleId: "sa-analyst" });
  assert.doesNotMatch(pp.json.prompt, /承接案：/);
  await writeFile(path.join(dir, "01-sa.md"), VALID_SA.replace("## 功能目的\n會員輸入帳號密碼登入系統。", "## 功能目的\n會員輸入帳號密碼或手機登入系統。") + "\n## 匯出\n可匯出。\n");
  const g = await env.call({ action: "get", workItemId: id });
  assert.equal(g.json.basedOn.id, src.id);
  assert.equal(g.json.basedOn.mockupChanged, false);
  assert.deepEqual(g.json.basedOn.changeSummary["01-sa.md"].added, ["匯出"]);
  assert.deepEqual(g.json.basedOn.changeSummary["01-sa.md"].modified, ["功能目的"]);
  await writeFile(path.join(dir, "sa-mockup", "index.html"), `${VALID_MOCKUP}<!-- changed -->`);
  assert.equal((await env.call({ action: "get", workItemId: id })).json.basedOn.mockupChanged, true);
  assert.equal((await env.call({ action: "get", workItemId: plain.id })).json.basedOn, undefined);
});

test("diffSections：章節新增、刪除、修改", () => {
  const a = "## A\n一\n\n## B\n二\n\n### C\n三\n";
  const b = "## A\n一\n\n## B\n二改\n\n## D\n四\n";
  assert.deepEqual(diffSections(a, b), { added: ["D"], removed: ["C"], modified: ["B"] });
});

test("DB：承接來源的建表腳本視為既有資料表（greenfield 也成立），其餘規則不變", async () => {
  const { loadExistingTables } = await import("../dist/workflow/table-schema-check.js");
  const src = await makeSource();
  const created = await env.call(createArgs({ basedOn: src.id }));
  const dir = created.json.dir;
  const existing = loadExistingTables(dir, [], { baseline: "brownfield", projectDir: env.projectDir });
  assert.deepEqual(existing.map((t) => t.name), ["t"]);
  const plain = await env.create();
  assert.deepEqual(loadExistingTables(plain.dir, [], { baseline: "greenfield", projectDir: env.projectDir }), []);
});

test("審查員說明書：承接案附差異審查段落，一般項目逐字不變", async () => {
  const src = await makeSource();
  const created = await env.call(createArgs({ basedOn: src.id }));
  const p = await env.call({ action: "role_prompt", workItemId: created.json.workItemId, roleId: "reviewer" });
  assert.match(p.json.prompt, /承接案審查：在 .*的文件上增修/);
  assert.match(p.json.prompt, /changeSummary/);
  const plain = await env.create();
  const pp = await env.call({ action: "role_prompt", workItemId: plain.id, roleId: "reviewer" });
  assert.doesNotMatch(pp.json.prompt, /承接案審查/);
});

test("deliver：承接案只交付 SA 有引用的圖（referencedSaImages）", async () => {
  const { referencedSaImages } = await import("../dist/work-item-actions/deliver.js");
  assert.deepEqual([...referencedSaImages("![a](sa-images/a.png)\n![b](sa-images/b%20x.png)\n![外](https://x/y.png)")].sort(), ["a.png", "b x.png"]);
});

test("get：類型 change、與來源完全相同的檔案、章節行數差異、承接後不再引用的圖", async () => {
  const { lineDelta } = await import("../dist/work-item-actions/based-on-view.js");
  assert.deepEqual(lineDelta("a\nb\nc\n", "a\nc\nd\ne\n"), { addedLines: 2, removedLines: 1 });
  const src = await makeSource();
  const created = await env.call(createArgs({ basedOn: src.id }));
  const { workItemId: id, dir } = created.json;
  const g0 = await env.call({ action: "get", workItemId: id });
  assert.equal(g0.json.itemKind, "change");
  assert.deepEqual(g0.json.basedOn.unchangedFromSource, ["01-sa.md", "03-sd.md", "TableSchema/t.md"]);
  assert.equal(g0.json.basedOn.unreferencedImages, undefined, "a.png 在 SA 內仍被引用，b.png 不在來源目錄");
  await writeFile(path.join(dir, "sa-images", "old.png"), "png");
  await writeFile(path.join(dir, "01-sa.md"), VALID_SA.replace("會員輸入帳號密碼登入系統。", "會員輸入帳號密碼登入系統。\n另可用手機登入。"));
  const g = await env.call({ action: "get", workItemId: id });
  assert.deepEqual(g.json.basedOn.unchangedFromSource, ["03-sd.md", "TableSchema/t.md"]);
  assert.deepEqual(g.json.basedOn.unreferencedImages, ["old.png"]);
  assert.deepEqual(g.json.basedOn.changeSummary["01-sa.md"].modifiedDetail, [{ title: "功能目的", addedLines: 1, removedLines: 0 }]);
  assert.equal((await env.call({ action: "get", workItemId: (await env.create()).id })).json.itemKind, undefined);
});
