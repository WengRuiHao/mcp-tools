// 規格先行流程的 12 個角色說明：可取得、含正確產出檔名與已定案規則、長度合理、不含客戶代號。
import test from "node:test";
import assert from "node:assert/strict";
import { getSpecFirstRolePrompt, SPEC_FIRST_ROLE_IDS } from "../dist/prompts-spec-first.js";
import { buildSpecFirstWorkflow } from "../dist/workflow/builtin/spec-first.js";

const wf = buildSpecFirstWorkflow();
const fileOf = (id) => wf.artifacts.find((a) => a.id === id).file;
const j = (...parts) => parts.join("");
const FORBIDDEN = [j("UEC", "-F"), j("電子", "發票"), j("ofe", "invoice"), j("SC", "SB"), j("上海", "商銀"), j("Alv", "en"), j("高", "銀"), j("sow", "ffd"), j("社家", "署"), j("boke", "ps"), j("KS", "BS")];

test("13 個角色（含高風險才啟用的 arch-pre／arch-post）都能取得，且與 builtin 角色 id 完全一致（flow-analyst 已併入 sd-analyst）", () => {
  assert.equal(SPEC_FIRST_ROLE_IDS.length, 13);
  assert.ok(!SPEC_FIRST_ROLE_IDS.includes("flow-analyst"));
  assert.deepEqual([...SPEC_FIRST_ROLE_IDS].sort(), wf.roles.map((r) => r.id).sort());
  for (const id of SPEC_FIRST_ROLE_IDS) assert.ok(getSpecFirstRolePrompt(id).length > 0, id);
});

test("未知角色報繁體中文錯誤，原型鏈名稱也不放行", () => {
  assert.throws(() => getSpecFirstRolePrompt("nope"), /未知的規格先行角色/);
  assert.throws(() => getSpecFirstRolePrompt("toString"), /未知的規格先行角色/);
  assert.throws(() => getSpecFirstRolePrompt(""), /未知的規格先行角色/);
});

test("每個角色說明含其 builtin 產出物的檔名", () => {
  for (const role of wf.roles) {
    const text = getSpecFirstRolePrompt(role.id);
    for (const out of role.outputs) {
      const art = wf.artifacts.find((a) => a.id === out);
      assert.ok(text.includes(art.file), `${role.id} 缺 ${art.file}`);
      for (const att of art.attachments ?? []) assert.ok(text.includes(att), `${role.id} 缺附件 ${att}`);
      if (art.render) assert.ok(text.includes(art.render), `${role.id} 缺 ${art.render}`);
    }
  }
});

test("說明含各章節與工作項目工具提示", () => {
  for (const id of SPEC_FIRST_ROLE_IDS) {
    const text = getSpecFirstRolePrompt(id);
    for (const h of ["## 目標", "## 要讀的輸入", "## 要交的產出檔案", "## 做法", "## 不可以做的事", "## 交件之後", "## 可用工具"]) assert.ok(text.includes(h), `${id} 缺 ${h}`);
    assert.ok(text.includes("work_item"), id);
  }
});

test("tech-selector：四種技術來源的做法、tech-stack.md、確認後鎖定、AI 不可代確認", () => {
  const t = getSpecFirstRolePrompt("tech-selector");
  for (const k of ["tech-stack.md", "## 技術來源", "## 技術棧", "## 選擇理由", "## 候選方案", "## 目標技術", "existing", "change", "new-guided", "new-select", "沿用現有", "換技術", "全新有規範", "全新待選"]) assert.ok(t.includes(k), k);
  for (const k of ["2～3 組", "優缺點", "學習與維運成本", "與現有專案相容性", "技術確認", "鎖定", "AI 不可代確認", "不可自行換語言"]) assert.ok(t.includes(k), k);
  assert.ok(t.includes("不可修改任何程式碼"));
});

test("其餘角色的輸入加上 tech-stack.md；前後端與 mockup 不可自行更換已確認的技術", () => {
  for (const id of ["mockup-designer", "sa-analyst", "db-designer", "sd-analyst", "spec-verifier", "frontend-engineer", "backend-engineer", "verifier", "tester"]) {
    assert.ok(getSpecFirstRolePrompt(id).includes("tech-stack.md"), `${id} 輸入含 tech-stack.md`);
  }
  for (const id of ["mockup-designer", "frontend-engineer", "backend-engineer"]) {
    assert.ok(getSpecFirstRolePrompt(id).includes("不可自行更換 tech-stack.md 已確認的語言、框架、元件庫"), id);
  }
});

test("baseline-survey：盤點「## 現有技術棧」；mockup-designer 的風格來源四個值與欄位名稱一致", () => {
  const b = getSpecFirstRolePrompt("baseline-survey");
  assert.ok(b.includes("## 現有技術棧") && b.includes("技術選型師"));
  const m = getSpecFirstRolePrompt("mockup-designer");
  for (const k of ["沿用現有", "換新", "全新有規範", "全新待選", "畫面風格來源"]) assert.ok(m.includes(k), k);
});

test("mockup-designer：可操作原型、五種狀態、#狀態名稱 切換、data-demo-states、不連外網、可互相跳轉、交件說明", () => {
  const t = getSpecFirstRolePrompt("mockup-designer");
  for (const k of ["可操作原型", "單一 HTML", "原生 HTML／CSS／JS", "不連外網", "http:// 或 https://", "每個使用者動作都要能點", "表單要有驗證與錯誤提示", "正常、載入中、成功、失敗、沒有資料", "#狀態名稱", "template=mockup-states", "data-demo-states", "互相跳轉", "每個畫面", "每個可操作元素", "所有狀態名稱", "mockup 檢查"]) assert.ok(t.includes(k), k);
});

test("mockup-designer：標示規則、版面規則、控制面板、驗證紀錄", () => {
  const t = getSpecFirstRolePrompt("mockup-designer");
  for (const k of ["不可把標籤、虛線框、顏色或任何標示疊在正式元件上", "本次變更說明", "無既有行為變更", "勾選框", "同類元件", "大小一致", "現有畫面風格", "1280 與 1024", "自動換行", "驗證紀錄", "沒有瀏覽器工具就明講未實測", "不能只做語法檢查"]) assert.ok(t.includes(k), k);
  assert.ok(!t.includes("用顏色或標籤標出"));
});

test("mockup-designer：只畫 mockup、放 sa-mockup/、不寫規格、等使用者確認", () => {
  const t = getSpecFirstRolePrompt("mockup-designer");
  assert.ok(t.includes("sa-mockup/") && t.includes("不寫規格") && t.includes("人工確認") && t.includes("瀏覽器"));
});

test("sa-analyst：新標準（客戶版、章節結構、版本管控歷程、表格、提示截圖、sa-notes.md、不再有功能標題與純後端）", () => {
  const t = getSpecFirstRolePrompt("sa-analyst");
  for (const k of ["template=sa", "客戶版", "客戶看得懂", "基本資料表", "## 版本管控歷程", "版次｜發行日期｜修訂說明｜修訂單位｜修訂人員", "功能目的 → 畫面 → 操作說明", "一律用表格", "編號清單", "前端檢核", "後端回應", "欄位下方", "訊息區", "sa-images/", "![說明](sa-images/", "不要用文字表格代替截圖", "sa-notes.md", "待確認問題", "需求規定／已確認／建議預設", "不可自行訂", "不可在定稿後把截圖換成實際系統畫面"]) assert.ok(t.includes(k), k);
  assert.ok(!t.includes("## 功能：") && !t.includes("使用的共用畫面元件") && !t.includes("放「## 依據附錄」"));
});

test("S14 sa-analyst：禁用詞與內部檔名清單、翻新案依據只放 sa-notes.md；spec-verifier 檢查並判 FAIL rootCause sa，不再檢查共用畫面元件與依據附錄", () => {
  const t = getSpecFirstRolePrompt("sa-analyst");
  for (const k of ["已確認的決定", "依據附錄", "純後端", "共用畫面元件", "mockup、API、SQL", "前端工程師", "後端工程師", "交給前端", "通知前端", "01-sa、02-db、03-sd、spec-check、sa-notes、.dev-pipeline", "程式碼區塊", "類別與方法名稱", "翻新案", "只放 sa-notes.md", "本節說明"]) assert.ok(t.includes(k), k);
  const v = getSpecFirstRolePrompt("spec-verifier");
  for (const k of ["SA 正文沒有程式碼", "SQL", "類別與方法名稱", "API 路徑", "資料表與欄位名稱", "前端功能與 API 對應表", "rootCause 填 sa"]) assert.ok(v.includes(k), k);
  assert.ok(!v.includes("共用畫面元件") && !v.includes("「## 依據附錄」內"));
});

test("db-designer：分組文件、每表小節、關聯清單、模組與系統 ER 圖、PNG 轉圖、brownfield 標註、版本管控歷程、不指向內部過程檔", () => {
  const t = getSpecFirstRolePrompt("db-designer");
  for (const k of ["TableSchema/<主表名>.md", "template=table-schema", "有外鍵關聯且屬同一業務主題", "不要把整個系統塞進一份", "## 本文件包含的資料表", "## 版本管控歷程", "## 模組 ER 圖", "## 資料表：<表名>", "### 欄位清單", "# ｜欄位｜型別｜PK｜說明", "### 索引", "### 各規格使用欄位對照", "相對路徑連結", "## 關聯清單", "子表｜子表欄位｜父表｜父表欄位｜關係｜依據", "外鍵約束", "邏輯關聯", "一對多", "一對一", "必選", "可選", "||--o{", "o|", "|o", "TableSchema/system-er.md", "er/system-er.png", "本次新增", "本次修改", "## 既有資料表", "db_schema", "render", "destDir=er", "只留本工作項目一列", "不指向 02-db.sql、02-db.md", "資料表結構文件檢查", "欄位完整性由各表的欄位清單負責", "邏輯關聯的真偽由規格驗證師判斷"]) assert.ok(t.includes(k), k);
});

test("db-designer：破壞性語句與回滾", () => {
  const t = getSpecFirstRolePrompt("db-designer");
  for (const k of ["02-db.sql", "02-db.md", "DROP", "TRUNCATE", "WHERE", "ALTER", "回滾", "強制人工確認"]) assert.ok(t.includes(k), k);
});

test("sd-analyst：流程圖併入 SD，必須附 flow.png、SD 內只放圖片引用", () => {
  const t = getSpecFirstRolePrompt("sd-analyst");
  assert.ok(t.includes("flow.mmd") && t.includes("flow.png") && t.includes("必須附上") && t.includes("## 流程圖") && t.includes("不放 mermaid"));
  assert.throws(() => getSpecFirstRolePrompt("flow-analyst"), /未知的規格先行角色/);
});

test("spec-verifier：只看規格、PASS／FAIL 與四個 rootCause", () => {
  const t = getSpecFirstRolePrompt("spec-verifier");
  assert.ok(t.includes("PASS") && t.includes("FAIL") && t.includes("rootCause") && t.includes("sa-images/"));
  for (const v of ["sa", "db", "sd"]) assert.ok(t.includes(v), v);
  assert.ok(!t.includes("sa、db、flow"));
  assert.ok(t.includes("不可閱讀或引用程式碼"));
});

test("verifier：六個 rootCause 值", () => {
  const t = getSpecFirstRolePrompt("verifier");
  assert.ok(t.includes("PASS") && t.includes("rootCause"));
  for (const v of ["sa、db、sd、fe、be"]) assert.ok(t.includes(v), v);
});

test("tester：先白箱後黑箱、截圖存 evidence/、最終驗收由使用者本人、AI 不能代確認", () => {
  const t = getSpecFirstRolePrompt("tester");
  assert.ok(t.includes("白箱") && t.includes("黑箱") && t.includes("evidence/") && t.includes("引用"));
  assert.ok(t.includes("最終驗收") && t.includes("鎖死") && t.includes("使用者本人") && t.includes("AI 不能代為確認"));
});

test("前後端工程師依 SA／SD 並要求規格驗證 PASS", () => {
  assert.ok(getSpecFirstRolePrompt("frontend-engineer").includes("01-sa.md"));
  assert.ok(getSpecFirstRolePrompt("backend-engineer").includes("03-sd.md"));
  for (const id of ["frontend-engineer", "backend-engineer"]) assert.ok(getSpecFirstRolePrompt(id).includes("spec-check.md"));
});

test("每份說明長度 800～2500 字元（標準較長的 SA 分析師、mockup 設計師、前後端工程師放寬到 3500，SD 分析師放寬到 4500，規格驗證師放寬到 3000，DB 設計師（分組文件、關聯清單、ER 圖）放寬到 6500）", () => {
  for (const id of SPEC_FIRST_ROLE_IDS) {
    const n = getSpecFirstRolePrompt(id).length;
    assert.ok(n >= 800 && n <= (id === "db-designer" ? 6500 : id === "sd-analyst" ? 4500 : id === "spec-verifier" ? 3000 : ["sa-analyst", "mockup-designer", "frontend-engineer", "backend-engineer"].includes(id) ? 3500 : 2500), `${id} 長度 ${n}`);
  }
});

test("options：workItemDir 與 roleNotes 會附上", () => {
  const t = getSpecFirstRolePrompt("sa-analyst", { workItemDir: "wi/x", roleNotes: "補充ABC" });
  assert.ok(t.includes("wi/x") && t.includes("補充ABC"));
});

test("不含真實客戶或專案代號", () => {
  for (const id of SPEC_FIRST_ROLE_IDS) {
    const t = getSpecFirstRolePrompt(id);
    for (const w of FORBIDDEN) assert.ok(!t.includes(w), `${id} 含 ${w}`);
  }
});

test("sd-analyst：使用資料表連結為 TableSchema/<文件>.md#表名（分組文件小節錨點）；spec-verifier：分組文件、邏輯關聯與 ER 圖由驗證師確認", () => {
  const sd = getSpecFirstRolePrompt("sd-analyst");
  for (const k of ["TableSchema/<文件>.md#表名", "「## 資料表：表名」小節", "分組文件", "連結的檔案與小節存在"]) assert.ok(sd.includes(k), k);
  const v = getSpecFirstRolePrompt("spec-verifier");
  for (const k of ["分組", "TableSchema/<文件>.md#表名", "邏輯關聯", "無法驗證真偽", "ER 圖", "本次新增", "唯一例外"]) assert.ok(v.includes(k), k);
  const notes = Object.fromEntries(wf.roles.map((r) => [r.id, r.roleNotes ?? ""]));
  assert.ok(notes["sd-analyst"].includes("#表名") && notes["spec-verifier"].includes("邏輯關聯") && notes["spec-verifier"].includes("ER 圖"));
});

test("spec-verifier：前端對應表簡短不是缺漏，不得要求重複畫面細節，且不含舊的逐項要求", () => {
  const t = getSpecFirstRolePrompt("spec-verifier");
  assert.ok(t.includes("對應表簡短不是缺漏"));
  assert.ok(t.includes("不得要求它重複 SA 的畫面細節"));
  assert.ok(t.includes("與 SD 的 API 行為") && t.includes("不矛盾"));
  assert.ok(!t.includes("成功與失敗時的行為"), "舊的逐項要求不應存在");
  assert.ok(t.includes("系統紀錄") && t.includes("不算與 SA 矛盾"));
});
