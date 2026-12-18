import { z } from "zod";

/** work_item 單一工具的參數：以 action 分派，其餘欄位依動作選填（缺必填欄位由各動作回清楚錯誤）。 */

export const WORK_ITEM_ACTIONS = ["create", "get", "role_prompt", "set_scope", "write", "attach", "render", "done", "confirm", "verdict", "update_requirement", "record_decision", "template", "deliver", "project_doc_read", "project_doc_write", "decommission_check", "allocate_migration", "abandon"] as const;
export type WorkItemAction = (typeof WORK_ITEM_ACTIONS)[number];

const reasonsShape = {
  breaksExisting: z.string().optional().describe("breaksExisting 為 true 時的理由（一句話，至少 4 個字元）"),
  reviewerUncertain: z.string().optional().describe("reviewerUncertain 為 true 時的理由（一句話，至少 4 個字元）"),
  scopeSplit: z.string().optional().describe("scopeSplit 為 true 時的理由（一句話，至少 4 個字元）"),
};

const reviewShape = {
  breaksExisting: z.boolean().optional().describe("審查員申報：是否會破壞既有功能"),
  reviewerUncertain: z.boolean().optional().describe("審查員申報：是否不確定或發現規格矛盾"),
  scopeSplit: z.boolean().optional().describe("審查員申報：是否涉及模組切分這類一錯全部重工的決策"),
  reasons: z.object(reasonsShape).optional().describe("申報為 true 的項目必填對應理由（鍵＝breaksExisting／reviewerUncertain／scopeSplit，值＝一句理由，去空白後至少 4 個字元）；false 可省略"),
};

export const workItemShape = {
  action: z.enum(WORK_ITEM_ACTIONS).describe("動作：create｜get｜role_prompt｜set_scope｜write｜attach｜render｜done｜confirm｜verdict｜update_requirement｜record_decision｜template｜deliver｜project_doc_read｜project_doc_write｜decommission_check｜allocate_migration｜abandon"),
  workItemId: z.string().optional().describe("工作項目編號（wi-YYYYMMDD-NNN）；create 以外都要"),
  projectDir: z.string().optional().describe("create：專案目錄絕對路徑（必須存在）"),
  title: z.string().optional().describe("create：標題"),
  requirement: z.string().optional().describe("create：需求原文；update_requirement：新的需求全文（取代 item.md）"),
  baseline: z.enum(["greenfield", "brownfield"]).optional().describe("create：全新系統｜既有系統"),
  scope: z.enum(["frontend", "backend", "both"]).optional().describe("create／set_scope：範圍"),
  hasDb: z.boolean().optional().describe("create／set_scope：是否需要 DB 設計"),
  highRisk: z.boolean().optional().describe("create／set_scope：是否高併發／高風險需求（預設 false；SA 確認後鎖定）"),
  itemKind: z.enum(["postmortem", "decommission"]).optional().describe("create：工作項目類型；postmortem＝事後檢討（上線後事故），必須同時給 rootCauseLayer；decommission＝模組下線，必須同時給 module（要下線的模組，專案要適用多模組：高風險或 flow.json 開 multiModule），SA 要寫下線範圍與資料處理，仍有依賴方就擋住 SD 確認，SD 確認要負責人本人確認，最終驗收後地圖標已下線；不給就是一般需求"),
  basedOn: z.string().optional().describe("create：變更需求模式——承接既有工作項目（同專案的工作項目編號）。把來源的 SA／SD／DB 結構文件／mockup／截圖／流程圖複製進新目錄當起點，角色在原文件上增修（版本管控歷程只新增一列），其餘關卡照舊；最終驗收通過後來源被標為已取代。來源已被別的項目承接過要改承接最新的，同時承接同一來源會被擋。不能搭配 itemKind"),
  rootCauseLayer: z.enum(["需求", "設計", "模組邊界", "系統"]).optional().describe("create（itemKind=postmortem 必填）：事故的根因落在哪一層；建立後回覆與 get 會附對應的後續處理提示（改 SA／SD／模組地圖／架構決策書）"),
  modules: z.array(z.string()).optional().describe("create／set_scope：本需求會動到的模組名稱（最多 20 個，每個 60 字內）；只有專案 flow.json 開了 multiModule 才能給；SA 確認後鎖定；set_scope 給空陣列＝清除"),
  dependsOn: z.array(z.string()).optional().describe("create／set_scope：本需求依賴的其他工作項目編號（同專案，最多 10 個）；只有專案 flow.json 開了 multiModule 才能給；對方還沒完成時 get、set_scope、SA 確認與最終驗收會回 dependencyWarnings（只警告不擋）；set_scope 給空陣列＝清除"),
  styleSource: z.enum(["existing", "redesign", "new-guided", "new-select"]).optional().describe("create／set_scope：畫面風格來源 existing沿用現有｜redesign換新（既有系統）；new-guided全新有規範｜new-select全新待選（全新系統）；mockup 確認後鎖定。create 沒給時依預設值規則決定，翻新案必須明確給"),
  techSource: z.enum(["existing", "change", "new-guided", "new-select"]).optional().describe("create／set_scope：技術來源 existing沿用現有｜change換技術（既有系統）；new-guided全新有規範｜new-select全新待選（全新系統）；技術確認後鎖定。翻新案必須明確給"),
  renewal: z.boolean().optional().describe("create：是否翻新案（預設 false）；翻新案不替使用者猜風格與技術，styleSource 與 techSource 都必須明確給"),
  template: z.enum(["sa", "sd", "shared-api", "table-schema", "system-er", "mockup-states", "er-source", "system-er-source", "sa-docx"]).optional().describe("template：要取的範本（sa＝客戶版 SA｜sd＝後端規格｜shared-api＝共用元件規格（被多個功能共用的 API 另寫一份）｜table-schema＝資料表結構文件｜system-er＝系統 ER 圖｜mockup-states＝mockup 狀態切換範例 HTML｜er-source＝模組 ER 圖 Mermaid 來源｜system-er-source＝系統 ER 圖 Mermaid 來源｜sa-docx＝SA 空白 Word 範本，回傳檔案路徑與大小，需複製後使用）；不需 workItemId"),
  target: z.enum(["sa", "sd", "all"]).optional().describe("deliver：要輸出的交付文件（sa＝系統分析書｜sd＝系統設計書｜all＝兩者，預設）；輸出客戶命名的副本到 deliverables/"),
  roleId: z.string().optional().describe("role_prompt／done：角色 id（例如 sa-analyst）"),
  expectedSha256: z.string().optional().describe("project_doc_write：讀取時拿到的 sha256；與目前版本不符就拒絕（有人先改過），要重新讀取後只重做自己的改動"),
  note: z.string().optional().describe("allocate_migration：這支遷移腳本在做什麼（一句話）；同一工作項目、同模組、同說明重複呼叫會回同一個編號"),
  module: z.string().optional().describe("allocate_migration（資料擁有者模組，必須是本工作項目宣告的模組）／decommission_check：要下線的模組名稱（必須在專案層模組地圖 module-map.md）；唯讀，回依賴方、介面使用者、擁有的資料表、進行中功能、待處理跨模組請求，blockers 非空或 canDecommission=false 時不可下線"),
  section: z.string().optional().describe("project_doc_read／project_doc_write：段落式讀寫（只限 .md 專案層文件）：段落＝「## 標題」到下一個「## 」之前，section 填標題文字（例如「模組：訂單」）。read 回該段與 sectionSha256；write 的 content 必須剛好是該段（含「## 標題」行），既有段落要帶 expectedSectionSha256，只比對該段版本，其他段落不受影響；段落不存在則新增在最後（不需雜湊）"),
  confirmedOwner: z.string().optional().describe("project_doc_write（cross-module-requests.md 把請求改成已受理或已拒絕時必填）：確認的對象模組負責人姓名，必須與模組地圖上登記的負責人一致；同時要 by:\"human\" 與 reason（使用者原話）。abandon 不需要"),
  expectedSectionSha256: z.string().optional().describe("project_doc_write（帶 section）：讀取該段時拿到的 sectionSha256；與目前該段不符就拒絕，要重讀後只重做自己的改動"),
  filename: z.string().optional().describe("project_doc_read／project_doc_write：專案層文件名稱（固定白名單，例如 architecture-decisions.md）；write：產出檔名（只能是流程定義的產出檔，例如 01-sa.md）"),
  content: z.string().optional().describe("write：檔案內容（上限 512KB）"),
  srcPath: z.string().optional().describe("attach：來源檔絕對路徑（必須存在且為檔案）"),
  destDir: z.enum(["sa-mockup", "sa-images", "evidence", "flow", "er"]).optional().describe("attach：目的位置；flow＝根目錄的 flow.png；er＝TableSchema/er/ 的 ER 圖 PNG（name 必填，例如 orders.png）"),
  name: z.string().optional().describe("attach：存檔檔名（選填，預設沿用來源檔名；會淨化）"),
  kind: z.enum(["html", "mermaid", "docx"]).optional().describe("render：html（mockup 轉 PNG）｜mermaid（流程圖轉 PNG；ER 圖來源是 TableSchema/_src/<名稱>.mmd，out 限 TableSchema/er/<同名>.png）｜docx（01-sa.md 轉 01-sa.docx，不需 src／out）"),
  src: z.string().optional().describe("render：輸入檔，相對於工作項目目錄；kind=html 可在檔名後加 #狀態名稱（例如 sa-mockup/order.html#failed）切換 mockup 狀態再截圖"),
  out: z.string().optional().describe("render：輸出 PNG，相對於工作項目目錄"),
  gateId: z.string().optional().describe("confirm：關卡 id；verdict：spec-check-verdict｜verdict"),
  decision: z.enum(["confirmed", "rejected"]).optional().describe("confirm：確認或打回"),
  by: z.enum(["human", "agent"]).optional().describe("confirm／verdict：human＝使用者本人說了算；agent＝AI 代為決定：核准只有該關卡解析為 auto 且通過把關才成功；打回（confirm rejected、verdict fail）不受硬性停止限制，最終驗收除外（核准與打回都只能 human）"),
  reason: z.string().optional().describe("confirm／verdict／update_requirement：理由；by:human 一律必填（至少 2 字，寫使用者原話，不可只是選項代號如 A、1）；by:agent 打回（confirm rejected、verdict fail）必填，寫退回原因；update_requirement 寫使用者要求修改的原話；record_decision 寫使用者做這個決定的原話（必填，同樣不可只是選項代號）"),
  releaseDue: z.string().optional().describe("confirm（by:human 核准 sd-confirm 且依賴未完成＝放行）：預計補齊依賴的日期 YYYY-MM-DD，預設今天起 30 天；登記在專案層 release-register.md，逾期只提醒不擋"),
  question: z.string().optional().describe("record_decision：使用者決定的問題，填 sa-notes.md 待確認問題的編號（Q3 或 3）或標題；不在待確認清單的事項可直接寫問題描述"),
  answer: z.string().optional().describe("record_decision：使用者的決定（除非 acceptAllSuggested）"),
  acceptAllSuggested: z.boolean().optional().describe("record_decision：使用者說「全部照建議」時為 true，一次接受 sa-notes.md 所有尚無決定記錄的待確認問題（每項記為其建議預設）；reason 仍必填使用者原話；此時不需 question、answer"),
  selected: z.string().optional().describe("confirm：styleSource=new-select 且關卡 mockup-confirm 核准（decision:confirmed）時必填，使用者選定的風格檔名（sa-mockup/ 內的 style-*.html，例如 style-a.html）；其餘 style-*.html 會被移到 sa-mockup/_candidates/。其他情況給了會被拒絕"),
  alsoRewind: z.array(z.string()).optional().describe("confirm（decision:rejected）：一併退回的角色 id 陣列，只能是該關卡之前的角色（例如打回 sa-confirm 時一併退回 baseline-survey 重做 impact.md）；這些角色與其下游都退回未完成並清掉相關確認。沒給＝行為不變"),
  review: z.object(reviewShape).optional().describe("by:agent 核准時必填：審查員申報 {breaksExisting, reviewerUncertain, scopeSplit}，三個都要是布林值；任一為 true 必須在 reasons 附對應理由。判準見 role_prompt roleId=\"reviewer\""),
  result: z.enum(["pass", "fail"]).optional().describe("verdict：通過或不通過"),
  rootCause: z.string().optional().describe("verdict fail：根因（該關卡 routeOnFail 的 key，例如 sa、sa-text、db、sd、fe、be）；spec-check-verdict 的 sa-text＝SA 文字／截圖用字修正，只退回 SA 與規格驗證師，不影響 DB／SD"),
};

export type WorkItemArgs = z.infer<z.ZodObject<typeof workItemShape>>;
