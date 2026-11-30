// 批次 2-f：SD 失敗模式表與模組地圖介面執行條件的一致性警告（只警告，不擋交件）。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { interfaceConsistencyWarnings } from "../dist/workflow/interface-consistency-check.js";
import { interfaceConsistencyWarningsFor } from "../dist/work-item-actions/interface-consistency-warnings.js";

const MAP = (line) => `## 模組：庫存\n- 負責人：乙\n### 對外介面\n${line}\n`;
const LINE = "- 扣庫存｜同步呼叫｜v1｜扣減｜逾時：3秒｜冪等：是｜速率限制：100/秒｜使用者：訂單";
const SD = (timeout, dup, limit) =>
  `## API 說明\n### 扣庫存\n## 失敗模式\n| API | 失敗情境 | 處理方式 | 留下什麼痕跡 |\n|---|---|---|---|\n| 扣庫存 | 呼叫逾時 | ${timeout} | log |\n| 扣庫存 | 重複請求 | ${dup} | log |\n## 資源上限\n| 資源 | 上限 | 超過時怎麼辦 |\n|---|---|---|\n| 扣庫存呼叫 | ${limit} | 回 429 |\n`;
const run = (sd, map) => interfaceConsistencyWarnings(sd, map).join("\n");

test("一致：沒有警告", () => {
  assert.equal(run(SD("3 秒逾時後回 504", "用請求編號去重", "100/秒"), MAP(LINE)), "");
});

test("逾時秒數不同：警告；毫秒與秒換算後相同則通過", () => {
  assert.match(run(SD("5 秒逾時後回 504", "用請求編號去重", "100/秒"), MAP(LINE)), /扣庫存.*逾時.*3秒.*5 秒/s);
  assert.equal(run(SD("3000ms 逾時後回 504", "用請求編號去重", "100/秒"), MAP(LINE)), "");
});

test("冪等寫是、SD 重複請求卻不適用：警告", () => {
  assert.match(run(SD("3 秒逾時", "不適用：不會重複", "100/秒"), MAP(LINE)), /扣庫存.*冪等/);
});

test("速率限制沒有出現在 SD 資源上限：警告", () => {
  assert.match(run(SD("3 秒逾時", "用請求編號去重", "50/秒"), MAP(LINE)), /扣庫存.*速率限制.*100\/秒/);
});

test("名稱對不上或寫成 模組.介面：對得上才比對", () => {
  assert.equal(run(SD("5 秒逾時", "去重", "50/秒").replace(/扣庫存/g, "別的 API"), MAP(LINE)), "");
  assert.match(run(SD("5 秒逾時", "去重", "50/秒").replace(/### 扣庫存/, "### 庫存.扣庫存").replace(/\| 扣庫存 \|/g, "| 庫存.扣庫存 |"), MAP(LINE)), /逾時/);
});

test("沒有地圖或介面沒寫條件：不警告", () => {
  assert.equal(run(SD("5 秒逾時", "去重", "50/秒"), ""), "");
  assert.equal(run(SD("5 秒逾時", "去重", "50/秒"), MAP("- 扣庫存｜同步呼叫｜v1｜扣減｜使用者：訂單")), "");
});

const dirs = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

test("讀專案層模組地圖：高風險才檢查、沒有地圖回空陣列", async () => {
  const proj = await mkdtemp(path.join(os.tmpdir(), "ic-"));
  const work = await mkdtemp(path.join(os.tmpdir(), "icw-"));
  dirs.push(proj, work);
  await writeFile(path.join(work, "03-sd.md"), SD("5 秒逾時", "去重", "100/秒"));
  assert.deepEqual(await interfaceConsistencyWarningsFor(work, "03-sd.md", proj, true), []);
  const { writeProjectDoc } = await import("../dist/project-docs-store.js");
  await writeProjectDoc(proj, "module-map.md", MAP(LINE));
  assert.match((await interfaceConsistencyWarningsFor(work, "03-sd.md", proj, true)).join("\n"), /逾時/);
  assert.deepEqual(await interfaceConsistencyWarningsFor(work, "03-sd.md", proj, false), []);
});
