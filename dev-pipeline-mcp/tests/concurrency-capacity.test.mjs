// 批次 2-b：高風險 DB 設計「並發與容量設計」章節檢查（02-db.md）、冪等鍵 SQL 唯一約束檢查、說明段落。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { checkConcurrencyCapacity } from "../dist/workflow/concurrency-capacity-check.js";
import { parseCreateTables } from "../dist/workflow/sql-schema-parse.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const SQL = `CREATE TABLE orders (id INT PRIMARY KEY, request_id VARCHAR(40) NOT NULL, amount INT, UNIQUE (request_id));
CREATE TABLE logs (id INT PRIMARY KEY, msg TEXT);`;
const tables = parseCreateTables(SQL);
const HEAD = "| 資料表 | 預估資料量 | 並行衝突處理 | 冪等鍵 |\n|---|---|---|---|\n";
const ROWS_OK = "| orders | 500 萬筆，年增 100 萬 | 唯一約束擋重複，更新用 version 欄位樂觀鎖 | request_id |\n| logs | 待客戶確認 | 只新增不修改，沒有並行衝突 | 不適用：只新增的紀錄，重複無害 |\n";
const md = (rows, head = HEAD) => `# 說明\n\n## 並發與容量設計\n${head}${rows}\n## 其他\n x\n`;
const check = (text, t = tables) => checkConcurrencyCapacity(text, t).join("\n");

test("完整表格通過；沒有新建資料表（無異動）不要求章節", () => {
  assert.equal(check(md(ROWS_OK)), "");
  assert.deepEqual(checkConcurrencyCapacity("# 沒章節", []), []);
});

test("缺章節、不是表格、缺欄位、缺資料表列", () => {
  assert.match(check("# 說明\n"), /缺少「## 並發與容量設計」.*orders、logs/);
  assert.match(check("## 並發與容量設計\n只有文字\n"), /必須是 markdown 表格/);
  assert.match(check(md("| orders | 1 筆 | 樂觀鎖 | id |\n", "| 資料表 | 預估資料量 |\n|---|---|\n")), /缺少欄位：並行衝突處理、冪等鍵/);
  assert.match(check(md(ROWS_OK.split("\n")[0] + "\n")), /缺少資料表「logs」一列/);
});

test("預估資料量要有數字或待客戶確認；並行衝突處理不可空白或模糊", () => {
  const bad = (vol, conflict) => md(`| orders | ${vol} | ${conflict} | request_id |\n| logs | 待客戶確認 | 只新增沒有衝突 | 不適用：只新增紀錄 |\n`);
  assert.match(check(bad("很多", "樂觀鎖 version 欄位")), /orders.*預估資料量要寫數字/);
  assert.match(check(bad("", "樂觀鎖 version 欄位")), /預估資料量沒有內容/);
  assert.match(check(bad("100 筆", "")), /並行衝突處理沒有寫清楚/);
  assert.match(check(bad("100 筆", "視需要加鎖")), /不可用「可能」「視需要」/);
  assert.equal(check(bad("100 筆", "樂觀鎖 version 欄位")), "");
});

test("冪等鍵：欄位要存在、SQL 要有主鍵或 UNIQUE 涵蓋；不適用要寫理由", () => {
  const key = (k) => md(`| orders | 100 筆 | 樂觀鎖 version 欄位 | ${k} |\n| logs | 100 筆 | 只新增沒有衝突 | 不適用：只新增紀錄 |\n`);
  assert.match(check(key("no_such_col")), /冪等鍵欄位 no_such_col 不在 SQL 的欄位內/);
  assert.match(check(key("amount")), /冪等鍵（amount）在 SQL 沒有主鍵或 UNIQUE 約束/);
  assert.equal(check(key("id")), "", "主鍵本身也算唯一");
  assert.equal(check(key("request_id、amount")), "", "唯一欄位是鍵的子集就擋得住重複");
  assert.match(check(key("不適用")), /寫了不適用：要寫理由/);
  assert.match(check(key("")), /冪等鍵沒有內容/);
  const idx = parseCreateTables("CREATE TABLE a (k INT, v INT);\nCREATE UNIQUE INDEX ux ON a (k);");
  assert.equal(check("## 並發與容量設計\n" + HEAD + "| a | 10 筆 | 唯一索引擋重複 | k |\n", idx), "", "CREATE UNIQUE INDEX 也算");
});

test("高風險 DB 設計師有說明段落，合計不超過上限；一般角色不受影響", () => {
  const sec = highRiskPromptSection("db-designer");
  assert.match(sec, /並發與容量設計/);
  assert.match(sec, /冪等鍵/);
  assert.ok(sec.length <= MAX_SECTION_CHARS, `段落 ${sec.length} 字`);
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "ccap-"));
after(() => rm(tmp, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const dbDir = async (mdText) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await fulfil(dir, "db-designer", { sql: "CREATE TABLE t (id INT PRIMARY KEY, req VARCHAR(20) UNIQUE);" });
  if (mdText !== undefined) await writeFile(path.join(dir, "02-db.md"), mdText);
  return dir;
};
const ccProblems = async (dir, highRisk = true) => (await checkDeliverables(dir, "db-designer", def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("並發與容量"));

test("DB 設計師交件：高風險缺章節被擋、寫完整通過、一般需求不檢查", async () => {
  const none = await dbDir("# 說明\n");
  assert.match((await ccProblems(none)).join("\n"), /缺少「## 並發與容量設計」/);
  assert.deepEqual(await ccProblems(none, false), []);
  const good = await dbDir(md("| t | 100 筆 | 唯一約束擋重複 | req |\n"));
  assert.deepEqual(await ccProblems(good), []);
  const noUnique = await dbDir(md("| t | 100 筆 | 唯一約束擋重複 | id、req |\n").replace("req |", "req |"));
  assert.deepEqual(await ccProblems(noUnique), [], "鍵包含主鍵欄位即涵蓋");
  const bad = await dbDir(md("| t | 100 筆 | 樂觀鎖 version | nope |\n"));
  assert.match((await ccProblems(bad)).join("\n"), /並發與容量設計檢查未通過：.*nope/);
});
