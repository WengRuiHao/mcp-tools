// MCP 回饋 2026-12-16：SD 範例警告、SA 截圖過期警告、共用元件範本、render 帶 #狀態名稱。
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, utimes } from "node:fs/promises";
import path from "node:path";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { SD_TEMPLATE, readStandard } from "./helpers/sasd-standard.mjs";
import { sdExampleWarnings, staleImageNames, staleSaImageWarnings, REQUIRED_EXAMPLES } from "../dist/workflow/spec-sync-check.js";
import { staleSaImageWarningsFor, sdExampleWarningsFor } from "../dist/work-item-actions/spec-sync-warnings.js";
import { getSpecFirstRolePrompt } from "../dist/prompts-spec-first.js";
import { checkSdStructure } from "../dist/workflow/sd-structure-check.js";

const calls = [];
const fakeRenderer = {
  async isAvailable() { return { available: true }; },
  async renderHtmlToPng(o) { calls.push(o); return { ok: true, outPath: o.outPath, bytes: 10 }; },
  async renderMermaidToPng() { return { ok: false, reason: "timeout", hint: "逾時" }; },
};
const env = await setupEnv("wi-spec-sync-", { renderer: fakeRenderer });
after(() => env.cleanup());

test("SD 範本每支 API 都有三種範例，不產生警告，且仍通過 SD 結構檢查", () => {
  assert.deepEqual(sdExampleWarnings(SD_TEMPLATE()), []);
  assert.deepEqual(REQUIRED_EXAMPLES, ["請求範例", "成功回應範例", "失敗回應範例"]);
  assert.deepEqual(checkSdStructure(SD_TEMPLATE()), []);
});

test("SD 缺範例：點名 API 與缺的小節，只影響缺的那支", () => {
  const sd = SD_TEMPLATE();
  const at = sd.indexOf("#### 失敗回應範例");
  const cut = sd.slice(0, at) + sd.slice(sd.indexOf("---", at));
  const w = sdExampleWarnings(cut);
  assert.equal(w.length, 1);
  assert.match(w[0], /查詢訂單列表/);
  assert.match(w[0], /失敗回應範例/);
  assert.doesNotMatch(w[0], /請求範例」|成功回應範例」/);
});

test("SD 最後一支 API 缺全部範例：三項都列出；沒有 API 說明章節回空陣列", () => {
  const sd = SD_TEMPLATE();
  const lastApi = sd.lastIndexOf("#### 請求範例");
  const w = sdExampleWarnings(sd.slice(0, lastApi));
  assert.equal(w.length, 1);
  assert.match(w[0], /匯出訂單 Excel/);
  assert.match(w[0], /請求範例」「成功回應範例」「失敗回應範例/);
  assert.deepEqual(sdExampleWarnings("# 標題\n\n## 規格說明\n"), []);
});

test("截圖過期判斷：比 mockup 舊的才列入，超過 5 張縮略", () => {
  const imgs = [{ name: "a.png", mtimeMs: 100 }, { name: "b.png", mtimeMs: 300 }];
  assert.deepEqual(staleImageNames(imgs, 200), ["a.png"]);
  assert.deepEqual(staleSaImageWarnings([], "m.html"), []);
  assert.match(staleSaImageWarnings(["a.png"], "m.html")[0], /a\.png.*sa-mockup\/m\.html/);
  const many = Array.from({ length: 7 }, (_, i) => `i${i}.png`);
  assert.match(staleSaImageWarnings(many, "m.html")[0], /等 7 張/);
});

test("SA 截圖比 mockup 舊時警告，重截後不再警告；缺資料夾不警告", async () => {
  const { dir } = await env.create();
  assert.deepEqual(await staleSaImageWarningsFor(dir), []);
  await mkdir(path.join(dir, "sa-mockup"), { recursive: true });
  await mkdir(path.join(dir, "sa-images"), { recursive: true });
  await mkdir(path.join(dir, "sa-mockup", "_candidates"), { recursive: true });
  const html = path.join(dir, "sa-mockup", "order.html");
  const png = path.join(dir, "sa-images", "order.png");
  await writeFile(html, "<p>x</p>");
  await writeFile(png, "png");
  await writeFile(path.join(dir, "sa-mockup", "_candidates", "new.html"), "<p>落選</p>");
  const old = new Date(Date.now() - 60_000);
  await utimes(png, old, old);
  const w = await staleSaImageWarningsFor(dir);
  assert.equal(w.length, 1);
  assert.match(w[0], /order\.png/);
  const now = new Date();
  await utimes(png, now, now);
  await utimes(html, old, old);
  assert.deepEqual(await staleSaImageWarningsFor(dir), []);
});

test("sdExampleWarningsFor：沒有 SD 檔回空陣列，有檔照規則警告", async () => {
  const { dir } = await env.create();
  assert.deepEqual(await sdExampleWarningsFor(dir, "03-sd.md"), []);
  await writeFile(path.join(dir, "03-sd.md"), "## API 說明\n\n### 1. 查詢\n\n#### INPUT\n\n#### OUTPUT\n");
  assert.equal((await sdExampleWarningsFor(dir, "03-sd.md")).length, 1);
});

test("template：shared-api 可取得，章節順序為版本管控歷程、循序圖、說明、共通格式、API 說明", async () => {
  const r = await env.call({ action: "template", template: "shared-api" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.json.content, readStandard("共用元件規格-範本.md"));
  const heads = [...r.json.content.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ["版本管控歷程", "循序圖", "說明", "共通格式", "API 說明"]);
  for (const name of REQUIRED_EXAMPLES) assert.ok(r.json.content.includes(`#### ${name}`), name);
  assert.match(r.json.note, /\.dev-pipeline\/shared-components\/<元件名稱>\/.*與 work-items 同層/);
  assert.doesNotMatch((await env.call({ action: "template", template: "sd" })).json.note, /shared-components/);
});

test("render：src 帶 #狀態名稱時拆成檔案與 hash；不帶則不傳 hash；格式不合被擋", async () => {
  const { id } = await env.create();
  const ok = await env.call({ action: "render", workItemId: id, kind: "html", src: "sa-mockup/order.html#failed", out: "sa-images/failed.png" });
  assert.equal(ok.isError, false, ok.text);
  assert.equal(calls.at(-1).htmlPath, "sa-mockup/order.html");
  assert.equal(calls.at(-1).hash, "failed");
  await env.call({ action: "render", workItemId: id, kind: "html", src: "sa-mockup/order.html", out: "sa-images/n.png" });
  assert.equal("hash" in calls.at(-1), false);
  const bad = await env.call({ action: "render", workItemId: id, kind: "html", src: "sa-mockup/order.html#a b/../x", out: "sa-images/b.png" });
  assert.equal(bad.isError, true);
  assert.match(bad.json.message, /狀態名稱/);
});

test("角色說明：SD 分析師、規格驗證師、SA 分析師、共通規則帶入回饋重點", () => {
  const sd = getSpecFirstRolePrompt("sd-analyst");
  for (const k of ["被呼叫端", "template=shared-api", "只寫名稱，不放相對路徑", ".dev-pipeline/shared-components/", "請求範例", "共用回應類別", "system-design.md"]) assert.ok(sd.includes(k), `sd-analyst 缺「${k}」`);
  const sv = getSpecFirstRolePrompt("spec-verifier");
  for (const k of ["逐欄比對", "SD 對程式抽查", "唯一例外有三個"]) assert.ok(sv.includes(k), `spec-verifier 缺「${k}」`);
  const sa = getSpecFirstRolePrompt("sa-analyst");
  for (const k of ["重截", "render kind=html", "Chrome 或 Edge"]) assert.ok(sa.includes(k), `sa-analyst 缺「${k}」`);
  for (const id of ["sa-analyst", "sd-analyst", "verifier"]) assert.ok(getSpecFirstRolePrompt(id).includes("不用 Python 或腳本批次改檔"), id);
});
