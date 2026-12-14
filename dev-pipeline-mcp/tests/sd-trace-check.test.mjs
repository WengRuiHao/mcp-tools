// SD 對照表：推進到 implemented 前的檢查。
import { test } from "node:test";
import assert from "node:assert/strict";

const { checkSdTrace } = await import("../dist/workflow/sd-trace-check.js");

const HEAD = "| SD 項目 | 程式碼位置 | 狀態 | 說明 |\n|---|---|---|---|\n";
const doc = (rows) => `## SD 對照表\n${HEAD}${rows}`;

test("所有項目一致時通過", () => {
  assert.deepEqual(checkSdTrace(doc("| INPUT: ZeroTaxQueryVo.exportDate | A.java:12 | 一致 | |\n"), "02"), []);
});

test("缺少 SD 對照表時擋下", () => {
  assert.match(checkSdTrace("無關內容", "02")[0], /缺少「## SD 對照表」/);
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

test("SA 對照表：缺少時擋下，齊全時通過", () => {
  const sa = "## SA 對照表\n| SA 項目 | 程式碼位置 | 狀態 | 說明 |\n|---|---|---|---|\n| 欄位:作廢原因 | A.tsx:3 | 一致 | |\n";
  assert.deepEqual(checkSdTrace(sa, "02", "SA"), []);
  assert.match(checkSdTrace("x", "02", "SA")[0], /缺少「## SA 對照表」/);
  assert.ok(checkSdTrace("## SA 對照表\n| SA 項目 | 程式碼位置 | 狀態 | 說明 |\n|---|---|---|---|\n| a | | 不適用 | |\n", "02", "SA").some((m) => m.includes("說明必填")));
});
