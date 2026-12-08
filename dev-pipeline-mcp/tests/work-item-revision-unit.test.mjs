// 修訂單位（專案層登記）與版次列數基準（工作項目狀態）：create 的 needsInput、get 的 revisionUnit、write／done 的檢查。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setupEnv, VALID_SA, VALID_SD, fulfil, runUntil } from "./helpers/work-item-env.mjs";
import { handleProjectConfig } from "../dist/project-config-tools.js";

const env = await setupEnv("wi-revunit-");
after(() => env.cleanup());
const createArgs = (extra = {}) => ({ action: "create", projectDir: env.projectDir, title: "訂單", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", ...extra });
const cfg = async (args) => JSON.parse((await handleProjectConfig({ kind: "revision_unit", ...args })).content[0].text);
const status = async (dir) => JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8"));
const withRows = (md, rows) => md.replace(/(\| 0\.1 \| [^\n]*\n)/, `$1${rows}`);

test("未詢問過：create 不建立，回 needsInput 與 instructions；register 空字串後正常建立", async () => {
  env.noAutoRevisionUnit = true;
  try {
    const r = await env.call(createArgs());
    assert.equal(r.isError, false);
    assert.equal(r.json.needsInput, true);
    assert.equal(r.json.workItemId, undefined);
    assert.match(r.json.instructions, /詢問一次.*修訂單位.*revision_unit.*空字串合法/s);
    const resolved = await cfg({ action: "resolve", projectDir: env.projectDir });
    assert.deepEqual([resolved.found, resolved.needsInput], [false, true]);
    const reg = await cfg({ action: "register", projectDir: env.projectDir, value: "" });
    assert.deepEqual([reg.success, reg.revisionUnit, reg.asked], [true, "", true]);
    const again = await cfg({ action: "resolve", projectDir: env.projectDir });
    assert.deepEqual([again.found, again.asked, again.revisionUnit], [true, true, ""]);
    const created = await env.call(createArgs());
    assert.equal(created.json.success, true, created.text);
    assert.equal(created.json.revisionUnit, "");
  } finally {
    env.noAutoRevisionUnit = false;
  }
});

test("register 缺 value 會被拒絕；get 回傳登記的 revisionUnit", async () => {
  const bad = await handleProjectConfig({ kind: "revision_unit", action: "register", projectDir: env.projectDir });
  assert.equal(bad.isError, true);
  await cfg({ action: "register", projectDir: env.projectDir, value: "  資訊室 " });
  const { id } = await env.create();
  const g = await env.call({ action: "get", workItemId: id });
  assert.equal(g.json.revisionUnit, "資訊室");
});

test("版次列數：第一次 write 記基準，之後新增版次列給警告；done 擋回；改同一列合格", async () => {
  await cfg({ action: "register", projectDir: env.projectDir, value: "資訊室" });
  const { id, dir } = await env.create();
  await runUntil(env, id, dir, "sa-analyst");
  await fulfil(dir, "sa-analyst");
  const sa = VALID_SA.replace("| 初版 | 示範團隊 |", "| 初版 | 資訊室 |");
  const first = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: sa });
  assert.equal(first.json.versionHistoryWarnings, undefined, first.text);
  assert.equal((await status(dir)).version_row_baseline.sa, 1);
  const added = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: withRows(sa, "| 0.2 | 2026/11/11 | 補充提示 | 資訊室 | 系統分析師 |\n") });
  assert.match(added.json.versionHistoryWarnings[0], /同一個工作項目內請修改同一個版次列，不要新增版次/);
  const done = await env.call({ action: "done", workItemId: id, roleId: "sa-analyst" });
  assert.equal(done.isError, true);
  assert.match(done.text, /不要新增版次/);
  const same = await env.call({ action: "write", workItemId: id, filename: "01-sa.md", content: sa.replace("初版", "新增補充提示") });
  assert.equal(same.json.versionHistoryWarnings, undefined, same.text);
  assert.equal((await status(dir)).version_row_baseline.sa, 1);
});

test("修訂單位：登記非空時填別的名稱，done 擋回並指出應填的值", async () => {
  await cfg({ action: "register", projectDir: env.projectDir, value: "資訊室" });
  const { id, dir } = await env.create();
  await runUntil(env, id, dir, "sa-analyst");
  await fulfil(dir, "sa-analyst"); // 夾具的修訂單位是「示範團隊」
  const done = await env.call({ action: "done", workItemId: id, roleId: "sa-analyst" });
  assert.equal(done.isError, true);
  assert.match(done.text, /必須填專案登記的修訂單位「資訊室」/);
});

test("SD 的基準獨立於 SA；舊工作項目（沒有基準）第一次 write 以當時列數為基準", async () => {
  await cfg({ action: "register", projectDir: env.projectDir, value: "示範團隊" });
  const { id, dir } = await env.create();
  await runUntil(env, id, dir, "sd-analyst");
  await fulfil(dir, "sd-analyst");
  assert.equal((await status(dir)).version_row_baseline, undefined);
  const two = withRows(VALID_SD, "| 0.2 | 2026/11/11 | 新增 | 示範團隊 | 系統分析師 |\n");
  const w = await env.call({ action: "write", workItemId: id, filename: "03-sd.md", content: two });
  assert.equal(w.json.versionHistoryWarnings, undefined, w.text);
  assert.deepEqual((await status(dir)).version_row_baseline, { sd: 2 });
  const three = await env.call({ action: "write", workItemId: id, filename: "03-sd.md", content: withRows(two, "| 0.3 | 2026/11/12 | 再新增 | 示範團隊 | 系統分析師 |\n") });
  assert.match(three.json.versionHistoryWarnings[0], /目前有 3 列，第一次寫入時是 2 列/);
});

test("system-design.md 寫入過長：回應附 systemDesignWarnings，但仍寫入成功", async () => {
  const { id } = await env.create();
  const content = `## 閘道\n${Array.from({ length: 200 }, (_, i) => `- 第 ${i} 行`).join("\n")}\n`;
  const w = await env.call({ action: "project_doc_write", workItemId: id, filename: "system-design.md", content });
  assert.equal(w.isError, false, w.text);
  assert.equal(w.json.changed, true);
  assert.match(w.json.systemDesignWarnings[0], /請精簡，只留系統層說明/);
  const small = await env.call({ action: "project_doc_write", workItemId: id, filename: "system-design.md", content: "## 閘道\n- 簡短\n" });
  assert.equal(small.json.systemDesignWarnings, undefined);
});

test("版次列數（資料表結構文件、系統 ER 圖）：第一次 write 記基準，之後新增版次列給警告；改同一列合格", async () => {
  const { id, dir } = await env.create();
  const doc = (rows) => `# 訂單\n\n## 版本管控歷程\n\n| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |\n| --- | --- | --- | --- | --- |\n${rows}\n`;
  const row1 = "| 0.1 | 2026/11/10 | 初版 |  | DB 設計師 |";
  const row2 = "| 0.2 | 2026/11/11 | 補充欄位 |  | DB 設計師 |";
  for (const filename of ["TableSchema/orders.md", "TableSchema/system-er.md"]) {
    const first = await env.call({ action: "write", workItemId: id, filename, content: doc(row1) });
    assert.equal(first.json.versionHistoryWarnings, undefined, first.text);
    assert.equal((await status(dir)).version_row_baseline.docs[filename], 1);
    const added = await env.call({ action: "write", workItemId: id, filename, content: doc(`${row1}\n${row2}`) });
    assert.match(added.json.versionHistoryWarnings[0], /同一個工作項目內請修改同一個版次列，不要新增版次/);
    const same = await env.call({ action: "write", workItemId: id, filename, content: doc(row1.replace("初版", "新增訂單欄位")) });
    assert.equal(same.json.versionHistoryWarnings, undefined, same.text);
  }
  assert.equal((await status(dir)).version_row_baseline.sa, undefined);
});
