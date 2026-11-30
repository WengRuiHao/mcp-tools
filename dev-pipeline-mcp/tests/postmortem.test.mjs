// 批次 1M：事後檢討類型——create 帶 itemKind:"postmortem" 必須同時給 rootCauseLayer（需求／設計／模組邊界／系統），記錄在狀態檔，get 與交付摘要顯示；不改關卡流程。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { ROOT_CAUSE_LAYERS, rootCauseFollowUp } from "../dist/postmortem.js";
import { buildFinalSummary } from "../dist/workflow/final-summary.js";

const env = await setupEnv("wi-postmortem-");
after(() => env.cleanup());
const base = { action: "create", title: "訂單重複扣庫存事故", requirement: "昨晚同一筆訂單扣了兩次庫存", baseline: "brownfield", scope: "backend", hasDb: true, projectDir: env.projectDir };
const statusOf = async (dir) => JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8"));

test("根因層固定四種，各有對應的後續處理提示", () => {
  assert.deepEqual([...ROOT_CAUSE_LAYERS], ["需求", "設計", "模組邊界", "系統"]);
  for (const l of ROOT_CAUSE_LAYERS) assert.ok(rootCauseFollowUp(l).length > 0);
  assert.match(rootCauseFollowUp("需求"), /SA/);
  assert.match(rootCauseFollowUp("設計"), /SD/);
  assert.match(rootCauseFollowUp("模組邊界"), /module-map\.md/);
  assert.match(rootCauseFollowUp("系統"), /architecture-decisions\.md/);
});

test("itemKind:postmortem 必須帶 rootCauseLayer；rootCauseLayer 不能單獨出現", async () => {
  const noLayer = await env.call({ ...base, itemKind: "postmortem" });
  assert.equal(noLayer.isError, true);
  assert.match(noLayer.text, /rootCauseLayer/);
  const alone = await env.call({ ...base, rootCauseLayer: "設計" });
  assert.equal(alone.isError, true);
  assert.match(alone.text, /itemKind/);
});

test("建立事後檢討：寫進狀態檔、回覆附後續處理提示；一般需求的狀態檔與回覆不多任何欄位", async () => {
  const r = await env.call({ ...base, itemKind: "postmortem", rootCauseLayer: "模組邊界" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.kind, "postmortem");
  assert.equal(r.json.rootCauseLayer, "模組邊界");
  assert.match(r.json.postmortemFollowUp, /module-map\.md/);
  const st = await statusOf(r.json.dir);
  assert.equal(st.kind, "postmortem");
  assert.equal(st.root_cause_layer, "模組邊界");
  const got = (await env.call({ action: "get", workItemId: r.json.workItemId })).json;
  assert.equal(got.kind, "postmortem");
  assert.equal(got.rootCauseLayer, "模組邊界");
  const plain = await env.call({ ...base, title: "一般需求" });
  assert.equal(plain.isError, false, plain.text);
  assert.ok(!("kind" in plain.json) && !("rootCauseLayer" in plain.json));
  const plainStatus = await statusOf(plain.json.dir);
  assert.ok(!("kind" in plainStatus) && !("root_cause_layer" in plainStatus));
  const plainGet = (await env.call({ action: "get", workItemId: plain.json.workItemId })).json;
  assert.ok(!("kind" in plainGet) && !("rootCauseLayer" in plainGet));
});

test("交付摘要：事後檢討多一行根因層；一般需求逐字不變", () => {
  const input = { workItemId: "wi-20260101-001", title: "事故", requirement: "x", baseline: "brownfield", scope: "both", hasDb: true, createdAt: "2026-01-01T00:00:00.000Z", gates: [], artifacts: [], consecutiveFailCount: 0, dupReport: undefined, progress: { roles: {}, gates: {} }, files: [] };
  const plain = buildFinalSummary(input);
  const pm = buildFinalSummary({ ...input, postmortem: { rootCauseLayer: "設計" } });
  assert.ok(!plain.includes("根因"));
  assert.match(pm, /- 事後檢討：根因落在「設計」層/);
  assert.equal(pm.replace(/- 事後檢討：[^\n]*\n/, ""), plain);
});
