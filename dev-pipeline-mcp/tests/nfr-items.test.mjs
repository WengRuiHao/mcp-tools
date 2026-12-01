// 批次 2-a：非功能需求（NFR）——預設 9 項、flow.json 的 nfrItems／nfrRemoved 設定、高風險 SA 的「非功能需求」章節檢查、說明段落、交付摘要。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { DEFAULT_NFR_ITEMS, resolveNfrItems, validateNfrConfig, checkSaNonFunctional, pendingNfrItems } from "../dist/workflow/nfr-items.js";
import { parseProjectFlowOverride } from "../dist/workflow/schema.js";
import { nfrPromptSection } from "../dist/work-item-actions/nfr-prompt.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { buildFinalSummary } from "../dist/workflow/final-summary.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const NAMES = DEFAULT_NFR_ITEMS.map((i) => i.name);

test("預設 9 項，名稱固定、各有一句客戶語言的問法", () => {
  assert.equal(DEFAULT_NFR_ITEMS.length, 9);
  assert.deepEqual(NAMES, ["尖峰同時使用人數", "單位時間處理量", "回應時間", "可用時間", "資料量與年成長", "資料保存期間", "重複送出的容忍度", "對帳或一致性要求", "資料遺失容忍度"]);
  for (const i of DEFAULT_NFR_ITEMS) assert.ok(i.ask.length > 4, i.name);
});

test("沒有設定：用預設、沒有移除項目", () => {
  assert.deepEqual(resolveNfrItems(null).items.map((i) => i.name), NAMES);
  assert.deepEqual(resolveNfrItems({}).removed, []);
});

const removedAllBut = (keep) => NAMES.filter((n) => !keep.includes(n)).map((name) => ({ name, reason: "這個系統不需要這項" }));

test("設定 nfrItems：可新增自己的項目；移除預設項目必須在 nfrRemoved 寫理由", () => {
  const ok = { nfrItems: [{ name: "回應時間" }, { name: "同時線上的分店數", ask: "同一時間有幾間分店在用？" }], nfrRemoved: removedAllBut(["回應時間"]) };
  assert.deepEqual(validateNfrConfig(ok), []);
  const r = resolveNfrItems(ok);
  assert.deepEqual(r.items.map((i) => i.name), ["回應時間", "同時線上的分店數"]);
  assert.equal(r.items[0].ask, DEFAULT_NFR_ITEMS.find((i) => i.name === "回應時間").ask, "預設項目沒寫問法就沿用預設");
  assert.equal(r.removed.length, 8);
  assert.match(validateNfrConfig({ nfrItems: [{ name: "回應時間" }] }).join("\n"), /尖峰同時使用人數.*nfrRemoved/);
  assert.match(validateNfrConfig({ nfrItems: [...NAMES.map((name) => ({ name }))], nfrRemoved: [{ name: "回應時間", reason: "不需要這項" }] }).join("\n"), /回應時間.*仍在 nfrItems/);
  assert.match(validateNfrConfig({ nfrItems: [{ name: "A" }, { name: "A" }] }).join("\n"), /重複/);
  assert.match(validateNfrConfig({ nfrRemoved: [{ name: "回應時間", reason: "不需要這項" }] }).join("\n"), /nfrItems/);
  assert.match(validateNfrConfig({ nfrItems: [...NAMES.filter((n) => n !== "回應時間").map((name) => ({ name }))], nfrRemoved: [{ name: "回應時間", reason: "不需" }] }).join("\n"), /理由/);
});

test("flow.json 解析：合法設定通過，缺理由的移除被拒絕，一般專案不受影響", () => {
  assert.equal(parseProjectFlowOverride({ schemaVersion: 1, nfrItems: [{ name: "回應時間" }], nfrRemoved: removedAllBut(["回應時間"]) }).ok, true);
  const bad = parseProjectFlowOverride({ schemaVersion: 1, nfrItems: [{ name: "回應時間" }] });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join("\n"), /nfrRemoved/);
  assert.equal(parseProjectFlowOverride({ schemaVersion: 1 }).ok, true);
  assert.equal(parseProjectFlowOverride({ schemaVersion: 1, nfrItems: [{ name: "x", extra: 1 }] }).ok, false, "strict：多餘欄位被拒絕");
});

const row = (name, target, source) => `| ${name} | ${target} | ${source} |`;
const FULL_ROWS = [
  row("尖峰同時使用人數", "200 人", "客戶提供"), row("單位時間處理量", "每秒 50 筆", "現有系統量測"), row("回應時間", "3 秒內", "建議預設未經客戶確認"),
  row("可用時間", "每年停機不超過 8 小時", "客戶提供"), row("資料量與年成長", "目前 100 萬筆，一年增加 30%", "現有系統量測"), row("資料保存期間", "5 年", "客戶提供"),
  row("重複送出的容忍度", "同一筆最多扣 1 次", "客戶提供"), row("對帳或一致性要求", "待客戶確認", "—"), row("資料遺失容忍度", "不適用：資料可由上游系統重送補回", "—"),
];
const SECTION = ["## 非功能需求", "", "| 項目 | 目標 | 依據 |", "| --- | --- | --- |", ...FULL_ROWS, ""].join("\n");
const SA = (extra = SECTION) => `# 登入：需求說明\n\n${extra}`;

test("完整的非功能需求表（數字加單位／待客戶確認／不適用加理由）通過；額外自己加的列也可以", () => {
  assert.deepEqual(checkSaNonFunctional(SA(), DEFAULT_NFR_ITEMS), []);
  assert.deepEqual(checkSaNonFunctional(SA(`${SECTION}${row("分店數", "12 間", "客戶提供")}\n`), DEFAULT_NFR_ITEMS), []);
  assert.deepEqual(checkSaNonFunctional(SA(SECTION.replace("## 非功能需求", "## 4. 非功能需求")), DEFAULT_NFR_ITEMS), []);
});

test("缺章節、缺表格、缺欄位：回報", () => {
  assert.match(checkSaNonFunctional("# x\n", DEFAULT_NFR_ITEMS).join("\n"), /缺少「## 非功能需求」/);
  assert.match(checkSaNonFunctional(SA("## 非功能需求\n只有文字\n"), DEFAULT_NFR_ITEMS).join("\n"), /表格/);
  assert.match(checkSaNonFunctional(SA("## 非功能需求\n\n| 項目 | 目標 |\n| --- | --- |\n| 回應時間 | 3 秒 |\n"), DEFAULT_NFR_ITEMS).join("\n"), /依據/);
});

test("缺項目、目標沒有數字也沒寫待客戶確認、依據不合法、不適用沒理由：逐項回報", () => {
  const missingRow = checkSaNonFunctional(SA(SECTION.replace(row("回應時間", "3 秒內", "建議預設未經客戶確認") + "\n", "")), DEFAULT_NFR_ITEMS).join("\n");
  assert.match(missingRow, /缺少「回應時間」/);
  const vague = checkSaNonFunctional(SA(SECTION.replace("3 秒內", "越快越好")), DEFAULT_NFR_ITEMS).join("\n");
  assert.match(vague, /回應時間.*數字/);
  const badSource = checkSaNonFunctional(SA(SECTION.replace("建議預設未經客戶確認", "我覺得")), DEFAULT_NFR_ITEMS).join("\n");
  assert.match(badSource, /回應時間.*依據/);
  const bareNa = checkSaNonFunctional(SA(SECTION.replace("不適用：資料可由上游系統重送補回", "不適用")), DEFAULT_NFR_ITEMS).join("\n");
  assert.match(bareNa, /資料遺失容忍度.*理由/);
  const empty = checkSaNonFunctional(SA(SECTION.replace("200 人", "")), DEFAULT_NFR_ITEMS).join("\n");
  assert.match(empty, /尖峰同時使用人數/);
});

test("只檢查設定裡的項目：專案移除的預設項目不要求；專案自己新增的要求", () => {
  const items = [{ name: "回應時間", ask: "" }, { name: "同時線上的分店數", ask: "" }];
  const text = SA(["## 非功能需求", "", "| 項目 | 目標 | 依據 |", "| --- | --- | --- |", row("回應時間", "3 秒內", "客戶提供"), ""].join("\n"));
  assert.match(checkSaNonFunctional(text, items).join("\n"), /同時線上的分店數/);
  assert.deepEqual(checkSaNonFunctional(text, items.slice(0, 1)), []);
});

test("待客戶確認的項目要在 sa-notes.md 的待確認問題提到，否則提醒", () => {
  assert.deepEqual(pendingNfrItems(SA(), DEFAULT_NFR_ITEMS), ["對帳或一致性要求"]);
  assert.deepEqual(pendingNfrItems(SA(SECTION.replace("待客戶確認", "5 分鐘內")), DEFAULT_NFR_ITEMS), []);
});

test("說明段落：列出專案設定的項目名稱、教格式；與高風險段落合計不超過上限（即使項目設到上限）", () => {
  const sec = nfrPromptSection(DEFAULT_NFR_ITEMS);
  for (const n of NAMES) assert.ok(sec.includes(n), n);
  for (const w of ["## 非功能需求", "待客戶確認", "不適用", "客戶提供", "現有系統量測", "建議預設未經客戶確認"]) assert.ok(sec.includes(w), w);
  assert.ok(sec.length + highRiskPromptSection("sa-analyst").length <= MAX_SECTION_CHARS, `合計 ${sec.length + highRiskPromptSection("sa-analyst").length}`);
  const worst = Array.from({ length: 20 }, (_, i) => ({ name: `非常長的自訂項目名稱${i}`.slice(0, 20), ask: "x".repeat(100) }));
  assert.ok(nfrPromptSection(worst).length + highRiskPromptSection("sa-analyst").length <= MAX_SECTION_CHARS, "項目設到上限也不超過");
});

test("交付摘要：專案移除預設項目要列出理由；沒有移除就逐字不變", () => {
  const input = { workItemId: "wi-20261130-001", title: "事故", requirement: "x", baseline: "brownfield", scope: "both", hasDb: true, createdAt: "2026-11-30T00:00:00.000Z", gates: [], artifacts: [], consecutiveFailCount: 0, dupReport: undefined, progress: { roles: {}, gates: {} }, files: [] };
  const plain = buildFinalSummary(input);
  assert.equal(buildFinalSummary({ ...input, nfrRemoved: [] }), plain);
  const withRemoved = buildFinalSummary({ ...input, nfrRemoved: [{ name: "資料保存期間", reason: "法規沒有規定" }] });
  assert.match(withRemoved, /非功能需求預設項目已移除：資料保存期間（法規沒有規定）/);
});

// ---- 接到 SA 交件檢查（高風險才檢查）----
const tmp = await mkdtemp(path.join(os.tmpdir(), "nfr-"));
after(() => rm(tmp, { recursive: true, force: true }));
const def = getBuiltinWorkflow("spec-first");
const withRequirementId = (sa) => sa.replace("| --- | --- |\n", "| --- | --- |\n| 需求編號 | R1 |\n");

async function saDir(sectionText) {
  const dir = await mkdtemp(path.join(tmp, "wi-"));
  await mkdir(path.join(dir, "sa-images"), { recursive: true });
  await fulfil(dir, "sa-analyst");
  let sa = withRequirementId(await readFile(path.join(dir, "01-sa.md"), "utf-8"));
  if (sectionText) sa = sa.replace("## 帳號規則", `${sectionText}\n## 必須查得到的業務事件\n- 帳號被停用\n## 授權資源與動作\n- 帳號：停用、啟用\n## 敏感資料\n不適用：本功能不處理個資\n## 帳號規則`);
  await writeFile(path.join(dir, "01-sa.md"), sa);
  return dir;
}
const projectWith = async (flow) => {
  const p = await mkdtemp(path.join(tmp, "p-"));
  if (flow) {
    await mkdir(path.join(p, ".pipeline"), { recursive: true });
    await writeFile(path.join(p, ".pipeline", "flow.json"), JSON.stringify(flow));
  }
  return p;
};
const nfrProblems = async (dir, projectDir, highRisk = true) => (await checkDeliverables(dir, "sa-analyst", def, { highRisk, projectDir, baseline: "brownfield" })).filter((p) => p.includes("非功能需求"));

test("SA 交件：高風險沒寫非功能需求章節被擋；寫完整就通過；非高風險不檢查", async () => {
  const proj = await projectWith();
  const without = await saDir();
  assert.match((await nfrProblems(without, proj)).join("\n"), /缺少「## 非功能需求」/);
  assert.deepEqual(await nfrProblems(without, proj, false), [], "一般需求不檢查");
  const withSection = await saDir(SECTION);
  assert.deepEqual(await nfrProblems(withSection, proj), []);
  assert.deepEqual(await checkDeliverables(withSection, "sa-analyst", def, { highRisk: true, projectDir: proj, baseline: "brownfield" }), [], "其他 SA 檢查也都通過");
});

test("SA 交件：依專案 flow.json 的 nfrItems 檢查，只要求設定的項目", async () => {
  const proj = await projectWith({ schemaVersion: 1, nfrItems: [{ name: "回應時間" }], nfrRemoved: removedAllBut(["回應時間"]) });
  const onlyOne = ["## 非功能需求", "", "| 項目 | 目標 | 依據 |", "| --- | --- | --- |", row("回應時間", "3 秒內", "客戶提供"), ""].join("\n");
  assert.deepEqual(await nfrProblems(await saDir(onlyOne), proj), []);
});

test("SA 交件警告：寫了待客戶確認、但 sa-notes.md 沒有提到該項目，提醒列進待確認問題（只警告）", async () => {
  const { nfrPendingWarnings } = await import("../dist/work-item-actions/nfr-warnings.js");
  const proj = await projectWith();
  const dir = await saDir(SECTION);
  await writeFile(path.join(dir, "sa-notes.md"), "## 待確認問題\n- 無\n");
  const w = await nfrPendingWarnings(dir, proj);
  assert.equal(w.length, 1);
  assert.match(w[0], /對帳或一致性要求.*待客戶確認.*sa-notes\.md/);
  await writeFile(path.join(dir, "sa-notes.md"), "## 待確認問題\n- Q1 對帳或一致性要求：哪些數字必須隨時一致？\n");
  assert.deepEqual(await nfrPendingWarnings(dir, proj), []);
  assert.deepEqual(await nfrPendingWarnings(await saDir(SECTION.replace("待客戶確認", "5 分鐘內")), proj), [], "沒有待客戶確認的項目就沒有警告");
});

// 放寬：定性項目（重複送出、對帳一致性、資料遺失容忍度）目標可以用文字，不強制有數字。
test("定性項目：文字目標通過；太短或模糊字眼、缺依據仍被擋；數字型項目仍要數字", () => {
  const sec = (name, target, source) => SA(SECTION.replace(FULL_ROWS.find((r) => r.startsWith(`| ${name} `)), row(name, target, source)));
  const run = (name, target, source = "客戶提供") => checkSaNonFunctional(sec(name, target, source), DEFAULT_NFR_ITEMS).join("\n");
  assert.equal(run("重複送出的容忍度", "不可接受，必須擋下重複扣款"), "");
  assert.equal(run("對帳或一致性要求", "每日對帳，差異由人工補正"), "");
  assert.equal(run("資料遺失容忍度", "不可遺失，需即時備援"), "");
  assert.match(run("重複送出的容忍度", "可能可以"), /重複送出的容忍度.*確定的容忍程度/);
  assert.match(run("重複送出的容忍度", "短"), /確定的容忍程度/);
  assert.match(run("重複送出的容忍度", "不可接受，必須擋下", "我猜的"), /依據要寫/);
  assert.match(run("回應時間", "越快越好"), /回應時間.*數字加單位/);
});

test("定性旗標：預設三項帶旗標；flow.json 可替自訂項目標示 qualitative", () => {
  assert.deepEqual(DEFAULT_NFR_ITEMS.filter((i) => i.qualitative).map((i) => i.name), ["重複送出的容忍度", "對帳或一致性要求", "資料遺失容忍度"]);
  const cfg = { nfrItems: [{ name: "回應時間" }, { name: "資料外洩處理", qualitative: true }], nfrRemoved: removedAllBut(["回應時間"]) };
  assert.equal(parseProjectFlowOverride({ schemaVersion: 1, ...cfg }).ok, true);
  const items = resolveNfrItems(cfg).items;
  assert.equal(items[0].qualitative, undefined);
  assert.equal(items[1].qualitative, true);
  assert.match(nfrPromptSection(DEFAULT_NFR_ITEMS), /定性項目.*重複送出的容忍度/);
});
