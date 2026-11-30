// 批次 2M-d：交付摘要分「需要你處理」與「僅供參考」兩區；沒有事要處理時摘要逐字不變。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import { buildFinalSummary } from "../dist/workflow/final-summary.js";
import { attentionItems } from "../dist/work-item-actions/summary-attention.js";

const input = { workItemId: "wi-20261130-001", title: "事故", requirement: "x", baseline: "brownfield", scope: "both", hasDb: true, createdAt: "2026-11-30T00:00:00.000Z", gates: [], artifacts: [], consecutiveFailCount: 0, dupReport: undefined, progress: { roles: {}, gates: {} }, files: [] };

test("摘要：有待處理項目才在最上面多「需要你處理」區，並以「以下僅供參考」分隔；沒有就逐字不變", () => {
  const plain = buildFinalSummary(input);
  assert.equal(buildFinalSummary({ ...input, attention: [] }), plain);
  const withItems = buildFinalSummary({ ...input, attention: ["放行已逾期", "有 stackdump"] });
  const iTodo = withItems.indexOf("## 需要你處理");
  const iRef = withItems.indexOf("## 以下僅供參考");
  const iBasic = withItems.indexOf("## 一、基本資料");
  assert.ok(iTodo > 0 && iTodo < iRef && iRef < iBasic, `${iTodo} ${iRef} ${iBasic}`);
  assert.match(withItems, /- 放行已逾期\n- 有 stackdump/);
  assert.equal(withItems.replace(/## 需要你處理[\s\S]*?## 以下僅供參考\n\n/, ""), plain);
});

const tmp = await mkdtemp(path.join(os.tmpdir(), "attn-"));
after(() => rm(tmp, { recursive: true, force: true }));
const mkProject = async (files) => {
  const dir = await mkdtemp(path.join(tmp, "p-"));
  await mkdir(path.join(dir, ".dev-pipeline", "project-docs"), { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(dir, ".dev-pipeline", "project-docs", name), content);
  return dir;
};
const ID = "wi-20261130-001";
const NOW = new Date("2026-11-30T12:00:00");

test("待處理項目：本功能的放行紀錄、逾期放行、逾期歷史例外、高風險逾期容量假設、殘留 stackdump", async () => {
  const dir = await mkProject({
    "release-register.md": `- ${ID}｜依賴 A 未完成｜放行日：2026-11-01｜到期日：2099-01-01\n- wi-20260101-009｜舊放行｜放行日：2026-01-01｜到期日：2026-02-01\n`,
    "legacy-exceptions.md": "- 舊例外｜到期日：2026-03-01\n- 新例外｜到期日：2099-01-01\n",
    "capacity-assumptions.md": "- 舊假設｜到期日：2026-03-01\n",
  });
  const hi = (await attentionItems({ projectDir: dir, workItemId: ID, highRisk: true, stackdumpCount: 2 }, NOW)).join("\n");
  assert.match(hi, /本功能.*放行.*依賴 A 未完成.*2099-01-01/);
  assert.match(hi, /wi-20260101-009.*逾期/);
  assert.match(hi, /舊例外.*逾期/);
  assert.match(hi, /舊假設.*逾期/);
  assert.match(hi, /殘留 2 個 stackdump/);
  assert.ok(!hi.includes("新例外"));
  const lo = (await attentionItems({ projectDir: dir, workItemId: ID, highRisk: false, stackdumpCount: 0 }, NOW)).join("\n");
  assert.ok(!lo.includes("舊假設"), "容量假設只對高風險");
  assert.ok(!lo.includes("stackdump"));
});

test("沒有任何待處理：回空陣列；沒有專案目錄也不丟錯", async () => {
  const dir = await mkProject({});
  assert.deepEqual(await attentionItems({ projectDir: dir, workItemId: ID, highRisk: false, stackdumpCount: 0 }, NOW), []);
  assert.deepEqual(await attentionItems({ projectDir: null, workItemId: ID, highRisk: true, stackdumpCount: 0 }, NOW), []);
});
