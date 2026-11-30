// 批次 1M：跨模組請求登記（專案層文件 cross-module-requests.md）的解析、結構檢查與篩選。
import test from "node:test";
import assert from "node:assert/strict";
import { CROSS_REQUESTS_FILE, parseCrossRequests, crossRequestProblems, requestsFor } from "../dist/cross-module-requests.js";
import { PROJECT_DOC_NAMES } from "../dist/project-docs-store.js";

const DOC = [
  "# 跨模組請求", "",
  "說明文字不是請求",
  "- 備註：這行不是請求",
  "- wi-20261101-001｜庫存｜扣庫存介面加批次欄位｜狀態：待受理",
  "- wi-20261101-002｜訂單｜匯出訂單明細｜狀態：已受理",
  "- wi-20261101-001｜會員｜查會員等級｜狀態：已撤回",
  "- wi-20261101-003｜庫存｜補上冪等鍵｜狀態：待受理",
].join("\n");

test("白名單含 cross-module-requests.md", () => assert.ok(PROJECT_DOC_NAMES.includes(CROSS_REQUESTS_FILE)));

test("解析：只認「- 工作項目編號｜…」開頭的行，其他條列與文字略過", () => {
  const r = parseCrossRequests(DOC);
  assert.equal(r.length, 4);
  assert.deepEqual(r[0], { workItemId: "wi-20261101-001", module: "庫存", content: "扣庫存介面加批次欄位", status: "待受理", rawStatus: undefined });
  assert.equal(r[1].status, "已受理");
});

test("結構檢查：缺欄位、狀態缺或不合法、對象模組不在地圖（有給地圖才檢查）", () => {
  assert.deepEqual(crossRequestProblems(parseCrossRequests(DOC), ["庫存", "訂單", "會員"]), []);
  assert.deepEqual(crossRequestProblems(parseCrossRequests(DOC), undefined), []);
  const bad = parseCrossRequests(["- wi-20261101-009｜庫存", "- wi-20261101-010｜庫存｜內容", "- wi-20261101-011｜庫存｜內容｜狀態：亂寫", "- wi-20261101-012｜不存在｜內容｜狀態：待受理"].join("\n"));
  const p = crossRequestProblems(bad, ["庫存"]).join("\n");
  assert.match(p, /wi-20261101-009.*內容/);
  assert.match(p, /wi-20261101-010.*狀態/);
  assert.match(p, /wi-20261101-011.*亂寫/);
  assert.match(p, /wi-20261101-012.*不存在.*模組地圖/);
});

test("篩選：incoming＝別人對我的模組、待受理；outgoing＝我提的、還沒結案（待受理／已受理）", () => {
  const r = parseCrossRequests(DOC);
  const mine = requestsFor(r, "wi-20261101-001", ["庫存"]);
  assert.deepEqual(mine.incoming.map((x) => x.workItemId), ["wi-20261101-003"]);
  assert.deepEqual(mine.outgoing.map((x) => x.module), ["庫存"], "已撤回的不算");
  const other = requestsFor(r, "wi-20261101-009", ["訂單"]);
  assert.deepEqual(other.incoming, [], "訂單那筆已受理，不再算待處理");
  assert.deepEqual(other.outgoing, []);
});
