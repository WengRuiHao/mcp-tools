// work_item 工具測試的共用環境：隔離資料目錄、in-memory MCP client、依角色補齊交件檔、依序推進流程。
// content／evidence 關卡（impact-content、sa-content-check、implementation-content、test-evidence）由程式檢查自動通過，不在 STEPS 內。
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { BASELINE_TECH_OK, techStackFor } from "./tech-fixtures.mjs";
import os from "node:os";
import path from "node:path";

export const CLEAN_REVIEW = { breaksExisting: false, reviewerUncertain: false, scopeSplit: false };
export const REUSABLE_LIST_OK = "影響\n## 可重用清單\n- ExcelUtil：src/main/ExcelUtil.java\n- 已搜尋：日期轉換，未找到\n";
export const REUSE_RECORD_OK = "## 重用檢查紀錄\n| 搜尋關鍵字 | 找到的候選 | 決定 | 理由 |\n| --- | --- | --- | --- |\n| exportExcel | ExcelUtil.write | 重用 | |\n";
export const FE_SELF_CHECK_OK = "## 交稿前自檢\n| 項目 | 結果 | 說明 |\n| --- | --- | --- |\n" + ["文字去空白", "數值顯示", "狀態不誤清", "標籤用詞", "共用歸屬", "測試", "實機畫面"].map((n) => `| ${n} | 已做 | 完成 |\n`).join("");
/** 專案目錄是暫存空目錄（非版本控制），所以實作說明要自己列出「## 改動檔案」；列的檔案不存在也算有清單。 */
export const CHANGED_FILES_FE = "## 改動檔案\n- src/ui/login-page.js\n";
export const CHANGED_FILES_BE = "## 改動檔案\n- src/api/login-service.js\n";
/** 對應 VALID_SD 的 API 落地清單。 */
export const IMPL_LAYERS_OK = "## API 落地清單\n| API | Controller | Service | Repository |\n| --- | --- | --- | --- |\n| POST /api/login | src/api/login-controller.js ── login() | src/api/login-service.js ── login() | src/api/login-repository.js ── findAccount() |\n";
/** 在專案目錄寫出 VALID_SD 宣告的三層檔案（含宣告的方法）。 */
export async function writeLayerFiles(projectDir) {
  await mkdir(path.join(projectDir, "src", "api"), { recursive: true });
  for (const [f, m] of [["login-controller", "login"], ["login-service", "login"], ["login-repository", "findAccount"]]) await writeFile(path.join(projectDir, "src", "api", `${f}.js`), `export function ${m}() {}\n`);
}
/** VALID_SD「重用既有」列指向的既有程式（SD 交件會核對檔案與方法真的存在）。 */
export async function writeExistingUtil(projectDir) {
  await mkdir(path.join(projectDir, "src", "main"), { recursive: true });
  await writeFile(path.join(projectDir, "src", "main", "ExcelUtil.java"), "public class ExcelUtil { public static void write() {} }" + String.fromCharCode(10));
}
/** 對應預設 02-db.sql（CREATE TABLE t (id INT)）的合格資料表結構文件。 */
export const VALID_TABLE_SCHEMA = [
  "# t 資料表結構", "", "## 本文件包含的資料表", "", "| 資料表 | 說明 |", "| --- | --- |", "| t | 帳號 |", "",
  "## 版本管控歷程", "", "| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |", "| --- | --- | --- | --- | --- |", "| 1.0 | 2026/11/10 | 初版 | 示範團隊 | 系統分析師 |", "",
  "## 資料表：t", "", "### 欄位清單", "", "| # | 欄位 | 型別 | PK | 說明 |", "|:-:|---|---|:-:|---|", "| 1 | id | INT | ✓ | 編號 |", "",
  "### 各規格使用欄位對照", "", "| 規格 | 使用欄位 |", "| --- | --- |", "| [登入](../03-sd.md) | id |", "",
  "## 關聯清單", "", "| 子表 | 子表欄位 | 父表 | 父表欄位 | 關係 | 依據 |", "| --- | --- | --- | --- | --- | --- |", "",
  "## 模組 ER 圖", "", "![t 模組 ER 圖](er/t.png)", "",
].join("\n");
/** 對應 VALID_TABLE_SCHEMA 的系統 ER 圖文件。 */
export const VALID_SYSTEM_ER = [
  "# 系統 ER 圖", "", "## 版本管控歷程", "", "| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |", "| --- | --- | --- | --- | --- |", "| 1.0 | 2026/11/10 | 初版 | 示範團隊 | 系統分析師 |", "",
  "## 系統 ER 圖", "", "![系統 ER 圖](er/system-er.png)", "",
].join("\n");
/** 通過 mockup 檢查的精簡可操作原型。 */
export const VALID_MOCKUP = `<!doctype html><html><body data-demo-states="normal,loading,success,failed,empty"><h2>本次變更說明</h2><p>無既有行為變更</p><button id="b">登入</button><script>document.getElementById("b").addEventListener("click", function () {});</script></body></html>`;
/** 通過所有 SA 檢查的精簡客戶版 SA（兩張不同的圖 sa-images/a.png、b.png；同一張圖不可重複引用）。 */
export const VALID_SA = [
  "# 登入：需求說明", "", "| 項目 | 內容 |", "| --- | --- |", "| 功能名稱 | 登入 |", "| 文件版次 | 0.1 |", "| 系統分析者 | 系統分析師 |", "| 審查者 |  |", "",
  "## 版本管控歷程", "", "| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |", "| --- | --- | --- | --- | --- |", "| 0.1 | 2026/11/10 | 初版 | 示範團隊 | 系統分析師 |", "",
  "## 功能目的", "會員輸入帳號密碼登入系統。", "",
  "## 畫面", "![登入畫面](sa-images/a.png)", "", "畫面上有帳號、密碼欄位與登入按鈕。", "",
  "## 操作說明", "1. 輸入帳號與密碼。", "2. 按下登入。", "",
  "## 帳號規則", "", "| 規則 | 說明 |", "| --- | --- |", "| 必填 | 帳號與密碼都要輸入 |", "",
  "## 輸入時的提示", "提示顯示在欄位下方。", "", "**帳號空白**", "", "![帳號空白](sa-images/b.png)", "",
].join("\n");
/** 通過 SD 標準檢查的精簡 SD（使用資料表 t 對應 VALID_TABLE_SCHEMA，共用方法 ExcelUtil）。 */
export const VALID_SD = [
  "| 程式代號 | login | 使用技術 | Node.js |", "| --- | --- | --- | --- |", "| 程式名稱 | 登入 | 系統分析者 | 系統分析師 |", "| 上層程式名稱 | 會員中心 | 程式設計者 |  |", "| 程式類別 | 查詢 | 審查者 |  |", "",
  "## 版本管控歷程", "", "| 版次 | 發行日期 | 修訂說明 | 修訂單位 | 修訂人員 |", "| --- | --- | --- | --- | --- |", "| 0.1 | 2026/11/10 | 初版 | 示範團隊 | 系統分析師 |", "",
  "## 目錄", "", "- [規格說明](#規格說明)", "- [流程圖](#流程圖)", "- [API 說明](#api-說明)", "",
  "## 規格說明", "", "### 1. 使用資料表", "", "| Table | 功能 | 說明 | 結構文件 |", "| --- | --- | --- | --- |", "| t | 帳號 | 帳號資料 | [t 資料表結構](TableSchema/t.md#t) |", "",
  "### 2. 前端功能與 API 對應表", "", "| 前端功能 | 觸發時機 | 呼叫的 API | 成功時 | 失敗時 | 前端位置 |", "| --- | --- | --- | --- | --- | --- |", "| 登入 | 按下登入 | 登入 `POST /api/login` | 進入首頁 | 訊息區顯示錯誤 | src/ui/login-page.js |", "",
  "### 3. 共用方法清單", "", "| 共用方法 | 位置 | 類型 | 被誰使用 | 說明 |", "| --- | --- | --- | --- | --- |", "| ExcelUtil | src/main/ExcelUtil.java | 重用既有 | 登入 API 的服務層 | 既有 Excel 匯出工具，登入紀錄下載時直接沿用 |", "",
  "### 4. 共用回應與錯誤碼", "", "| HTTP | code | message |", "| --- | --- | --- |", "| 401 | LOGIN_FAILED | 帳號或密碼錯誤 |", "",
  "## 流程圖", "", "![登入流程圖](flow.png)", "", "會員輸入帳號密碼後由後端查詢帳號，不存在回 401，存在則登入成功。", "",
  "## API 說明", "", "### 1. 登入", "", "**URL:** /api/login", "", "**METHOD:** POST", "", "**Controller:** src/api/login-controller.js ── login()", "", "**Service:** src/api/login-service.js ── login()", "", "**Repository:** src/api/login-repository.js ── findAccount()", "", "**使用的共用方法:** ExcelUtil", "",
  "#### INPUT", "", "| ElementName | ElementType | 必填 | 對應 DB 欄位 | 註解 |", "| --- | --- | --- | --- | --- |", "| account | string | Y | t.id | 帳號 |", "",
  "#### 業務邏輯", "1. 依帳號查詢，不存在回 401。", "", "#### OUTPUT", "HTTP 200，登入結果。", "",
].join("\n");
/** 寫入流程圖來源 flow.mmd 與有效的 flow.png（SD 的「## 流程圖」引用它）。 */
export async function writeFlowFiles(dir) {
  await writeFile(path.join(dir, "flow.mmd"), "graph TD\nA-->B");
  await writeFile(path.join(dir, "flow.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
}
/** ER 圖 Mermaid 來源（TableSchema/_src/*.mmd）。 */
export const ER_SRC = ["erDiagram", "    t {", "        INT id PK", "    }", ""].join("\n");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

export async function setupEnv(prefix, { renderer } = {}) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), prefix));
  process.env.ASANA_PIPELINE_DATA_DIR = path.join(tmp, "data");
  const projectDir = path.join(tmp, "proj");
  await mkdir(projectDir, { recursive: true });
  const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const { registerWorkItemTools } = await import("../../dist/work-item-tools.js");
  const store = await import("../../dist/pipeline-store.js");
  const server = new McpServer({ name: "t", version: "0" });
  registerWorkItemTools(server, renderer ? { renderer } : {});
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);

  async function call(args) {
    // 建立工作項目前專案要先登記修訂單位；預設自動登記為「示範團隊」，測試未登記情境時設 env.noAutoRevisionUnit = true
    if (args.action === "create" && typeof args.projectDir === "string" && !env.noAutoRevisionUnit) {
      const { resolveRevisionUnit, registerRevisionUnit } = await import("../../dist/revision-unit-store.js");
      if (!(await resolveRevisionUnit(args.projectDir))) await registerRevisionUnit(args.projectDir, "示範團隊");
    }
    const r = await client.callTool({ name: "work_item", arguments: args });
    const text = r.content[0].text;
    return { isError: !!r.isError, text, json: JSON.parse(text) };
  }
  async function create(extra = {}) {
    const r = await call({ action: "create", projectDir, title: "測試需求", requirement: "需求原文", baseline: "greenfield", scope: "both", hasDb: true, ...extra });
    if (r.isError) throw new Error(r.text);
    return { id: r.json.workItemId, dir: r.json.dir };
  }
  const env = { tmp, projectDir, call, create, store, client, noAutoRevisionUnit: false, cleanup: () => rm(tmp, { recursive: true, force: true }) };
  return env;
}

/** 依角色補齊合格的交件檔。 */
export async function fulfil(dir, roleId, opts = {}) {
  const w = (rel, text) => mkdir(path.dirname(path.join(dir, rel)), { recursive: true }).then(() => writeFile(path.join(dir, rel), text));
  const files = {
    "baseline-survey": async () => { await w("baseline.md", BASELINE_TECH_OK); await w("impact.md", REUSABLE_LIST_OK); },
    "tech-selector": async () => w("tech-stack.md", techStackFor(JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).tech_source)),
    "mockup-designer": () => w("sa-mockup/index.html", VALID_MOCKUP),
    "sa-analyst": async () => { const decommission = await readFile(path.join(dir, "status.json"), "utf-8").then((x) => JSON.parse(x).kind === "decommission", () => false); await w("01-sa.md", decommission ? `${VALID_SA}\n## 下線範圍與理由\n整個訂單模組下線，改由新系統承接。\n\n## 資料處理\n移交給 新訂單\n` : VALID_SA); await w("sa-notes.md", "## 待確認問題\n- 無\n"); await writeFile(path.join(dir, "sa-images", "a.png"), PNG); await writeFile(path.join(dir, "sa-images", "b.png"), PNG); },
    "db-designer": async () => { await w("02-db.sql", opts.sql ?? "CREATE TABLE t (id INT PRIMARY KEY);"); await w("TableSchema/t.md", VALID_TABLE_SCHEMA); await w("TableSchema/system-er.md", VALID_SYSTEM_ER); await w("TableSchema/_src/t.mmd", ER_SRC); await w("TableSchema/_src/system-er.mmd", ER_SRC); await w("TableSchema/er/t.png", PNG); await w("TableSchema/er/system-er.png", PNG); },
    "flow-analyst": async () => { await w("flow.mmd", "graph TD\nA-->B"); await writeFile(path.join(dir, "flow.png"), PNG); },
    "sd-analyst": async () => {
      await writeExistingUtil(JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).project_dir);
      await w("flow.mmd", "graph TD\nA-->B");
      await writeFile(path.join(dir, "flow.png"), PNG);
      await w("03-sd.md", VALID_SD);
    },
    "spec-verifier": () => w("spec-check.md", opts.verdictText ?? "PASS\n對照表"),
    "frontend-engineer": () => w("impl-fe.md", `FE\n${REUSE_RECORD_OK}${FE_SELF_CHECK_OK}${CHANGED_FILES_FE}`),
    "backend-engineer": async () => { await writeLayerFiles(JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).project_dir); await w("impl-be.md", `BE\n${IMPL_LAYERS_OK}${REUSE_RECORD_OK}${CHANGED_FILES_BE}`); },
    verifier: () => w("verify.md", opts.verdictText ?? "PASS\n"),
    tester: async () => {
      await w("test.md", "## 白箱\n白箱結果\n## 黑箱\n黑箱結果\n## 測試：登入\n![畫面](evidence/a.png)\n");
      await w("evidence/a.png", PNG);
    },
  };
  await files[roleId]();
}

/** 全新待選風格（new-select）確認 mockup-confirm 要帶 selected：補一個風格檔並回傳參數；其他風格來源回空物件。 */
export async function selectedStyleArgs(dir) {
  if (JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).style_source !== "new-select") return {};
  await writeFile(path.join(dir, "sa-mockup", "style-a.html"), VALID_MOCKUP);
  return { selected: "style-a.html" };
}

const STEPS = [
  ["tech-selector"], ["tech-confirm", "human"], ["mockup-designer"], ["mockup-confirm", "human"], ["sa-analyst"], ["sa-confirm", "agent"], ["db-designer"],
  ["db-flow-confirm", "agent"], ["sd-analyst"], ["sd-confirm", "agent"], ["spec-verifier"], ["spec-check-verdict", "verdict"],
  ["frontend-engineer"], ["backend-engineer"], ["verifier"], ["verdict", "verdict"], ["tester"],
];

/** 依序推進直到「下一步」是 stopBefore（角色 id 或關卡 id）；全部做完則推進到最終驗收之前。 */
export async function runUntil(env, id, dir, stopBefore) {
  env.cursor ??= new Map();
  for (let i = env.cursor.get(id) ?? 0; i < STEPS.length; i++) {
    const [label, kind] = STEPS[i];
    if (label === stopBefore) return;
    let r;
    if (label === "tech-confirm" && JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).tech_source === "existing") {
      env.cursor.set(id, i + 1); // 沿用現有：技術確認由程式自動記錄
      continue;
    }
    if (!kind) {
      await fulfil(dir, label);
      r = await env.call({ action: "done", workItemId: id, roleId: label });
    } else if (kind === "verdict") {
      r = await env.call({ action: "verdict", workItemId: id, gateId: label, result: "pass", by: "agent", review: CLEAN_REVIEW });
    } else {
      const selected = label === "mockup-confirm" ? await selectedStyleArgs(dir) : {};
      // 下線類型的 SD 確認要負責人本人確認（by human、reason、confirmedOwner）
      const decom = label === "sd-confirm" && JSON.parse(await readFile(path.join(dir, "status.json"), "utf-8")).kind === "decommission";
      const by = decom ? "human" : kind;
      r = await env.call({ action: "confirm", workItemId: id, gateId: label, decision: "confirmed", by, ...selected, ...(by === "agent" ? { review: CLEAN_REVIEW } : { reason: "使用者說確認" }), ...(decom ? { confirmedOwner: "小李" } : {}) });
    }
    if (r.isError) throw new Error(`推進到 ${label} 失敗：${r.text}`);
    env.cursor.set(id, i + 1);
  }
}
