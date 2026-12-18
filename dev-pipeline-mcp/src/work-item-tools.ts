import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createRenderer, type Renderer } from "./render/index.js";
import { handleAttach } from "./work-item-actions/attach.js";
import { WorkItemActionError, errorMessage, errorReply, type ToolReply } from "./work-item-actions/common.js";
import { handleConfirm } from "./work-item-actions/confirm.js";
import { handleRecordDecision } from "./work-item-actions/decisions.js";
import { handleCreate } from "./work-item-actions/create.js";
import { handleDeliver } from "./work-item-actions/deliver.js";
import { handleDecommissionCheck } from "./work-item-actions/decommission.js";
import { handleAbandon } from "./work-item-actions/abandon.js";
import { handleAllocateMigration } from "./work-item-actions/migration.js";
import { handleProjectDocRead, handleProjectDocWrite } from "./work-item-actions/project-docs.js";
import { handleDone } from "./work-item-actions/done.js";
import { handleGet } from "./work-item-actions/get.js";
import { handleRender } from "./work-item-actions/render.js";
import { handleRolePrompt } from "./work-item-actions/role-prompt.js";
import { workItemShape, type WorkItemArgs } from "./work-item-actions/schema.js";
import { handleSetScope } from "./work-item-actions/set-scope.js";
import { handleUpdateRequirement } from "./work-item-actions/update-requirement.js";
import { handleTemplate } from "./work-item-actions/template.js";
import { handleVerdict } from "./work-item-actions/verdict.js";
import { handleWrite } from "./work-item-actions/write.js";

const WORK_ITEM_DESCRIPTION =
  "非 Asana 的「規格先行」工作項目（不靠 Asana，自己建立工作項目並走完 mockup→SA→DB／流程→SD→規格驗證→前後端→驗證→測試→最終驗收）。用 action 分派：\n" +
  "- create：建立（projectDir、title、requirement、baseline、scope、hasDb；選填 styleSource、techSource、renewal），回傳 workItemId 與第一步。畫面風格來源與技術來源沒給時：既有系統非翻新＝沿用現有；翻新案必須明確給；全新系統有專案規範＝全新有規範、沒有＝全新待選。\n" +
  "- get：下一步誰做、要交哪些檔、卡在哪道關卡（等使用者或 AI 審查）。\n" +
  "- role_prompt：取該角色說明（roleId，附專案 flow.json 的 roleNotes）；roleId=\"reviewer\" 取 AI 審查員說明書（審查申報判準，非流程角色）。\n" +
  "- set_scope：改 scope／hasDb／highRisk／modules（SA 確認後鎖定；modules＝本需求動到的模組，專案 flow.json 開 multiModule 才能給，進行中的功能動到同模組時回 overlapWarnings，只警告不擋；dependsOn＝依賴的其他工作項目編號，不受 SA 鎖定，對方未完成時 get／SA 確認／最終驗收回 dependencyWarnings，只警告不擋）、styleSource（mockup 確認後鎖定）、techSource（技術確認後鎖定）。\n" +
  "- write：寫入產出檔（filename 限流程定義的產出檔，content 上限 512KB；不會自動完成）。\n" +
  "- attach：把截圖或 mockup 檔存進工作項目（srcPath 絕對路徑、destDir：sa-mockup｜sa-images｜evidence｜flow｜er；er 存 TableSchema/er/，name 必填）。AI 用自己的瀏覽器工具截好圖後用它存放。\n" +
  "- render：選用的內建產圖（kind=html｜mermaid，src、out；ER 圖來源是 TableSchema/_src/<名稱>.mmd，out 為 TableSchema/er/<同名>.png）；不可用會回 ok:false 與 hint，改走 attach。kind=docx 把 01-sa.md 轉成 01-sa.docx（不需 src、out；SA 的 Word 只能由它產生，SA 交件時也會自動轉）。\n" +
  "- done：交件（roleId）；會檢查產出檔、SA 截圖、flow.png、PASS／FAIL 報告格式，不合格不標記完成。\n" +
  "- confirm：確認關卡（gateId、decision、by；by:\"human\" 一律要附 reason＝使用者原話；打回時可用 alsoRewind 指定一併退回該關卡之前的角色）。by:\"human\" 只能在使用者本人明確說確認時使用，AI 不可冒用；by:\"agent\" 核准只有該關卡為 auto 且審查申報（review）通過才成功（review 任一申報為 true 必須在 review.reasons 附理由；判準見 role_prompt roleId=\"reviewer\"），硬性停止時 AI 不可核准；styleSource=new-select 核准 mockup-confirm 時必須用 selected 指定選定的風格檔（sa-mockup/ 內 style-*.html），其餘候選會移到 sa-mockup/_candidates/；AI 可用 decision:\"rejected\"（reason 必填）打回，不受硬性停止限制；final-acceptance 核准與打回都只能 human，manual 關卡 AI 不可核准。\n" +
  "- verdict：規格驗證／驗證判定（gateId=spec-check-verdict｜verdict、result、rootCause、by、review；by:\"human\" 與 AI 判不通過都要附 reason；spec-check-verdict 的 rootCause=sa-text 只退回 SA 與規格驗證師）。\n" +
  "- update_requirement：修改需求（workItemId、requirement＝新需求全文、reason＝使用者原話、by:\"human\"）；更新 item.md 並記錄修改歷程，列出已完成的角色，不自動退回任何角色（要重做請用 confirm 打回搭配 alsoRewind）。\n" +
  "- record_decision：記錄使用者的決定（workItemId、question＝sa-notes.md 待確認問題的編號或標題、answer、reason＝使用者原話、by:\"human\"）；使用者說「全部照建議」用 acceptAllSuggested:true（不需 question、answer，reason 仍要附原話）一次接受所有尚無記錄的待確認問題。sa-notes.md 還有沒決定記錄的待確認問題時，sa-confirm 不可由 AI 核准；已記錄的決定會出現在 get、審查員說明書與 00-索引.md。\n" +
  "- template：取範本全文（template＝sa｜sd｜shared-api｜table-schema｜system-er｜mockup-states｜er-source｜system-er-source｜sa-docx，不需 workItemId；sa-docx 是 Word 二進位檔，回傳路徑與大小而非全文，用檔案工具複製後填寫）；角色說明提到「範本」時用它取，不要找專案裡的檔案。\n" +
  "- deliver：把交付物輸出成客戶命名的副本到 deliverables/（workItemId、target＝sa｜sd｜all，預設 all）：「<標題>_系統分析書_v<版次>」「<標題>_系統設計書_v<版次>」，圖片一併複製並改寫引用；需產出角色已 done 且對應確認關卡已通過；SD 轉 Word 由人工負責。\n" +
  "- project_doc_read／project_doc_write：專案層級文件（跨功能共用，放專案目錄的 .dev-pipeline/project-docs/，檔名限固定白名單）。read 不帶 filename 列出現有文件與可用名稱，帶 filename 回內容與 sha256；write 整份寫入（workItemId、filename、content），可帶 expectedSha256 做版本比對，不符會回 conflict:true，要重新讀取後只重做自己的改動；覆寫前自動存歷史快照，可用 restore_rule_file 還原。create 帶 itemKind＝postmortem 且必填 rootCauseLayer（需求／設計／模組邊界／系統）＝事後檢討，回覆附對應的後續處理提示，關卡流程不變。allocate_migration（workItemId、module、note）：資料庫結構異動腳本向專案層 migration-registry.json 領編號（按模組分流、只限 multiModule 專案與本工作項目宣告的模組，重複呼叫回同一個編號）。decommission_check（workItemId、module）：唯讀，列出下線某模組會牽動的依賴方、介面使用者、資料表、進行中功能與待處理跨模組請求，仍有牽動就 canDecommission=false。abandon（workItemId、reason 至少 4 字）：把工作項目標為放棄（已通過最終驗收的不能放棄），它提出的跨模組請求（待受理、已受理）自動改成已撤回並回報要通知的對象模組負責人（notifyOwners），放棄的項目不再計入其他功能的模組重疊警告。跨模組請求在 cross-module-requests.md 改成已受理或已拒絕時，project_doc_write 要帶 by:\"human\"、reason（使用者原話）與 confirmedOwner（對象模組負責人姓名，需與模組地圖登記一致），AI 不能自己受理或拒絕，決定會記在狀態檔 request_decisions。多人同時改同一份文件時用段落式讀寫：read／write 帶 section（「## 」後的標題文字，例如「模組：訂單」），read 回該段與 sectionSha256，write 的 content 是該段全文，既有段落帶 expectedSectionSha256，只比對該段版本，其他段落不受影響。寫入 system-bpmn.bpmn 會檢查 BPMN 結構（起點終點、閘道條件、無死路、任務屬於泳道、訊息有發送者與接收者），有問題回 bpmnWarnings（只警告不擋）。並在同資料夾自動產出 system-bpmn.html（直式泳道排版、內嵌檢視器的獨立檔，雙擊用瀏覽器開啟；bpmn-js 沒裝則只回 bpmnViewWarning），回覆附 bpmnViewFile。module-map.md 格式：每個模組一個「## 模組：名稱」，底下每行「- 項目：內容」，項目為負責人、類型（系統模組）、狀態（已完成／開發中，沒寫視為已完成）、擁有資料表、依賴模組；對外介面寫在模組底下的「### 對外介面」，每行「- 名稱｜同步呼叫或事件｜v1｜摘要｜使用者：甲、乙」；SD 的「## 跨模組呼叫」每行「- 模組.介面 v1：用途」，只能引用對方清單內的介面；系統模組不得依賴一般模組；跨模組情境寫「## 跨模組情境：名稱」，底下每行「- 項目：內容」，項目為經過模組（甲 → 乙）、協調者、失敗處理（重試、補償或人工處理）、一致性，寫入時只警告結構問題；SD 可寫「## 跨模組情境」每行列出本功能所屬情境名（須存在於地圖），測試報告每個情境要有名稱含情境名的「## 測試：」項目並寫「**對應需求：**」；介面的契約範例寫在模組底下「### 契約範例」，每行「- 介面｜輸入：…｜預期輸出：…」，高風險需求的 SD 呼叫沒有範例的介面會擋住；寫入地圖時若介面升版、內容變了版本沒升或被移除，回 interfaceChangeNotices 列出使用者；介面可加「逾時：3秒｜冪等：是｜速率限制：100/秒」，缺欄位只警告；容量假設放 capacity-assumptions.md，每行「- 假設｜到期日：YYYY-MM-DD」，高風險 get 回逾期 capacityWarnings；multiModule 專案 get 在進行中功能有同名資料表時回 tableOverlapWarnings；名詞表寫「## 名詞表」，每行「- 標準名稱：別名、別名」，資料表擁有權以標準名稱為準。專案開 multiModule 後，SD 交件會核對 modules、資料表擁有權與跨模組呼叫，SD 確認時依賴的系統模組未完成，AI 不能代確認。\n" +
  "Asana 票單不可用本工具，請用既有 Asana 工具。錯誤一律回 isError。";

async function dispatch(a: WorkItemArgs, renderer: Renderer): Promise<ToolReply> {
  switch (a.action) {
    case "create":
      return handleCreate(a);
    case "get":
      return handleGet(a);
    case "role_prompt":
      return handleRolePrompt(a);
    case "template":
      return handleTemplate(a);
    case "set_scope":
      return handleSetScope(a);
    case "write":
      return handleWrite(a);
    case "attach":
      return handleAttach(a);
    case "render":
      return handleRender(a, renderer);
    case "done":
      return handleDone(a);
    case "confirm":
      return handleConfirm(a);
    case "verdict":
      return handleVerdict(a);
    case "update_requirement":
      return handleUpdateRequirement(a);
    case "record_decision":
      return handleRecordDecision(a);
    case "deliver":
      return handleDeliver(a);
    case "project_doc_read":
      return handleProjectDocRead(a);
    case "project_doc_write":
      return handleProjectDocWrite(a);
    case "decommission_check":
      return handleDecommissionCheck(a);
    case "allocate_migration":
      return handleAllocateMigration(a);
    case "abandon":
      return handleAbandon(a);
  }
}

/** 分派並把所有例外轉成 isError 結果（預期錯誤保留訊息與附加欄位）。 */
export async function runWorkItemAction(a: WorkItemArgs, renderer: Renderer): Promise<ToolReply> {
  try {
    return await dispatch(a, renderer);
  } catch (e) {
    if (e instanceof WorkItemActionError) return errorReply(e.message, e.extra);
    return errorReply(`work_item 動作 ${a.action} 失敗：${errorMessage(e)}`);
  }
}

export interface WorkItemToolDeps {
  renderer?: Renderer;
}

export function registerWorkItemTools(server: McpServer, deps: WorkItemToolDeps = {}): void {
  const renderer = deps.renderer ?? createRenderer();
  server.tool("work_item", WORK_ITEM_DESCRIPTION, workItemShape, async (args) => runWorkItemAction(args, renderer));
}
