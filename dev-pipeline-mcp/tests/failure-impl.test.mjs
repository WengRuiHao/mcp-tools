// 批次 2-d：高風險工程師交件——失敗模式落地表（每列對應程式與位置）與固定自檢。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { checkFailureLanding, checkFailureSelfCheck, BE_SELF_CHECK_ITEMS, FE_SELF_CHECK_ITEMS } from "../dist/workflow/failure-impl-check.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const tmp = await mkdtemp(path.join(os.tmpdir(), "fimpl-"));
after(() => rm(tmp, { recursive: true, force: true }));

const SD = `## API 說明
### 登入 API
## 失敗模式
| API | 失敗情境 | 處理方式 | 留下什麼痕跡 |
|---|---|---|---|
| 登入 API | 呼叫下游逾時 | 3 秒逾時回 504 | error log |
| 登入 API | 同一請求重複送出 | 用 request_id 去重 | 重複計數 |
| 登入 API | 下游服務不可用 | 不適用：沒有呼叫下游 | 無 |
`;
const LHEAD = "| API | 失敗情境 | 對應程式與位置 |\n|---|---|---|\n";
const LAND = (rows) => `## 失敗模式落地\n${LHEAD}${rows}`;
const ROWS = "| 登入 API | 逾時 | src/api/login.js:42 |\n| 登入 API | 重複請求 | src/api/login.js dedupe() |\n";
const land = (impl, projectDir = null) => checkFailureLanding(impl, SD, "impl-be.md", projectDir).join("\n");

test("SD 失敗模式每一列（不含不適用）都要在落地表有對應列，位置要有檔案加行號或方法", () => {
  assert.equal(land(LAND(ROWS)), "");
  assert.match(land("# 沒有章節"), /缺少「## 失敗模式落地」/);
  assert.match(land("## 失敗模式落地\n只有文字\n"), /必須是 markdown 表格/);
  assert.match(land(LAND("| 登入 API | 逾時 | src/api/login.js:42 |\n")), /API「登入 API」的「重複請求」沒有對應列/);
  assert.match(land(LAND("| 登入 API | 逾時 | 登入程式裡 |\n" + ROWS.split("\n")[1] + "\n")), /逾時.*位置要寫檔案路徑加行號或方法/);
  assert.match(land(LAND("| 登入 API | 逾時 | src/api/login.js |\n" + ROWS.split("\n")[1] + "\n")), /逾時.*位置要寫檔案路徑加行號或方法/);
  assert.doesNotMatch(land(LAND(ROWS)), /下游/, "SD 寫不適用的列不要求");
});

test("SD 沒有失敗模式表時不要求落地表；有專案目錄時檔案必須存在且在專案內", async () => {
  assert.deepEqual(checkFailureLanding("# x", "## API 說明\n", "impl-be.md", null), []);
  const proj = await mkdtemp(path.join(tmp, "p-"));
  await mkdir(path.join(proj, "src", "api"), { recursive: true });
  await writeFile(path.join(proj, "src", "api", "login.js"), "x");
  assert.equal(land(LAND(ROWS), proj), "");
  assert.match(land(LAND(ROWS.replace(/login\.js/g, "nope.js")), proj), /src\/api\/nope\.js.*不存在/);
  assert.match(land(LAND("| 登入 API | 逾時 | ../outside.js:1 |\n" + ROWS.split("\n")[1] + "\n"), proj), /不在專案目錄內|不存在/);
});

const SHEAD = "| 項目 | 結果 | 說明 |\n|---|---|---|\n";
const selfRows = (items, over = {}) => items.map((k) => `| ${k} | ${over[k]?.[0] ?? "已做"} | ${over[k]?.[1] ?? "已處理"} |`).join("\n") + "\n";
const self = (items, text, name = "impl-be.md") => checkFailureSelfCheck(text, name, items).join("\n");

test("固定自檢：每個標準項目一列，結果只能已做或不適用，不適用與已做都要說明", () => {
  assert.deepEqual(BE_SELF_CHECK_ITEMS, ["逾時", "重複請求", "並行衝突", "下游失敗", "空值", "資源上限", "留下痕跡"]);
  assert.deepEqual(FE_SELF_CHECK_ITEMS, ["防重複點擊", "失敗提示", "空值輸入", "逾時等待"]);
  const ok = `## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS)}`;
  assert.equal(self(BE_SELF_CHECK_ITEMS, ok), "");
  assert.match(self(BE_SELF_CHECK_ITEMS, "# x"), /缺少「## 失敗處理自檢」/);
  assert.match(self(BE_SELF_CHECK_ITEMS, `## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS.slice(1))}`), /缺少自檢項目「逾時」/);
  assert.match(self(BE_SELF_CHECK_ITEMS, `## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS, { 空值: ["做完了", "x"] })}`), /空值.*結果「做完了」不合法/);
  assert.match(self(BE_SELF_CHECK_ITEMS, `## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS, { 空值: ["不適用", ""] })}`), /空值.*說明必須寫理由/);
  assert.match(self(BE_SELF_CHECK_ITEMS, `## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS, { 空值: ["已做", ""] })}`), /空值.*說明必須寫在哪裡做了什麼/);
  assert.equal(self(FE_SELF_CHECK_ITEMS, `## 失敗處理自檢\n${SHEAD}${selfRows(FE_SELF_CHECK_ITEMS)}`, "impl-fe.md"), "");
});

test("工程師說明段落：高風險附加、與其他動態段落合計不超過上限", () => {
  for (const id of ["backend-engineer", "frontend-engineer"]) {
    const s = highRiskPromptSection(id);
    assert.match(s, /失敗處理自檢/, id);
    assert.ok(s.length + (multiModulePromptSection(id)?.length ?? 0) <= MAX_SECTION_CHARS, `${id} 合計`);
  }
  assert.match(highRiskPromptSection("backend-engineer"), /失敗模式落地/);
});

const def = getBuiltinWorkflow("spec-first");
const mkDir = async (role, implExtra, withSd = true) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: await mkdtemp(path.join(tmp, "q-")) }));
  await fulfil(dir, role);
  if (withSd) await writeFile(path.join(dir, "03-sd.md"), SD);
  const f = role === "backend-engineer" ? "impl-be.md" : "impl-fe.md";
  const { readFile } = await import("node:fs/promises");
  await writeFile(path.join(dir, f), (await readFile(path.join(dir, f), "utf-8")) + implExtra);
  return dir;
};
const probs = async (dir, role, highRisk = true) => (await checkDeliverables(dir, role, def, { highRisk, projectDir: null, baseline: "greenfield" })).filter((p) => p.includes("失敗模式落地") || p.includes("失敗處理自檢"));

test("後端交件：高風險缺落地表與自檢被擋；一般需求不檢查；寫完整通過", async () => {
  const none = await mkDir("backend-engineer", "");
  const r = (await probs(none, "backend-engineer")).join("\n");
  assert.match(r, /缺少「## 失敗模式落地」/);
  assert.match(r, /缺少「## 失敗處理自檢」/);
  assert.deepEqual(await probs(none, "backend-engineer", false), []);
  const good = await mkDir("backend-engineer", `\n${LAND(ROWS)}\n## 失敗處理自檢\n${SHEAD}${selfRows(BE_SELF_CHECK_ITEMS)}`);
  assert.deepEqual(await probs(good, "backend-engineer"), []);
});

test("前端交件：高風險要有失敗處理自檢（不要求落地表）", async () => {
  const none = await mkDir("frontend-engineer", "");
  const r = (await probs(none, "frontend-engineer")).join("\n");
  assert.match(r, /缺少「## 失敗處理自檢」/);
  assert.doesNotMatch(r, /失敗模式落地/);
  const good = await mkDir("frontend-engineer", `\n## 失敗處理自檢\n${SHEAD}${selfRows(FE_SELF_CHECK_ITEMS)}`);
  assert.deepEqual(await probs(good, "frontend-engineer"), []);
});
