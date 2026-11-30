// 批次 1b-b：架構決策書（專案層 architecture-decisions.md）的系統層補充五節——部署拓樸、容量規劃、災難復原、外部系統整合、舊系統遷移。
// 高風險才要求；每節可寫「不適用」但要有理由；一個專案寫一次，之後的功能不必重寫。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { SYSTEM_LAYER_SECTIONS, checkSystemLayer } from "../dist/workflow/system-layer-check.js";
import { architectureDecisionProblems } from "../dist/work-item-actions/architecture-decision-check.js";

const DOC = [
  "# 架構決策書", "",
  "## 部署拓樸", "- 正式環境 2 台應用伺服器加 1 台資料庫，內網互通", "",
  "## 容量規劃", "- 尖峰 200 人同時上線，資料量每年成長 30%", "",
  "## 災難復原", "- 每日備份；最長中斷 4 小時；最大資料遺失 1 小時；每季演練還原", "",
  "## 外部系統整合", "- 金流閘道：逾時 5 秒，重試 2 次，對方當機時訂單轉待付款", "",
  "## 舊系統遷移", "不適用：全新系統，沒有舊系統要遷移", "",
].join("\n");

test("五節的名稱與順序固定", () => {
  assert.deepEqual(SYSTEM_LAYER_SECTIONS.map((s) => s.label), ["部署拓樸", "容量規劃", "災難復原", "外部系統整合", "舊系統遷移"]);
});

test("完整（含寫了理由的不適用）：通過；標題有編號也找得到", () => {
  assert.deepEqual(checkSystemLayer(DOC), []);
  assert.deepEqual(checkSystemLayer(DOC.replace("## 容量規劃", "## 2. 容量規劃")), []);
});

test("文件不存在或空白：五節都回報缺少", () => {
  const none = checkSystemLayer(undefined).join("\n");
  for (const s of SYSTEM_LAYER_SECTIONS) assert.ok(none.includes(s.label), s.label);
  assert.equal(checkSystemLayer("").length, 5);
});

test("缺節、節沒內容、只寫不適用沒理由：逐項回報", () => {
  assert.match(checkSystemLayer(DOC.replace(/## 災難復原[\s\S]*?(?=## 外部)/, "")).join("\n"), /災難復原/);
  assert.match(checkSystemLayer(DOC.replace("- 尖峰 200 人同時上線，資料量每年成長 30%", "")).join("\n"), /容量規劃.*沒有內容/);
  const bare = checkSystemLayer(DOC.replace("不適用：全新系統，沒有舊系統要遷移", "不適用")).join("\n");
  assert.match(bare, /舊系統遷移.*理由/);
});

// ---- 接到架構師交件：兩種角色、任何來源都要求（只要求一次，寫過就通過）----
const tmp = await mkdtemp(path.join(os.tmpdir(), "syslayer-"));
after(() => rm(tmp, { recursive: true, force: true }));
const ID = "wi-20261130-001";
const mk = async (decisions, arch) => {
  const project = await mkdtemp(path.join(tmp, "p-"));
  const dir = await mkdtemp(path.join(tmp, "wi-"));
  if (arch !== undefined) await writeFile(path.join(dir, "architecture.md"), arch);
  if (decisions !== undefined) {
    await mkdir(path.join(project, ".dev-pipeline", "project-docs"), { recursive: true });
    await writeFile(path.join(project, ".dev-pipeline", "project-docs", "architecture-decisions.md"), decisions);
  }
  return { project, dir };
};
const withDecision = `${DOC}\n## 決策：${ID}\n- 資料庫：PostgreSQL 16\n`;

test("arch-pre：決策段落與系統層五節都有才通過；缺五節會點名", async () => {
  const ok = await mk(withDecision);
  assert.deepEqual(await architectureDecisionProblems(ok.project, ID, "arch-pre", ok.dir), []);
  const onlyDecision = await mk(`## 決策：${ID}\n- 資料庫：PostgreSQL 16\n`);
  const p = (await architectureDecisionProblems(onlyDecision.project, ID, "arch-pre", onlyDecision.dir)).join("\n");
  assert.match(p, /部署拓樸/);
  assert.match(p, /系統層/);
});

test("arch-post：沿用現有不用寫決策段落，但系統層五節仍要有；有新決策兩者都要", async () => {
  const reuse = await mk(undefined, "## 架構來源\n沿用現有，無需新增\n");
  assert.match((await architectureDecisionProblems(reuse.project, ID, "arch-post", reuse.dir)).join("\n"), /系統層/);
  const reuseOk = await mk(DOC, "## 架構來源\n沿用現有，無需新增\n");
  assert.deepEqual(await architectureDecisionProblems(reuseOk.project, ID, "arch-post", reuseOk.dir), []);
  const fresh = await mk(DOC, "## 架構來源\n全新決策\n");
  assert.match((await architectureDecisionProblems(fresh.project, ID, "arch-post", fresh.dir)).join("\n"), new RegExp(`決策：${ID}`));
});

test("其他角色與沒有專案目錄：不檢查", async () => {
  const none = await mk(undefined);
  assert.deepEqual(await architectureDecisionProblems(none.project, ID, "sd-analyst", none.dir), []);
  assert.deepEqual(await architectureDecisionProblems(null, ID, "arch-pre", none.dir), []);
});
