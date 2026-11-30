// 批次 2M-d：多模組檢查的角色說明「條件附上」——只有宣告了模組的工作項目才附；每角色動態段落（高風險＋多模組）合計不超過 1200 字。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection, MULTI_MODULE_ROLE_IDS } from "../dist/work-item-actions/multi-module-prompt.js";

test("每個角色的動態段落（高風險＋多模組）合計不超過上限；單獨每段也不超過", () => {
  assert.ok(MULTI_MODULE_ROLE_IDS.includes("sd-analyst") && MULTI_MODULE_ROLE_IDS.includes("tester"));
  for (const id of MULTI_MODULE_ROLE_IDS) {
    const mm = multiModulePromptSection(id);
    assert.ok(mm.length > 0 && mm.length <= MAX_SECTION_CHARS, `${id} 多模組段落 ${mm.length}`);
    const total = mm.length + (highRiskPromptSection(id)?.length ?? 0);
    assert.ok(total <= MAX_SECTION_CHARS, `${id} 合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
  }
  assert.equal(multiModulePromptSection("sa-analyst"), undefined, "沒有對應檢查的角色不附");
});

test("SD 段落涵蓋程式會檢查的格式：跨模組呼叫、跨模組情境、契約範例、資料表擁有權", () => {
  const sd = multiModulePromptSection("sd-analyst");
  for (const w of ["## 跨模組呼叫", "模組.介面 v", "## 跨模組情境", "契約範例", "module-map.md", "擁有"]) assert.ok(sd.includes(w), w);
  const t = multiModulePromptSection("tester");
  for (const w of ["情境", "## 測試", "對應需求"]) assert.ok(t.includes(w), w);
});

const env = await setupEnv("wi-mm-prompt-");
after(() => env.cleanup());
const base = { action: "create", title: "多模組功能", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" };
const newProject = async (multi) => {
  const dir = await mkdtemp(path.join(env.tmp, "p-"));
  await mkdir(path.join(dir, ".pipeline"), { recursive: true });
  await writeFile(path.join(dir, ".pipeline", "flow.json"), JSON.stringify({ schemaVersion: 1, multiModule: multi }));
  return dir;
};

test("role_prompt：宣告了模組才附多模組段落；沒宣告或沒開 multiModule 的說明書不變", async () => {
  const p = await newProject(true);
  const withMod = (await env.call({ ...base, projectDir: p, modules: ["會員"] })).json;
  const plain = (await env.call({ ...base, projectDir: p, title: "沒宣告模組" })).json;
  const off = (await env.call({ ...base, projectDir: await newProject(false), title: "沒開" })).json;
  const norm = (wi, text) => text.split(wi.dir).join("<DIR>").split(wi.workItemId).join("<ID>").split(String.fromCharCode(92)).join("/");
  const get = async (wi, roleId) => norm(wi, (await env.call({ action: "role_prompt", workItemId: wi.workItemId, roleId })).json.prompt);
  const sdWith = await get(withMod, "sd-analyst");
  const sdPlain = await get(plain, "sd-analyst");
  assert.ok(sdWith.includes("## 多模組專案") && sdWith.includes("## 跨模組呼叫"));
  assert.ok(!sdPlain.includes("## 多模組專案"));
  assert.equal(sdPlain, await get(off, "sd-analyst"), "沒宣告模組的說明書逐字相同");
  assert.ok((await get(withMod, "tester")).includes("情境"));
  assert.ok(!(await get(plain, "tester")).includes("## 多模組專案"));
});
