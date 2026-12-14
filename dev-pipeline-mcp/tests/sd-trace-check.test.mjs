// SD 對照表：推進到 implemented 前的檢查。
import { test } from "node:test";
import assert from "node:assert/strict";

const { checkSdTrace } = await import("../dist/workflow/sd-trace-check.js");

const HEAD = "| SD 項目 | 程式碼位置 | 狀態 | 說明 |\n|---|---|---|---|\n";
const REMOVED = "\n## 移除邏輯說明\n無\n";
const doc = (rows, tail = REMOVED) => `## SD 對照表\n${HEAD}${rows}${tail}`;

test("所有項目一致且有移除邏輯說明時通過", () => {
  assert.deepEqual(checkSdTrace(doc("| INPUT: ZeroTaxQueryVo.exportDate | A.java:12 | 一致 | |\n"), "02"), []);
});

test("缺少 SD 對照表時擋下", () => {
  assert.match(checkSdTrace(REMOVED, "02")[0], /缺少「## SD 對照表」/);
});

test("狀態不是一致或不適用時擋下", () => {
  const out = checkSdTrace(doc("| 檢核A | A.java:1 | 未對應 | |\n"), "02");
  assert.ok(out.some((m) => m.includes("狀態「未對應」不合法")));
});

test("一致但沒有程式碼位置時擋下", () => {
  assert.ok(checkSdTrace(doc("| 檢核A | | 一致 | |\n"), "02").some((m) => m.includes("程式碼位置必填")));
});

test("不適用但沒有說明時擋下", () => {
  assert.ok(checkSdTrace(doc("| 檢核A | | 不適用 | |\n"), "02").some((m) => m.includes("說明必填")));
});

test("沒有資料列時擋下", () => {
  assert.ok(checkSdTrace(doc(""), "02").some((m) => m.includes("沒有任何資料列")));
});

test("缺少移除邏輯說明時擋下", () => {
  const out = checkSdTrace(doc("| 檢核A | A.java:1 | 一致 | |\n", ""), "02");
  assert.ok(out.some((m) => m.includes("移除邏輯說明")));
});
