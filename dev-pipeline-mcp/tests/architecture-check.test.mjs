// 批次 1b-a：architecture.md 的內容檢查（章節齊全、有內容、架構來源合法、取捨表有資料列），以及 arch-post 有新決策時專案層決策書的條件式要求。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { checkArchitecture, architectureSource } from "../dist/workflow/architecture-check.js";
import { architectureDecisionProblems } from "../dist/work-item-actions/architecture-decision-check.js";

const FULL = [
  "## 架構來源", "全新決策", "",
  "## 資料庫", "- PostgreSQL 16，理由：交易一致性", "",
  "## MQ 與傳遞語意", "- 不用 MQ，理由：尖峰 50 TPS 同步即可", "",
  "## 快取與一致性", "- 不用快取，強一致", "",
  "## 分區與鎖", "- 依訂單編號分區，悲觀鎖", "",
  "## 語言與框架衝突檢查", "- Java 21 的執行緒模型與記憶體需求沒有衝突", "",
  "## 取捨表", "| 被否決方案 | 理由 | 重新評估條件 |", "|---|---|---|", "| MongoDB | 需要多表交易 | 尖峰超過 1000 TPS |", "",
].join("\n");
const REUSE = "## 架構來源\n沿用現有，無需新增\n";

test("架構來源判讀：全新決策／沿用現有／看不出來", () => {
  assert.equal(architectureSource(FULL), "new");
  assert.equal(architectureSource(REUSE), "reuse");
  assert.equal(architectureSource("## 架構來源\n隨便寫\n"), undefined);
  assert.equal(architectureSource("沒有這節"), undefined);
});

test("完整的全新決策：arch-pre、arch-post 都通過", () => {
  assert.deepEqual(checkArchitecture(FULL, "pre"), []);
  assert.deepEqual(checkArchitecture(FULL, "post"), []);
});

test("沿用現有：只有既有系統（arch-post）可以，且只需要「架構來源」一節；全新系統（arch-pre）不行", () => {
  assert.deepEqual(checkArchitecture(REUSE, "post"), []);
  const pre = checkArchitecture(REUSE, "pre").join("\n");
  assert.match(pre, /全新系統.*沒有現有架構|沿用現有/);
});

test("缺架構來源、來源寫不出是哪一種：回報", () => {
  assert.match(checkArchitecture("## 資料庫\n- x\n", "post").join("\n"), /架構來源/);
  assert.match(checkArchitecture("## 架構來源\n隨便寫\n", "post").join("\n"), /全新決策.*沿用現有|沿用現有.*全新決策/);
});

test("全新決策缺章節或章節沒內容：逐項回報；標題前有編號也能找到", () => {
  const missing = checkArchitecture(FULL.replace("## 分區與鎖\n- 依訂單編號分區，悲觀鎖\n\n", ""), "pre").join("\n");
  assert.match(missing, /分區與鎖/);
  const empty = checkArchitecture(FULL.replace("- PostgreSQL 16，理由：交易一致性", ""), "pre").join("\n");
  assert.match(empty, /資料庫.*沒有內容|資料庫.*空/);
  assert.deepEqual(checkArchitecture(FULL.replace("## 資料庫", "## 2. 資料庫"), "pre"), []);
});

test("只寫「無」「不適用」不算：要寫理由", () => {
  const bare = checkArchitecture(FULL.replace("- 不用 MQ，理由：尖峰 50 TPS 同步即可", "不適用"), "pre").join("\n");
  assert.match(bare, /MQ.*理由/);
  assert.deepEqual(checkArchitecture(FULL.replace("- 不用 MQ，理由：尖峰 50 TPS 同步即可", "不適用，尖峰 50 TPS 同步即可"), "pre"), []);
});

test("取捨表：要有表格與至少一列，每列有被否決方案與理由", () => {
  const noTable = checkArchitecture(FULL.replace(/\| 被否決方案[\s\S]*$/, "沒有表格"), "pre").join("\n");
  assert.match(noTable, /取捨表.*表格/);
  const headerOnly = checkArchitecture(FULL.replace("| MongoDB | 需要多表交易 | 尖峰超過 1000 TPS |\n", ""), "pre").join("\n");
  assert.match(headerOnly, /取捨表.*資料列|取捨表.*沒有任何/);
  const noReason = checkArchitecture(FULL.replace("| MongoDB | 需要多表交易 | 尖峰超過 1000 TPS |", "| MongoDB |  | 尖峰超過 1000 TPS |"), "pre").join("\n");
  assert.match(noReason, /取捨表.*理由/);
});

// ---- arch-post 有新決策時，專案層決策書的條件式要求 ----
const tmp = await mkdtemp(path.join(os.tmpdir(), "arch-"));
after(() => rm(tmp, { recursive: true, force: true }));
const mk = async (arch, decisions) => {
  const project = await mkdtemp(path.join(tmp, "p-"));
  const dir = await mkdtemp(path.join(tmp, "wi-"));
  if (arch !== undefined) await writeFile(path.join(dir, "architecture.md"), arch);
  if (decisions !== undefined) {
    await mkdir(path.join(project, ".dev-pipeline", "project-docs"), { recursive: true });
    await writeFile(path.join(project, ".dev-pipeline", "project-docs", "architecture-decisions.md"), decisions);
  }
  return { project, dir };
};
const SYS = ["## 部署拓樸", "- 2 台應用伺服器", "", "## 容量規劃", "- 尖峰 200 人", "", "## 災難復原", "- 每日備份", "", "## 外部系統整合", "- 金流閘道逾時 5 秒", "", "## 舊系統遷移", "不適用：全新系統", ""].join("\n");
const ID = "wi-20261130-001";

test("arch-post：沿用現有不要求決策段落；有新決策才要求；arch-pre 一律要求（系統層五節兩者都要有）", async () => {
  const reuse = await mk(REUSE, SYS);
  assert.deepEqual(await architectureDecisionProblems(reuse.project, ID, "arch-post", reuse.dir), []);
  const fresh = await mk(FULL, SYS);
  assert.match((await architectureDecisionProblems(fresh.project, ID, "arch-post", fresh.dir)).join("\n"), new RegExp(`決策：${ID}`));
  const written = await mk(FULL, `${SYS}\n## 決策：${ID}\n- 資料庫：PostgreSQL 16\n`);
  assert.deepEqual(await architectureDecisionProblems(written.project, ID, "arch-post", written.dir), []);
  const pre = await mk(REUSE, SYS);
  assert.match((await architectureDecisionProblems(pre.project, ID, "arch-pre", pre.dir)).join("\n"), /architecture-decisions\.md/);
  assert.deepEqual(await architectureDecisionProblems(fresh.project, ID, "sd-analyst", fresh.dir), []);
});

test("arch-post：architecture.md 讀不到或看不出來源時不重複回報（由內容檢查負責）", async () => {
  const none = await mk(undefined);
  assert.deepEqual(await architectureDecisionProblems(none.project, ID, "arch-post", none.dir), []);
  const unknown = await mk("## 架構來源\n隨便寫\n");
  assert.deepEqual(await architectureDecisionProblems(unknown.project, ID, "arch-post", unknown.dir), []);
});
