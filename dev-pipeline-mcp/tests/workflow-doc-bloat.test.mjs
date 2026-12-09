// 規格文件篇幅警示：SD／SA／資料表結構文件／mockup 共用同一套檢查（只警告）；跨文件重複；system-design.md 已超標不准再變大。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { PROJECT_DOCS_DIR } from "../dist/project-docs-store.js";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { SA_PROFILE, SD_PROFILE, SCHEMA_PROFILE, crossDocDuplicateWarnings, docBloatWarnings, mockupSizeWarnings, profileFor } from "../dist/workflow/doc-bloat-check.js";
import { lengthDisciplineSection } from "../dist/work-item-actions/length-discipline-prompt.js";
import { systemDesignGrowthBlock } from "../dist/system-design-size.js";

const LONG = "這是一段很長的說明文字用來模擬被寫得過度冗長的儲存格內容".repeat(4);

/** wi-20261203-002 的縮影：12 支 API，共用方法說明過長、標題放錯位置、同一段文字重複。 */
function bloatedSd() {
  const apis = Array.from({ length: 12 }, (_, i) => `### ${i + 1}. API ${i}\n\n#### 業務邏輯\n\n1. ${"先檢查資料是否存在並且確認呼叫者的權限與目前狀態都符合規定才進行下一步".repeat(3)}\n`).join("\n");
  const dup = "此處說明系統如何在逾時之後自動重新嘗試並記錄失敗原因供後續人員查詢";
  return [
    "## 規格說明",
    "### 共用方法清單",
    "| 方法 | 說明 |",
    "| --- | --- |",
    `| a | ${LONG} |`,
    "### 風險與取捨",
    dup,
    dup,
    "## API 說明",
    apis,
    ...Array.from({ length: 700 }, (_, i) => `補充第 ${i} 行`),
  ].join("\n");
}

const SLIM_SD = ["## 規格說明", "### 共用方法清單", "| 方法 | 說明 |", "| --- | --- |", "| a | 取得資料 |", "## API 說明", "### 1. 查詢", "", "#### 業務邏輯", "", "1. 檢查權限", "2. 回傳資料"].join("\n");

test("膨脹的 SD（縮影）：大小／行數、說明格過長、標題放錯位置、重複段落、業務邏輯步驟過長都會警告", () => {
  const w = docBloatWarnings(bloatedSd(), SD_PROFILE).join("\n");
  assert.match(w, /共 \d+ 行，超過/);
  assert.match(w, /「共用方法清單」的「說明」欄有 1 格超過 60 字/);
  assert.match(w, /標題不屬於規格內容.*風險與取捨/);
  assert.match(w, /system-design\.md/);
  assert.match(w, /重複出現/);
  assert.match(w, /業務邏輯步驟超過 100 字/);
});

test("精簡的 SD 不警告", () => {
  assert.deepEqual(docBloatWarnings(SLIM_SD, SD_PROFILE), []);
});

test("SA：整份過大、表格儲存格過長會警告；正常內容不警告", () => {
  assert.deepEqual(docBloatWarnings("## 需求\n\n| 項目 | 說明 |\n| --- | --- |\n| 登入 | 輸入帳密 |\n", SA_PROFILE), []);
  assert.match(docBloatWarnings(`| 項目 | 說明 |\n| --- | --- |\n| 登入 | ${"長".repeat(130)} |\n`, SA_PROFILE).join("\n"), /超過 120 字/);
  assert.match(docBloatWarnings("字".repeat(45 * 1024), SA_PROFILE).join("\n"), /整份 \d+KB/);
});

test("資料表結構文件：欄位說明過長、含設計理由標題會警告", () => {
  const doc = `## 欄位清單\n\n| 欄位 | 說明 |\n| --- | --- |\n| id | ${LONG} |\n\n## 設計理由\n\n為了效能。\n`;
  const w = docBloatWarnings(doc, SCHEMA_PROFILE("TableSchema/T.md")).join("\n");
  assert.match(w, /「欄位清單」的「說明」欄/);
  assert.match(w, /標題不屬於規格內容/);
});

test("程式碼區塊內的標題與重複行不計入", () => {
  const dup = "這是一行夠長而且會被重複貼上的範例程式碼註解說明文字內容";
  const doc = `${SLIM_SD}\n\n\`\`\`\n## 風險\n${dup}\n${dup}\n\`\`\`\n`;
  assert.deepEqual(docBloatWarnings(doc, SD_PROFILE), []);
});

test("profileFor：只認 03-sd.md、01-sa.md 與 TableSchema/*.md", () => {
  assert.equal(profileFor("03-sd.md"), SD_PROFILE);
  assert.equal(profileFor("01-sa.md"), SA_PROFILE);
  assert.equal(profileFor("TableSchema/User.md")?.fileName, "TableSchema/User.md");
  assert.equal(profileFor("notes.md"), null);
});

test("mockup：只對過大的 html 警告", () => {
  assert.deepEqual(mockupSizeWarnings([{ name: "a.html", bytes: 1000 }, { name: "b.png", bytes: 999999 }]), []);
  assert.match(mockupSizeWarnings([{ name: "big.html", bytes: 200 * 1024 }]).join("\n"), /sa-mockup\/big\.html.*200KB/);
});

test("跨文件重複：03-sd.md 有與 system-design.md 逐字相同的行才警告", () => {
  const shared = "系統以閘道統一轉送所有外部請求並於逾時後自動重新嘗試三次且每次都記錄失敗原因";
  assert.match(crossDocDuplicateWarnings(`## 規格\n${shared}\n`, "03-sd.md", `## 閘道\n- ${shared}\n`, "system-design.md").join("\n"), /1 行與 system-design\.md 逐字重複/);
  assert.deepEqual(crossDocDuplicateWarnings(SLIM_SD, "03-sd.md", `## 閘道\n${shared}\n`, "system-design.md"), []);
});

test("system-design.md 已超標：寫入後更大才擋；縮小、不變或未超標都放行", () => {
  const big = "字".repeat(30 * 1024);
  assert.match(systemDesignGrowthBlock(big, big + "更多"), /未寫入/);
  assert.equal(systemDesignGrowthBlock(big, big.slice(3000)), null);
  assert.equal(systemDesignGrowthBlock(big, big), null);
  assert.equal(systemDesignGrowthBlock("a", "字".repeat(1000)), null);
});

test("四個規格角色說明有篇幅紀律段落；其他角色沒有", () => {
  for (const r of ["sa-analyst", "db-designer", "mockup-designer", "sd-analyst"]) assert.match(lengthDisciplineSection(r), /篇幅紀律.*\n[\s\S]*呼叫者（派工的人）額外要求的設計題/);
  assert.equal(lengthDisciplineSection("verifier"), null);
});

const env = await setupEnv("wi-bloat-");
after(() => env.cleanup());
const create = async () => (await env.call({ action: "create", projectDir: env.projectDir, title: "篇幅", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" })).json;

test("role_prompt：SA／SD 附篇幅紀律；審查員說明書含靜態的篇幅審查段落", async () => {
  const c = await create();
  for (const roleId of ["sa-analyst", "sd-analyst"]) {
    const r = await env.call({ action: "role_prompt", workItemId: c.workItemId, roleId });
    assert.match(r.json.prompt, /## 篇幅紀律/, roleId);
  }
  const rv = await env.call({ action: "role_prompt", workItemId: c.workItemId, roleId: "reviewer" });
  assert.match(rv.json.prompt, /## 篇幅審查/);
  assert.match(rv.json.prompt, /建議打回要求精簡/);
  assert.ok(rv.json.prompt.length <= 1600);
});

test("write 03-sd.md：膨脹的內容回 lengthWarnings 但仍寫入；精簡的沒有", async () => {
  const c = await create();
  const bad = await env.call({ action: "write", workItemId: c.workItemId, filename: "03-sd.md", content: bloatedSd() });
  assert.equal(bad.isError, false, JSON.stringify(bad.json));
  assert.ok(bad.json.lengthWarnings.length > 0);
  const good = await env.call({ action: "write", workItemId: c.workItemId, filename: "03-sd.md", content: SLIM_SD });
  assert.equal(good.isError, false, JSON.stringify(good.json));
  assert.ok(!("lengthWarnings" in good.json));
});

test("project_doc_write system-design.md：超標後變更大被擋，縮小可寫入", async () => {
  const c = await create();
  const sec = (n) => `## 閘道\n${"x".repeat(n)}\n`;
  const fresh = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-design.md", content: sec(30 * 1024) });
  assert.equal(fresh.isError, true, "全新文件一開始就超過上限也要擋");
  const small = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-design.md", content: sec(100) });
  assert.equal(small.isError, false, JSON.stringify(small.json));
  const file = path.join(env.projectDir, ...PROJECT_DOCS_DIR.split("/"), "system-design.md");
  await writeFile(file, sec(30 * 1024)); // 模擬既有就已超標的文件（舊版不擋）
  const read = await env.call({ action: "project_doc_read", workItemId: c.workItemId, filename: "system-design.md" });
  const grow = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-design.md", content: sec(32 * 1024), expectedSha256: read.json.sha256 });
  assert.equal(grow.isError, true);
  assert.match(JSON.stringify(grow.json), /未寫入/);
  const shrink = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-design.md", content: sec(20 * 1024), expectedSha256: read.json.sha256 });
  assert.equal(shrink.isError, false, JSON.stringify(shrink.json));
});
