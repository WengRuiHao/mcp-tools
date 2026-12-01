// 事後檢討的最終驗收守衛：根因在模組邊界或系統層，最終驗收前必須更新對應的專案層文件。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { setupEnv, runUntil } from "./helpers/work-item-env.mjs";
import { postmortemFollowUpProblem, FOLLOW_UP_DOC } from "../dist/postmortem.js";

test("純函式：一般需求、需求與設計層、已寫過文件都放行；模組邊界與系統層沒寫過文件才擋", () => {
  assert.equal(postmortemFollowUpProblem({}), null);
  assert.equal(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "需求" }), null);
  assert.equal(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "設計" }), null);
  assert.deepEqual(FOLLOW_UP_DOC, { 模組邊界: "module-map.md", 系統: "architecture-decisions.md" });
  assert.match(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "模組邊界" }), /根因落在「模組邊界」.*module-map\.md.*還沒有寫過/);
  assert.match(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "系統", project_doc_changes: [{ doc: "module-map.md" }] }), /architecture-decisions\.md/);
  assert.equal(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "模組邊界", project_doc_changes: [{ doc: "module-map.md" }] }), null);
  assert.equal(postmortemFollowUpProblem({ kind: "postmortem", root_cause_layer: "系統", project_doc_changes: [{ doc: "architecture-decisions.md" }] }), null);
});

const env = await setupEnv("wi-pm-follow-");
after(() => env.cleanup());
const create = async (rootCauseLayer) => (await env.call({ action: "create", projectDir: env.projectDir, title: "事故", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided", itemKind: "postmortem", rootCauseLayer })).json;
const confirmFinal = (id) => env.call({ action: "confirm", workItemId: id, gateId: "final-acceptance", decision: "confirmed", by: "human", reason: "使用者說驗收" });

test("最終驗收：根因在模組邊界、沒寫過 module-map.md 被擋；寫過後通過", async () => {
  const c = await create("模組邊界");
  await runUntil(env, c.workItemId, c.dir, "final-acceptance");
  const blocked = await confirmFinal(c.workItemId);
  assert.equal(blocked.isError, true);
  assert.match(blocked.json.message, /final-acceptance.*根因落在「模組邊界」.*module-map\.md/);
  const w = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "module-map.md", content: "## 模組：訂單\n- 負責人：小李\n" });
  assert.equal(w.isError, false, w.text);
  const ok = await confirmFinal(c.workItemId);
  assert.equal(ok.isError, false, ok.text);
});

test("最終驗收：根因在系統層要寫過 architecture-decisions.md；根因在需求或設計層不受影響", async () => {
  const sys = await create("系統");
  await runUntil(env, sys.workItemId, sys.dir, "final-acceptance");
  assert.match((await confirmFinal(sys.workItemId)).json.message, /architecture-decisions\.md/);
  await env.call({ action: "project_doc_write", workItemId: sys.workItemId, filename: "architecture-decisions.md", content: "## 部署拓樸\n單機\n" });
  assert.equal((await confirmFinal(sys.workItemId)).isError, false);
  const design = await create("設計");
  await runUntil(env, design.workItemId, design.dir, "final-acceptance");
  assert.equal((await confirmFinal(design.workItemId)).isError, false);
});
