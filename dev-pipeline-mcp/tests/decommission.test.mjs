// 批次 1M：模組下線影響清單——依賴方、介面使用者、擁有的資料表、進行中功能、待處理請求；仍有依賴就不能下線。
import test from "node:test";
import assert from "node:assert/strict";
import { decommissionImpact } from "../dist/decommission.js";
import { parseModuleMap } from "../dist/module-map.js";

const MAP = [
  "## 模組：庫存", "- 負責人：小陳", "- 擁有資料表：stock, stock_log", "### 對外介面", "- 扣庫存｜同步呼叫｜v1｜扣減｜使用者：訂單、報表", "- 庫存異動｜事件｜v1｜通知｜使用者：庫存", "",
  "## 模組：訂單", "- 負責人：小李", "- 依賴模組：庫存", "",
  "## 模組：報表", "- 負責人：小張", "- 依賴模組：庫存、訂單", "",
  "## 模組：舊匯入", "- 負責人：小王", "- 擁有資料表：legacy_import", "",
].join("\n");
const mods = parseModuleMap(MAP);
const none = { activeWorkItems: [], requests: [] };

test("有依賴方與介面使用者：不能下線，blockers 逐項說明；自己用自己的介面不算", () => {
  const r = decommissionImpact(mods, "庫存", none);
  assert.equal(r.canDecommission, false);
  assert.deepEqual(r.dependents, ["訂單", "報表"]);
  assert.deepEqual(r.interfaceUsers, [{ iface: "扣庫存", users: ["訂單", "報表"] }]);
  assert.deepEqual(r.tables, ["stock", "stock_log"]);
  assert.ok(r.blockers.some((b) => b.includes("訂單") && b.includes("依賴")));
  assert.ok(r.blockers.some((b) => b.includes("扣庫存")));
});

test("沒有任何依賴、使用者、進行中功能與請求：可以下線，但仍提醒資料表要先移交或封存", () => {
  const r = decommissionImpact(mods, "舊匯入", none);
  assert.equal(r.canDecommission, true);
  assert.deepEqual(r.blockers, []);
  assert.ok(r.notes.some((n) => n.includes("legacy_import") && /移交|封存/.test(n)));
});

test("進行中的功能與待處理請求也擋住；已完成或已撤回的請求不算", () => {
  const requests = [
    { workItemId: "wi-20261101-001", module: "舊匯入", content: "要補欄位", status: "待受理", rawStatus: undefined },
    { workItemId: "wi-20261101-002", module: "舊匯入", content: "舊的", status: "已完成", rawStatus: undefined },
    { workItemId: "wi-20261101-003", module: "舊匯入", content: "撤了", status: "已撤回", rawStatus: undefined },
  ];
  const r = decommissionImpact(mods, "舊匯入", { activeWorkItems: [{ workItemId: "wi-20261102-001", title: "改匯入" }], requests });
  assert.equal(r.canDecommission, false);
  assert.equal(r.blockers.length, 2);
  assert.ok(r.blockers.some((b) => b.includes("wi-20261102-001")));
  assert.ok(r.blockers.some((b) => b.includes("wi-20261101-001")));
});

test("模組不在地圖：exists=false，不能下線", () => {
  const r = decommissionImpact(mods, "不存在", none);
  assert.equal(r.exists, false);
  assert.equal(r.canDecommission, false);
});
