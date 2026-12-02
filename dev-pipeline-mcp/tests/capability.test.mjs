// 模組必備能力：模組地圖「### 能力」、SA 宣告完成的能力、SD 依賴能力擋住、最終驗收後自動標記。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { parseModuleMap, moduleMapProblems } from "../dist/module-map.js";
import { capabilityProblems, checkSaCapabilities, markCapabilitiesDone, parseCapabilityRefs, unfinishedCapabilityDependencies } from "../dist/capability.js";
import { markCompletedCapabilities } from "../dist/work-item-actions/capability-mark.js";
import { dependencyProblems, saCapabilityProblems } from "../dist/work-item-actions/module-map-checks.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";

const MAP = `# 模組地圖

## 模組：授權
- 負責人：小王
- 類型：系統模組
- 狀態：開發中

### 能力
- 登入驗證｜狀態：已完成
- 權限判斷｜狀態：建置中
- 權限管理

## 模組：訂單
- 負責人：小李
`;

test("解析：能力清單、狀態預設未建；有列能力的模組，所有能力完成才算已完成；沒列能力的模組不變", () => {
  const mods = parseModuleMap(MAP);
  assert.deepEqual(mods[0].capabilities.map((c) => [c.name, c.status]), [["登入驗證", "已完成"], ["權限判斷", "建置中"], ["權限管理", "未建"]]);
  assert.equal(mods[0].finished, false);
  assert.equal(mods[1].capabilities.length, 0);
  assert.equal(mods[1].finished, true, "沒列能力：沿用狀態行，沒寫視為已完成");
  const allDone = parseModuleMap("## 模組：甲\n- 負責人：a\n- 狀態：開發中\n### 能力\n- x｜狀態：已完成\n- y｜狀態：已完成\n");
  assert.equal(allDone[0].finished, true, "能力都完成，即使狀態行寫開發中也算已完成");
});

test("寫入地圖的警告：能力狀態不合法、能力重複", () => {
  const mods = parseModuleMap("## 模組：甲\n- 負責人：a\n### 能力\n- x｜狀態：快好了\n- y\n- y｜狀態：已完成\n");
  const w = capabilityProblems(mods).join("\n");
  assert.match(w, /能力「x」狀態「快好了」不合法/);
  assert.match(w, /能力「y」重複列出/);
  assert.deepEqual(capabilityProblems(parseModuleMap(MAP)), []);
  assert.ok(Array.isArray(moduleMapProblems(parseModuleMap(MAP))));
});

test("parseCapabilityRefs：解析每行「- 模組.能力」，容許後接說明；沒這一節回空；格式不對留空能力名", () => {
  const refs = parseCapabilityRefs("## 完成的能力\n- 授權.權限判斷：這次補上\n- 訂單.建立訂單\n- 亂寫\n", "完成的能力");
  assert.deepEqual(refs.map((r) => [r.module, r.capability]), [["授權", "權限判斷"], ["訂單", "建立訂單"], ["亂寫", ""]]);
  assert.deepEqual(parseCapabilityRefs("# 沒有", "完成的能力"), []);
});

test("SA 宣告的能力：要在地圖、屬於自己宣告的模組", () => {
  const mods = parseModuleMap(MAP);
  const check = (text, declared = ["授權"]) => checkSaCapabilities(mods, parseCapabilityRefs(text, "完成的能力"), declared).join("\n");
  assert.equal(check("## 完成的能力\n- 授權.權限判斷\n"), "");
  assert.match(check("## 完成的能力\n- 不存在.x\n"), /模組「不存在」不在模組地圖/);
  assert.match(check("## 完成的能力\n- 授權.沒登記的能力\n"), /沒有列出能力「沒登記的能力」.*「### 能力」登記/);
  assert.match(check("## 完成的能力\n- 授權.權限判斷\n", ["訂單"]), /不屬於本工作項目宣告的模組/);
  assert.match(check("## 完成的能力\n- 亂寫\n"), /格式不對，要寫「模組.能力」/);
});

test("SD 依賴的能力：未完成或不在地圖就列出，已完成不擋", () => {
  const mods = parseModuleMap(MAP);
  const dep = (text) => unfinishedCapabilityDependencies(mods, parseCapabilityRefs(text, "依賴能力")).join("\n");
  assert.equal(dep("## 依賴能力\n- 授權.登入驗證\n"), "");
  assert.match(dep("## 依賴能力\n- 授權.權限判斷\n- 授權.權限管理\n"), /權限判斷」未完成（狀態：建置中）[\s\S]*權限管理」未完成（狀態：未建）/);
  assert.match(dep("## 依賴能力\n- 授權.不存在\n"), /依賴的能力：模組「授權」沒有列出能力/);
});

test("markCapabilitiesDone：標為已完成；全部完成時把模組狀態行也改成已完成；其他行與換行風格不變；找不到的列在 missing", () => {
  const a = markCapabilitiesDone(MAP, [{ module: "授權", capability: "權限判斷", line: "" }]);
  assert.match(a.text, /- 權限判斷｜狀態：已完成/);
  assert.match(a.text, /- 權限管理\n/);
  assert.match(a.text, /- 狀態：開發中/, "還有能力沒完成：模組狀態不動");
  const b = markCapabilitiesDone(a.text, [{ module: "授權", capability: "權限管理", line: "" }]);
  assert.match(b.text, /- 權限管理｜狀態：已完成/);
  assert.match(b.text, /## 模組：授權\n- 負責人：小王\n- 類型：系統模組\n- 狀態：已完成/);
  assert.equal(parseModuleMap(b.text)[0].finished, true);
  const m = markCapabilitiesDone(MAP, [{ module: "授權", capability: "不存在", line: "" }, { module: "沒這個模組", capability: "x", line: "" }]);
  assert.deepEqual(m.missing.map((x) => x.capability), ["不存在", "x"]);
  assert.equal(m.text, MAP, "找不到就一個字都不動");
  const crlf = markCapabilitiesDone(MAP.replace(/\n/g, "\r\n"), [{ module: "授權", capability: "權限判斷", line: "" }]);
  assert.ok(crlf.text.includes("\r\n") && !/(?<!\r)\n/.test(crlf.text));
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "cap-"));
after(() => rm(tmp, { recursive: true, force: true }));
const project = async () => {
  const p = await mkdtemp(path.join(tmp, "p-"));
  await mkdir(path.join(p, ".dev-pipeline", "project-docs"), { recursive: true });
  await writeFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), MAP);
  await mkdir(path.join(p, ".pipeline"), { recursive: true });
  await writeFile(path.join(p, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, multiModule: true }));
  return p;
};
const workDir = async (sa, sd) => {
  const d = await mkdtemp(path.join(tmp, "w-"));
  if (sa !== undefined) await writeFile(path.join(d, "01-sa.md"), sa);
  if (sd !== undefined) await writeFile(path.join(d, "03-sd.md"), sd);
  return d;
};

test("SA 交件檢查：宣告的能力對照地圖；沒開多模組、沒宣告模組、沒寫這一節都略過", async () => {
  const p = await project();
  const d = await workDir("## 完成的能力\n- 授權.沒登記的\n");
  assert.match((await saCapabilityProblems(d, p, ["授權"])).join(), /SA 能力宣告檢查未通過：.*沒有列出能力/);
  assert.deepEqual(await saCapabilityProblems(d, p, undefined), []);
  assert.deepEqual(await saCapabilityProblems(await workDir("## 其他\n"), p, ["授權"]), []);
  const plain = await mkdtemp(path.join(tmp, "plain-"));
  assert.deepEqual(await saCapabilityProblems(d, plain, ["授權"]), [], "專案沒開 multiModule");
  assert.deepEqual(await saCapabilityProblems(d, plain, ["授權"], true), [], "高風險自動適用，但沒有地圖時略過");
  const noFlow = await mkdtemp(path.join(tmp, "noflow-"));
  await mkdir(path.join(noFlow, ".dev-pipeline", "project-docs"), { recursive: true });
  await writeFile(path.join(noFlow, ".dev-pipeline", "project-docs", "module-map.md"), MAP);
  assert.deepEqual(await saCapabilityProblems(d, noFlow, ["授權"], false), [], "專案沒開 multiModule 的一般需求不檢查");
  assert.match((await saCapabilityProblems(d, noFlow, ["授權"], true)).join(), /沒有列出能力/, "高風險不需專案開關就檢查");
});

test("SD 確認的依賴檢查：依賴未完成的能力就列為依賴問題；已完成不擋；沒有 dir 不檢查", async () => {
  const p = await project();
  const status = { project_dir: p, modules: ["訂單"], depends_on: [] };
  const blockedDir = await workDir(undefined, "## 依賴能力\n- 授權.權限判斷\n");
  assert.match((await dependencyProblems(status, blockedDir)).join(), /依賴的能力「授權.權限判斷」未完成（狀態：建置中）/);
  const okDir = await workDir(undefined, "## 依賴能力\n- 授權.登入驗證\n");
  assert.deepEqual((await dependencyProblems(status, okDir)).filter((x) => x.includes("能力")), []);
  assert.deepEqual((await dependencyProblems(status)).filter((x) => x.includes("依賴的能力")), []);
});

test("最終驗收後自動標記：宣告的能力改為已完成並寫回地圖；沒宣告、沒開多模組、找不到的能力只警告", async () => {
  const p = await project();
  const d = await workDir("## 完成的能力\n- 授權.權限判斷\n- 授權.權限管理\n- 授權.沒登記的\n");
  const r = await markCompletedCapabilities(d, { project_dir: p, modules: ["授權"] });
  assert.deepEqual(r.capabilitiesMarked, ["授權.權限判斷", "授權.權限管理"]);
  assert.match(r.capabilityWarning, /找不到這些能力.*授權.沒登記的/);
  const map = await readFile(path.join(p, ".dev-pipeline", "project-docs", "module-map.md"), "utf-8");
  assert.match(map, /- 權限判斷｜狀態：已完成/);
  assert.match(map, /- 權限管理｜狀態：已完成/);
  assert.match(map, /- 狀態：已完成/, "能力全部完成，模組狀態行也改成已完成");
  assert.deepEqual(await markCompletedCapabilities(await workDir("## 其他\n"), { project_dir: p, modules: ["授權"] }), {});
  assert.deepEqual(await markCompletedCapabilities(d, { project_dir: p, modules: [] }), {});
  assert.deepEqual(await markCompletedCapabilities(d, { project_dir: await mkdtemp(path.join(tmp, "plain-")), modules: ["授權"] }), {});
  assert.deepEqual(await markCompletedCapabilities(d, { project_dir: p, modules: ["訂單"] }), {}, "沒有宣告該模組的能力不處理");
});

test("說明段落：SA 與 SD 都提到能力宣告；合計不超過上限", () => {
  assert.ok(multiModulePromptSection("sa-analyst").includes("## 完成的能力"));
  assert.ok(multiModulePromptSection("sd-analyst").includes("## 依賴能力"));
  assert.ok(multiModulePromptSection("sa-analyst").length + (highRiskPromptSection("sa-analyst")?.length ?? 0) <= MAX_SECTION_CHARS);
});
