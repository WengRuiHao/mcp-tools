// 批次 2S-c：稽核軌跡——SD「稽核事件」表、寫入類 API 二選一、驗證師抽查涵蓋稽核事件名。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { checkSdAuditEvents, parseAuditEvents, auditEventNames, WRITE_METHODS } from "../dist/workflow/sd-audit-event-check.js";
import { checkLogEventVerification } from "../dist/workflow/log-event-verify-check.js";
import { parseSdApis } from "../dist/workflow/sd-api-parse.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const API = "## API 說明\n### 下單\n**METHOD:** POST\n### 查詢訂單\n**METHOD:** GET\n### 取消訂單\n**METHOD:** DELETE\n";
const HEAD = "| 事件名 | 對應 API | 動作 | 對象 |\n|---|---|---|---|\n";
const ROWS = "| audit.order.create | 下單 | 建立訂單 | 訂單 order_id |\n| audit.order.cancel | 取消訂單 | 取消訂單 | 訂單 order_id |\n";
const SEC = (rows = ROWS) => `## 稽核事件\n${HEAD}${rows}\n`;
const check = (t, requireSection = false) => checkSdAuditEvents(t, { requireSection }).join("\n");

test("完整的稽核事件表通過；parseAuditEvents／auditEventNames 回傳列與事件名", () => {
  assert.equal(check(`${API}${SEC()}`), "");
  assert.deepEqual(WRITE_METHODS, ["POST", "PUT", "PATCH", "DELETE"]);
  const rows = parseAuditEvents(`${API}${SEC()}`);
  assert.deepEqual(rows[0], { name: "audit.order.create", api: "下單", action: "建立訂單", target: "訂單 order_id" });
  assert.deepEqual(auditEventNames(`${API}${SEC(ROWS + "| 不需稽核 | 查詢訂單 | 只讀取自己的訂單 | 無 |\n")}`), ["audit.order.create", "audit.order.cancel"]);
  assert.deepEqual(parseAuditEvents("# 沒有"), []);
});

test("沒有寫入類 API 時一般適用不要求；高風險一律要求這一節", () => {
  const readOnly = "## API 說明\n### 查詢訂單\n**METHOD:** GET\n";
  assert.equal(check(readOnly), "");
  assert.match(check(readOnly, true), /缺少「## 稽核事件」/);
  assert.equal(check(`${readOnly}${SEC("| 不需稽核 | 查詢訂單 | 只讀取公開資料 | 無 |\n")}`, true), "");
  assert.match(check(`${API}`), /缺少「## 稽核事件」/);
});

test("缺表格、缺欄位、沒有任何列", () => {
  assert.match(check(`${API}## 稽核事件\n只有文字\n`), /稽核事件」必須是 markdown 表格/);
  assert.match(check(`${API}## 稽核事件\n| 事件名 | 對應 API |\n|---|---|\n| a | b |\n`), /缺少欄位：動作、對象/);
  assert.match(check(`${API}${SEC("")}`), /稽核事件」至少要有一列/);
});

test("寫入類 API 每支都要有稽核事件或不需稽核加理由", () => {
  const onlyCreate = `${API}${SEC("| audit.order.create | 下單 | 建立訂單 | 訂單 order_id |\n")}`;
  assert.match(check(onlyCreate), /寫入類 API「取消訂單」（DELETE）沒有稽核事件/);
  assert.doesNotMatch(check(onlyCreate), /API「下單」.*沒有稽核事件/);
  assert.doesNotMatch(check(onlyCreate), /查詢訂單/, "GET 不要求");
  assert.equal(check(`${onlyCreate.replace("\n\n", "\n")}| 不需稽核 | 取消訂單 | 由閘道統一記錄 | 無 |\n`), "");
  assert.match(check(`${onlyCreate}| 不需稽核 | 取消訂單 | 略 | 無 |\n`), /取消訂單.*動作欄要寫理由/);
});

test("事件名格式、重複、與日誌事件重名；動作與對象不可空白；對應 API 要存在", () => {
  const bad = (row) => check(`${API}${SEC(ROWS + row)}`);
  assert.match(bad("| Order-Fail | 下單 | 失敗 | 訂單 id |\n"), /事件名格式不對/);
  assert.match(bad("| audit.order.create | 下單 | 再建立 | 訂單 id |\n"), /稽核事件名「audit.order.create」重複/);
  assert.match(bad("| audit.order.x | 下單 |  | 訂單 id |\n"), /動作沒有寫/);
  assert.match(bad("| audit.order.x | 下單 | 建立 |  |\n"), /對象沒有寫/);
  assert.match(bad("| audit.order.x | 神秘 API | 建立 | 訂單 id |\n"), /對應的 API「神秘 API」不在 SD 的 API 說明裡/);
  const withLog = `${API}## 日誌事件\n| 事件名 | 觸發點 | 等級 | 欄位 |\n|---|---|---|---|\n| audit.order.create | 下單 進出 | INFO | 事件名 |\n\n${SEC()}`;
  assert.match(check(withLog), /與「日誌事件」表的事件名重複/);
});

test("驗證師抽查涵蓋稽核事件名（不含不需稽核）", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "audv-"));
  after(() => rm(tmp, { recursive: true, force: true }));
  await mkdir(path.join(tmp, "src"), { recursive: true });
  await writeFile(path.join(tmp, "src", "order.js"), 'audit("audit.order.create");\n');
  const sd = `${API}${SEC("| audit.order.create | 下單 | 建立訂單 | 訂單 order_id |\n| 不需稽核 | 取消訂單 | 由閘道統一記錄 | 無 |\n")}`;
  const V = (rows) => `PASS\n## 日誌事件抽查\n| 事件名 | 結果 | 位置 |\n|---|---|---|\n${rows}`;
  const run = (t) => checkLogEventVerification(t, sd, "verify.md", tmp).join("\n");
  assert.equal(run(V("| audit.order.create | 通過 | src/order.js:1 |\n")), "");
  assert.match(run(V("")), /事件「audit.order.create」沒有抽查列/);
  assert.doesNotMatch(run(V("")), /不需稽核/);
  assert.match(run(V("| audit.order.create | 通過 | src/order.js:1 |\n").replace("audit.order.create", "x.y")), /沒有抽查列/);
});

const tmp2 = await mkdtemp(path.join(os.tmpdir(), "audd-"));
after(() => rm(tmp2, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const sdDir = async (projectDir, extra) => {
  const dir = await mkdtemp(path.join(tmp2, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: projectDir }));
  await fulfil(dir, "sd-analyst");
  if (extra !== undefined) await writeFile(path.join(dir, "03-sd.md"), extra);
  return dir;
};
const problems = async (dir, highRisk, projectDir) => (await checkDeliverables(dir, "sd-analyst", def, { highRisk, projectDir, baseline: "greenfield" })).filter((p) => p.includes("稽核事件檢查"));

test("SD 交件：範本的 POST 登入 API 在高風險被擋、一般需求不檢查、專案開 observability 也檢查、補齊後通過", async () => {
  const proj = await mkdtemp(path.join(tmp2, "p-"));
  const dir = await sdDir(proj);
  assert.match((await problems(dir, true, proj)).join("\n"), /SD 稽核事件檢查未通過：.*缺少「## 稽核事件」/);
  assert.deepEqual(await problems(dir, false, proj), []);
  const on = await mkdtemp(path.join(tmp2, "on-"));
  await mkdir(path.join(on, ".pipeline"), { recursive: true });
  await writeFile(path.join(on, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, observability: true }));
  assert.match((await problems(dir, false, on)).join("\n"), /缺少「## 稽核事件」/);
  const sd = await readFile(path.join(dir, "03-sd.md"), "utf-8");
  const apis = parseSdApis(sd);
  assert.ok(apis.some((a) => a.method === "POST"), "範本有 POST API");
  const rows = apis.map((a, i) => `| audit.api${i} | ${a.title} | 操作 | 資料 id |\n`).join("");
  const good = await sdDir(proj, `${sd}\n${SEC(rows)}`);
  assert.deepEqual(await problems(good, true, proj), []);
});
