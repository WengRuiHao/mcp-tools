// 跨模組請求：受理與拒絕要對象模組負責人本人確認；提出方工作項目放棄時請求自動撤回。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { parseCrossRequests, requestDecisions, withdrawRequestsOf, REQUEST_STATUSES } from "../dist/cross-module-requests.js";

const A = "wi-20261201-001";
const B = "wi-20261201-002";
const line = (id, mod, content, status) => `- ${id}｜${mod}｜${content}｜狀態：${status}`;

test("狀態清單含已拒絕；提出方看得到自己被拒絕的請求", () => {
  assert.ok(REQUEST_STATUSES.includes("已拒絕"));
  const items = parseCrossRequests(line(A, "庫存", "要多一個欄位", "已拒絕"));
  assert.equal(items[0].status, "已拒絕");
});

test("requestDecisions：新增或改變為已受理／已拒絕的才算；其他變化、沒變不算", () => {
  const before = [line(A, "庫存", "加欄位", "待受理"), line(B, "會員", "加介面", "已受理")].join("\n");
  assert.deepEqual(requestDecisions(before, before), []);
  const d = requestDecisions(before, [line(A, "庫存", "加欄位", "已受理"), line(B, "會員", "加介面", "已受理")].join("\n"));
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].request.workItemId, d[0].from, d[0].to], [A, "待受理", "已受理"]);
  assert.equal(requestDecisions(before, [line(A, "庫存", "加欄位", "待受理"), line(B, "會員", "加介面", "已完成")].join("\n")).length, 0, "已完成不需負責人確認");
  assert.equal(requestDecisions(before, before + "\n" + line(A, "訂單", "新請求", "待受理")).length, 0, "新增待受理不需確認");
  const created = requestDecisions("", line(A, "庫存", "直接寫已拒絕", "已拒絕"));
  assert.deepEqual([created[0].from, created[0].to], [undefined, "已拒絕"]);
  assert.equal(requestDecisions(before, [line(A, "庫存", "加欄位", "已拒絕"), line(B, "會員", "加介面", "已受理")].join("\n"))[0].to, "已拒絕");
});

test("withdrawRequestsOf：只撤回指定工作項目、待受理與已受理的請求；其他行逐字不動（含換行風格）", () => {
  const text = `# 請求\r\n${line(A, "庫存", "加欄位", "待受理")}\r\n${line(A, "會員", "加介面", "已受理")}\r\n${line(A, "訂單", "舊的", "已完成")}\r\n${line(B, "庫存", "別人的", "待受理")}\r\n備註文字\r\n`;
  const r = withdrawRequestsOf(text, A);
  assert.deepEqual(r.withdrawn.map((x) => x.module), ["庫存", "會員"]);
  assert.match(r.text, /wi-20261201-001｜庫存｜加欄位｜狀態：已撤回/);
  assert.match(r.text, /wi-20261201-001｜會員｜加介面｜狀態：已撤回/);
  assert.match(r.text, /wi-20261201-001｜訂單｜舊的｜狀態：已完成/);
  assert.match(r.text, /wi-20261201-002｜庫存｜別人的｜狀態：待受理/);
  assert.ok(r.text.includes("\r\n") && !/(?<!\r)\n/.test(r.text), "換行風格不變");
  assert.equal(withdrawRequestsOf(text, "wi-20261201-099").withdrawn.length, 0);
});

const env = await setupEnv("wi-req-dec-");
after(() => env.cleanup());
const create = async (extra = {}) => (await env.call({ action: "create", projectDir: env.projectDir, title: "請求", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", ...extra })).json;
const write = (id, filename, content, extra = {}) => env.call({ action: "project_doc_write", workItemId: id, filename, content, ...extra });
const read = async (id, filename) => (await env.call({ action: "project_doc_read", workItemId: id, filename })).json;
const statusOf = async (id) => JSON.parse(await readFile(path.join((await env.call({ action: "get", workItemId: id })).json.dir, "status.json"), "utf-8"));
const MAP = "## 模組：庫存\n- 負責人：陳經理\n\n## 模組：會員\n- 負責人：林主管\n";

test("受理請求：AI 不能自己改；要 by human + 原話 + 負責人姓名且與模組地圖一致；成功後留紀錄", async () => {
  const c = await create();
  await write(c.workItemId, "module-map.md", MAP);
  const req = (st) => line(c.workItemId, "庫存", "要多一個欄位", st) + "\n";
  assert.equal((await write(c.workItemId, "cross-module-requests.md", req("待受理"))).isError, false, "新增待受理不需確認");
  const agent = await write(c.workItemId, "cross-module-requests.md", req("已受理"));
  assert.equal(agent.isError, true);
  assert.match(agent.json.message, /本人確認.*by="human".*AI 不能自己受理或拒絕/);
  const noQuote = await write(c.workItemId, "cross-module-requests.md", req("已受理"), { by: "human" });
  assert.match(noQuote.json.message, /附使用者原話/);
  const noOwner = await write(c.workItemId, "cross-module-requests.md", req("已受理"), { by: "human", reason: "陳經理說可以做" });
  assert.match(noOwner.json.message, /confirmedOwner/);
  const wrong = await write(c.workItemId, "cross-module-requests.md", req("已受理"), { by: "human", reason: "他說可以", confirmedOwner: "林主管" });
  assert.match(wrong.json.message, /庫存.*負責人是「陳經理」，不是「林主管」/);
  assert.match((await read(c.workItemId, "cross-module-requests.md")).content, /狀態：待受理/, "被拒絕就沒有寫入");
  const ok = await write(c.workItemId, "cross-module-requests.md", req("已受理"), { by: "human", reason: "陳經理說：可以，下週做", confirmedOwner: "陳經理" });
  assert.equal(ok.isError, false, ok.text);
  const rec = (await statusOf(c.workItemId)).request_decisions;
  assert.equal(rec.length, 1);
  assert.deepEqual([rec[0].from, rec[0].to, rec[0].owner, rec[0].quote], ["待受理", "已受理", "陳經理", "陳經理說：可以，下週做"]);
  const done = await write(c.workItemId, "cross-module-requests.md", req("已完成"));
  assert.equal(done.isError, false, "已完成不需負責人確認");
});

test("拒絕請求同樣要負責人確認；地圖沒有登記負責人時只要求姓名不為空", async () => {
  const c = await create();
  const req = (st) => line(c.workItemId, "報表", "加匯出", st) + "\n";
  const denied = await write(c.workItemId, "cross-module-requests.md", req("已拒絕"));
  assert.equal(denied.isError, true);
  const ok = await write(c.workItemId, "cross-module-requests.md", req("已拒絕"), { by: "human", reason: "報表負責人說做不到", confirmedOwner: "任何人" });
  assert.equal(ok.isError, false, ok.text);
  assert.equal((await statusOf(c.workItemId)).request_decisions[0].to, "已拒絕");
});

test("abandon：reason 必填；撤回提出的請求並回報要通知的負責人；重複放棄回同一筆；get 顯示 abandoned", async () => {
  const c = await create();
  await write(c.workItemId, "module-map.md", MAP);
  await write(c.workItemId, "cross-module-requests.md", [line(c.workItemId, "庫存", "加欄位", "待受理"), line("wi-20261201-099", "會員", "別人的請求", "待受理")].join("\n") + "\n");
  const bad = await env.call({ action: "abandon", workItemId: c.workItemId, reason: "短" });
  assert.equal(bad.isError, true);
  assert.match(bad.json.message, /reason 必填/);
  const r = await env.call({ action: "abandon", workItemId: c.workItemId, reason: "客戶取消這個需求" });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.json.withdrawnRequests, [{ module: "庫存", content: "加欄位", owner: "陳經理" }]);
  assert.deepEqual(r.json.notifyOwners, ["陳經理（模組：庫存）"]);
  const doc = (await read(c.workItemId, "cross-module-requests.md")).content;
  assert.match(doc, new RegExp(`${c.workItemId}｜庫存｜加欄位｜狀態：已撤回`));
  assert.match(doc, /wi-20261201-099｜會員｜別人的請求｜狀態：待受理/);
  const again = await env.call({ action: "abandon", workItemId: c.workItemId, reason: "再放棄一次" });
  assert.equal(again.json.alreadyAbandoned, true);
  assert.equal(again.json.abandoned.reason, "客戶取消這個需求");
  const got = (await env.call({ action: "get", workItemId: c.workItemId })).json;
  assert.equal(got.abandoned.reason, "客戶取消這個需求");
});

test("abandon：已通過最終驗收的不能放棄；沒有請求時不多欄位；放棄的項目不再計入重疊警告", async () => {
  const done = await create();
  const sp = path.join((await env.call({ action: "get", workItemId: done.workItemId })).json.dir, "status.json");
  const s = JSON.parse(await readFile(sp, "utf-8"));
  s.work_item_progress = { ...(s.work_item_progress ?? {}), gates: { ...(s.work_item_progress?.gates ?? {}), "final-acceptance": { decision: "confirmed" } } };
  await writeFile(sp, JSON.stringify(s, null, 2));
  const no = await env.call({ action: "abandon", workItemId: done.workItemId, reason: "想放棄已完成的" });
  assert.equal(no.isError, true);
  assert.match(no.json.message, /已通過最終驗收.*不能放棄/);

  await mkdir(path.join(env.projectDir, ".pipeline"), { recursive: true });
  await writeFile(path.join(env.projectDir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, multiModule: true }));
  const first = await create({ modules: ["訂單"] });
  const second = await create({ modules: ["訂單"] });
  assert.ok(second.overlapWarnings?.some((w) => w.workItemId === first.workItemId));
  const ab = await env.call({ action: "abandon", workItemId: first.workItemId, reason: "需求取消不做了" });
  assert.equal(ab.json.withdrawnRequests, undefined);
  const third = await create({ modules: ["訂單"] });
  assert.ok(!(third.overlapWarnings ?? []).some((w) => w.workItemId === first.workItemId), "放棄的不再計入重疊");
  assert.ok((third.overlapWarnings ?? []).some((w) => w.workItemId === second.workItemId));
});
