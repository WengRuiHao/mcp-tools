// 規則 1（修訂說明簡短、單一版次列）、規則 2（修訂單位）、規則 3（SA 重複圖片）、規則 4（system-design.md 警示）、規則 5（前端對應表成功時／失敗時簡短）的純函式測試。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeTmpDir, removeDir } from "./helpers/support.mjs";
import { SD_TEMPLATE } from "./helpers/sasd-standard.mjs";

const { checkVersionRowRules, countVersionRows, MAX_REVISION_NOTE_CHARS } = await import("../dist/workflow/version-row-check.js");
const { checkSaStandard } = await import("../dist/workflow/sa-standard-check.js");
const { checkSdStructure, checkFrontendResultBrevity, MAX_FRONTEND_RESULT_CHARS } = await import("../dist/workflow/sd-structure-check.js");
const { checkSaImages } = await import("../dist/workflow/sa-image-check.js");
const { systemDesignSizeWarnings } = await import("../dist/system-design-size.js");

const root = makeTmpDir("dpm-vrow-");
after(() => removeDir(root));

const HEAD = ["## 版本管控歷程", "", "| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |", "| --- | --- | --- | --- | --- |"];
const doc = (...rows) => [...HEAD, ...rows.map(([v, n, u]) => `| ${v} | 2026/11/10 | ${n} | ${u ?? ""} | 系統分析師 |`), ""].join("\n");
const has = (list, re) => list.some((x) => re.test(x));

test("規則 1a：簡短修訂說明合格；超過 60 字元或含流程用語給具體訊息", () => {
  assert.deepEqual(checkVersionRowRules(doc(["0.1", "初版"]), "01-sa.md"), []);
  assert.deepEqual(checkVersionRowRules(doc(["0.1", "字".repeat(MAX_REVISION_NOTE_CHARS)]), "01-sa.md"), []);
  const long = checkVersionRowRules(doc(["0.1", "字".repeat(MAX_REVISION_NOTE_CHARS + 1)]), "01-sa.md");
  assert.ok(has(long, /共 61 字，超過 60 字上限/), long.join("|"));
  for (const w of ["審查意見", "打回", "使用者決定", "依審查"]) assert.ok(has(checkVersionRowRules(doc(["0.1", `新增取消流程（${w}）`]), "03-sd.md"), new RegExp(`流程用語「${w}」`)), w);
  assert.deepEqual(checkVersionRowRules(doc(["0.1", "新增訂單取消與退款流程"]), "03-sd.md"), []);
});

test("規則 1a：只檢查最後一列（歷史長列不受影響）", () => {
  assert.deepEqual(checkVersionRowRules(doc(["0.1", "字".repeat(200)], ["0.2", "調整取消規則"]), "01-sa.md"), []);
  assert.equal(countVersionRows(doc(["0.1", "a"], ["0.2", "b"])), 2);
  assert.equal(countVersionRows("沒有章節"), null);
});

test("規則 1b：列數超過第一次記錄的基準給違規；相等或較少合格", () => {
  const two = doc(["0.1", "初版"], ["0.2", "新增"]);
  assert.ok(has(checkVersionRowRules(two, "01-sa.md", { baselineRows: 1 }), /同一個工作項目內請修改同一個版次列，不要新增版次/));
  assert.deepEqual(checkVersionRowRules(two, "01-sa.md", { baselineRows: 2 }), []);
  assert.deepEqual(checkVersionRowRules(doc(["0.1", "初版"]), "01-sa.md", { baselineRows: 2 }), []);
  assert.deepEqual(checkVersionRowRules(two, "01-sa.md", {}), []);
});

test("規則 2：修訂單位各種組合", () => {
  const unit = (u) => doc(["0.1", "初版", u]);
  // 未登記（舊專案）：不檢查
  assert.deepEqual(checkVersionRowRules(unit("隨便填"), "01-sa.md", { revisionUnit: null }), []);
  assert.deepEqual(checkVersionRowRules(unit("隨便填"), "01-sa.md", {}), []);
  // 登記非空：必須相等；空白或不同都違規
  assert.deepEqual(checkVersionRowRules(unit("資訊室"), "01-sa.md", { revisionUnit: "資訊室" }), []);
  assert.ok(has(checkVersionRowRules(unit(""), "01-sa.md", { revisionUnit: "資訊室" }), /修訂單位是空白：必須填專案登記的修訂單位「資訊室」/));
  assert.ok(has(checkVersionRowRules(unit("示範團隊"), "01-sa.md", { revisionUnit: "資訊室" }), /修訂單位「示範團隊」：必須填專案登記的修訂單位「資訊室」/));
  // 登記為空：必須留空
  assert.deepEqual(checkVersionRowRules(unit(""), "01-sa.md", { revisionUnit: "" }), []);
  assert.ok(has(checkVersionRowRules(unit("示範團隊"), "01-sa.md", { revisionUnit: "" }), /不可自行填寫.*留空/));
});

test("規則 1、2 已接進 SA 與 SD 的結構檢查", () => {
  const sd = SD_TEMPLATE();
  assert.ok(has(checkSdStructure(sd.replace("| 初版 |  |", `| ${"長".repeat(61)} |  |`)), /修訂說明共 61 字/));
  assert.ok(has(checkSdStructure(sd, undefined, null, { versionRow: { revisionUnit: "資訊室" } }), /必須填專案登記的修訂單位/));
  assert.deepEqual(checkSdStructure(sd, undefined, null, { versionRow: { revisionUnit: "" } }).filter((x) => /修訂單位|修訂說明/.test(x)), []);
  const sa = fs.readFileSync(path.resolve("docs/sasd-standard/SA-範本.md"), "utf-8");
  assert.ok(has(checkSaStandard(sa, { revisionUnit: "資訊室" }), /必須填專案登記的修訂單位/));
  assert.deepEqual(checkSaStandard(sa, { revisionUnit: "" }).filter((x) => /修訂單位|修訂說明|版本管控/.test(x)), []);
});

test("規則 3：SA 同一張圖被引用多次給違規（含檔名與次數），不同圖合格", () => {
  const mk = (md, files) => {
    const dir = path.join(root, `sa${fs.readdirSync(root).length}`);
    fs.mkdirSync(path.join(dir, "sa-images"), { recursive: true });
    fs.writeFileSync(path.join(dir, "01-sa.md"), md);
    for (const f of files) fs.writeFileSync(path.join(dir, "sa-images", f), "x");
    return dir;
  };
  const ok = checkSaImages(mk("![a](sa-images/a.png)\n![b](sa-images/b.png)\n", ["a.png", "b.png"]));
  assert.equal(ok.ok, true);
  const dup = checkSaImages(mk("## 畫面\n![a](sa-images/a.png)\n## 提示\n![b](sa-images/a.png)\n", ["a.png"]));
  assert.equal(dup.ok, false);
  assert.equal(dup.violations.length, 1);
  assert.match(dup.violations[0].reason, /sa-images\/a\.png.*被引用了 2 次.*每個畫面狀態要有自己的截圖，圖與說明文字必須一致/);
});

test("規則 4：system-design.md 段落過長或整份過大只給軟性警示", () => {
  const sec = (name, lines) => `## ${name}\n${Array.from({ length: lines }, (_, i) => `- 第 ${i} 行`).join("\n")}\n`;
  assert.deepEqual(systemDesignSizeWarnings(sec("閘道", 20) + sec("部署", 30)), []);
  const longSec = systemDesignSizeWarnings(sec("閘道", 20) + sec("部署", 200));
  assert.equal(longSec.length, 1);
  assert.match(longSec[0], /「## 部署」共 \d+ 行.*請精簡，只留系統層說明/);
  const big = systemDesignSizeWarnings(Array.from({ length: 10 }, (_, i) => `## S${i}\n${"字".repeat(1500)}\n`).join(""));
  assert.ok(has(big, /整份 \d+KB，超過約 24KB/), big.join("|"));
});

test("規則 5：成功時／失敗時一句話；超過 60 字給違規，空白與「—」合法", () => {
  const row = (ok, fail) => ["查詢", "按下查詢", "查詢 `GET /api/x`", ok, fail, "app.js"];
  assert.deepEqual(checkFrontendResultBrevity([row("更新列表", "訊息區提示")]), []);
  assert.deepEqual(checkFrontendResultBrevity([row("字".repeat(MAX_FRONTEND_RESULT_CHARS), "—")]), []);
  assert.deepEqual(checkFrontendResultBrevity([row("", "")]), []);
  const okLong = checkFrontendResultBrevity([row("更新列表", "x"), row("字".repeat(61), "x")]);
  assert.equal(okLong.length, 1);
  assert.match(okLong[0], /第 2 列「成功時」共 61 字，超過 60 字上限.*一句話、結果導向.*畫面細節由 SA 與 API 說明承載/);
  const failLong = checkFrontendResultBrevity([row("ok", "字".repeat(70))]);
  assert.match(failLong[0], /第 1 列「失敗時」共 70 字/);
});

test("規則 5：範本合格；結構檢查擋長格子，legacy 版面不套用", () => {
  const sd = SD_TEMPLATE();
  assert.deepEqual(checkSdStructure(sd).filter((x) => /前端功能與 API 對應表.*共 \d+ 字/.test(x)), []);
  const longText = sd.replace("更新列表；沒有訂單時訊息區顯示「此區間沒有訂單」", "列表更新為該區間訂單；區間沒有訂單時列表不顯示資料列，訊息區顯示「此區間沒有訂單」（只採用最後一次請求的結果）並且保留捲動位置");
  assert.ok(has(checkSdStructure(longText), /第 1 列「成功時」共 \d+ 字/));
  assert.deepEqual(checkSdStructure(longText, undefined, null, { legacy: true }).filter((x) => /前端功能與 API 對應表.*共 \d+ 字/.test(x)), []);
});

test("規則 1b：checkVersionRowCount 可單獨用於資料表結構文件與系統 ER 圖", async () => {
  const { checkVersionRowCount } = await import("../dist/workflow/version-row-check.js");
  const two = doc(["0.1", "初版"], ["0.2", "新增"]);
  assert.ok(has(checkVersionRowCount(two, "TableSchema/orders.md", 1), /TableSchema\/orders\.md.*目前有 2 列.*不要新增版次/));
  assert.deepEqual(checkVersionRowCount(two, "TableSchema/orders.md", 2), []);
  assert.deepEqual(checkVersionRowCount(two, "TableSchema/orders.md", undefined), []);
  assert.deepEqual(checkVersionRowCount("沒有章節", "TableSchema/orders.md", 1), []);
});

test("資料表結構文件：列數超過基準由 checkDocStructure 回報，系統 ER 圖同理", async () => {
  const { checkDocStructure } = await import("../dist/workflow/table-schema-check.js");
  const two = doc(["0.1", "初版"], ["0.2", "新增"]);
  assert.ok(has(checkDocStructure(two, "TableSchema/orders.md", [], false, undefined, 1).problems, /同一個工作項目內請修改同一個版次列/));
  assert.ok(!has(checkDocStructure(two, "TableSchema/orders.md", [], false, undefined, 2).problems, /同一個工作項目內請修改同一個版次列/));
  assert.ok(!has(checkDocStructure(two, "TableSchema/orders.md", []).problems, /同一個工作項目內請修改同一個版次列/));
});
